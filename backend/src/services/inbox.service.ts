import { Prisma } from "@prisma/client";
import { DINING_LOCATION_TYPE, DINING_RATE_TYPE } from "../config";
import { prisma } from "../lib/prisma";
import { EventEnvelopeInput } from "../schemas";
import { log } from "../utils/context";
import { refreshProfile } from "./profile.service";
import { cancelReservationsOfDisabledUser } from "./reservation.service";
import { refreshRate, saveRate } from "./rate.service";
import { refreshSites } from "./site.service";

// Eventos de otros modulos que consume el Comedor (catalogo CORE §11).
// Acuerdo entre grupos: el evento avisa y el dato se vuelve a leer por REST de su duenio.
// Con lo que trae el evento se actualiza la proyeccion al instante y despues se relee.
export const CONSUMED_EVENTS = [
  "backoffice.rate.changed.v1",
  "backoffice.location.upserted.v1",
  "backoffice.user.upserted.v1",
  "backoffice.user.disabled.v1"
] as const;

export type InboxResult = "PROCESSED" | "IGNORED" | "DUPLICATE";

type Tx = Prisma.TransactionClient;

async function applyEffect(tx: Tx, event: EventEnvelopeInput): Promise<"PROCESSED" | "IGNORED"> {
  const data = event.data as Record<string, any>;

  switch (event.eventType) {
    case "backoffice.rate.changed.v1":
      // data: {rateType, amount, currency, effectiveFrom} y siteId opcional (ambito POR_SEDE).
      // Con siteId es la tarifa de esa sede: no pisa la global ni la de otras sedes.
      if (data.rateType !== DINING_RATE_TYPE) return "IGNORED";
      await saveRate({
        siteId: data.siteId ? String(data.siteId) : null,
        amount: String(data.amount),
        currency: String(data.currency ?? "ARS"),
        effectiveFrom: String(data.effectiveFrom ?? event.occurredAt)
      }, tx);
      return "PROCESSED";

    case "backoffice.location.upserted.v1":
      // data: {locationId, siteId, name, capacity, status} y `type` opcional (Backoffice lo suma
      // cuando CORE lo acepte en el catalogo). Sin type no se sabe si es un comedor: se actualiza el
      // comedor ya conocido. El nombre de la sede no viene: las sedes se releen por REST.
      // El status es del espacio (el comedor), no de la sede: va a diningStatus, y un comedor que no
      // esta ACTIVE (ej. MAINTENANCE) no se puede reservar (I-28).
      // Un comedor que no esta ACTIVE (Backoffice publica MAINTENANCE como INACTIVE) solo cambia
      // el estado: su capacidad no se toma (W-17).
      if (data.type !== undefined && data.type !== DINING_LOCATION_TYPE) return "IGNORED";

      const active = !data.status || data.status === "ACTIVE";
      await tx.siteProjection.updateMany({
        where: data.type === DINING_LOCATION_TYPE ? { id: String(data.siteId) } : { diningLocationId: String(data.locationId) },
        data: {
          diningLocationId: String(data.locationId),
          ...(active ? { capacity: data.capacity ?? null } : {}),
          ...(data.status ? { diningStatus: String(data.status) } : {})
        }
      });
      return "PROCESSED";

    case "backoffice.user.upserted.v1": {
      // data: {userId, email, status, roles[], careerIds[]}. Nombre, legajo y carrera se releen por REST.
      const profile = { email: String(data.email), roles: Array.isArray(data.roles) ? data.roles.join(",") : "", status: String(data.status ?? "ACTIVE") };
      await tx.userProfileProjection.upsert({ where: { id: String(data.userId) }, create: { id: String(data.userId), ...profile }, update: profile });
      return "PROCESSED";
    }

    case "backoffice.user.disabled.v1":
      await tx.userProfileProjection.updateMany({ where: { id: String(data.userId) }, data: { status: "DISABLED" } });
      // W-20: sus reservas activas se cancelan (libera el cupo) y se reintegran.
      await cancelReservationsOfDisabledUser(tx, String(data.userId));
      return "PROCESSED";

    default:
      return "IGNORED";
  }
}

// Relectura por REST despues de confirmar el evento. Si Backoffice no responde queda lo que
// trajo el evento y la sincronizacion periodica lo corrige; no se rechaza la entrega.
async function rereadFromOwner(event: EventEnvelopeInput) {
  const data = event.data as Record<string, any>;

  try {
    switch (event.eventType) {
      case "backoffice.rate.changed.v1": return await refreshRate();
      case "backoffice.location.upserted.v1": return await refreshSites();
      case "backoffice.user.upserted.v1": return await refreshProfile(String(data.userId));
    }
  } catch (error) {
    log.error("No se pudo releer el dato de Backoffice", { eventId: event.eventId, error: (error as Error).message });
  }
}

// Algoritmo del contrato §10.3: el eventId se inserta en el inbox y el efecto se aplica
// en la misma transaccion. Si el eventId ya estaba es una reentrega: no se repite el efecto.
export async function handleEvent(event: EventEnvelopeInput): Promise<InboxResult> {
  let result: InboxResult;

  try {
    result = await prisma.$transaction(async (tx) => {
      await tx.inboxMessage.create({ data: { eventId: event.eventId, eventType: event.eventType } });
      const effect = await applyEffect(tx, event);
      await tx.inboxMessage.update({ where: { eventId: event.eventId }, data: { result: effect } });
      log.info("Evento consumido", { eventId: event.eventId, eventType: event.eventType, result: effect });
      return effect;
    });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") return "DUPLICATE";
    throw error;
  }

  // Un cambio de tarifa siempre se relee por REST, aunque no se haya reconocido su rateType:
  // si Backoffice lo publica con otro nombre, igual se toma el precio nuevo al instante.
  if (result === "IGNORED" && event.eventType === "backoffice.rate.changed.v1") {
    log.info("Cambio de tarifa con otro rateType: se relee la tarifa", { eventId: event.eventId, rateType: (event.data as Record<string, unknown>).rateType });
  }
  if (result === "PROCESSED" || event.eventType === "backoffice.rate.changed.v1") await rereadFromOwner(event);
  return result;
}

export async function listInbox(limit: number, offset: number) {
  const messages = await prisma.inboxMessage.findMany({ orderBy: { processedAt: "desc" }, take: limit + 1, skip: offset });
  return messages.map((message) => ({ ...message, processedAt: message.processedAt.toISOString() }));
}
