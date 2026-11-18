# Arquitectura y flujo de datos

## Vision general

```text
Portal Comedor (React)
   │  token de usuario
   ▼
Gateway CORE  /api/v1/dining/*  ──reescribe──►  API Comedor  /api/v1/*
   │  /api/v1/auth, /api/v1/wallets/me                │
   ▼                                                  ├─ controllers  (HTTP + validacion zod)
CORE (auth, wallet, eventos, notificaciones)          ├─ services     (reglas de negocio)
   ▲                                                  ├─ integrations (puertos hacia otros modulos)
   │  token de servicio /internal/v1/*                │     ├─ core/  adaptadores reales (HTTP, JWKS, AMQP)
   └──────────────────────────────────────────────────┤     └─ demo/  CORE y Backoffice simulados
                                                      └─ Prisma (SQLite: core.db | demo.db)
```

Los services del Comedor no saben en que modo corren: usan las interfaces de `src/integrations/types.ts` (`TokenVerifier`, `WalletGateway`, `BackofficeGateway`, `EventPublisher`). Al arrancar, `INTEGRATION_MODE` elige la implementacion real o la simulada. Por eso la demo ejecuta exactamente la misma logica que el sistema integrado.

## Datos y duenios

| Dato | Duenio | Como lo obtiene el Comedor |
|---|---|---|
| Identidad (userId, roles) | CORE / Backoffice | JWT RS256 validado localmente con JWKS |
| Perfil (nombre, legajo, carrera) | Backoffice | API directa (token de servicio de CORE) → proyeccion `UserProfileProjection` |
| Sedes | Backoffice | `backoffice.location.upserted.v1` + API → `SiteProjection` |
| Costo de reserva | Backoffice | `backoffice.rate.changed.v1` + API → `RateProjection` |
| Saldo y movimientos | CORE | El portal consulta `/api/v1/wallets/me`; el Comedor debita y revierte por `/internal/v1` |
| Menus, platos y su stock, turnos, reservas, compras y retiros | Comedor | Base propia |

Las proyecciones permiten seguir operando si Backoffice no responde. Se refrescan cada `BACKOFFICE_CACHE_TTL_MS`.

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

Transporte: webhook firmado con HMAC (`/internal/v1/webhooks/core-events`) o RabbitMQ (`EVENTS_TRANSPORT=amqp`). En el caso de RabbitMQ se usa prefetch, ack manual despues de persistir y nack sin requeue para que el mensaje vaya a retry y despues a la DLQ.

## Convenciones del contrato aplicadas

- IDs UUID v4. Fechas ISO 8601 en UTC (`startAt`, `endAt`).
- Dinero como string con dos decimales y la moneda aparte; internamente se guarda en centavos.
- Errores en `application/problem+json` con `code` estable y `correlationId`.
- `X-Correlation-Id` se lee o se genera, se devuelve, se propaga a CORE y a los eventos, y se incluye en los logs JSON.
- El JWT se valida otra vez aunque venga por el gateway. Si llega `X-User-Id`, tiene que coincidir con el `sub` del token.
- Listados con `{ items, nextCursor }` y `?cursor=&limit=` (maximo 100).
- `GET /health/live`, `GET /health/ready`, Swagger en `/docs`.
