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
  return localDateOf(new Date());
}

// Dia calendario de Argentina (YYYY-MM-DD) en el que ocurrio un instante.
export function localDateOf(instant: Date) {
  return instant.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
}

// Rango [desde las 00:00 de `from`, hasta las 00:00 del dia siguiente a `to`) en hora de Argentina.
export function localDayRange(from: string, to: string) {
  const end = new Date(`${to}T00:00:00.000${AR_OFFSET}`);
  end.setUTCDate(end.getUTCDate() + 1);
  return { gte: new Date(`${from}T00:00:00.000${AR_OFFSET}`), lt: end };
}

// Todos los dias entre from y to (inclusive), como YYYY-MM-DD.
export function daysBetween(from: string, to: string) {
  const days: string[] = [];
  for (const day = parseDate(from); day <= parseDate(to); day.setUTCDate(day.getUTCDate() + 1)) {
    days.push(toDateInput(day));
  }
  return days;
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
