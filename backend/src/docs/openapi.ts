import { config } from "../config";

// OpenAPI 3 del modulo Comedor. Se publica en GET /docs (Swagger UI) y GET /docs-json.
// Tambien se puede importar en Postman.

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: object) => ({ "application/json": { schema } });
const problem = (description: string) => ({ description, content: { "application/problem+json": { schema: ref("Problem") } } });
const ok = (description: string, schema: object) => ({ description, content: json(schema) });
const listOf = (name: string) => ({ type: "object", properties: { items: { type: "array", items: ref(name) }, nextCursor: { type: "string", nullable: true } } });
const uuidParam = (name: string) => ({ name, in: "path", required: true, schema: { type: "string", format: "uuid" } });
const siteDate = [
  { name: "siteId", in: "query", required: true, schema: { type: "string", format: "uuid" }, description: "Sede (id de Backoffice)" },
  { name: "date", in: "query", required: true, schema: { type: "string", format: "date" } }
];
const pagination = [
  { name: "cursor", in: "query", schema: { type: "string" } },
  { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 20 } }
];
const reportParams = [
  { name: "from", in: "query", required: true, schema: { type: "string", format: "date" }, description: "Primer dia (hora de Argentina), inclusive" },
  { name: "to", in: "query", required: true, schema: { type: "string", format: "date" }, description: "Ultimo dia (hora de Argentina), inclusive. Maximo 366 dias" },
  { name: "siteId", in: "query", schema: { type: "string", format: "uuid" }, description: "Opcional: solo una sede" }
];
const commonErrors = { 401: problem("Token ausente, vencido o invalido"), 403: problem("Sin permiso") };
const user = { security: [{ userToken: [] }] };
const service = { security: [{ serviceToken: [] }] };

function op(tag: string, summary: string, responses: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return { tags: [tag], summary, responses: { ...responses, ...commonErrors }, ...user, ...extra };
}

const diningPaths = {
  "/sites": { get: op("Backoffice", "Sedes disponibles (proyeccion de Backoffice)", { 200: ok("Sedes activas", listOf("Site")) }) },
  "/rates/current": { get: op("Backoffice", "Costo vigente de la reserva en una sede (la tarifa propia de la sede o, si no tiene, la global de Backoffice)", { 200: ok("Tarifa", ref("Rate")), 503: problem("Backoffice todavia no informo la tarifa") }, { parameters: [{ name: "siteId", in: "query", required: false, schema: { type: "string" }, description: "Sede. Sin siteId devuelve la tarifa global." }] }) },
  "/profile/me": { get: op("Backoffice", "Perfil del usuario (datos de Backoffice)", { 200: ok("Perfil", ref("Profile")) }) },
  "/menus": { get: op("Menu", "Menu activo de una sede y fecha", { 200: ok("Menu", { type: "object", properties: { menu: ref("Menu") } }), 404: problem("DINING_MENU_NOT_FOUND") }, { parameters: siteDate }) },
  "/slots": { get: op("Turnos", "Turnos activos con cupo y costo de reserva", { 200: ok("Turnos", listOf("Slot")) }, { parameters: siteDate }) },
  "/reservations": {
    post: op("Reservas", "Reservar un turno (debita DINING_RESERVATION en CORE)", {
      201: ok("Reserva confirmada", { type: "object", properties: { reservation: ref("Reservation"), remainingBalance: ref("Money") } }),
      400: problem("VALIDATION_ERROR"),
      404: problem("DINING_SLOT_NOT_FOUND"),
      409: problem("DINING_RESERVATION_LIMIT (maximo 2 activas por turno)"),
      422: problem("DINING_SLOT_FULL | DINING_OUTSIDE_BOOKING_WINDOW | WALLET_INSUFFICIENT_FUNDS"),
      503: problem("WALLET_UNAVAILABLE | DINING_RATE_UNAVAILABLE")
    }, { requestBody: { required: true, content: json({ type: "object", required: ["slotId"], properties: { slotId: { type: "string", format: "uuid" } } }) } })
  },
  "/reservations/me": { get: op("Reservas", "Mis reservas", { 200: ok("Reservas", listOf("Reservation")) }, { parameters: pagination }) },
  "/reservations/{id}/cancel": { patch: op("Reservas", "Cancelar una reserva propia", { 200: ok("Cancelada", { type: "object", properties: { reservation: ref("Reservation") } }), 404: problem("No encontrada"), 409: problem("No cancelable") }, { parameters: [uuidParam("id")] }) },
  "/purchases": {
    post: op("Compras", "Comprar productos del menu con saldo institucional", {
      201: ok("Compra completada", { type: "object", properties: { purchase: ref("Purchase"), remainingBalance: ref("Money") } }),
      400: problem("VALIDATION_ERROR"),
      404: problem("DINING_PRODUCT_NOT_FOUND"),
      409: problem("DINING_OUT_OF_STOCK (no alcanza el stock de un producto)"),
      422: problem("WALLET_INSUFFICIENT_FUNDS | DINING_MIXED_MENU_DATES | DINING_OUTSIDE_BOOKING_WINDOW")
    }, {
      requestBody: {
        required: true,
        content: json({
          type: "object",
          required: ["siteId", "items"],
          properties: {
            siteId: { type: "string", format: "uuid" },
            items: { type: "array", items: { type: "object", properties: { menuItemId: { type: "string", format: "uuid" }, quantity: { type: "integer", minimum: 1, maximum: 20 } } } }
          }
        })
      }
    })
  },
  "/purchases/me": { get: op("Compras", "Mis compras", { 200: ok("Compras", listOf("Purchase")) }, { parameters: pagination }) },
  "/calendar/me": {
    get: op("Integracion", "Turnos de comedor del usuario para el calendario academico de los portales", { 200: ok("Entradas de calendario", listOf("CalendarEntry")) }, {
      parameters: [{ name: "from", in: "query", schema: { type: "string", format: "date" } }, { name: "to", in: "query", schema: { type: "string", format: "date" } }]
    })
  },
  "/admin/menus": {
    get: op("Admin", "Menus de una sede y fecha", { 200: ok("Menus", listOf("Menu")) }, { parameters: siteDate }),
    post: op("Admin", "Crear menu", { 201: ok("Creado", { type: "object", properties: { menu: ref("Menu") } }), 400: problem("VALIDATION_ERROR") }, { requestBody: { content: json(ref("MenuInput")) } })
  },
  "/admin/menus/{id}": { put: op("Admin", "Modificar menu", { 200: ok("Modificado", { type: "object", properties: { menu: ref("Menu") } }) }, { parameters: [uuidParam("id")], requestBody: { content: json(ref("MenuInput")) } }) },
  "/admin/menus/{id}/status": { patch: op("Admin", "Activar o desactivar menu", { 200: ok("OK", { type: "object" }) }, { parameters: [uuidParam("id")], requestBody: { content: json({ type: "object", properties: { active: { type: "boolean" } } }) } }) },
  "/admin/menus/{menuId}/items": { post: op("Admin", "Agregar plato", { 201: ok("Creado", { type: "object", properties: { item: ref("MenuItem") } }) }, { parameters: [uuidParam("menuId")], requestBody: { content: json(ref("MenuItemInput")) } }) },
  "/admin/menu-items/{id}": { put: op("Admin", "Modificar plato", { 200: ok("Modificado", { type: "object", properties: { item: ref("MenuItem") } }) }, { parameters: [uuidParam("id")], requestBody: { content: json(ref("MenuItemInput")) } }) },
  "/admin/menu-items/{id}/status": { patch: op("Admin", "Mostrar u ocultar plato", { 200: ok("OK", { type: "object" }) }, { parameters: [uuidParam("id")], requestBody: { content: json({ type: "object", properties: { available: { type: "boolean" } } }) } }) },
  "/admin/slots": {
    get: op("Admin", "Turnos de una sede y fecha", { 200: ok("Turnos", listOf("Slot")) }, { parameters: siteDate }),
    post: op("Admin", "Crear turno", { 201: ok("Creado", { type: "object", properties: { slot: ref("Slot") } }) }, { requestBody: { content: json(ref("SlotInput")) } })
  },
  "/admin/slots/{id}": { put: op("Admin", "Modificar turno", { 200: ok("Modificado", { type: "object", properties: { slot: ref("Slot") } }), 422: problem("DINING_CAPACITY_BELOW_RESERVATIONS") }, { parameters: [uuidParam("id")], requestBody: { content: json(ref("SlotInput")) } }) },
  "/admin/slots/{id}/status": { patch: op("Admin", "Activar o desactivar turno", { 200: ok("OK", { type: "object" }) }, { parameters: [uuidParam("id")], requestBody: { content: json({ type: "object", properties: { active: { type: "boolean" } } }) } }) },
  "/admin/reservations": { get: op("Admin", "Reservas del dia con datos del usuario", { 200: ok("Reservas", listOf("Reservation")) }, { parameters: siteDate }) },
  "/admin/attendance": {
    post: op("Admin", "Registrar asistencia y reintegrar el costo (reversa en CORE)", { 201: ok("Asistencia", { type: "object" }), 404: problem("No encontrada"), 409: problem("DINING_RESERVATION_NOT_ACTIVE") }, {
      requestBody: { content: json({ type: "object", properties: { reservationId: { type: "string", format: "uuid" } } }) }
    })
  },
  "/admin/purchases": { get: op("Admin", "Pedidos a retirar en una sede para el dia del menu", { 200: ok("Pedidos", listOf("Purchase")) }, { parameters: siteDate }) },
  "/admin/purchases/by-code": {
    get: op("Admin", "Buscar un pedido por su codigo de retiro", { 200: ok("Pedido", { type: "object", properties: { purchase: ref("Purchase") } }), 404: problem("DINING_PICKUP_NOT_FOUND"), 422: problem("DINING_PICKUP_WRONG_SITE (se compro en otra sede)") }, {
      parameters: [{ name: "siteId", in: "query", required: true, schema: { type: "string", format: "uuid" } }, { name: "code", in: "query", required: true, schema: { type: "string", pattern: "^\\d{6}$" } }]
    })
  },
  "/admin/purchases/{id}/pickup": {
    post: op("Admin", "Registrar el retiro de un pedido en la sede de la compra", {
      200: ok("Retirado", { type: "object", properties: { purchase: ref("Purchase") } }),
      404: problem("DINING_PICKUP_NOT_FOUND"),
      409: problem("DINING_PURCHASE_ALREADY_PICKED_UP"),
      422: problem("DINING_PICKUP_WRONG_SITE | DINING_PICKUP_NOT_YET")
    }, { parameters: [uuidParam("id")], requestBody: { content: json({ type: "object", required: ["siteId"], properties: { siteId: { type: "string", format: "uuid" } } }) } })
  },
  "/admin/dashboard": { get: op("Admin", "Metricas del dia", { 200: ok("Metricas", { type: "object" }) }, { parameters: siteDate }) },
  "/admin/events/outbox": { get: op("Admin", "Eventos publicados por el Comedor (outbox)", { 200: ok("Eventos", { type: "object" }) }, { parameters: pagination }) },
  "/admin/events/inbox": { get: op("Admin", "Eventos consumidos de otros modulos (inbox)", { 200: ok("Eventos", { type: "object" }) }, { parameters: pagination }) }
};

// Cada ruta del Comedor se documenta con el prefijo que recibe el backend (/api/v1)
// y con el que la llama el portal a traves del gateway (/api/v1/dining).
const paths: Record<string, unknown> = {};
for (const [path, item] of Object.entries(diningPaths)) {
  paths[`/api/v1/dining${path}`] = item;
}

Object.assign(paths, {
  "/health/live": { get: { tags: ["Health"], summary: "Liveness", responses: { 200: { description: "OK" } } } },
  "/health/ready": { get: { tags: ["Health"], summary: "Readiness (base de datos)", responses: { 200: { description: "Listo" }, 503: { description: "No listo" } } } },
  "/internal/v1/reservations": {
    get: { tags: ["Integracion"], summary: "Turnos de comedor de un usuario (para el backend de los portales)", ...service, parameters: [{ name: "userId", in: "query", required: true, schema: { type: "string", format: "uuid" } }, { name: "from", in: "query", schema: { type: "string", format: "date" } }, { name: "to", in: "query", schema: { type: "string", format: "date" } }], responses: { 200: ok("Entradas", listOf("CalendarEntry")), ...commonErrors } }
  },
  "/internal/v1/reservations/{id}": {
    get: { tags: ["Integracion"], summary: "Reserva por id (para releerla despues de un evento dining.*)", ...service, parameters: [uuidParam("id")], responses: { 200: ok("Reserva", { type: "object", properties: { reservation: ref("Reservation") } }), 404: problem("Reserva inexistente"), ...commonErrors } }
  },
  "/internal/v1/purchases/{id}": {
    get: { tags: ["Integracion"], summary: "Compra por id (para releerla despues de dining.purchase.completed.v1)", ...service, parameters: [uuidParam("id")], responses: { 200: ok("Compra", { type: "object", properties: { purchase: ref("Purchase") } }), 404: problem("Compra inexistente"), ...commonErrors } }
  },
  "/internal/v1/reports/billing": {
    get: { tags: ["Analitica"], summary: "Facturacion del comedor por sede", ...service, parameters: reportParams, responses: { 200: ok("Facturacion por sede", { type: "object", properties: { range: { type: "object" }, currency: { type: "string" }, sites: { type: "array", items: { allOf: [{ type: "object", properties: { siteId: { type: "string" }, siteName: { type: "string", nullable: true } } }, ref("BillingTotals")] } }, totals: ref("BillingTotals") } }), 400: problem("VALIDATION_ERROR"), ...commonErrors } }
  },
  "/internal/v1/reports/billing/daily": {
    get: { tags: ["Analitica"], summary: "Facturacion total por dia (todos los dias del rango)", ...service, parameters: reportParams, responses: { 200: ok("Facturacion por dia", { type: "object", properties: { range: { type: "object" }, siteId: { type: "string", nullable: true }, currency: { type: "string" }, days: { type: "array", items: { allOf: [{ type: "object", properties: { date: { type: "string", format: "date" } } }, ref("BillingTotals")] } }, totals: ref("BillingTotals") } }), 400: problem("VALIDATION_ERROR"), ...commonErrors } }
  },
  "/internal/v1/reports/billing/transactions": {
    get: { tags: ["Analitica"], summary: "Todos los movimientos de dinero del comedor (la suma de signedAmount da la facturacion)", ...service, parameters: [...reportParams, { name: "kind", in: "query", schema: { type: "string", enum: ["PURCHASE", "RESERVATION_CHARGE", "RESERVATION_REFUND"] } }, ...pagination], responses: { 200: ok("Movimientos", listOf("BillingTransaction")), 400: problem("VALIDATION_ERROR"), ...commonErrors } }
  },
  "/internal/v1/webhooks/core-events": {
    get: { tags: ["Integracion"], summary: "Verificacion de suscripcion (devuelve challenge)", parameters: [{ name: "challenge", in: "query", schema: { type: "string" } }], responses: { 200: { description: "challenge" } } },
    post: { tags: ["Integracion"], summary: "Recepcion de eventos de CORE (firma X-UADEnet-Signature)", requestBody: { content: json(ref("EventEnvelope")) }, responses: { 200: { description: "Procesado o duplicado" }, 401: problem("Firma invalida") } }
  }
});

if (config.mode === "demo") {
  Object.assign(paths, {
    "/api/v1/auth/login": { post: { tags: ["CORE simulado (demo)"], summary: "Login (contrato CORE §3)", requestBody: { content: json({ type: "object", properties: { email: { type: "string" }, password: { type: "string" } } }) }, responses: { 200: { description: "accessToken + user" }, 401: problem("AUTH_INVALID_CREDENTIALS") } } },
    "/api/v1/auth/me": { get: { tags: ["CORE simulado (demo)"], summary: "Identidad del token", ...user, responses: { 200: { description: "OK" } } } },
    "/api/v1/wallets/me": { get: { tags: ["CORE simulado (demo)"], summary: "Saldo propio", ...user, responses: { 200: ok("Saldo", ref("WalletBalance")) } } },
    "/api/v1/wallets/me/transactions": { get: { tags: ["CORE simulado (demo)"], summary: "Movimientos propios", ...user, parameters: pagination, responses: { 200: { description: "OK" } } } },
    "/api/v1/wallets/me/top-ups": { post: { tags: ["CORE simulado (demo)"], summary: "Carga de saldo (mock-approved / mock-rejected)", ...user, parameters: [{ name: "Idempotency-Key", in: "header", required: true, schema: { type: "string", format: "uuid" } }], requestBody: { content: json({ type: "object", properties: { amount: { type: "string", example: "5000.00" }, currency: { type: "string", example: "ARS" }, paymentMethodToken: { type: "string", example: "mock-approved" } } }) }, responses: { 201: { description: "Acreditado" }, 422: problem("WALLET_TOPUP_REJECTED") } } },
    "/internal/v1/service-auth/token": { post: { tags: ["CORE simulado (demo)"], summary: "Token de servicio (clientId <modulo>-service, clientSecret demo-secret)", responses: { 200: { description: "OK" } } } },
    "/api/v1/demo/info": { get: { tags: ["Demo"], summary: "Datos preseteados que simulan a los otros modulos", responses: { 200: { description: "OK" } } } },
    "/api/v1/demo/backoffice-events": { post: { tags: ["Demo"], summary: "Simular un evento de Backoffice (ej. cambio de tarifa)", ...user, requestBody: { content: json({ type: "object", example: { eventType: "backoffice.rate.changed.v1", data: { rateType: "DINING_RESERVATION", amount: "1800.00", currency: "ARS", effectiveFrom: "2026-10-01T03:00:00.000Z" } } }) }, responses: { 202: { description: "Procesado por el inbox" } } } }
  });
}

const money = { type: "object", properties: { amount: { type: "string", example: "1500.00" }, currency: { type: "string", example: "ARS" } } };

export const openApiDocument = {
  openapi: "3.0.3",
  info: {
    title: "UADEnet - Sistema de Comedor",
    version: "1.0.0",
    description: `API del modulo Comedor integrada segun el contrato CORE v1. Modo actual: **${config.mode}**.\n\n` +
      "Todas las rutas del Comedor tambien responden sin el prefijo `/dining` (asi las recibe el backend despues del gateway). " +
      "Los errores siguen `application/problem+json` y se debe programar contra `code`."
  },
  // URL publica (PUBLIC_API_URL o el origen de PUBLIC_WEBHOOK_URL); en local, localhost (W-43).
  servers: [{ url: config.publicUrl, description: config.mode === "demo" ? "API (modo demo)" : "API del Comedor (modo integrado)" }],
  components: {
    securitySchemes: {
      userToken: { type: "http", scheme: "bearer", bearerFormat: "JWT", description: "Access token de usuario emitido por CORE" },
      serviceToken: { type: "http", scheme: "bearer", bearerFormat: "JWT", description: "Token de servicio (/internal/v1/service-auth/token)" }
    },
    schemas: {
      Money: money,
      Problem: { type: "object", properties: { type: { type: "string" }, title: { type: "string" }, status: { type: "integer" }, code: { type: "string" }, detail: { type: "string" }, instance: { type: "string" }, correlationId: { type: "string" } } },
      WalletBalance: { type: "object", properties: { walletId: { type: "string", format: "uuid" }, userId: { type: "string", format: "uuid" }, balance: { type: "string", example: "12000.00" }, currency: { type: "string", example: "ARS" }, updatedAt: { type: "string", format: "date-time" } } },
      Site: { type: "object", properties: { id: { type: "string", format: "uuid" }, name: { type: "string" }, address: { type: "string" }, diningLocationId: { type: "string", nullable: true }, status: { type: "string" } } },
      Rate: { type: "object", properties: { rateType: { type: "string", example: "DINING_RESERVATION" }, amount: { type: "string" }, currency: { type: "string" }, effectiveFrom: { type: "string", format: "date-time" }, siteId: { type: "string", nullable: true, description: "Sede de la tarifa; null = tarifa global" }, source: { type: "string", example: "backoffice" } } },
      Profile: { type: "object", properties: { id: { type: "string", format: "uuid" }, email: { type: "string" }, firstName: { type: "string" }, lastName: { type: "string" }, fullName: { type: "string" }, legajo: { type: "string" }, career: { type: "string" }, roles: { type: "array", items: { type: "string" } }, status: { type: "string" } } },
      MenuItem: { type: "object", properties: { id: { type: "string", format: "uuid" }, menuId: { type: "string" }, name: { type: "string" }, description: { type: "string" }, category: { type: "string", enum: ["MAIN", "DRINK", "DESSERT", "SNACK"] }, price: money, imageUrl: { type: "string" }, available: { type: "boolean" }, stock: { type: "integer", description: "Unidades que quedan" }, soldOut: { type: "boolean", description: "true si stock es 0" } } },
      MenuItemInput: { type: "object", required: ["name", "description", "category", "price"], properties: { name: { type: "string" }, description: { type: "string" }, category: { type: "string", enum: ["MAIN", "DRINK", "DESSERT", "SNACK"] }, price: { type: "string", example: "4200.00" }, imageUrl: { type: "string" }, available: { type: "boolean" }, stock: { type: "integer", minimum: 0, maximum: 10000, description: "Si se omite: 0 al crear, sin cambios al modificar" } } },
      Menu: { type: "object", properties: { id: { type: "string", format: "uuid" }, siteId: { type: "string" }, date: { type: "string", format: "date" }, title: { type: "string" }, active: { type: "boolean" }, items: { type: "array", items: ref("MenuItem") } } },
      MenuInput: { type: "object", required: ["siteId", "date", "title"], properties: { siteId: { type: "string", format: "uuid" }, date: { type: "string", format: "date" }, title: { type: "string" }, active: { type: "boolean" } } },
      Slot: { type: "object", properties: { id: { type: "string", format: "uuid" }, siteId: { type: "string" }, date: { type: "string", format: "date" }, startTime: { type: "string" }, endTime: { type: "string" }, startAt: { type: "string", format: "date-time" }, endAt: { type: "string", format: "date-time" }, capacity: { type: "integer" }, active: { type: "boolean" }, reservedCount: { type: "integer" }, availableSeats: { type: "integer" }, reservationCost: money } },
      SlotInput: { type: "object", required: ["siteId", "date", "startTime", "endTime", "capacity"], properties: { siteId: { type: "string", format: "uuid" }, date: { type: "string", format: "date" }, startTime: { type: "string", example: "12:00" }, endTime: { type: "string", example: "12:45" }, capacity: { type: "integer", minimum: 1, maximum: 500 }, active: { type: "boolean" } } },
      Reservation: { type: "object", properties: { id: { type: "string", format: "uuid" }, userId: { type: "string" }, slotId: { type: "string" }, siteId: { type: "string" }, checkInCode: { type: "string" }, status: { type: "string", enum: ["PENDING_PAYMENT", "RESERVED", "ATTENDED", "CANCELLED", "PAYMENT_FAILED"], description: "PENDING_PAYMENT y PAYMENT_FAILED son internos del cobro: las rutas de lectura devuelven RESERVED, ATTENDED o CANCELLED" }, cancellationReason: { type: "string", nullable: true, enum: ["USER", "NO_SHOW", "USER_DISABLED", null] }, cost: money, transactionId: { type: "string" }, refundStatus: { type: "string", enum: ["NONE", "PENDING", "DONE", "FAILED"] }, slot: ref("Slot") } },
      Purchase: { type: "object", properties: { id: { type: "string", format: "uuid" }, siteId: { type: "string" }, status: { type: "string" }, total: money, transactionId: { type: "string" }, createdAt: { type: "string", format: "date-time" }, pickup: { type: "object", nullable: true, properties: { code: { type: "string", description: "Codigo de retiro (solo para el comprador y el admin)" }, date: { type: "string", format: "date", description: "Dia del menu: se retira desde ese dia" }, status: { type: "string", enum: ["PENDING", "PICKED_UP"] }, pickedUpAt: { type: "string", format: "date-time", nullable: true } } }, items: { type: "array", items: { type: "object" } } } },
      BillingTotals: { type: "object", properties: { purchasesCount: { type: "integer" }, purchasesTotal: { type: "string", example: "12500.00" }, reservationsChargedCount: { type: "integer" }, reservationsCharged: { type: "string" }, refundsCount: { type: "integer" }, reservationsRefunded: { type: "string" }, total: { type: "string", description: "purchasesTotal + reservationsCharged - reservationsRefunded" } } },
      BillingTransaction: { type: "object", properties: { movementId: { type: "string", example: "PURCHASE:7b1e..." }, kind: { type: "string", enum: ["PURCHASE", "RESERVATION_CHARGE", "RESERVATION_REFUND"] }, concept: { type: "string", enum: ["DINING_PURCHASE", "DINING_RESERVATION"] }, direction: { type: "string", enum: ["DEBIT", "CREDIT"] }, amount: { type: "string", example: "1500.00" }, signedAmount: { type: "string", example: "-1500.00" }, currency: { type: "string" }, occurredAt: { type: "string", format: "date-time" }, date: { type: "string", format: "date" }, siteId: { type: "string" }, siteName: { type: "string", nullable: true }, userId: { type: "string" }, referenceType: { type: "string", enum: ["purchase", "reservation"] }, referenceId: { type: "string", format: "uuid" }, coreTransactionId: { type: "string", nullable: true } } },
      CalendarEntry: { type: "object", properties: { id: { type: "string" }, type: { type: "string", example: "DINING_RESERVATION" }, title: { type: "string" }, siteId: { type: "string" }, startAt: { type: "string", format: "date-time" }, endAt: { type: "string", format: "date-time" }, status: { type: "string" } } },
      EventEnvelope: { type: "object", properties: { specVersion: { type: "string" }, eventId: { type: "string", format: "uuid" }, eventType: { type: "string" }, source: { type: "string" }, occurredAt: { type: "string", format: "date-time" }, subject: { type: "string" }, correlationId: { type: "string" }, causationId: { type: "string", nullable: true }, data: { type: "object" } } }
    }
  },
  paths
};
