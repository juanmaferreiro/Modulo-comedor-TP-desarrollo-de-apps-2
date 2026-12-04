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

// W-36: los defaults de CORE y Backoffice son los de produccion, que comparten todos los grupos.
// Solo se usan cuando el backend corre en Railway; fuera de Railway, el modo integrado exige
// las variables para que un arranque local sin .env no cree reservas, debitos ni eventos reales.
// En modo demo no se usan (CORE y Backoffice son simulados).
const onRailway = Boolean(process.env.RAILWAY_PROJECT_ID || process.env.RAILWAY_ENVIRONMENT_NAME);

function integrationUrl(variable: string, productionUrl: string) {
  const value = process.env[variable];
  if (value) return value;
  if (mode === "demo") return "http://localhost/demo-no-usa-esta-url";
  if (onRailway) return productionUrl;
  throw new Error(`Falta ${variable}. En modo integrado fuera de Railway hay que indicarla en backend/.env (por ejemplo ${productionUrl}, que es el entorno compartido) o usar el modo demo.`);
}

const coreUrl = integrationUrl("CORE_URL", "https://core-api-production-e458.up.railway.app");
const backofficeUrl = integrationUrl("BACKOFFICE_URL", "https://backend-integracion-41b2dbda.up.railway.app");

// URL publica de esta API (Swagger). Si no esta, se deriva de PUBLIC_WEBHOOK_URL.
function publicApiUrl(port: number) {
  if (process.env.PUBLIC_API_URL) return process.env.PUBLIC_API_URL.replace(/\/$/, "");
  try {
    if (process.env.PUBLIC_WEBHOOK_URL) return new URL(process.env.PUBLIC_WEBHOOK_URL).origin;
  } catch {
    // URL invalida: se usa la local.
  }
  return `http://localhost:${port}`;
}

const port = Number(process.env.PORT ?? (mode === "demo" ? 4001 : 4000));

function moduleList(variable: string, fallback: string) {
  return (process.env[variable] ?? fallback).split(",").map((name) => name.trim()).filter(Boolean);
}

// amqplib 0.10 negocia frame_max 4096 y RabbitMQ >= 4.1 exige 8192 (W-49): se agrega si falta.
function withFrameMax(url: string) {
  if (!url || /[?&]frameMax=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}frameMax=8192`;
}

export const config = {
  mode,
  port,
  publicUrl: publicApiUrl(port),
  serviceName: "dining-service",
  sourceModule: "dining",

  // W-29: modulos que pueden usar cada grupo de rutas internas (nombre del token de servicio,
  // sin "service:" ni "-service"). Se cambian por variable sin tocar codigo.
  internalAccess: {
    // Turnos de un usuario y relectura de reservas: portales de Alumnos (G1) y Docente (G2) y Analitica (G7).
    calendar: moduleList("INTERNAL_CALENDAR_SERVICES", "student,teacher,analytics"),
    // Facturacion y relectura de compras: Analitica (G7).
    billing: moduleList("INTERNAL_BILLING_SERVICES", "analytics")
  },

  core: {
    // URL de CORE: tokens, wallet y eventos pasan siempre por aca.
    url: coreUrl,
    clientId: process.env.CORE_CLIENT_ID ?? "dining-service",
    clientSecret: process.env.CORE_CLIENT_SECRET ?? "",
    // CORE firma sus tokens con iss = su propia URL (verificado contra el token de servicio, 04/11).
    jwtIssuer: process.env.CORE_JWT_ISSUER ?? coreUrl,
    jwtAudience: process.env.CORE_JWT_AUDIENCE ?? "uadenet",
    requestTimeoutMs: Number(process.env.CORE_TIMEOUT_MS ?? 8000)
  },

  // Modo integrado: precarga un menu con fotos y turnos por sede para los dias de la ventana
  // de reserva, solo donde el admin no cargo nada. STARTER_CATALOG=false lo apaga.
  starterCatalog: process.env.STARTER_CATALOG !== "false",

  // Origenes del navegador permitidos (CORS). El gateway de CORE devuelve nuestros headers de CORS
  // tal cual y el frontend manda credentials: "include", asi que no puede ser "*": se devuelve
  // el origin exacto con Allow-Credentials. Lista separada por comas.
  corsOrigins: (process.env.CORS_ORIGINS ?? "https://balanced-creation-production-1fb0.up.railway.app,http://localhost:5173")
    .split(",").map((origin) => origin.trim()).filter(Boolean),

  // Firma del gateway (CORE, 23/11): cada request que llega por el gateway trae X-Core-Signature,
  // HMAC-SHA256 en hex de "METODO\nruta\nsub\nX-Correlation-Id\nX-Core-Timestamp".
  // Es un secreto solo del gateway (no es el client secret ni el de los webhooks).
  // Si esta configurado, las rutas de usuario exigen la firma; sin el, no se valida.
  gateway: {
    signatureSecret: process.env.CORE_GATEWAY_SECRET ?? "",
    maxClockSkewMs: Number(process.env.CORE_GATEWAY_MAX_SKEW_MS ?? 5 * 60 * 1000)
  },

  // Backoffice se consulta directo (no por el gateway) con el token de servicio de CORE, en sus
  // lecturas internas BO1 (openapi-internas.yaml). Piden el permiso backoffice:read.
  // locations y rates las confirmo Backoffice (05/11), con los mismos filtros que las del portal.
  // URL de integracion de Backoffice (card #104): la que valida tokens del CORE real.
  // backend-production-e464 es su despliegue viejo y devuelve 401 a nuestro token.
  backoffice: {
    url: backofficeUrl,
    userPath: process.env.BACKOFFICE_USER_PATH ?? "/internal/v1/users/{userId}",
    sitesPath: process.env.BACKOFFICE_SITES_PATH ?? "/internal/v1/sites",
    locationsPath: process.env.BACKOFFICE_LOCATIONS_PATH ?? "/internal/v1/locations",
    ratesPath: process.env.BACKOFFICE_RATES_PATH ?? "/internal/v1/rates",
    cacheTtlMs: Number(process.env.BACKOFFICE_CACHE_TTL_MS ?? 5 * 60 * 1000),
    // La tarifa se relee mas seguido que el resto: es lo que se cobra, y si backoffice.rate.changed.v1
    // no llega, este es el maximo que tarda en verse un cambio de precio.
    rateTtlMs: Number(process.env.BACKOFFICE_RATE_TTL_MS ?? 60 * 1000),
    // Antes de cobrar o crear turnos se relee la sede; si Backoffice tarda mas que esto,
    // se sigue con la copia local para no frenar el comedor.
    freshCheckTimeoutMs: Number(process.env.BACKOFFICE_FRESH_CHECK_TIMEOUT_MS ?? 3000)
  },

  events: {
    // "webhook" (POST de CORE a /internal/v1/webhooks/core-events) o "amqp" (cola propia en RabbitMQ).
    transport: (process.env.EVENTS_TRANSPORT ?? "webhook") as "webhook" | "amqp",
    // CORE devuelve un secreto por suscripcion y se guarda en WebhookSubscription.
    // Este solo hace falta para suscripciones dadas de alta a mano.
    webhookSecret: process.env.CORE_WEBHOOK_SECRET ?? "",
    // trim: un Enter de mas en la variable de Railway quedo guardado en CORE como parte de la URL.
    publicWebhookUrl: (process.env.PUBLIC_WEBHOOK_URL ?? "").trim(),
    amqpUrl: withFrameMax(process.env.AMQP_URL ?? ""),
    amqpQueue: process.env.AMQP_QUEUE ?? "dining.backoffice-sync.v1",
    outboxIntervalMs: Number(process.env.OUTBOX_INTERVAL_MS ?? 5000)
  },

  demo: {
    // Solo firma los tokens del CORE simulado; nunca se usa en modo "core".
    password: "uade1234"
  }
} as const;

// Concepts del catalogo de CORE (§7.1). CORE agrego DINING_PURCHASE (11/11) para las compras;
// las reservas siguen con DINING_RESERVATION, asi Analitica las separa.
export const WALLET_CONCEPTS = {
  reservation: "DINING_RESERVATION",
  purchase: process.env.DINING_PURCHASE_CONCEPT ?? "DINING_PURCHASE"
} as const;

export const CURRENCY = "ARS";
export const DINING_RATE_TYPE = "DINING_RESERVATION";
// Tipo de espacio (LocationType de Backoffice) que es un comedor.
export const DINING_LOCATION_TYPE = "COMEDOR";
// El comedor lo administra el rol OPERATIONS_ADMIN de CORE. Se autoriza por su permiso
// (CORE pide leer `permissions` del JWT, no los roles).
export const DINING_ADMIN_ROLE = "OPERATIONS_ADMIN";
export const DINING_MANAGE_PERMISSION = "dining:manage";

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
export const MAX_ITEM_STOCK = 10_000;

// Paginacion del contrato: ?cursor=&limit=, maximo 100.
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
