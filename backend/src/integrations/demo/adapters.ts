import { config } from "../../config";
import { log } from "../../utils/context";
import { HttpError } from "../../utils/http";
import { BackofficeGateway, EventPublisher, WalletGateway } from "../types";
import { DEMO_RATE, DEMO_SITES, DEMO_USERS } from "./data";
import * as mockCore from "./mockCore";

// Adaptadores DEMO: misma interfaz que los reales, pero responden con los datos
// preseteados o con el CORE simulado en proceso.

export const demoWallet: WalletGateway = {
  async debit(request) {
    try {
      const tx = await mockCore.postMovement({
        userId: request.userId,
        type: "DEBIT",
        amountCents: request.amountCents,
        concept: request.concept,
        sourceModule: config.sourceModule,
        externalReference: request.externalReference,
        description: request.description,
        idempotencyKey: request.idempotencyKey
      });
      return { transactionId: tx.transactionId, balanceAfter: tx.balanceAfter };
    } catch (error) {
      // Igual que con CORE real: DUPLICATE_REFERENCE se adopta.
      if (error instanceof HttpError && error.code === "DUPLICATE_REFERENCE") {
        return { transactionId: String(error.extra.transactionId) };
      }
      throw error;
    }
  },

  async reverse(request) {
    try {
      const tx = await mockCore.reverse(request.transactionId, request.reason, request.idempotencyKey);
      return { transactionId: tx.transactionId, balanceAfter: tx.balanceAfter };
    } catch (error) {
      if (error instanceof HttpError && error.code === "ALREADY_REVERSED") {
        return { transactionId: String(error.extra.transactionId) };
      }
      throw error;
    }
  }
};

export const demoBackoffice: BackofficeGateway = {
  async fetchUser(userId) {
    const user = DEMO_USERS.find((candidate) => candidate.id === userId);
    return user
      ? { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName, legajo: user.legajo, career: user.career, roles: [...user.roles], status: user.status }
      : null;
  },

  async fetchSites() {
    return DEMO_SITES.map((site) => ({ ...site }));
  },

  async fetchDiningRates() {
    return [{ ...DEMO_RATE, siteId: null }];
  }
};

// En la demo no hay bus: el evento se valida contra el catalogo como lo haria CORE,
// queda aceptado en el outbox y se loguea, asi se ve exactamente que se le mandaria.
export const demoEvents: EventPublisher = {
  async publish(envelope) {
    const error = mockCore.validateEvent(envelope);
    if (error) {
      log.error("[demo] CORE rechazaria el evento", { eventType: envelope.eventType, error });
      return { status: "FAILED", error };
    }
    log.info("[demo] evento publicado", { eventType: envelope.eventType, eventId: envelope.eventId });
    return { status: "ACCEPTED" };
  }
};
