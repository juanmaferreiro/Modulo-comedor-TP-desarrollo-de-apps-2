import { EventPublisher } from "../types";
import { CoreUnavailableError, coreRequest, problemCode } from "./coreHttp";

// Publicacion en CORE (contrato §9.2). Idempotency-Key = eventId.
export const coreEvents: EventPublisher = {
  async publish(envelope) {
    try {
      const response = await coreRequest("POST", "/internal/v1/events", {
        headers: { "Idempotency-Key": envelope.eventId, "X-Correlation-Id": envelope.correlationId },
        body: envelope
      });

      if (response.status === 202 || response.ok) return { status: "ACCEPTED" };

      // 4xx: el evento esta mal armado o no nos corresponde; reintentar no lo arregla.
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        return { status: "FAILED", error: `${response.status} ${problemCode(response)}` };
      }

      return { status: "RETRY", error: `${response.status} ${problemCode(response)}` };
    } catch (error) {
      if (error instanceof CoreUnavailableError) return { status: "RETRY", error: error.message };
      throw error;
    }
  }
};
