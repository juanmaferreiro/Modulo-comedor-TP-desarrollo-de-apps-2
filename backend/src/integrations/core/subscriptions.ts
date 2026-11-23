import { config } from "../../config";
import { prisma } from "../../lib/prisma";
import { CONSUMED_EVENTS } from "../../services/inbox.service";
import { log } from "../../utils/context";
import { coreRequest } from "./coreHttp";

// Alta de las suscripciones por webhook (contrato §10.4). La callbackUrl tiene que estar
// en la allowlist de CORE; CORE confirma con GET ?challenge=... antes de entregar.
// Segun CORE (20/10): pide el permiso webhooks:manage en nuestro token de servicio, una URL
// HTTPS directa y reintenta 3 veces (10 s, 60 s, 600 s). Se filtra por eventType.
// La respuesta 201 trae el secreto HMAC de esa suscripcion UNA sola vez: se guarda en la base.

async function subscribe(eventType: string, callbackUrl: string) {
  const response = await coreRequest("POST", "/internal/v1/subscriptions", { body: { eventType, callbackUrl } });

  if (response.status === 201 && response.body?.secret) {
    const { id, secret } = response.body as { id: string; secret: string };
    await prisma.webhookSubscription.upsert({
      where: { eventType },
      create: { id, eventType, callbackUrl, secret },
      update: { id, callbackUrl, secret }
    });
  }

  return response;
}

// Ya existia en CORE pero no tenemos el secreto (base nueva): se da de baja y se vuelve a crear.
async function recreate(eventType: string, callbackUrl: string) {
  const list = await coreRequest("GET", "/internal/v1/subscriptions");
  const rows: any[] = Array.isArray(list.body) ? list.body : list.body?.items ?? [];
  const existing = rows.find((row) => row.eventType === eventType && row.callbackUrl === callbackUrl);
  if (existing) await coreRequest("DELETE", `/internal/v1/subscriptions/${existing.id}`);
  return subscribe(eventType, callbackUrl);
}

export async function registerWebhookSubscriptions() {
  const callbackUrl = config.events.publicWebhookUrl;

  if (!callbackUrl) {
    log.info("PUBLIC_WEBHOOK_URL no configurada: no se registran suscripciones por webhook");
    return;
  }

  if (!callbackUrl.startsWith("https://")) {
    log.error("PUBLIC_WEBHOOK_URL tiene que ser HTTPS: CORE rechaza la suscripcion", { url: callbackUrl });
    return;
  }

  for (const eventType of CONSUMED_EVENTS) {
    try {
      const stored = await prisma.webhookSubscription.findUnique({ where: { eventType } });
      if (stored?.callbackUrl === callbackUrl) continue;

      let response = await subscribe(eventType, callbackUrl);
      if (response.status === 409) response = await recreate(eventType, callbackUrl);
      const fields = { eventType, status: response.status, code: response.body?.code, detail: response.body?.detail };
      if (response.status === 201) log.info("Suscripcion a evento", fields);
      else log.error("Suscripcion a evento rechazada (se reintenta en 5 minutos)", fields);
    } catch (error) {
      log.error("No se pudo registrar la suscripcion", { eventType, error: (error as Error).message });
    }
  }
}

// Secretos para validar la firma de las entregas: los de cada suscripcion (con su eventType)
// y el de .env (eventType null: vale para cualquier evento, suscripciones dadas de alta a mano).
export async function webhookSecrets(): Promise<{ eventType: string | null; secret: string }[]> {
  const rows = await prisma.webhookSubscription.findMany({ select: { eventType: true, secret: true } });
  const manual = config.events.webhookSecret ? [{ eventType: null, secret: config.events.webhookSecret }] : [];
  return [...rows, ...manual].filter((row) => row.secret);
}
