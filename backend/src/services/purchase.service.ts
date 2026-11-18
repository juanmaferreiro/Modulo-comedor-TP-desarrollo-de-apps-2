import { randomInt, randomUUID } from "node:crypto";
import { WALLET_CONCEPTS } from "../config";
import { integrations } from "../integrations";
import { prisma } from "../lib/prisma";
import { PurchasePayload } from "../schemas";
import { isWithinBookingWindow, outsideWindowMessage, parseDate, toDateInput, todayInput } from "../utils/dates";
import { AuthUser, HttpError } from "../utils/http";
import { money, toAmount } from "../utils/money";
import { DINING_EVENTS, enqueue } from "./outbox.service";
import { getProfile, profilesById } from "./profile.service";
import { getActiveSite, siteNames } from "./site.service";

type PurchaseWithItems = Awaited<ReturnType<typeof prisma.purchase.findFirstOrThrow>> & {
  items: Array<Awaited<ReturnType<typeof prisma.purchaseItem.findFirstOrThrow>> & { menuItem: { name: string } }>;
};

type SerializeExtras = {
  site?: { id: string; name: string };
  user?: { id: string; fullName: string; email: string };
  // El codigo de retiro solo lo ven el comprador y el admin, no los otros modulos.
  includePickupCode?: boolean;
};

const withItems = { items: { include: { menuItem: true } } } as const;

function pickupStatus(purchase: PurchaseWithItems) {
  return purchase.pickedUpAt ? "PICKED_UP" : "PENDING";
}

function serializePurchase(purchase: PurchaseWithItems, extras: SerializeExtras = {}) {
  return {
    id: purchase.id,
    userId: purchase.userId,
    siteId: purchase.siteId,
    site: extras.site,
    user: extras.user,
    status: purchase.status,
    total: money(purchase.totalCents, purchase.currency),
    transactionId: purchase.transactionId,
    createdAt: purchase.createdAt.toISOString(),
    // Las compras anteriores al retiro con codigo no tienen pickupDate: se informa null.
    pickup: purchase.pickupDate ? {
      code: extras.includePickupCode ? purchase.pickupCode : undefined,
      date: toDateInput(purchase.pickupDate),
      status: pickupStatus(purchase),
      pickedUpAt: purchase.pickedUpAt?.toISOString() ?? null
    } : null,
    items: purchase.items.map((item) => ({
      id: item.id,
      menuItemId: item.menuItemId,
      name: item.menuItem.name,
      quantity: item.quantity,
      unitPrice: money(item.unitPriceCents, purchase.currency),
      subtotal: money(item.subtotalCents, purchase.currency)
    }))
  };
}

async function newPickupCode() {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = String(randomInt(100000, 1000000));
    if (!await prisma.purchase.findUnique({ where: { pickupCode: code } })) return code;
  }
  throw new HttpError(503, "DINING_CODE_UNAVAILABLE", "No se pudo generar el codigo de retiro, intenta nuevamente");
}

function outOfStock(name: string, stock: number) {
  return new HttpError(409, "DINING_OUT_OF_STOCK", stock > 0
    ? `No queda stock suficiente de ${name} (quedan ${stock})`
    : `${name} esta agotado`, { available: stock });
}

export async function createPurchase(user: AuthUser, data: PurchasePayload) {
  const site = await getActiveSite(data.siteId);

  // Solo productos disponibles de un menu activo de esa sede.
  const menuItems = await prisma.menuItem.findMany({
    where: { id: { in: data.items.map((item) => item.menuItemId) }, available: true, menu: { siteId: site.id, active: true } },
    include: { menu: true }
  });

  if (menuItems.length !== data.items.length) {
    throw new HttpError(404, "DINING_PRODUCT_NOT_FOUND", "Uno o mas productos no existen o no estan disponibles en esta sede");
  }

  // El pedido se retira el dia del menu, asi que todos los productos tienen que ser del mismo dia.
  const menuDates = new Set(menuItems.map((item) => toDateInput(item.menu.date)));
  if (menuDates.size > 1) {
    throw new HttpError(422, "DINING_MIXED_MENU_DATES", "Todos los productos del pedido tienen que ser del menu del mismo dia");
  }
  const pickupDate = menuItems[0].menu.date;
  if (!isWithinBookingWindow(pickupDate)) {
    throw new HttpError(422, "DINING_OUTSIDE_BOOKING_WINDOW", outsideWindowMessage);
  }

  const items = data.items.map((requested) => {
    const menuItem = menuItems.find((item) => item.id === requested.menuItemId)!;
    if (menuItem.stock < requested.quantity) throw outOfStock(menuItem.name, menuItem.stock);
    return { menuItemId: menuItem.id, name: menuItem.name, quantity: requested.quantity, unitPriceCents: menuItem.priceCents, subtotalCents: menuItem.priceCents * requested.quantity };
  });
  const totalCents = items.reduce((sum, item) => sum + item.subtotalCents, 0);

  // Defensa extra por si en la base quedo algun producto con precio invalido.
  if (items.some((item) => item.unitPriceCents <= 0) || totalCents <= 0) {
    throw new HttpError(422, "DINING_INVALID_AMOUNT", "El monto de la compra debe ser mayor a 0");
  }

  // Deja registrado el perfil (Backoffice) para mostrar nombre y mail en el retiro de pedidos.
  await getProfile(user);
  const pickupCode = await newPickupCode();

  // 1) Se reserva el stock y se crea la compra pendiente de pago en la misma transaccion.
  //    El updateMany condicionado (stock >= cantidad) evita vender de mas con dos compras simultaneas.
  const purchase = await prisma.$transaction(async (tx) => {
    for (const item of items) {
      const { count } = await tx.menuItem.updateMany({
        where: { id: item.menuItemId, stock: { gte: item.quantity } },
        data: { stock: { decrement: item.quantity } }
      });
      if (count === 0) {
        const current = await tx.menuItem.findUnique({ where: { id: item.menuItemId } });
        throw outOfStock(item.name, current?.stock ?? 0);
      }
    }

    return tx.purchase.create({
      data: {
        userId: user.id,
        siteId: site.id,
        totalCents,
        paymentIdempotencyKey: randomUUID(),
        pickupCode,
        pickupDate,
        items: { create: items.map(({ name: _name, ...item }) => item) }
      }
    });
  });

  // 2) Debito en CORE. Si falla, la compra queda PAYMENT_FAILED y se devuelve el stock.
  let payment;
  try {
    payment = await integrations.wallet.debit({
      userId: user.id,
      amountCents: totalCents,
      concept: WALLET_CONCEPTS.purchase,
      externalReference: `dining-purchase/${purchase.id}`,
      idempotencyKey: purchase.paymentIdempotencyKey,
      description: `Compra en comedor - ${site.name}`,
      metadata: { purchaseId: purchase.id, siteId: site.id }
    });
  } catch (error) {
    await prisma.$transaction([
      prisma.purchase.update({
        where: { id: purchase.id },
        data: { status: "PAYMENT_FAILED", pickupCode: null, failureReason: error instanceof HttpError ? error.code : "UNKNOWN" }
      }),
      ...items.map((item) => prisma.menuItem.update({ where: { id: item.menuItemId }, data: { stock: { increment: item.quantity } } }))
    ]);
    throw error;
  }

  // 3) En la misma transaccion que la compra confirmada se encola el evento (outbox).
  // Catalogo de CORE: purchaseId, userId, siteId, total y currency obligatorios; items opcional.
  // El momento de la compra viaja en occurredAt del envelope.
  const completed = await prisma.$transaction(async (tx) => {
    const updated = await tx.purchase.update({
      where: { id: purchase.id },
      data: { status: "COMPLETED", transactionId: payment.transactionId },
      include: withItems
    });

    await enqueue(tx, DINING_EVENTS.purchaseCompleted, `purchase/${updated.id}`, {
      purchaseId: updated.id,
      userId: updated.userId,
      siteId: updated.siteId,
      total: toAmount(updated.totalCents),
      currency: updated.currency,
      items: updated.items.map((item) => ({
        menuItemId: item.menuItemId,
        name: item.menuItem.name,
        quantity: item.quantity,
        unitPrice: toAmount(item.unitPriceCents),
        subtotal: toAmount(item.subtotalCents)
      }))
    });

    return updated;
  });

  return {
    purchase: serializePurchase(completed, { site: { id: site.id, name: site.name }, includePickupCode: true }),
    remainingBalance: payment.balanceAfter ? { amount: payment.balanceAfter, currency: completed.currency } : null
  };
}

// Para otros modulos: releer una compra despues de recibir dining.purchase.completed.v1.
export async function getPurchase(purchaseId: string) {
  const purchase = await prisma.purchase.findFirst({ where: { id: purchaseId, status: "COMPLETED" }, include: withItems });
  if (!purchase) throw new HttpError(404, "DINING_PURCHASE_NOT_FOUND", "Compra inexistente");

  const site = (await siteNames([purchase.siteId])).get(purchase.siteId);
  return serializePurchase(purchase, { site: site && { id: site.id, name: site.name } });
}

export async function listUserPurchases(userId: string, limit: number, offset: number) {
  const purchases = await prisma.purchase.findMany({
    where: { userId, status: "COMPLETED" },
    include: withItems,
    orderBy: { createdAt: "desc" },
    take: limit + 1,
    skip: offset
  });

  const sites = await siteNames(purchases.map((purchase) => purchase.siteId));
  return purchases.map((purchase) => {
    const site = sites.get(purchase.siteId);
    return serializePurchase(purchase, { site: site && { id: site.id, name: site.name }, includePickupCode: true });
  });
}

// ---------------------------------------------------------------------------
// Retiro de pedidos (admin). Se retira con el codigo, en la sede donde se compro,
// desde el dia del menu. El retiro no mueve plata: el cobro ya se hizo al comprar.
// ---------------------------------------------------------------------------

async function serializeForAdmin(purchases: PurchaseWithItems[]) {
  const [sites, profiles] = await Promise.all([
    siteNames(purchases.map((purchase) => purchase.siteId)),
    profilesById(purchases.map((purchase) => purchase.userId))
  ]);

  return purchases.map((purchase) => {
    const site = sites.get(purchase.siteId);
    const profile = profiles.get(purchase.userId);
    return serializePurchase(purchase, {
      site: site && { id: site.id, name: site.name },
      user: { id: purchase.userId, fullName: profile?.fullName ?? "Usuario UADEnet", email: profile?.email ?? "" },
      includePickupCode: true
    });
  });
}

async function assertSameSite(purchase: PurchaseWithItems, siteId: string) {
  if (purchase.siteId === siteId) return;
  const site = (await siteNames([purchase.siteId])).get(purchase.siteId);
  throw new HttpError(422, "DINING_PICKUP_WRONG_SITE", `Este pedido se compro en ${site?.name ?? "otra sede"} y se retira en esa sede`);
}

// Pedidos a retirar en una sede para un dia (el del menu).
export async function listPurchasesForPickup(siteId: string, date: string) {
  const purchases = await prisma.purchase.findMany({
    where: { siteId, status: "COMPLETED", pickupDate: parseDate(date) },
    include: withItems,
    orderBy: { createdAt: "desc" }
  });

  return serializeForAdmin(purchases);
}

// Busca el pedido que presenta el usuario en el mostrador. Si es de otra sede se avisa donde se retira.
export async function findByPickupCode(siteId: string, code: string) {
  const purchase = await prisma.purchase.findFirst({ where: { pickupCode: code, status: "COMPLETED" }, include: withItems });
  if (!purchase) throw new HttpError(404, "DINING_PICKUP_NOT_FOUND", "No encontramos un pedido con ese codigo de retiro");

  await assertSameSite(purchase, siteId);
  return (await serializeForAdmin([purchase]))[0];
}

export async function registerPickup(purchaseId: string, siteId: string, validatedByUserId: string) {
  const purchase = await prisma.purchase.findFirst({ where: { id: purchaseId, status: "COMPLETED" }, include: withItems });
  if (!purchase || !purchase.pickupDate) throw new HttpError(404, "DINING_PICKUP_NOT_FOUND", "Pedido no encontrado");

  await assertSameSite(purchase, siteId);

  if (purchase.pickedUpAt) {
    throw new HttpError(409, "DINING_PURCHASE_ALREADY_PICKED_UP", "Este pedido ya fue retirado");
  }

  if (purchase.pickupDate > parseDate(todayInput())) {
    const [year, month, day] = toDateInput(purchase.pickupDate).split("-");
    throw new HttpError(422, "DINING_PICKUP_NOT_YET", `Este pedido es del menu del ${day}/${month}/${year} y se retira a partir de ese dia`);
  }

  // Condicionado a pickedUpAt null: si dos puestos confirman a la vez, solo uno lo registra.
  const { count } = await prisma.purchase.updateMany({
    where: { id: purchase.id, pickedUpAt: null },
    data: { pickedUpAt: new Date(), pickedUpByUserId: validatedByUserId }
  });
  if (count === 0) throw new HttpError(409, "DINING_PURCHASE_ALREADY_PICKED_UP", "Este pedido ya fue retirado");

  const updated = await prisma.purchase.findUniqueOrThrow({ where: { id: purchase.id }, include: withItems });
  return (await serializeForAdmin([updated]))[0];
}
