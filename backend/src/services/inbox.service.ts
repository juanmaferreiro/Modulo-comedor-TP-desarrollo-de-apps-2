import { Prisma } from "@prisma/client";
import { DINING_RATE_TYPE } from "../config";
import { prisma } from "../lib/prisma";
import { EventEnvelopeInput } from "../schemas";
import { log } from "../utils/context";
import { saveRate } from "./rate.service";

// Eventos de otros modulos que consume el Comedor (catalogo CORE §11).
export const CONSUMED_EVENTS = [
  "backoffice.rate.changed.v1",
  "backoffice.location.upserted.v1",
  "backoffice.user.upserted.v1",
  "backoffice.user.disabled.v1"
] as const;

export type InboxResult = "PROCESSED" | "IGNORED" | "DUPLICATE";

type Tx = Prisma.TransactionClient;

function isDiningLocation(data: Record<string, unknown>) {
  return /DINING|CAFETERIA/i.test(String(data.type ?? "")) || /comedor|buffet|cafeter/i.test(String(data.name ?? ""));
}

async function applyEffect(tx: Tx, event: EventEnvelopeInput): Promise<"PROCESSED" | "IGNORED"> {
  const data = event.data as Record<string, any>;

  switch (event.eventType) {
    case "backoffice.rate.changed.v1":
      if (data.rateType !== DINING_RATE_TYPE) return "IGNORED";
      await saveRate(String(data.amount), String(data.currency ?? "ARS"), String(data.effectiveFrom ?? event.occurredAt), tx);
      return "PROCESSED";

    case "backoffice.location.upserted.v1": {
      // Nos interesan solo las ubicaciones que son comedores; la sede queda habilitada para el Comedor.
      if (!isDiningLocation(data)) return "IGNORED";
      const site = { diningLocationId: String(data.locationId), capacity: data.capacity ?? null, status: String(data.status ?? "ACTIVE") };
      await tx.siteProjection.upsert({
        where: { id: String(data.siteId) },
        create: { id: String(data.siteId), name: String(data.siteName ?? data.name), address: String(data.address ?? ""), ...site },
        update: site
      });
      return "PROCESSED";
    }

    case "backoffice.user.upserted.v1": {
      const profile = { email: String(data.email), roles: Array.isArray(data.roles) ? data.roles.join(",") : "", status: String(data.status ?? "ACTIVE") };
      await tx.userProfileProjection.upsert({ where: { id: String(data.userId) }, create: { id: String(data.userId), ...profile }, update: profile });
      return "PROCESSED";
    }

    case "backoffice.user.disabled.v1":
      await tx.userProfileProjection.updateMany({ where: { id: String(data.userId) }, data: { status: "DISABLED" } });
      return "PROCESSED";

    default:
      return "IGNORED";
  }
}

// Algoritmo del contrato §10.3: el eventId se inserta en el inbox y el efecto se aplica
// en la misma transaccion. Si el eventId ya estaba es una reentrega: no se repite el efecto.
export async function handleEvent(event: EventEnvelopeInput): Promise<InboxResult> {
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.inboxMessage.create({ data: { eventId: event.eventId, eventType: event.eventType } });
      const result = await applyEffect(tx, event);
      await tx.inboxMessage.update({ where: { eventId: event.eventId }, data: { result } });
      log.info("Evento consumido", { eventId: event.eventId, eventType: event.eventType, result });
      return result;
    });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") return "DUPLICATE";
    throw error;
  }
}

export async function listInbox(limit: number, offset: number) {
  const messages = await prisma.inboxMessage.findMany({ orderBy: { processedAt: "desc" }, take: limit + 1, skip: offset });
  return messages.map((message) => ({ ...message, processedAt: message.processedAt.toISOString() }));
}
