# Modulo-comedor-TP-desarrollo-de-apps-2

Modulo **Sistema de Comedor** de UADEnet (TPO Desarrollo de Aplicaciones II, 2C 2026), integrado segun el **contrato CORE v1**.

## Dos formas de acceso

El mismo backend y el mismo frontend funcionan de dos maneras. Lo unico que cambia es de donde salen los datos de los otros modulos.

| | Sistema integrado (`core`) | Demo (`demo`) |
|---|---|---|
| Login y token | CORE (`/api/v1/auth/login`, JWT RS256 validado con JWKS) | CORE simulado dentro de la API, mismas rutas y payloads |
| Saldo y cobros | CORE (`/internal/v1/wallets/...`) | Billetera simulada con las mismas reglas (idempotencia, `externalReference`, reversas) |
| Perfil, sedes y tarifa | Backoffice (API por gateway + eventos `backoffice.*.v1`) | Datos preseteados (`backend/src/integrations/demo/data.ts`) |
| Eventos publicados | `POST /internal/v1/events` (outbox) | Quedan en el outbox como aceptados, visibles en el panel admin |
| Base de datos | `backend/prisma/core.db` | `backend/prisma/demo.db` (se carga sola al arrancar) |
| Puerto por defecto | 4000 | 4001 |

En el login del portal se elige **UADEnet integrado** o **Demo**.

## Como ejecutar

```bash
cd backend
npm install
npm run db:setup      # genera Prisma y crea core.db y demo.db
npm run dev:demo      # demo en http://localhost:4001
npm run dev           # integrado en http://localhost:4000 (necesita CORE)
```

```bash
cd frontend
npm install
npm run dev           # http://localhost:5173
```

- Swagger: `http://localhost:4001/docs` (OpenAPI JSON en `/docs-json`, importable en Postman).
- Reiniciar los datos de la demo: `npm run demo:reset`.

### Usuarios de la demo

Contraseña de los tres: `uade1234`

- Alumno: `sofia.perez@uade.edu.ar` (saldo inicial $12.000, beca)
- Docente: `martin.gomez@uade.edu.ar` (saldo inicial $9.000, sueldo)
- Admin comedor: `laura.admin@uade.edu.ar`

En **Panel admin → Integraciones** se ven los eventos publicados y consumidos. En la demo, además, se puede simular que Backoffice cambia la tarifa de la reserva.

## Variables de entorno

Backend:

| Variable | Default | Uso |
|---|---|---|
| `INTEGRATION_MODE` | `core` | `core` o `demo` (los scripts de npm ya la setean) |
| `PORT` | 4000 / 4001 | Puerto |
| `CORE_URL` | `http://localhost:8080` | Gateway de CORE |
| `CORE_CLIENT_ID` / `CORE_CLIENT_SECRET` | `dining-service` / vacio | Credenciales del token de servicio (pedirlas a CORE, nunca en Git) |
| `CORE_JWT_ISSUER` / `CORE_JWT_AUDIENCE` | `uadenet-core` / `uadenet` | Validacion local del JWT |
| `EVENTS_TRANSPORT` | `webhook` | `webhook` o `amqp` |
| `CORE_WEBHOOK_SECRET` | vacio | Secreto HMAC de `X-UADEnet-Signature` |
| `PUBLIC_WEBHOOK_URL` | vacio | URL de `/internal/v1/webhooks/core-events` para suscribirse |
| `AMQP_URL` / `AMQP_QUEUE` | vacio / `dining.backoffice-sync.v1` | Consumo por RabbitMQ |
| `BACKOFFICE_USER_PATH`, `BACKOFFICE_SITES_PATH`, `BACKOFFICE_RATE_PATH` | ver `src/config` | Rutas de Backoffice por el gateway |
| `DINING_PURCHASE_CONCEPT` | `DINING_PURCHASE` | `concept` de las compras (ver pendientes) |
| `CORE_DATABASE_URL` / `DEMO_DATABASE_URL` | `file:./core.db` / `file:./demo.db` | Base de cada modo |

Frontend:

| Variable | Default |
|---|---|
| `VITE_CORE_GATEWAY_URL` | `http://localhost:8080` |
| `VITE_DEMO_API_URL` | `http://localhost:4001` |

## Endpoints

El gateway reescribe `/api/v1/dining/*` a `/api/v1/*`. Por eso la API responde con los dos prefijos.

**Usuario** (token de usuario)
- `GET /sites` - sedes (Backoffice)
- `GET /rates/current` - costo vigente de la reserva (Backoffice)
- `GET /profile/me` - perfil del usuario (Backoffice)
- `GET /menus?siteId&date`, `GET /slots?siteId&date`
- `POST /reservations`, `GET /reservations/me`, `PATCH /reservations/:id/cancel`
- `POST /purchases`, `GET /purchases/me`
- `GET /calendar/me` - turnos de comedor para el calendario de los portales

**Admin comedor** (`DINING_ADMIN`): `/admin/menus`, `/admin/menu-items`, `/admin/slots`, `/admin/reservations`, `/admin/attendance`, `/admin/dashboard`, `/admin/events/outbox`, `/admin/events/inbox`

**Internos** (token de servicio)
- `GET /internal/v1/reservations?userId` - para el backend de los portales
- `GET /internal/v1/reports/billing?from&to` - facturacion por sede, para Analitica
- `GET|POST /internal/v1/webhooks/core-events` - recepcion de eventos de CORE

**Health:** `GET /health/live`, `GET /health/ready`

## Reglas de negocio

- El costo de la reserva lo define Backoffice, se muestra antes de reservar y queda fijado en la reserva.
- Al reservar se debita `DINING_RESERVATION` con `externalReference=reservation/{id}` e `Idempotency-Key` propia.
- Al registrar la asistencia se revierte el debito sin `amount`, o sea, el total exacto. `ALREADY_REVERSED` se trata como exito. Si CORE no responde, el reintegro queda pendiente y se reintenta.
- Tolerancia de 10 minutos desde el inicio del turno para registrar la asistencia (`ATTENDANCE_GRACE_MINUTES`). Si vence, la reserva se cancela como `NO_SHOW`, libera el cupo, no se reintegra el costo y se publica `dining.reservation.cancelled.v1`. Despues de ese plazo el turno ya no admite reservas nuevas.
- Maximo 2 reservas activas por persona en un mismo turno.
- No se puede reservar sin cupo ni fuera de la ventana de hoy a 3 dias.
- El cupo de un turno no puede quedar por debajo de sus reservas activas.
- Precios, cantidades y cupos tienen que ser positivos. Los montos viajan como string con dos decimales.
- Solo se compran productos disponibles de un menu activo de la sede elegida.

## Pendientes a acordar con otros equipos

- **CORE:** `DINING_PURCHASE` no esta en el catalogo de `concept` v1. Hay que pedir que lo agreguen o acordar uno existente.
- **CORE:** pedir `clientId` y `clientSecret` de `dining-service`, la allowlist del webhook o la cola `dining.backoffice-sync.v1` por PR a `contracts/topology.yaml`.
- **Backoffice:** confirmar las rutas y los payloads de usuario, sedes y tarifa. Tambien como se identifica una ubicacion de tipo comedor en `backoffice.location.upserted.v1`.

## Documentacion adicional

- `docs/architecture.md`
