import { randomInt, randomUUID } from "node:crypto";
import { ATTENDANCE_GRACE_MINUTES, MAX_RESERVATIONS_PER_SLOT, WALLET_CONCEPTS } from "../config";
import { integrations } from "../integrations";
import { prisma } from "../lib/prisma";
import { log } from "../utils/context";
import { isWithinBookingWindow, outsideWindowMessage, parseDate, slotInstant, toDateInput } from "../utils/dates";
import { AuthUser, HttpError } from "../utils/http";
import { withLock } from "../utils/lock";
import { Prisma } from "@prisma/client";
import { money, toAmount } from "../utils/money";
import { DINING_EVENTS, enqueue } from "./outbox.service";
import { getProfile, profilesById } from "./profile.service";
import { currentRate } from "./rate.service";
import { getActiveSite, siteNames } from "./site.service";
import { occupiedSeats, SEAT_HOLDING_STATUSES, serializeSlot } from "./slot.service";

type ReservationWithSlot = Awaited<ReturnType<typeof prisma.reservation.findFirstOrThrow>> & {
  slot: Awaited<ReturnType<typeof prisma.diningSlot.findFirstOrThrow>>;
};

type Slot = ReservationWithSlot["slot"];

// Estados visibles para usuarios y admin (las que fallaron al cobrar no cuentan como reserva).
const VISIBLE_STATUSES = ["RESERVED", "ATTENDED", "CANCELLED"];

// Ultimo momento para registrar la asistencia: inicio del turno + tolerancia.
export function checkInDeadline(slot: Slot) {
  return new Date(new Date(slotInstant(slot.date, slot.startTime)).getTime() + ATTENDANCE_GRACE_MINUTES * 60 * 1000);
}

export function serializeReservation(
  reservation: ReservationWithSlot,
  extras: { site?: { id: string; name: string }; user?: { id: string; fullName: string; email: string } } = {}
) {
  return {
    id: reservation.id,
    userId: reservation.userId,
    slotId: reservation.slotId,
    siteId: reservation.slot.siteId,
    checkInCode: reservation.checkInCode,
    status: reservation.status,
    cost: money(reservation.costCents, reservation.currency),
    transactionId: reservation.transactionId,
    refundStatus: reservation.refundStatus,
    refundTransactionId: reservation.refundTransactionId,
    refundedAt: reservation.refundedAt?.toISOString() ?? null,
    cancelledAt: reservation.cancelledAt?.toISOString() ?? null,
    cancellationReason: reservation.cancellationReason,
    checkInDeadline: checkInDeadline(reservation.slot).toISOString(),
    createdAt: reservation.createdAt.toISOString(),
    slot: serializeSlot(reservation.slot),
    site: extras.site,
    user: extras.user
  };
}

async function newCheckInCode() {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = String(randomInt(100000, 1000000));
    if (!await prisma.reservation.findUnique({ where: { checkInCode: code } })) return code;
  }
  throw new HttpError(503, "DINING_CODE_UNAVAILABLE", "No se pudo generar el codigo de ingreso, intenta nuevamente");
}

export async function createReservation(user: AuthUser, slotId: string) {
  const slot = await prisma.diningSlot.findUnique({ where: { id: slotId } });

  if (!slot || !slot.active) {
    throw new HttpError(404, "DINING_SLOT_NOT_FOUND", "Turno no encontrado");
  }

  if (!isWithinBookingWindow(slot.date)) {
    throw new HttpError(422, "DINING_OUTSIDE_BOOKING_WINDOW", outsideWindowMessage);
  }

  // Si ya vencio la tolerancia de ingreso, la reserva quedaria cancelada apenas creada.
  if (Date.now() > checkInDeadline(slot).getTime()) {
    throw new HttpError(422, "DINING_CHECKIN_CLOSED", "El turno ya comenzo y se cerro el ingreso");
  }

  const site = await getActiveSite(slot.siteId);

  // El costo lo define Backoffice (la tarifa de esta sede o la global) y queda congelado en la reserva.
  const rate = await currentRate(slot.siteId);

  // Deja registrado el perfil (Backoffice) para mostrar nombre y mail en el control de asistencia.
  await getProfile(user);

  // 1) Reserva pendiente de pago: necesitamos su id para la externalReference.
  // W-51: el tope por persona y el cupo se chequean y se ocupan de a una reserva por turno.
  // Si no, dos pedidos simultaneos ven el mismo lugar libre y entran los dos (y se cobran).
  // La reserva PENDING_PAYMENT ya ocupa el lugar, asi que el cobro puede ir fuera del lock.
  const reservation = await withLock(`slot:${slot.id}`, async () => {
    const ownActive = await prisma.reservation.count({ where: { userId: user.id, slotId: slot.id, status: { in: SEAT_HOLDING_STATUSES } } });
    if (ownActive >= MAX_RESERVATIONS_PER_SLOT) {
      throw new HttpError(409, "DINING_RESERVATION_LIMIT", `No podes tener mas de ${MAX_RESERVATIONS_PER_SLOT} reservas activas en el mismo turno`);
    }

    if (await occupiedSeats(slot.id) >= slot.capacity) {
      throw new HttpError(422, "DINING_SLOT_FULL", "No hay cupo disponible");
    }

    return prisma.reservation.create({
      data: {
        userId: user.id,
        slotId: slot.id,
        checkInCode: await newCheckInCode(),
        costCents: rate.amountCents,
        currency: rate.currency,
        paymentIdempotencyKey: randomUUID()
      }
    });
  });

  // 2) Debito en CORE. Si falla, la reserva queda PAYMENT_FAILED y libera el lugar.
  let payment;
  try {
    payment = await integrations.wallet.debit({
      userId: user.id,
      amountCents: reservation.costCents,
      concept: WALLET_CONCEPTS.reservation,
      externalReference: `reservation/${reservation.id}`,
      idempotencyKey: reservation.paymentIdempotencyKey,
      description: `Reserva de comedor - ${site.name} ${toDateInput(slot.date)} ${slot.startTime}`,
      metadata: { reservationId: reservation.id, slotId: slot.id, siteId: slot.siteId }
    });
  } catch (error) {
    await prisma.reservation.update({
      where: { id: reservation.id },
      data: { status: "PAYMENT_FAILED", failureReason: error instanceof HttpError ? error.code : "UNKNOWN" }
    });
    throw error;
  }

  // 3) Confirmacion + evento en la misma transaccion (outbox).
  const confirmed = await prisma.$transaction(async (tx) => {
    const updated = await tx.reservation.update({
      where: { id: reservation.id },
      data: { status: "RESERVED", transactionId: payment.transactionId },
      include: { slot: true }
    });

    await enqueue(tx, DINING_EVENTS.reservationCreated, `reservation/${updated.id}`, {
      reservationId: updated.id,
      userId: updated.userId,
      siteId: slot.siteId,
      slotAt: slotInstant(slot.date, slot.startTime),
      amount: toAmount(updated.costCents),
      currency: updated.currency
    });

    return updated;
  });

  return {
    reservation: serializeReservation(confirmed, { site: { id: site.id, name: site.name } }),
    remainingBalance: payment.balanceAfter ? { amount: payment.balanceAfter, currency: confirmed.currency } : null
  };
}

export async function listUserReservations(userId: string, limit: number, offset: number) {
  const reservations = await prisma.reservation.findMany({
    where: { userId, status: { in: VISIBLE_STATUSES } },
    include: { slot: true },
    orderBy: { createdAt: "desc" },
    take: limit + 1,
    skip: offset
  });

  const sites = await siteNames(reservations.map((reservation) => reservation.slot.siteId));
  return reservations.map((reservation) => {
    const site = sites.get(reservation.slot.siteId);
    return serializeReservation(reservation, { site: site && { id: site.id, name: site.name } });
  });
}

// Para otros modulos: releer una reserva despues de recibir un evento dining.reservation.*.
export async function getReservation(reservationId: string) {
  const reservation = await prisma.reservation.findFirst({ where: { id: reservationId, status: { in: VISIBLE_STATUSES } }, include: { slot: true } });
  if (!reservation) throw new HttpError(404, "DINING_RESERVATION_NOT_FOUND", "Reserva inexistente");

  const site = (await siteNames([reservation.slot.siteId])).get(reservation.slot.siteId);
  return serializeReservation(reservation, { site: site && { id: site.id, name: site.name } });
}

export async function cancelReservation(userId: string, reservationId: string) {
  const reservation = await prisma.reservation.findUnique({ where: { id: reservationId } });

  if (!reservation || reservation.userId !== userId) {
    throw new HttpError(404, "DINING_RESERVATION_NOT_FOUND", "Reserva no encontrada");
  }

  if (reservation.status !== "RESERVED") {
    throw new HttpError(409, "DINING_RESERVATION_NOT_CANCELLABLE", "La reserva no puede cancelarse");
  }

  const cancelled = await prisma.$transaction(async (tx) => {
    const updated = await tx.reservation.update({
      where: { id: reservation.id },
      data: { status: "CANCELLED", cancellationReason: "USER", cancelledAt: new Date() },
      include: { slot: true }
    });

    // reason es opcional: con USER, CORE no le manda aviso al alumno (cancelo el mismo).
    await enqueue(tx, DINING_EVENTS.reservationCancelled, `reservation/${updated.id}`, {
      reservationId: updated.id,
      userId: updated.userId,
      slotAt: slotInstant(updated.slot.date, updated.slot.startTime),
      cancelledAt: updated.cancelledAt!.toISOString(),
      reason: "USER"
    });

    return updated;
  });

  return serializeReservation(cancelled);
}

export async function listReservationsByDay(siteId: string, date: string) {
  const reservations = await prisma.reservation.findMany({
    where: { status: { in: VISIBLE_STATUSES }, slot: { siteId, date: parseDate(date) } },
    include: { slot: true },
    orderBy: { createdAt: "desc" }
  });

  const profiles = await profilesById(reservations.map((reservation) => reservation.userId));
  return reservations.map((reservation) => {
    const profile = profiles.get(reservation.userId);
    return serializeReservation(reservation, {
      user: { id: reservation.userId, fullName: profile?.fullName ?? "Usuario UADEnet", email: profile?.email ?? "" }
    });
  });
}

// Reintegro del costo (reversa total en CORE). Si CORE no responde queda PENDING
// y el worker lo reintenta con la misma Idempotency-Key.
export async function processRefund(reservationId: string) {
  const reservation = await prisma.reservation.findUnique({ where: { id: reservationId } });

  if (!reservation || reservation.refundStatus !== "PENDING" || !reservation.transactionId || !reservation.refundIdempotencyKey) {
    return reservation;
  }

  let refund;
  try {
    refund = await integrations.wallet.reverse({
      transactionId: reservation.transactionId,
      reason: reservation.cancellationReason === "USER_DISABLED" ? "Reserva cancelada por baja del usuario" : "Usuario se presento a la reserva",
      idempotencyKey: reservation.refundIdempotencyKey
    });
  } catch (error) {
    // Rechazo definitivo de CORE (no es un corte de red): se deja de reintentar y queda visible.
    if (error instanceof HttpError && error.status === 502) {
      await prisma.reservation.update({ where: { id: reservation.id }, data: { refundStatus: "FAILED", failureReason: error.code } });
    }
    throw error;
  }

  return prisma.reservation.update({
    where: { id: reservation.id },
    data: { refundStatus: "DONE", refundTransactionId: refund.transactionId || null, refundedAt: new Date() }
  });
}

export async function retryPendingRefunds() {
  const pending = await prisma.reservation.findMany({ where: { refundStatus: "PENDING" }, take: 20 });

  for (const reservation of pending) {
    await processRefund(reservation.id).catch((error) => {
      log.error("Reintegro pendiente sin procesar", { reservationId: reservation.id, error: (error as Error).message });
    });
  }
}

// W-20: Backoffice dio de baja a la persona (backoffice.user.disabled.v1). Sus reservas activas
// se cancelan para liberar el cupo y, como no lo eligio ella, se le reintegra el costo: queda
// refundStatus PENDING y el worker hace la reversa en CORE (con reintentos).
// Corre en la misma transaccion del inbox. El evento va sin reason: con USER o NO_SHOW CORE
// interpretaria otra cosa, y reason es opcional en el catalogo.
export async function cancelReservationsOfDisabledUser(tx: Prisma.TransactionClient, userId: string) {
  const active = await tx.reservation.findMany({ where: { userId, status: "RESERVED" }, include: { slot: true } });
  const cancelledAt = new Date();

  for (const reservation of active) {
    const { count } = await tx.reservation.updateMany({
      where: { id: reservation.id, status: "RESERVED" },
      data: {
        status: "CANCELLED",
        cancellationReason: "USER_DISABLED",
        cancelledAt,
        ...(reservation.transactionId ? { refundStatus: "PENDING", refundIdempotencyKey: randomUUID() } : {})
      }
    });
    if (count === 0) continue;

    await enqueue(tx, DINING_EVENTS.reservationCancelled, `reservation/${reservation.id}`, {
      reservationId: reservation.id,
      userId: reservation.userId,
      slotAt: slotInstant(reservation.slot.date, reservation.slot.startTime),
      cancelledAt: cancelledAt.toISOString()
    }, cancelledAt);
  }

  if (active.length) log.info("Reservas canceladas por baja del usuario", { userId, count: active.length });
  return active.length;
}

// No se presento dentro de la tolerancia: se cancela, libera el cupo y NO se reintegra el costo.
// El updateMany con status RESERVED evita pisar una asistencia registrada al mismo tiempo.
async function expireReservation(reservation: ReservationWithSlot) {
  const cancelledAt = new Date();

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.reservation.updateMany({
      where: { id: reservation.id, status: "RESERVED" },
      data: { status: "CANCELLED", cancellationReason: "NO_SHOW", cancelledAt }
    });

    if (count === 0) return false;

    // Con reason NO_SHOW, CORE le avisa al alumno que se cancelo por ausencia y que no se reintegra.
    await enqueue(tx, DINING_EVENTS.reservationCancelled, `reservation/${reservation.id}`, {
      reservationId: reservation.id,
      userId: reservation.userId,
      slotAt: slotInstant(reservation.slot.date, reservation.slot.startTime),
      cancelledAt: cancelledAt.toISOString(),
      reason: "NO_SHOW"
    }, cancelledAt);

    log.info("Reserva cancelada por ausencia", { reservationId: reservation.id });
    return true;
  });
}

// Lo ejecuta el worker: cancela las reservas cuyo plazo de ingreso ya vencio.
export async function expireNoShows() {
  const candidates = await prisma.reservation.findMany({
    where: { status: "RESERVED", slot: { date: { lte: new Date() } } },
    include: { slot: true }
  });

  const now = Date.now();
  for (const reservation of candidates) {
    if (now > checkInDeadline(reservation.slot).getTime()) {
      await expireReservation(reservation);
    }
  }
}

export async function registerAttendance(reservationId: string, validatedByUserId: string) {
  const reservation = await prisma.reservation.findUnique({ where: { id: reservationId }, include: { slot: true } });

  if (!reservation) {
    throw new HttpError(404, "DINING_RESERVATION_NOT_FOUND", "Reserva no encontrada");
  }

  if (reservation.status !== "RESERVED") {
    throw new HttpError(409, "DINING_RESERVATION_NOT_ACTIVE", "La reserva no esta activa");
  }

  const deadline = checkInDeadline(reservation.slot);
  if (Date.now() > deadline.getTime()) {
    await expireReservation(reservation);
    throw new HttpError(422, "DINING_ATTENDANCE_EXPIRED", `Vencio la tolerancia de ${ATTENDANCE_GRACE_MINUTES} minutos para registrar la asistencia. La reserva se cancelo sin reintegro.`);
  }

  const attendance = await prisma.$transaction(async (tx) => {
    const created = await tx.attendance.create({ data: { reservationId: reservation.id, validatedByUserId } });

    await tx.reservation.update({
      where: { id: reservation.id },
      data: { status: "ATTENDED", refundStatus: "PENDING", refundIdempotencyKey: randomUUID() }
    });

    // siteId, refundAmount y currency son opcionales (agregados en v1): con la asistencia se
    // devuelve el total del cobro, y Analitica lo descuenta de la facturacion de la sede.
    await enqueue(tx, DINING_EVENTS.attendanceRecorded, `reservation/${reservation.id}`, {
      reservationId: reservation.id,
      userId: reservation.userId,
      attendedAt: created.checkedInAt.toISOString(),
      siteId: reservation.slot.siteId,
      refundAmount: toAmount(reservation.costCents),
      currency: reservation.currency
    }, created.checkedInAt);

    return created;
  });

  try {
    await processRefund(reservation.id);
  } catch (error) {
    log.error("El reintegro quedo pendiente", { reservationId: reservation.id, error: (error as Error).message });
  }

  const updated = await prisma.reservation.findUniqueOrThrow({ where: { id: reservation.id }, include: { slot: true } });

  return {
    attendance: { id: attendance.id, reservationId: attendance.reservationId, checkedInAt: attendance.checkedInAt.toISOString(), validatedByUserId },
    reservation: serializeReservation(updated),
    refund: { status: updated.refundStatus, ...money(updated.costCents, updated.currency), transactionId: updated.refundTransactionId }
  };
}

// Turnos de comedor de un usuario para el calendario academico de los portales.
export async function listCalendar(userId: string, from?: string, to?: string) {
  const reservations = await prisma.reservation.findMany({
    where: {
      userId,
      status: { in: ["RESERVED", "ATTENDED"] },
      slot: { date: { ...(from ? { gte: parseDate(from) } : {}), ...(to ? { lte: parseDate(to) } : {}) } }
    },
    include: { slot: true },
    orderBy: { slot: { date: "asc" } }
  });

  const sites = await siteNames(reservations.map((reservation) => reservation.slot.siteId));
  return reservations.map((reservation) => ({
    id: reservation.id,
    type: "DINING_RESERVATION",
    title: `Comedor - ${sites.get(reservation.slot.siteId)?.name ?? "Sede"}`,
    siteId: reservation.slot.siteId,
    startAt: slotInstant(reservation.slot.date, reservation.slot.startTime),
    endAt: slotInstant(reservation.slot.date, reservation.slot.endTime),
    status: reservation.status
  }));
}
