import { randomUUID } from "node:crypto";
import { createLocalJWKSet, exportJWK, generateKeyPair, JWK, KeyLike, SignJWT } from "jose";
import { config, CURRENCY } from "../../config";
import { prisma } from "../../lib/prisma";
import { HttpError } from "../../utils/http";
import { toAmount } from "../../utils/money";
import { DEMO_USERS } from "./data";

// CORE simulado en proceso para el modo DEMO. Respeta las mismas firmas del contrato
// (tokens RS256 con JWKS, wallet con idempotencia y externalReference) para que el
// codigo del Comedor sea identico en ambos modos.

const KEY_ID = "demo-core-key";
const SERVICE_PERMISSIONS = ["events:publish", "wallet:debit:any", "webhooks:manage"];

// Catalogo de eventos de CORE (CORE_INTEGRACION §11): campos obligatorios de `data`.
// Solo los que publica o consume el Comedor.
export const EVENT_CATALOG: Record<string, { source: string; fields: string[] }> = {
  "dining.reservation.created.v1": { source: "dining", fields: ["reservationId", "userId", "siteId", "slotAt", "amount", "currency"] },
  "dining.reservation.cancelled.v1": { source: "dining", fields: ["reservationId", "userId", "slotAt", "cancelledAt"] },
  "dining.attendance.recorded.v1": { source: "dining", fields: ["reservationId", "userId", "attendedAt"] },
  // Pedido de alta en el catalogo (todavia no esta en CORE_INTEGRACION §11).
  "dining.purchase.completed.v1": { source: "dining", fields: ["purchaseId", "userId", "siteId", "total", "currency", "completedAt"] },
  "backoffice.user.upserted.v1": { source: "backoffice", fields: ["userId", "email", "status", "roles"] },
  "backoffice.user.disabled.v1": { source: "backoffice", fields: ["userId"] },
  "backoffice.rate.changed.v1": { source: "backoffice", fields: ["rateType", "amount", "currency", "effectiveFrom"] },
  "backoffice.location.upserted.v1": { source: "backoffice", fields: ["locationId", "siteId", "name", "capacity", "status"] }
};

// Lo mismo que valida POST /internal/v1/events: 400 EVENT_SCHEMA_INVALID o 403 EVENT_SOURCE_MISMATCH.
export function validateEvent(envelope: { eventType: string; source: string; data: Record<string, unknown> }) {
  const entry = EVENT_CATALOG[envelope.eventType];
  if (!entry) return `400 EVENT_SCHEMA_INVALID: ${envelope.eventType} no esta en el catalogo`;
  if (entry.source !== envelope.source) return "403 EVENT_SOURCE_MISMATCH";
  const missing = entry.fields.filter((field) => envelope.data[field] === undefined || envelope.data[field] === null);
  return missing.length ? `400 EVENT_SCHEMA_INVALID: faltan ${missing.join(", ")}` : null;
}
const TOKEN_TTL_SECONDS = 8 * 60 * 60;

let keys: { privateKey: KeyLike; jwk: JWK } | null = null;

async function signingKeys() {
  if (!keys) {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    keys = { privateKey, jwk: { ...(await exportJWK(publicKey)), kid: KEY_ID, alg: "RS256", use: "sig" } };
  }
  return keys;
}

export async function jwks() {
  return { keys: [(await signingKeys()).jwk] };
}

export async function localKeySet() {
  return createLocalJWKSet(await jwks());
}

async function sign(claims: Record<string, unknown>, subject: string) {
  const { privateKey } = await signingKeys();
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: KEY_ID })
    .setIssuer(config.core.jwtIssuer)
    .setAudience(config.core.jwtAudience)
    .setSubject(subject)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(`${TOKEN_TTL_SECONDS}s`)
    .sign(privateKey);
}

export function findDemoUser(userId: string) {
  return DEMO_USERS.find((user) => user.id === userId) ?? null;
}

function authUser(user: (typeof DEMO_USERS)[number]) {
  return { id: user.id, email: user.email, roles: [...user.roles], permissions: [...user.permissions], status: user.status };
}

// POST /api/v1/auth/login (contrato §3)
export async function login(email: string, password: string) {
  const user = DEMO_USERS.find((candidate) => candidate.email === email.toLowerCase());

  if (!user || password !== config.demo.password) {
    throw new HttpError(401, "AUTH_INVALID_CREDENTIALS", "Credenciales invalidas");
  }

  if (user.status !== "ACTIVE") {
    throw new HttpError(403, "AUTH_IDENTITY_SUSPENDED", "La cuenta esta suspendida");
  }

  const accessToken = await sign({ email: user.email, roles: user.roles, permissions: user.permissions, sid: randomUUID() }, user.id);
  return { accessToken, expiresIn: TOKEN_TTL_SECONDS, user: authUser(user) };
}

export function me(userId: string) {
  const user = findDemoUser(userId);
  if (!user) throw new HttpError(404, "IDENTITY_NOT_FOUND", "Usuario inexistente");
  return authUser(user);
}

// POST /internal/v1/service-auth/token: en la demo cualquier "<modulo>-service" con el secreto demo.
export async function serviceToken(clientId: string, clientSecret: string) {
  if (!clientId.endsWith("-service") || clientSecret !== "demo-secret") {
    throw new HttpError(401, "AUTH_INVALID_CREDENTIALS", "Credenciales de servicio invalidas");
  }
  const service = clientId.replace(/-service$/, "");
  // Mismos claims que el token de servicio del CORE real (verificado el 04/11 con dining-service).
  const accessToken = await sign({ service, clientId, permissions: [...SERVICE_PERMISSIONS], roles: [] }, `service:${service}`);
  return { accessToken, expiresIn: TOKEN_TTL_SECONDS, tokenType: "Bearer" };
}

// ---------------------------------------------------------------------------
// Wallet simulada (contrato §7). El saldo se calcula desde los movimientos.
// ---------------------------------------------------------------------------

type MockTx = Awaited<ReturnType<typeof prisma.mockWalletTransaction.findFirstOrThrow>>;

function effect(tx: MockTx, all: MockTx[]) {
  if (tx.type === "CREDIT") return tx.amountCents;
  if (tx.type === "DEBIT") return -tx.amountCents;
  const original = all.find((candidate) => candidate.id === tx.originalTransactionId);
  return original?.type === "CREDIT" ? -tx.amountCents : tx.amountCents;
}

export async function balanceCents(userId: string) {
  const transactions = await prisma.mockWalletTransaction.findMany({ where: { userId } });
  return transactions.reduce((sum, tx) => sum + effect(tx, transactions), 0);
}

export function serializeTransaction(tx: MockTx, balanceAfterCents?: number) {
  return {
    transactionId: tx.id,
    originalTransactionId: tx.originalTransactionId ?? undefined,
    status: tx.status,
    type: tx.type,
    concept: tx.concept,
    amount: toAmount(tx.amountCents),
    currency: tx.currency,
    sourceModule: tx.sourceModule,
    externalReference: tx.externalReference ?? undefined,
    description: tx.description,
    balanceAfter: balanceAfterCents === undefined ? undefined : toAmount(balanceAfterCents),
    createdAt: tx.createdAt.toISOString()
  };
}

type MovementInput = {
  userId: string;
  type: "DEBIT" | "CREDIT";
  amountCents: number;
  concept: string;
  sourceModule: string;
  externalReference?: string;
  description?: string;
  idempotencyKey?: string;
};

export async function postMovement(input: MovementInput) {
  if (!findDemoUser(input.userId)) {
    throw new HttpError(404, "WALLET_NOT_FOUND", "El usuario no tiene billetera");
  }

  if (input.amountCents <= 0) {
    throw new HttpError(400, "VALIDATION_ERROR", "El monto debe ser mayor a 0");
  }

  if (input.idempotencyKey) {
    const replay = await prisma.mockWalletTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (replay) return serializeTransaction(replay, await balanceCents(input.userId));
  }

  if (input.externalReference) {
    const duplicate = await prisma.mockWalletTransaction.findFirst({
      where: { sourceModule: input.sourceModule, externalReference: input.externalReference, type: input.type }
    });
    if (duplicate) {
      throw new HttpError(409, "DUPLICATE_REFERENCE", "Ese hecho ya fue cobrado", { transactionId: duplicate.id });
    }
  }

  // El saldo nunca puede quedar negativo.
  const balance = await balanceCents(input.userId);
  if (input.type === "DEBIT" && balance < input.amountCents) {
    throw new HttpError(422, "WALLET_INSUFFICIENT_FUNDS", "La cuenta no posee saldo suficiente para la operacion.");
  }

  const tx = await prisma.mockWalletTransaction.create({
    data: {
      userId: input.userId,
      type: input.type,
      concept: input.concept,
      amountCents: input.amountCents,
      currency: CURRENCY,
      sourceModule: input.sourceModule,
      externalReference: input.externalReference,
      description: input.description ?? "",
      idempotencyKey: input.idempotencyKey
    }
  });

  return serializeTransaction(tx, balance + (input.type === "DEBIT" ? -input.amountCents : input.amountCents));
}

export async function reverse(transactionId: string, reason: string, idempotencyKey: string) {
  const replay = await prisma.mockWalletTransaction.findUnique({ where: { idempotencyKey } });
  if (replay) return serializeTransaction(replay);

  const original = await prisma.mockWalletTransaction.findUnique({ where: { id: transactionId } });

  if (!original || original.status !== "POSTED" || original.type === "REVERSAL") {
    throw new HttpError(404, "WALLET_TRANSACTION_NOT_FOUND", "Transaccion inexistente");
  }

  if (original.reversedById) {
    throw new HttpError(409, "ALREADY_REVERSED", "La transaccion ya fue revertida", { transactionId: original.reversedById });
  }

  const reversal = await prisma.$transaction(async (tx) => {
    const created = await tx.mockWalletTransaction.create({
      data: {
        userId: original.userId,
        type: "REVERSAL",
        concept: "REFUND",
        amountCents: original.amountCents,
        currency: original.currency,
        sourceModule: original.sourceModule,
        description: reason,
        originalTransactionId: original.id,
        idempotencyKey
      }
    });
    await tx.mockWalletTransaction.update({ where: { id: original.id }, data: { reversedById: created.id } });
    return created;
  });

  return serializeTransaction(reversal, await balanceCents(original.userId));
}

export async function listTransactions(userId: string, limit: number, offset: number) {
  return prisma.mockWalletTransaction.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: limit + 1,
    skip: offset
  });
}
