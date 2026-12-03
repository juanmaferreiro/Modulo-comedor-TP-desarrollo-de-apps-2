import { config, CURRENCY } from "../../config";
import { log } from "../../utils/context";
import { HttpError } from "../../utils/http";
import { toAmount } from "../../utils/money";
import { WalletGateway } from "../types";
import { CoreUnavailableError, coreRequest, problemCode } from "./coreHttp";

// Un cobro que ya no esta vigente: CORE lo revirtio (la plata se devolvio) o lo rechazo.
// by-reference devuelve siempre el debito original, con status REVERSED si se revirtio (I-31).
const NOT_CHARGED_STATUSES = new Set(["REVERSED", "REJECTED"]);
// Tipos de movimiento que no son un cobro. Se compara solo contra estos porque en un 409
// (problem+json) `type` es la URL del error y `status` el codigo HTTP.
const NOT_A_CHARGE_TYPES = new Set(["CREDIT", "REVERSAL"]);

function isActiveCharge(body: any) {
  if (!body?.transactionId) return false;
  if (NOT_A_CHARGE_TYPES.has(String(body.type))) return false;
  return !NOT_CHARGED_STATUSES.has(String(body.status ?? "POSTED"));
}

// Despues de un timeout no se reintenta a ciegas: se consulta si el cobro existe (contrato §7.6).
// Solo se adopta un debito vigente: uno REVERSED ya fue reembolsado y no cuenta como pago.
async function findByReference(externalReference: string) {
  try {
    const response = await coreRequest("GET", "/internal/v1/wallet-transactions/by-reference", {
      query: { sourceModule: config.sourceModule, externalReference }
    });
    if (!response.ok) return null;

    if (!isActiveCharge(response.body)) {
      log.error("by-reference devolvio un cobro no vigente: no se adopta", { externalReference, status: response.body?.status, type: response.body?.type });
      return null;
    }

    return { transactionId: String(response.body.transactionId), balanceAfter: response.body.balanceAfter };
  } catch {
    return null;
  }
}

export const coreWallet: WalletGateway = {
  async debit(request) {
    let response;

    try {
      response = await coreRequest("POST", `/internal/v1/wallets/${request.userId}/debits`, {
        headers: { "Idempotency-Key": request.idempotencyKey },
        body: {
          amount: toAmount(request.amountCents),
          currency: CURRENCY,
          concept: request.concept,
          sourceModule: config.sourceModule,
          externalReference: request.externalReference,
          description: request.description,
          metadata: request.metadata ?? {}
        }
      });
    } catch (error) {
      if (!(error instanceof CoreUnavailableError)) throw error;

      const existing = await findByReference(request.externalReference);
      if (existing) return existing;
      throw new HttpError(503, "WALLET_UNAVAILABLE", "No se pudo contactar a la billetera institucional. Intenta nuevamente.");
    }

    if (response.ok) {
      return { transactionId: String(response.body.transactionId), balanceAfter: response.body.balanceAfter };
    }

    const code = problemCode(response);

    // El hecho ya estaba cobrado: se adopta la transaccion existente, si sigue vigente.
    if (code === "DUPLICATE_REFERENCE" && isActiveCharge(response.body)) {
      return { transactionId: String(response.body.transactionId) };
    }

    if (code === "WALLET_INSUFFICIENT_FUNDS") {
      throw new HttpError(422, "WALLET_INSUFFICIENT_FUNDS", "Saldo insuficiente");
    }

    if (code === "WALLET_NOT_FOUND") {
      throw new HttpError(422, "WALLET_NOT_FOUND", "El usuario no tiene billetera institucional habilitada");
    }

    log.error("CORE rechazo el debito", { status: response.status, code });
    throw new HttpError(502, "WALLET_ERROR", "La billetera institucional rechazo la operacion");
  },

  async reverse(request) {
    let response;

    try {
      response = await coreRequest("POST", `/internal/v1/wallet-transactions/${request.transactionId}/reversals`, {
        headers: { "Idempotency-Key": request.idempotencyKey },
        // Sin amount: CORE restituye el total exacto (lo que pide el enunciado).
        body: { reason: request.reason }
      });
    } catch (error) {
      if (error instanceof CoreUnavailableError) {
        throw new HttpError(503, "WALLET_UNAVAILABLE", "No se pudo contactar a la billetera institucional");
      }
      throw error;
    }

    if (response.ok) {
      return { transactionId: String(response.body.transactionId), balanceAfter: response.body.balanceAfter };
    }

    // Un segundo check-in devuelve ALREADY_REVERSED: es exito.
    if (problemCode(response) === "ALREADY_REVERSED") {
      return { transactionId: String(response.body.transactionId ?? "") };
    }

    log.error("CORE rechazo la reversa", { status: response.status, code: problemCode(response) });
    throw new HttpError(502, "WALLET_ERROR", "La billetera institucional rechazo el reintegro");
  }
};
