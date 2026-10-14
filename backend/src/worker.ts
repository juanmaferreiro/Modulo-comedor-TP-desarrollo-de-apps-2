import { config } from "./config";
import { startAmqpConsumer } from "./integrations/core/amqpConsumer";
import { registerWebhookSubscriptions } from "./integrations/core/subscriptions";
import { dispatchPending } from "./services/outbox.service";
import { expireNoShows, retryPendingRefunds } from "./services/reservation.service";
import { log } from "./utils/context";

// Tareas en segundo plano: cancelar ausentes, publicar el outbox y reintentar reintegros que CORE no confirmo.
export function startWorker() {
  let running = false;

  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await expireNoShows();
      await dispatchPending();
      await retryPendingRefunds();
    } catch (error) {
      log.error("Fallo el ciclo del worker", { error: (error as Error).message });
    } finally {
      running = false;
    }
  }, config.events.outboxIntervalMs);

  if (config.mode !== "core") return;

  if (config.events.transport === "amqp" && config.events.amqpUrl) {
    void startAmqpConsumer();
  } else {
    void registerWebhookSubscriptions();
  }
}
