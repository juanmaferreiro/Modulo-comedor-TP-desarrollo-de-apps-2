import { config } from "../../config";
import { CONSUMED_EVENTS } from "../../services/inbox.service";
import { log } from "../../utils/context";
import { coreRequest } from "./coreHttp";

// Alta de las suscripciones por webhook (contrato §10.4). La callbackUrl tiene que estar
// en la allowlist de CORE; CORE confirma con GET ?challenge=... antes de entregar.
export async function registerWebhookSubscriptions() {
  if (!config.events.publicWebhookUrl) {
    log.info("PUBLIC_WEBHOOK_URL no configurada: no se registran suscripciones por webhook");
    return;
  }

  for (const eventType of CONSUMED_EVENTS) {
    try {
      const response = await coreRequest("POST", "/internal/v1/subscriptions", {
        body: { eventType, callbackUrl: config.events.publicWebhookUrl }
      });
      log.info("Suscripcion a evento", { eventType, status: response.status });
    } catch (error) {
      log.error("No se pudo registrar la suscripcion", { eventType, error: (error as Error).message });
    }
  }
}
