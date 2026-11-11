import { randomUUID } from "node:crypto";
import { WALLET_CONCEPTS } from "../config";
import { integrations } from "../integrations";
import { prisma } from "../lib/prisma";
import { PurchasePayload } from "../schemas";
import { AuthUser, HttpError } from "../utils/http";
import { money, toAmount } from "../utils/money";
import { DINING_EVENTS, enqueue } from "./outbox.service";
import { getActiveSite, siteNames } from "./site.service";

type PurchaseWithItems = Awaited<ReturnType<typeof prisma.purchase.findFirstOrThrow>> & {
  items: Array<Awaited<ReturnType<typeof prisma.purchaseItem.findFirstOrThrow>> & { menuItem: { name: string } }>;
};

function serializePurchase(purchase: PurchaseWithItems, site?: { id: string; name: string }) {
  return {
    id: purchase.id,
    siteId: purchase.siteId,
    site,
    status: purchase.status,
    total: money(purchase.totalCents, purchase.currency),
    transactionId: purchase.transactionId,
    createdAt: purchase.createdAt.toISOString(),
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

export async function createPurchase(user: AuthUser, data: PurchasePayload) {
  const site = await getActiveSite(data.siteId);

  // Solo productos disponibles de un menu activo de esa sede.
  const menuItems = await prisma.menuItem.findMany({
    where: { id: { in: data.items.map((item) => item.menuItemId) }, available: true, menu: { siteId: site.id, active: true } }
  });

  if (menuItems.length !== data.items.length) {
    throw new HttpError(404, "DINING_PRODUCT_NOT_FOUND", "Uno o mas productos no existen o no estan disponibles en esta sede");
  }

  const items = data.items.map((requested) => {
    const menuItem = menuItems.find((item) => item.id === requested.menuItemId)!;
    return { menuItemId: menuItem.id, quantity: requested.quantity, unitPriceCents: menuItem.priceCents, subtotalCents: menuItem.priceCents * requested.quantity };
  });
  const totalCents = items.reduce((sum, item) => sum + item.subtotalCents, 0);

  // Defensa extra por si en la base quedo algun producto con precio invalido.
  if (items.some((item) => item.unitPriceCents <= 0) || totalCents <= 0) {
    throw new HttpError(422, "DINING_INVALID_AMOUNT", "El monto de la compra debe ser mayor a 0");
  }

  const purchase = await prisma.purchase.create({
    data: { userId: user.id, siteId: site.id, totalCents, paymentIdempotencyKey: randomUUID(), items: { create: items } }
  });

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
    await prisma.purchase.update({
      where: { id: purchase.id },
      data: { status: "PAYMENT_FAILED", failureReason: error instanceof HttpError ? error.code : "UNKNOWN" }
    });
    throw error;
  }

  // En la misma transaccion que la compra confirmada se encola el evento (outbox).
  // Catalogo de CORE: purchaseId, userId, siteId, total y currency obligatorios; items opcional.
  // El momento de la compra viaja en occurredAt del envelope.
  const completed = await prisma.$transaction(async (tx) => {
    const updated = await tx.purchase.update({
      where: { id: purchase.id },
      data: { status: "COMPLETED", transactionId: payment.transactionId },
      include: { items: { include: { menuItem: true } } }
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
    purchase: serializePurchase(completed, { id: site.id, name: site.name }),
    remainingBalance: payment.balanceAfter ? { amount: payment.balanceAfter, currency: completed.currency } : null
  };
}

// Para otros modulos: releer una compra despues de recibir dining.purchase.completed.v1.
export async function getPurchase(purchaseId: string) {
  const purchase = await prisma.purchase.findFirst({ where: { id: purchaseId, status: "COMPLETED" }, include: { items: { include: { menuItem: true } } } });
  if (!purchase) throw new HttpError(404, "DINING_PURCHASE_NOT_FOUND", "Compra inexistente");

  const site = (await siteNames([purchase.siteId])).get(purchase.siteId);
  return serializePurchase(purchase, site && { id: site.id, name: site.name });
}

export async function listUserPurchases(userId: string, limit: number, offset: number) {
  const purchases = await prisma.purchase.findMany({
    where: { userId, status: "COMPLETED" },
    include: { items: { include: { menuItem: true } } },
    orderBy: { createdAt: "desc" },
    take: limit + 1,
    skip: offset
  });

  const sites = await siteNames(purchases.map((purchase) => purchase.siteId));
  return purchases.map((purchase) => {
    const site = sites.get(purchase.siteId);
    return serializePurchase(purchase, site && { id: site.id, name: site.name });
  });
}
