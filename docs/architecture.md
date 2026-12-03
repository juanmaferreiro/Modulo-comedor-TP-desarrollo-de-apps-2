# Arquitectura y flujo de datos

## Vision general

```text
Portal Comedor (React)
   │  token de usuario (credentials: include)
   ▼
Gateway CORE  /api/v1/dining/*  ──reescribe + firma──►  API Comedor  /api/v1/*
   │  /api/v1/auth, /api/v1/wallets/me                        │
   ▼                                                          ├─ controllers  (HTTP + validacion zod)
CORE (auth, wallet, eventos, notificaciones)                  ├─ services     (reglas de negocio)
   ▲  │                                                       ├─ integrations (puertos hacia otros modulos)
   │  └─ webhook firmado ─► /internal/v1/webhooks/core-events │     ├─ core/  adaptadores reales (HTTP, JWKS, AMQP)
   │  token de servicio /internal/v1/*                        │     └─ demo/  CORE y Backoffice simulados
   └──────────────────────────────────────────────────────────┤
Backoffice (sedes, comedores, tarifa, fichas)                 │
   ▲  token de servicio /internal/v1/* (directo, sin gateway) │
   └──────────────────────────────────────────────────────────┤
                                                              └─ Prisma (SQLite: core.db | demo.db)

Modulos que consumen al Comedor (cada uno por separado):

  CORE ── eventos dining.* ─────────────► Analitica (G7) ──── REST /internal/v1/reports/billing/* ──► API Comedor
  CORE ── eventos dining.reservation.* ─► Portales G1/G2 ──── REST /internal/v1/reservations ───────► API Comedor
  CORE ── dining.reservation.cancelled ─► Notificaciones (CORE), solo eventos
```

## Modulos con los que se integra y por que canal

REST sirve para leer el dato actual cuando se necesita (y para cerrar numeros); los eventos, para enterarse apenas pasa algo. Ningun modulo se avisa en forma directa: los eventos siempre pasan por el bus de CORE.

| Modulo | Sentido | Canal | REST | Eventos |
|---|---|---|---|---|
| Backoffice (G8) | Nosotros lo consumimos | REST + eventos | `GET /internal/v1/sites`, `/locations?type=COMEDOR`, `/rates?rateType=DINING_RESERVATION` y `/users/{id}` con nuestro token de servicio | `backoffice.rate.changed.v1`, `location.upserted.v1`, `user.upserted.v1`, `user.disabled.v1` por webhook de CORE; el evento avisa y el dato se relee por REST |
| Analitica (G7) | Nos consume | REST + eventos | `GET /internal/v1/reports/billing/daily`, `/reports/billing` (por sede) y `/reports/billing/transactions`; relectura de `/purchases/{id}` y `/reservations/{id}` (ver [analitica-facturacion.md](analitica-facturacion.md)) | Los cuatro `dining.*`. Los reportes son la fuente para cerrar numeros aunque se pierda un evento |
| Portales: Alumnos (G1) y Docente (G2) | Nos consumen | REST + eventos | `GET /internal/v1/reservations?userId=&from=&to=` (token de servicio) o `GET /api/v1/dining/calendar/me` (token del usuario, por el gateway); relectura de `/reservations/{id}` | `dining.reservation.created.v1` y `dining.reservation.cancelled.v1` para el calendario academico |
| CORE: Notificaciones | Nos consume | Solo eventos | No usa ninguna ruta nuestra | `dining.reservation.cancelled.v1` con `reason: "NO_SHOW"`: genera el aviso al alumno |

CORE ademas es el gateway, la billetera y el emisor de tokens del Comedor (ver "Entorno integrado").

Los services del Comedor no saben en que modo corren: usan las interfaces de `src/integrations/types.ts` (`TokenVerifier`, `WalletGateway`, `BackofficeGateway`, `EventPublisher`). Al arrancar, `INTEGRATION_MODE` elige la implementacion real o la simulada. Por eso la demo ejecuta exactamente la misma logica que el sistema integrado. El CORE simulado devuelve las mismas formas que el real (por ejemplo, el saldo en `balance`), para que la demo no esconda diferencias de contrato.

## Entorno integrado

| Servicio | URL | Como se llega |
|---|---|---|
| Portal (frontend) | `https://balanced-creation-production-1fb0.up.railway.app` | Navegador |
| Gateway / CORE | `https://core-api-production-e458.up.railway.app` | El portal llama a `/api/v1/auth/*`, `/api/v1/wallets/me` y `/api/v1/dining/*` |
| API Comedor | `https://modulo-comedor-tp-desarrollo-de-apps-2-production.up.railway.app` | Por el gateway (`DINING_SERVICE_URL`); otros modulos y CORE, directo en `/internal/v1/*` |
| Backoffice (integracion) | `https://backend-integracion-41b2dbda.up.railway.app` | Directo, con nuestro token de servicio (`BACKOFFICE_URL`, card #104) |

**Token de servicio** (`dining-service`): se pide a CORE con `POST /internal/v1/service-auth/token`, se cachea hasta 60 s antes de vencer y, ante un `401`, se descarta y se pide uno nuevo una sola vez. Permisos: `events:publish`, `wallet:debit:any`, `webhooks:manage` y `backoffice:read`. Si CORE rechaza las credenciales, el log muestra el `code`/`detail` de CORE y el `clientId`, nunca el secreto.

## Datos y duenios

| Dato | Duenio | Como lo obtiene el Comedor |
|---|---|---|
| Identidad (userId, roles) | CORE / Backoffice | JWT RS256 validado localmente con JWKS |
| Perfil (nombre, legajo, carrera) | Backoffice | `GET /internal/v1/users/{userId}` → proyeccion `UserProfileProjection`. Pide `backoffice:people:read` (pedido a CORE, card #78); mientras tanto da `403` y se usa el email y los roles del token |
| Sedes y comedor de cada sede | Backoffice | `GET /internal/v1/sites` + `GET /internal/v1/locations?type=COMEDOR` en cualquier estado (su `locationId`, `capacity` y `status`) y `backoffice.location.upserted.v1` → `SiteProjection`. Antes de reservar, comprar o crear menus y turnos se relee la sede (como mucho 3 s; si Backoffice no responde, se usa la copia local): una sede inactiva da `404 DINING_SITE_NOT_FOUND` y un comedor que no esta `ACTIVE` (ej. `MAINTENANCE`) da `422 DINING_UNAVAILABLE` (I-28) |
| Costo de reserva | Backoffice | `GET /internal/v1/rates?rateType=DINING_RESERVATION` y `backoffice.rate.changed.v1` → `RateProjection`, una por ambito (`siteId` vacio = global). El ambito es POR_SEDE: se cobra la tarifa vigente de la sede del turno y, si la sede no tiene una propia, la global. Un `rate.changed` con `siteId` solo cambia esa sede |
| Saldo y movimientos | CORE | El portal consulta `/api/v1/wallets/me` (`{ walletId, userId, balance, currency, updatedAt }`) y `/api/v1/wallets/me/transactions`; el Comedor debita y revierte por `/internal/v1` |
| Menus, platos y su stock, turnos, reservas, compras y retiros | Comedor | Base propia |

Las proyecciones permiten seguir operando si Backoffice no responde. Se refrescan cada `BACKOFFICE_CACHE_TTL_MS` (5 minutos). Si una lectura falla, no se reintenta hasta que pase ese tiempo, para no golpear a Backoffice en cada request; lo mismo con la ficha de cada usuario.

## Catalogo inicial (modo integrado)

Las sedes llegan de Backoffice, pero el menu y los turnos son del Comedor. Para que el portal no arranque vacio, el worker (`src/services/starterCatalog.ts`) recorre las sedes activas y, para hoy y los proximos 3 dias, crea un menu de 8 platos con foto (`frontend/public/images`) y 2 turnos donde no haya nada cargado:

| Sede | Menu | Turnos |
|---|---|---|
| Monserrat | Menu saludable Monserrat | 12:00 y 13:00 (40 lugares) |
| Recoleta | Menu ejecutivo Recoleta | 12:30 y 13:30 (35 lugares) |
| Pilar | Menu del campus Pilar | 12:00 y 13:00 (30 lugares) |
| Otra sede que sume Backoffice | Menu del dia (generico) | 12:00 y 13:00 (40 lugares) |

Corre al arrancar y cada 15 minutos, asi se agrega el dia nuevo de la ventana de reserva. Es idempotente y nunca pisa lo que cargo el admin (si ya hay menu o turnos para esa sede y dia, no los toca). Se apaga con `STARTER_CATALOG=false`.

## Flujo de reserva

1. El portal pide `GET /slots`, que muestra el cupo y el costo vigente de Backoffice.
2. `POST /reservations`: se valida el turno, la ventana de reserva, el maximo de 2 reservas por turno y el cupo.
3. Se crea la reserva en `PENDING_PAYMENT`, con el costo congelado y una `Idempotency-Key`.
4. Debito en CORE: `DINING_RESERVATION`, `externalReference=reservation/{id}`.
   - `422 WALLET_INSUFFICIENT_FUNDS`: la reserva pasa a `PAYMENT_FAILED` y libera el lugar.
   - `409 DUPLICATE_REFERENCE`: se adopta el `transactionId` existente.
   - Timeout: se consulta `by-reference` antes de dar el cobro por fallido.
5. En una misma transaccion la reserva pasa a `RESERVED`, se guarda el `transactionId` y se encola `dining.reservation.created.v1` en el outbox.

## Flujo de asistencia y reintegro

1. El admin busca la reserva por el codigo de 6 digitos y confirma la asistencia.
2. En una misma transaccion se crea `Attendance`, la reserva pasa a `ATTENDED` con el reintegro `PENDING` y se encola `dining.attendance.recorded.v1`.
3. Se hace la reversa en CORE sin `amount`, para devolver el total exacto. `ALREADY_REVERSED` cuenta como exito.
4. Si CORE no responde, el worker reintenta con la misma `Idempotency-Key`. Si CORE rechaza la reversa en forma definitiva, queda `FAILED`.

## Flujo de compra y stock

1. Cada plato tiene `stock` (unidades disponibles). El menu muestra los agotados (`soldOut: true`) para que el usuario sepa que se terminaron; el admin repone el stock editando el plato.
2. `POST /purchases`: todos los productos tienen que ser de la misma sede y del menu del mismo dia (`422 DINING_MIXED_MENU_DATES`), dentro de la ventana de reserva.
3. En una misma transaccion se descuenta el stock con un `updateMany` condicionado a `stock >= cantidad` (dos compras simultaneas no pueden vender de mas; si no alcanza: `409 DINING_OUT_OF_STOCK`) y se crea la compra en `PENDING_PAYMENT` con un codigo de retiro de 6 digitos y `pickupDate` = dia del menu.
4. Debito en CORE (`DINING_PURCHASE`). Si falla, la compra pasa a `PAYMENT_FAILED`, se libera el codigo y se devuelve el stock.
5. Si se cobra, la compra pasa a `COMPLETED` y se encola `dining.purchase.completed.v1`.

## Flujo de retiro de pedidos

1. El usuario ve su codigo de retiro en "Mis compras".
2. En "Retiro de pedidos" el admin elige su sede, ingresa el codigo (`GET /admin/purchases/by-code`) y confirma la entrega (`POST /admin/purchases/{id}/pickup` con su `siteId`).
3. Reglas: el pedido se entrega solo en la sede donde se compro (`422 DINING_PICKUP_WRONG_SITE`), a partir del dia de su menu (`422 DINING_PICKUP_NOT_YET`) y una sola vez (`409 DINING_PURCHASE_ALREADY_PICKED_UP`, con un `updateMany` condicionado a `pickedUpAt = null`).
4. El retiro no mueve plata (el cobro ya se hizo al comprar) y no publica eventos: no hay un evento de retiro en el catalogo de CORE.

## Eventos

**Publicados** (outbox; el worker los envia con `Idempotency-Key = eventId`):
- `dining.reservation.created.v1`
- `dining.reservation.cancelled.v1` (con `reason` opcional: `USER` o `NO_SHOW`; con `NO_SHOW`, CORE le avisa al alumno)
- `dining.attendance.recorded.v1` (con `siteId`, `refundAmount` y `currency` opcionales)
- `dining.purchase.completed.v1` (con `items` opcional; para la facturacion por sede de Analitica)

**Consumidos** (inbox; el `eventId` y el efecto se guardan en la misma transaccion):
- `backoffice.rate.changed.v1`
- `backoffice.location.upserted.v1`
- `backoffice.user.upserted.v1`
- `backoffice.user.disabled.v1`

Acuerdo entre grupos: el evento avisa y el dato se vuelve a leer por REST de su duenio. Al consumir un evento de Backoffice se actualiza la proyeccion con lo que trae y, despues de confirmarlo, se relee la tarifa, las sedes o el perfil por su API. Para nuestros eventos, los demas releen la reserva con `GET /internal/v1/reservations/{id}` (token de servicio).

Transporte: webhook firmado con HMAC (`/internal/v1/webhooks/core-events`, el que se usa en el entorno integrado) o RabbitMQ (`EVENTS_TRANSPORT=amqp`). En el caso de RabbitMQ se usa prefetch, ack manual despues de persistir y nack sin requeue para que el mensaje vaya a retry y despues a la DLQ.

**Suscripciones por webhook** (`src/integrations/core/subscriptions.ts`):
1. El backend se suscribe solo, con el token de `dining-service` (`webhooks:manage`): un `POST /internal/v1/subscriptions` de CORE por cada evento consumido, con `callbackUrl = PUBLIC_WEBHOOK_URL`.
2. CORE verifica con `GET <callbackUrl>?topic=&challenge=` (sin token) y la ruta devuelve el `challenge` en texto plano.
3. La respuesta `201` trae el `secret` de esa suscripcion una sola vez: se guarda en `WebhookSubscription`, uno por `eventType`. Si CORE responde `409` (ya existia y no tenemos el secreto), se da de baja y se vuelve a crear.
4. El primer intento es 15 s despues de arrancar (para que la API ya este escuchando cuando llega el challenge) y despues se reintenta cada 5 minutos solo lo que falte (por ejemplo, un `422 WEBHOOK_VERIFICATION_FAILED` en pleno deploy).
5. Entregas: se valida la firma, se guarda en el inbox y se responde 2xx. Una firma invalida da `401` y un envelope invalido `400`: CORE no los reintenta. Un error nuestro (5xx) si se reintenta (10 s, 1 min, 10 min).

## Convenciones del contrato aplicadas

- IDs UUID v4. Fechas ISO 8601 en UTC (`startAt`, `endAt`).
- Dinero como string con dos decimales y la moneda aparte; internamente se guarda en centavos.
- Errores en `application/problem+json` con `code` estable y `correlationId`.
- `X-Correlation-Id` se lee o se genera, se devuelve, se propaga a CORE y a los eventos, y se incluye en los logs JSON.
- El JWT se valida otra vez aunque venga por el gateway (JWKS, RS256, `aud=uadenet`). Si llega `X-User-Id`, tiene que coincidir con el `sub` del token.
- Rutas internas: ademas del token de servicio valido, el modulo tiene que estar en la lista de la ruta (CORE le pone el mismo `aud` a todos). Calendario y relectura de reservas: `student`, `teacher`, `analytics`; facturacion y relectura de compras: `analytics`. Otro modulo da `403` (W-29). Se cambian con `INTERNAL_CALENDAR_SERVICES` e `INTERNAL_BILLING_SERVICES`.
- Cupo: el tope de 2 reservas por persona y el cupo del turno se chequean y se ocupan de a una reserva por turno (lock en proceso; la API corre en una sola instancia), asi pedidos simultaneos no sobrevenden ni cobran de mas (W-51). Ocupan lugar las reservas `PENDING_PAYMENT`, `RESERVED` y `ATTENDED`.
- Baja de una persona (`backoffice.user.disabled.v1`): sus reservas activas se cancelan (`cancellationReason = USER_DISABLED`), se libera el cupo y se reintegra el costo; se publica `dining.reservation.cancelled.v1` sin `reason` (W-20).
- Autorizacion por `permissions` del JWT, no por roles: el panel del admin pide `dining:manage` (rol `OPERATIONS_ADMIN` en CORE). Un `ADMIN` de Backoffice no lo tiene y no entra.
- CORS: el gateway devuelve nuestros headers tal cual y el portal llama con `credentials: "include"`, asi que no se usa `*`: se devuelve el origin exacto (lista `CORS_ORIGINS`) con `Access-Control-Allow-Credentials: true`.
- Firma del gateway: con `CORE_GATEWAY_SECRET` configurado, las rutas de usuario exigen `X-Core-Signature` = HMAC-SHA256 (hex) de `METODO\nruta sin query\nsub\nX-Correlation-Id\nX-Core-Timestamp`, comparada en tiempo constante, y un `X-Core-Timestamp` (ms) a menos de 5 minutos.
- Webhook: la firma `X-UADEnet-Signature` se valida sobre el body crudo antes de parsear, con el secreto de la suscripción de ese `eventType`. `X-UADEnet-Event-Id` tiene que coincidir con el `eventId`, que es la clave del inbox (no se procesa dos veces).
- Listados con `{ items, nextCursor }` y `?cursor=&limit=` (maximo 100).
- `GET /health/live`, `GET /health/ready`, Swagger en `/docs`.
