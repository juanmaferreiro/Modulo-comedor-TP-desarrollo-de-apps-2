import { prisma } from "../lib/prisma";
import { parseDate } from "../utils/dates";
import { money } from "../utils/money";
import { siteNames } from "./site.service";

const DAY_MS = 24 * 60 * 60 * 1000;

export async function getDashboard(siteId: string, date: string) {
  const day = parseDate(date);
  const slots = await prisma.diningSlot.findMany({ where: { siteId, date: day }, select: { id: true, capacity: true } });
  const slotIds = slots.map((slot) => slot.id);
  const [reservationsTotal, reservationsAttended, purchases] = await Promise.all([
    prisma.reservation.count({ where: { slotId: { in: slotIds }, status: { in: ["RESERVED", "ATTENDED", "CANCELLED"] } } }),
    prisma.reservation.count({ where: { slotId: { in: slotIds }, status: "ATTENDED" } }),
    prisma.purchase.findMany({ where: { siteId, status: "COMPLETED", createdAt: { gte: day, lt: new Date(day.getTime() + DAY_MS) } } })
  ]);

  return {
    reservationsTotal,
    reservationsAttended,
    totalCapacity: slots.reduce((sum, slot) => sum + slot.capacity, 0),
    purchasesTotal: purchases.length,
    purchaseRevenue: money(purchases.reduce((sum, purchase) => sum + purchase.totalCents, 0))
  };
}

// Facturacion por sede para Analitica / direccion financiera (endpoint interno).
export async function billingBySite(from: string, to: string) {
  const range = { gte: parseDate(from), lt: new Date(parseDate(to).getTime() + DAY_MS) };
  const [purchases, reservations] = await Promise.all([
    prisma.purchase.groupBy({ by: ["siteId"], where: { status: "COMPLETED", createdAt: range }, _sum: { totalCents: true }, _count: true }),
    prisma.reservation.findMany({ where: { status: { in: ["RESERVED", "ATTENDED"] }, createdAt: range }, select: { costCents: true, status: true, slot: { select: { siteId: true } } } })
  ]);

  const siteIds = [...new Set([...purchases.map((row) => row.siteId), ...reservations.map((row) => row.slot.siteId)])];
  const sites = await siteNames(siteIds);

  return {
    range: { from, to },
    currency: "ARS",
    sites: siteIds.map((siteId) => {
      const purchaseRow = purchases.find((row) => row.siteId === siteId);
      const siteReservations = reservations.filter((row) => row.slot.siteId === siteId);
      return {
        siteId,
        siteName: sites.get(siteId)?.name ?? null,
        purchasesCount: purchaseRow?._count ?? 0,
        purchasesTotal: money(purchaseRow?._sum.totalCents ?? 0).amount,
        reservationsCount: siteReservations.length,
        attendedCount: siteReservations.filter((row) => row.status === "ATTENDED").length
      };
    })
  };
}
