import { prisma } from "../../lib/prisma";
import { bookingWindow, toDateInput } from "../../utils/dates";
import { log } from "../../utils/context";
import { DEMO_CATALOG, DEMO_RATE, DEMO_SITES, DEMO_USERS } from "./data";
import { postMovement } from "./mockCore";

function bookingDays() {
  const { from } = bookingWindow();
  return [0, 1, 2, 3].map((offset) => {
    const day = new Date(from);
    day.setUTCDate(day.getUTCDate() + offset);
    return day;
  });
}

// Deja la demo lista para usar. Es idempotente: se puede correr en cada arranque
// y solo completa lo que falta (por ejemplo, el menu y los turnos de un dia nuevo).
export async function ensureDemoData() {
  // Datos "recibidos" de Backoffice: sedes, tarifa y perfiles.
  for (const site of DEMO_SITES) {
    await prisma.siteProjection.upsert({ where: { id: site.id }, create: { ...site }, update: {} });
  }

  await prisma.rateProjection.upsert({
    where: { rateType_siteId_effectiveFrom: { rateType: DEMO_RATE.rateType, siteId: "", effectiveFrom: new Date(DEMO_RATE.effectiveFrom) } },
    create: { rateType: DEMO_RATE.rateType, amountCents: 150000, currency: DEMO_RATE.currency, effectiveFrom: new Date(DEMO_RATE.effectiveFrom) },
    update: {}
  });

  for (const user of DEMO_USERS) {
    const profile = { email: user.email, firstName: user.firstName, lastName: user.lastName, legajo: user.legajo, career: user.career, roles: user.roles.join(","), status: user.status };
    await prisma.userProfileProjection.upsert({ where: { id: user.id }, create: { id: user.id, ...profile }, update: {} });

    // Saldo inicial "recibido" de CORE (beca, sueldo).
    const initial = await prisma.mockWalletTransaction.findFirst({ where: { userId: user.id, externalReference: `demo-initial/${user.id}` } });
    if (!await prisma.mockWalletTransaction.findFirst({ where: { userId: user.id } })) {
      await postMovement({
        userId: user.id,
        type: "CREDIT",
        amountCents: user.initialBalanceCents,
        concept: user.initialConcept,
        sourceModule: "backoffice",
        description: user.initialConcept === "PAYROLL" ? "Liquidacion de sueldo" : "Beca de comedor",
        externalReference: `demo-initial/${user.id}`
      });
    } else if (initial && initial.amountCents < user.initialBalanceCents) {
      // Bases demo creadas con el saldo inicial anterior (mas chico): se completa la diferencia una sola vez.
      const topUpReference = `demo-topup/${user.id}`;
      if (!await prisma.mockWalletTransaction.findFirst({ where: { externalReference: topUpReference } })) {
        await postMovement({
          userId: user.id,
          type: "CREDIT",
          amountCents: user.initialBalanceCents - initial.amountCents,
          concept: user.initialConcept,
          sourceModule: "backoffice",
          description: user.initialConcept === "PAYROLL" ? "Refuerzo de sueldo" : "Refuerzo de beca de comedor",
          externalReference: topUpReference
        });
      }
    }
  }

  // Catalogo propio del Comedor para cada dia de la ventana de reserva.
  for (const day of bookingDays()) {
    for (const site of DEMO_CATALOG) {
      if (await prisma.menu.findFirst({ where: { siteId: site.siteId, date: day } })) continue;

      await prisma.menu.create({ data: { siteId: site.siteId, date: day, title: site.menuTitle, items: { create: site.items } } });
      await prisma.diningSlot.createMany({ data: site.slots.map((slot) => ({ ...slot, siteId: site.siteId, date: day })) });
      log.info("Demo: catalogo cargado", { siteId: site.siteId, date: toDateInput(day) });
    }
  }
}

export async function resetDemoData() {
  await prisma.attendance.deleteMany();
  await prisma.purchaseItem.deleteMany();
  await prisma.purchase.deleteMany();
  await prisma.reservation.deleteMany();
  await prisma.menuItem.deleteMany();
  await prisma.menu.deleteMany();
  await prisma.diningSlot.deleteMany();
  await prisma.outboxEvent.deleteMany();
  await prisma.inboxMessage.deleteMany();
  await prisma.mockWalletTransaction.deleteMany();
  await prisma.rateProjection.deleteMany();
  await prisma.siteProjection.deleteMany();
  await prisma.userProfileProjection.deleteMany();
  await ensureDemoData();
}
