import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../config";
import { eventEnvelopeSchema, parse } from "../schemas";
import * as dashboardService from "../services/dashboard.service";
import * as inboxService from "../services/inbox.service";
import * as outboxService from "../services/outbox.service";
import * as reservationService from "../services/reservation.service";
import { asyncHandler, HttpError, list, page, pageQuery } from "../utils/http";

// ---------------------------------------------------------------------------
// Webhook de CORE (contrato §10.4): alternativa a RabbitMQ para recibir eventos.
// ---------------------------------------------------------------------------

// GET callbackUrl?topic=...&challenge=... -> se devuelve el challenge para confirmar la suscripcion.
export const webhookChallenge = asyncHandler(async (req, res) => {
  res.type("text/plain").send(String(req.query.challenge ?? ""));
});

function validSignature(rawBody: Buffer, header: string | undefined) {
  if (!config.events.webhookSecret || !header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", config.events.webhookSecret).update(rawBody).digest("hex");
  const received = header.slice("sha256=".length);
  // Comparacion en tiempo constante.
  return expected.length === received.length && timingSafeEqual(Buffer.from(expected), Buffer.from(received));
}

export const webhookReceive = asyncHandler(async (req, res) => {
  if (!validSignature(req.rawBody ?? Buffer.alloc(0), req.header("X-UADEnet-Signature"))) {
    throw new HttpError(401, "WEBHOOK_SIGNATURE_INVALID", "Firma del webhook invalida");
  }

  const result = await inboxService.handleEvent(parse(eventEnvelopeSchema, req.body));
  // Cualquier 2xx confirma la entrega; una reentrega (DUPLICATE) tambien se confirma.
  res.json({ eventId: req.body.eventId, result });
});

// ---------------------------------------------------------------------------
// Endpoints internos para otros modulos (token de servicio)
// ---------------------------------------------------------------------------

// Portales: turnos de comedor de un usuario para su calendario academico.
export const userCalendar = asyncHandler(async (req, res) => {
  const userId = String(req.query.userId ?? "");
  if (!userId) throw new HttpError(400, "VALIDATION_ERROR", "userId es obligatorio");
  const from = typeof req.query.from === "string" ? req.query.from : undefined;
  const to = typeof req.query.to === "string" ? req.query.to : undefined;
  res.json(list(await reservationService.listCalendar(userId, from, to)));
});

// Analitica / finanzas: facturacion del comedor por sede.
export const billing = asyncHandler(async (req, res) => {
  const from = String(req.query.from ?? "");
  const to = String(req.query.to ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    throw new HttpError(400, "VALIDATION_ERROR", "from y to son obligatorios (YYYY-MM-DD)");
  }
  res.json(await dashboardService.billingBySite(from, to));
});

// ---------------------------------------------------------------------------
// Trazabilidad para el admin del comedor: que se publico y que se consumio.
// ---------------------------------------------------------------------------

export const listOutbox = asyncHandler(async (req, res) => {
  const pagination = pageQuery(req);
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  res.json(page(await outboxService.listOutbox(status, pagination.limit, pagination.offset), pagination));
});

export const listInbox = asyncHandler(async (req, res) => {
  const pagination = pageQuery(req);
  res.json(page(await inboxService.listInbox(pagination.limit, pagination.offset), pagination));
});
