// INTEGRATION_MODE define como se obtienen los datos de los otros modulos:
//  - "core": sistema integrado real (CORE, Backoffice, RabbitMQ/webhooks).
//  - "demo": mismos endpoints y misma logica, pero con un CORE/Backoffice simulado
//            en proceso y datos preseteados, para mostrar el modulo sin depender del resto.
export type IntegrationMode = "core" | "demo";

// Carga backend/.env (credenciales de CORE, etc.) si existe. Las variables ya definidas no se pisan.
try {
  process.loadEnvFile();
} catch {
  // Sin .env: se usan las variables del entorno y los defaults.
}

const mode = (process.env.INTEGRATION_MODE ?? "core") as IntegrationMode;

if (mode !== "core" && mode !== "demo") {
  throw new Error(`INTEGRATION_MODE invalido: ${mode}. Usar "core" o "demo".`);
}

export const config = {
  mode,
  port: Number(process.env.PORT ?? (mode === "demo" ? 4001 : 4000)),
  serviceName: "dining-service",
  sourceModule: "dining",

  core: {
    // URL del gateway de CORE. Todo lo de otros modulos pasa por aca.
    url: process.env.CORE_URL ?? "http://localhost:8080",
    clientId: process.env.CORE_CLIENT_ID ?? "dining-service",
    clientSecret: process.env.CORE_CLIENT_SECRET ?? "",
    jwtIssuer: process.env.CORE_JWT_ISSUER ?? "uadenet-core",
    jwtAudience: process.env.CORE_JWT_AUDIENCE ?? "uadenet",
    requestTimeoutMs: Number(process.env.CORE_TIMEOUT_MS ?? 8000)
  },

  // Rutas de Backoffice expuestas por el gateway. No estan en el contrato de CORE v1:
  // confirmarlas con el equipo de Backoffice y ajustar por variable de entorno.
  backoffice: {
    userPath: process.env.BACKOFFICE_USER_PATH ?? "/api/v1/backoffice/users/{userId}",
    sitesPath: process.env.BACKOFFICE_SITES_PATH ?? "/api/v1/backoffice/sites",
    ratePath: process.env.BACKOFFICE_RATE_PATH ?? "/api/v1/backoffice/rates/DINING_RESERVATION",
    cacheTtlMs: Number(process.env.BACKOFFICE_CACHE_TTL_MS ?? 5 * 60 * 1000)
  },

  events: {
    // "webhook" (POST de CORE a /internal/v1/webhooks/core-events) o "amqp" (cola propia en RabbitMQ).
    transport: (process.env.EVENTS_TRANSPORT ?? "webhook") as "webhook" | "amqp",
    webhookSecret: process.env.CORE_WEBHOOK_SECRET ?? "",
    publicWebhookUrl: process.env.PUBLIC_WEBHOOK_URL ?? "",
    amqpUrl: process.env.AMQP_URL ?? "",
    amqpQueue: process.env.AMQP_QUEUE ?? "dining.backoffice-sync.v1",
    outboxIntervalMs: Number(process.env.OUTBOX_INTERVAL_MS ?? 5000)
  },

  demo: {
    // Solo firma los tokens del CORE simulado; nunca se usa en modo "core".
    password: "uade1234"
  }
} as const;

// Concepts del catalogo de CORE (§7.1). DINING_PURCHASE no figura en el catalogo v1:
// hay que pedirle a CORE que lo agregue (o acordar otro concept) antes de integrar.
export const WALLET_CONCEPTS = {
  reservation: "DINING_RESERVATION",
  purchase: process.env.DINING_PURCHASE_CONCEPT ?? "DINING_PURCHASE"
} as const;

export const CURRENCY = "ARS";
export const DINING_RATE_TYPE = "DINING_RESERVATION";
export const DINING_ADMIN_ROLE = "DINING_ADMIN";

// Se puede reservar (y el admin cargar menus/turnos) desde hoy hasta 3 dias despues.
export const BOOKING_WINDOW_DAYS = 3;

// Tolerancia para presentarse: desde que empieza el turno hay estos minutos para registrar
// la asistencia. Pasado ese plazo la reserva se cancela, libera el cupo y no se reintegra.
export const ATTENDANCE_GRACE_MINUTES = 10;

// Una persona puede tener como maximo esta cantidad de reservas activas en un mismo turno.
export const MAX_RESERVATIONS_PER_SLOT = 2;

// Limites de los valores numericos que se cargan o se pagan.
export const MAX_SLOT_CAPACITY = 500;
export const MAX_ITEM_PRICE_CENTS = 100_000_000;
export const MAX_ITEM_QUANTITY = 20;

// Paginacion del contrato: ?cursor=&limit=, maximo 100.
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
