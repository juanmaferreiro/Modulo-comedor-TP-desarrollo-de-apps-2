import { config } from "./config";
import { startAmqpConsumer } from "./integrations/core/amqpConsumer";
import { registerWebhookSubscriptions } from "./integrations/core/subscriptions";
import { dispatchPending } from "./services/outbox.service";
import { expireNoShows, retryPendingRefunds } from "./services/reservation.service";
import { ensureStarterCatalog } from "./services/starterCatalog";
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

  // Menu y turnos iniciales por sede: al arrancar y despues periodicamente (la ventana de
  // reserva avanza cada dia y Backoffice puede sumar sedes).
  const seedCatalog = () => ensureStarterCatalog().catch((error) => {
    log.error("Fallo la carga del catalogo inicial", { error: (error as Error).message });
  });
  setTimeout(() => void seedCatalog(), CATALOG_FIRST_DELAY_MS);
  setInterval(() => void seedCatalog(), CATALOG_INTERVAL_MS);

  if (config.events.transport === "amqp" && config.events.amqpUrl) {
    void startAmqpConsumer();
  } else {
    // CORE verifica cada suscripcion con un GET al callback: se espera a que la API este
    // escuchando y, si alguna falla (ej. WEBHOOK_VERIFICATION_FAILED en pleno deploy), se
    // reintenta periodicamente. Las que ya tienen secreto guardado se saltean.
    setTimeout(() => void registerWebhookSubscriptions(), SUBSCRIPTION_FIRST_DELAY_MS);
    setInterval(() => void registerWebhookSubscriptions(), SUBSCRIPTION_RETRY_MS);
  }
}

const SUBSCRIPTION_FIRST_DELAY_MS = 15_000;
const SUBSCRIPTION_RETRY_MS = 5 * 60 * 1000;
const CATALOG_FIRST_DELAY_MS = 5_000;
const CATALOG_INTERVAL_MS = 15 * 60 * 1000;
