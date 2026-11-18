import { prisma } from "../lib/prisma";
import { parseDate } from "../utils/dates";
import { money } from "../utils/money";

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
