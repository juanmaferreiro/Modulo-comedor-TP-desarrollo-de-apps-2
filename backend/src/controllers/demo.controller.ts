import { randomUUID } from "node:crypto";
import { config, WALLET_CONCEPTS } from "../config";
import { DEMO_RATE, DEMO_SITES, DEMO_USERS } from "../integrations/demo/data";
import * as mockCore from "../integrations/demo/mockCore";
import { eventEnvelopeSchema, loginSchema, parse, topUpSchema } from "../schemas";
import * as inboxService from "../services/inbox.service";
import { asyncHandler, HttpError, page, pageQuery } from "../utils/http";
import { toAmount } from "../utils/money";

// ---------------------------------------------------------------------------
// CORE simulado (solo modo demo). Mismas rutas y payloads que el contrato v1,
// asi el portal funciona igual contra la demo que contra el gateway real.
// ---------------------------------------------------------------------------

export const login = asyncHandler(async (req, res) => {
  const { email, password } = parse(loginSchema, req.body);
  res.json(await mockCore.login(email, password));
});

export const me = asyncHandler(async (req, res) => {
  res.json(mockCore.me(req.user!.id));
});

export const logout = asyncHandler(async (_req, res) => {
  res.status(204).end();
});

export const jwks = asyncHandler(async (_req, res) => {
  res.json(await mockCore.jwks());
});

export const serviceToken = asyncHandler(async (req, res) => {
  res.json(await mockCore.serviceToken(String(req.body?.clientId ?? ""), String(req.body?.clientSecret ?? "")));
});

// GET /api/v1/wallets/me, con la forma del CORE real (su OpenAPI):
// { walletId, userId, balance, currency, updatedAt } (balance como string decimal).
export const walletMe = asyncHandler(async (req, res) => {
  const userId = req.user!.id;
  res.json({ walletId: userId, userId, balance: toAmount(await mockCore.balanceCents(userId)), currency: "ARS", updatedAt: new Date().toISOString() });
});

export const walletTransactions = asyncHandler(async (req, res) => {
  const pagination = pageQuery(req);
  const rows = await mockCore.listTransactions(req.user!.id, pagination.limit, pagination.offset);
  res.json(page(rows.map((tx) => mockCore.serializeTransaction(tx)), pagination));
});

// POST /api/v1/wallets/me/top-ups con paymentMethodToken mock-approved | mock-rejected.
export const topUp = asyncHandler(async (req, res) => {
  const idempotencyKey = req.header("Idempotency-Key");
  if (!idempotencyKey) throw new HttpError(400, "IDEMPOTENCY_KEY_REQUIRED", "Falta el header Idempotency-Key");

  const body = parse(topUpSchema, req.body);
  if (body.paymentMethodToken !== "mock-approved") {
    throw new HttpError(422, "WALLET_TOPUP_REJECTED", "El medio de pago rechazo la carga");
  }

  const tx = await mockCore.postMovement({
    userId: req.user!.id,
    type: "CREDIT",
    amountCents: body.amount,
    concept: "TOP_UP",
    sourceModule: "core",
    description: "Carga de saldo",
    idempotencyKey
  });
  res.status(201).json(tx);
});

// ---------------------------------------------------------------------------
// Herramientas de la demo para la presentacion
// ---------------------------------------------------------------------------

// Lo que la demo "recibe" de los otros modulos, para mostrarlo en el login.
export const info = asyncHandler(async (_req, res) => {
  res.json({
    mode: config.mode,
    password: config.demo.password,
    users: DEMO_USERS.map((user) => ({ id: user.id, email: user.email, fullName: `${user.firstName} ${user.lastName}`, roles: user.roles })),
    sites: DEMO_SITES,
    rate: DEMO_RATE,
    walletConcepts: WALLET_CONCEPTS
  });
});

// Simula que Backoffice publica un evento (por ejemplo un cambio de tarifa) y lo
// procesa por el mismo inbox que en el sistema integrado. Reenviar el mismo eventId muestra la deduplicacion.
export const injectBackofficeEvent = asyncHandler(async (req, res) => {
  const envelope = parse(eventEnvelopeSchema, {
    specVersion: "1.0",
    eventId: randomUUID(),
    source: "backoffice",
    occurredAt: new Date().toISOString(),
    causationId: null,
    ...req.body
  });

  if (!inboxService.CONSUMED_EVENTS.includes(envelope.eventType as (typeof inboxService.CONSUMED_EVENTS)[number])) {
    throw new HttpError(400, "VALIDATION_ERROR", `eventType no consumido por el Comedor. Usar: ${inboxService.CONSUMED_EVENTS.join(", ")}`);
  }

  res.status(202).json({ eventId: envelope.eventId, result: await inboxService.handleEvent(envelope) });
});
