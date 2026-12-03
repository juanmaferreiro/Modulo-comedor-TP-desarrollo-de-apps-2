import { prisma } from "../lib/prisma";
import { SlotPayload } from "../schemas";
import { parseDate, slotInstant, toDateInput } from "../utils/dates";
import { HttpError } from "../utils/http";
import { money } from "../utils/money";
import { currentRate } from "./rate.service";
import { getActiveSite } from "./site.service";

type Slot = Awaited<ReturnType<typeof prisma.diningSlot.findFirstOrThrow>>;

// Estados que ocupan un lugar: la reserva confirmada y la que esta esperando el cobro.
// Reservas que ocupan un lugar del turno. ATTENDED tambien: la persona ya esta sentada, y si no
// se contara, su lugar volveria a aparecer libre durante la tolerancia de ingreso (sobreventa).
export const SEAT_HOLDING_STATUSES = ["PENDING_PAYMENT", "RESERVED", "ATTENDED"];

export function serializeSlot(slot: Slot) {
  return {
    id: slot.id,
    siteId: slot.siteId,
    date: toDateInput(slot.date),
    startTime: slot.startTime,
    endTime: slot.endTime,
    startAt: slotInstant(slot.date, slot.startTime),
    endAt: slotInstant(slot.date, slot.endTime),
    capacity: slot.capacity,
    active: slot.active
  };
}

export async function occupiedSeats(slotId: string) {
  return prisma.reservation.count({ where: { slotId, status: { in: SEAT_HOLDING_STATUSES } } });
}

// onlyActive: los usuarios solo ven turnos activos; el admin ve todos.
// El costo de la reserva sale de la tarifa vigente de Backoffice y se muestra antes de reservar.
export async function listSlots(siteId: string, date: string, onlyActive: boolean) {
  const [rate, slots] = await Promise.all([
    currentRate(siteId),
    prisma.diningSlot.findMany({
      where: { ...(onlyActive ? { active: true } : {}), siteId, date: parseDate(date) },
      orderBy: { startTime: "asc" }
    })
  ]);

  return Promise.all(slots.map(async (slot) => {
    const reservedCount = await occupiedSeats(slot.id);
    return {
      ...serializeSlot(slot),
      reservedCount,
      availableSeats: Math.max(slot.capacity - reservedCount, 0),
      reservationCost: money(rate.amountCents, rate.currency)
    };
  }));
}

export async function createSlot(data: SlotPayload) {
  await getActiveSite(data.siteId);
  const slot = await prisma.diningSlot.create({ data: { ...data, date: parseDate(data.date), active: data.active ?? true } });
  return serializeSlot(slot);
}

export async function updateSlot(id: string, data: SlotPayload) {
  await getActiveSite(data.siteId);
  const activeReservations = await occupiedSeats(id);

  if (data.capacity < activeReservations) {
    throw new HttpError(422, "DINING_CAPACITY_BELOW_RESERVATIONS", `El cupo no puede ser menor a las reservas activas del turno (${activeReservations})`);
  }

  const slot = await prisma.diningSlot.update({
    where: { id },
    data: { ...data, date: parseDate(data.date), active: data.active ?? true }
  });
  return serializeSlot(slot);
}

export async function setSlotStatus(id: string, active: boolean) {
  return serializeSlot(await prisma.diningSlot.update({ where: { id }, data: { active } }));
}
