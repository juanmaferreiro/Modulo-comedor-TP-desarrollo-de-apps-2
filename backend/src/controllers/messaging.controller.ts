import { createHmac, timingSafeEqual } from "node:crypto";
import { webhookSecrets } from "../integrations/core/subscriptions";
import { eventEnvelopeSchema, parse, reportQuery, transactionsQuery } from "../schemas";
import * as billingService from "../services/billing.service";
import * as inboxService from "../services/inbox.service";
import * as outboxService from "../services/outbox.service";
import * as purchaseService from "../services/purchase.service";
import * as reservationService from "../services/reservation.service";
import { asyncHandler, HttpError, list, page, pageQuery } from "../utils/http";

// ---------------------------------------------------------------------------
// Webhook de CORE (contrato §10.4): alternativa a RabbitMQ para recibir eventos.
// ---------------------------------------------------------------------------

// GET callbackUrl?topic=...&challenge=... -> se devuelve el challenge para confirmar la suscripcion.
export const webhookChallenge = asyncHandler(async (req, res) => {
  res.type("text/plain").send(String(req.query.challenge ?? ""));
});

// CORE da un secreto por suscripcion. La firma se valida sobre el body crudo, antes de parsear:
// se busca el secreto que la genero y despues se exige que sea el del eventType del body.
function signingSecret(rawBody: Buffer, header: string | undefined, secrets: { eventType: string | null; secret: string }[]) {
  if (!header?.startsWith("sha256=")) return undefined;
  const received = Buffer.from(header.slice("sha256=".length).trim().toLowerCase());

  return secrets.find(({ secret }) => {
    const expected = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("hex"));
    // Comparacion en tiempo constante.
    return expected.length === received.length && timingSafeEqual(expected, received);
  });
}

// 401 / 400 no se reintentan en CORE; un error nuestro (5xx) si.
export const webhookReceive = asyncHandler(async (req, res) => {
  const match = signingSecret(req.rawBody ?? Buffer.alloc(0), req.header("X-UADEnet-Signature"), await webhookSecrets());
  if (!match) {
    throw new HttpError(401, "WEBHOOK_SIGNATURE_INVALID", "Firma del webhook invalida");
  }

  const event = parse(eventEnvelopeSchema, req.body);

  if (match.eventType && match.eventType !== event.eventType) {
    throw new HttpError(401, "WEBHOOK_SIGNATURE_INVALID", "La firma no corresponde a la suscripcion de este eventType");
  }

  const headerEventId = req.header("X-UADEnet-Event-Id");
  if (headerEventId && headerEventId !== event.eventId) {
    throw new HttpError(400, "VALIDATION_ERROR", "X-UADEnet-Event-Id no coincide con el eventId del body");
  }

  const result = await inboxService.handleEvent(event);
  // Cualquier 2xx confirma la entrega; una reentrega (DUPLICATE) tambien se confirma.
  res.json({ eventId: event.eventId, result });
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

// Relectura de una reserva despues de un evento dining.reservation.* o dining.attendance.*.
export const reservationById = asyncHandler(async (req, res) => {
  res.json({ reservation: await reservationService.getReservation(req.params.id) });
});

// Relectura de una compra despues de dining.purchase.completed.v1.
export const purchaseById = asyncHandler(async (req, res) => {
  res.json({ purchase: await purchaseService.getPurchase(req.params.id) });
});

// Analitica / finanzas: facturacion del comedor por sede.
export const billing = asyncHandler(async (req, res) => {
  res.json(await billingService.billingBySite(parse(reportQuery, req.query)));
});

// Analitica: facturacion total por dia.
export const billingDaily = asyncHandler(async (req, res) => {
  res.json(await billingService.billingByDay(parse(reportQuery, req.query)));
});

// Analitica: cada movimiento de dinero del comedor, para que hagan sus propias sumas.
export const billingTransactions = asyncHandler(async (req, res) => {
  const pagination = pageQuery(req);
  const filter = parse(transactionsQuery, req.query);
  res.json(page(await billingService.listTransactions(filter, pagination.limit, pagination.offset), pagination));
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
