import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { config } from "../config";
import { integrations } from "../integrations";
import { EventEnvelope } from "../integrations/types";
import { prisma } from "../lib/prisma";
import { correlationId, log } from "../utils/context";

const MAX_ATTEMPTS = 10;

// Eventos que publica el Comedor (catalogo CORE §11).
export const DINING_EVENTS = {
  reservationCreated: "dining.reservation.created.v1",
  reservationCancelled: "dining.reservation.cancelled.v1",
  attendanceRecorded: "dining.attendance.recorded.v1",
  // Nuevo, para la facturacion por sede de Analitica (pedido de alta en el catalogo de CORE).
  purchaseCompleted: "dining.purchase.completed.v1"
} as const;

// Se guarda en la MISMA transaccion que el hecho de negocio (patron outbox):
// si la reserva se confirma, el evento no se pierde aunque CORE este caido.
export async function enqueue(tx: Prisma.TransactionClient, eventType: string, subject: string, data: Record<string, unknown>, occurredAt = new Date()) {
  const envelope: EventEnvelope = {
    specVersion: "1.0",
    eventId: randomUUID(),
    eventType,
    source: config.sourceModule,
    occurredAt: occurredAt.toISOString(),
    subject,
    correlationId: correlationId(),
    causationId: null,
    actor: { type: "service", id: config.serviceName },
    data
  };

  await tx.outboxEvent.create({ data: { eventId: envelope.eventId, eventType, envelope: JSON.stringify(envelope) } });
  return envelope;
}

// Lo ejecuta el worker periodicamente.
export async function dispatchPending() {
  const pending = await prisma.outboxEvent.findMany({ where: { status: "PENDING" }, orderBy: { createdAt: "asc" }, take: 20 });

  for (const event of pending) {
    const envelope = JSON.parse(event.envelope) as EventEnvelope;
    let result;

    try {
      result = await integrations.events.publish(envelope);
    } catch (error) {
      result = { status: "RETRY" as const, error: (error as Error).message };
    }

    const attempts = event.attempts + 1;

    if (result.status === "ACCEPTED") {
      await prisma.outboxEvent.update({ where: { eventId: event.eventId }, data: { status: "ACCEPTED", attempts, publishedAt: new Date(), lastError: null } });
      continue;
    }

    // Error permanente o demasiados reintentos: queda visible como FAILED para revisarlo.
    const failed = result.status === "FAILED" || attempts >= MAX_ATTEMPTS;
    await prisma.outboxEvent.update({ where: { eventId: event.eventId }, data: { status: failed ? "FAILED" : "PENDING", attempts, lastError: result.error } });
    log.error("No se pudo publicar el evento", { eventId: event.eventId, eventType: event.eventType, attempts, error: result.error });
  }
}

export async function listOutbox(status: string | undefined, limit: number, offset: number) {
  const events = await prisma.outboxEvent.findMany({
    where: status ? { status } : {},
    orderBy: { createdAt: "desc" },
    take: limit + 1,
    skip: offset
  });

  return events.map((event) => ({
    eventId: event.eventId,
    eventType: event.eventType,
    status: event.status,
    attempts: event.attempts,
    lastError: event.lastError,
    createdAt: event.createdAt.toISOString(),
    publishedAt: event.publishedAt?.toISOString() ?? null,
    envelope: JSON.parse(event.envelope)
  }));
}
