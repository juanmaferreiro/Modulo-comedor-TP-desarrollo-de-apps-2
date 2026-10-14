import { BOOKING_WINDOW_DAYS } from "../config";

// Las sedes operan en Argentina (UTC-03:00, sin horario de verano).
const AR_OFFSET = "-03:00";

export function parseDate(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

export function toDateInput(value: Date) {
  return value.toISOString().slice(0, 10);
}

// Fecha + hora local del turno -> instante ISO 8601 en UTC (contrato CORE §2).
export function slotInstant(date: Date, time: string) {
  return new Date(`${toDateInput(date)}T${time}:00.000${AR_OFFSET}`).toISOString();
}

export function todayInput() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
}

export function bookingWindow() {
  const from = parseDate(todayInput());
  const to = new Date(from);
  to.setUTCDate(to.getUTCDate() + BOOKING_WINDOW_DAYS);
  return { from, to };
}

export function isWithinBookingWindow(value: Date) {
  const { from, to } = bookingWindow();
  return value >= from && value <= to;
}

export const outsideWindowMessage = `Solo se permiten fechas entre hoy y los proximos ${BOOKING_WINDOW_DAYS} dias`;
