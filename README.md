# UADEnet · Módulo Comedor

Módulo **Sistema de Comedor** de UADEnet (TPO Desarrollo de Aplicaciones II, 2.º cuatrimestre 2026), integrado según el **contrato CORE v1**.

Alumnos y docentes ven el menú de cada sede, reservan un turno (el costo se reintegra al asistir) y compran productos con la billetera institucional. El admin del comedor carga menús, platos y turnos, y registra la asistencia.

- **Frontend:** https://balanced-creation-production-1fb0.up.railway.app
- **Backend:** https://modulo-comedor-tp-desarrollo-de-apps-2-production.up.railway.app (Swagger en `/docs`)
- **Vistas y arquitectura:** [docs/entrega-comedor-vistas-y-arquitectura.pdf](docs/entrega-comedor-vistas-y-arquitectura.pdf)

## Cómo correr el módulo

### Requisitos

- **Node.js 20.12 o superior** (`node --version`)
- npm (viene con Node)
- Git

No hace falta instalar una base de datos: el backend usa SQLite y crea los archivos solo.

### 1. Clonar el repositorio

```bash
git clone https://github.com/juanmaferreiro/Modulo-comedor-TP-desarrollo-de-apps-2.git
cd Modulo-comedor-TP-desarrollo-de-apps-2
```

### 2. Levantar el backend en modo demo

El modo demo simula CORE y Backoffice con datos preseteados. Es la forma más simple de ver el módulo funcionando, sin credenciales.

```bash
cd backend
npm install
npm run db:setup      # genera el cliente de Prisma y crea las bases core.db y demo.db
npm run dev:demo      # API en http://localhost:4001
```

Para comprobar que anda, abrí http://localhost:4001/health/ready (tiene que responder `"status":"ready"`) y http://localhost:4001/docs (Swagger).

### 3. Levantar el frontend

El portal ya no tiene selector de modo: siempre entra por el gateway de `VITE_CORE_GATEWAY_URL`. Para usarlo contra el backend demo, que responde las mismas rutas (`/api/v1/auth/*`, `/api/v1/wallets/me` y `/api/v1/dining/*`), creá `frontend/.env` con:

```
VITE_CORE_GATEWAY_URL=http://localhost:4001
```

En otra terminal:

```bash
cd frontend
npm install
npm run dev           # http://localhost:5173
```

Abrí http://localhost:5173 y entrá con uno de los usuarios de la demo.

### Usuarios de la demo

Contraseña de los tres: `uade1234`

| Usuario | Rol | Qué puede hacer |
|---|---|---|
| `sofia.perez@uade.edu.ar` | Alumno (saldo inicial $12.000) | Menú, reservas, compras |
| `martin.gomez@uade.edu.ar` | Docente (saldo inicial $9.000) | Menú, reservas, compras |
| `laura.admin@uade.edu.ar` | Admin comedor (`OPERATIONS_ADMIN`) | Control de asistencia y panel admin |

Para volver los datos de la demo al estado inicial: `npm run demo:reset` (en `backend`).

### 4. (Opcional) Modo integrado con CORE

El modo integrado usa el CORE y el Backoffice reales. Necesita las credenciales del módulo que da CORE.

Creá el archivo `backend/.env` (no se sube a Git):

```
CORE_CLIENT_ID=dining-service
CORE_CLIENT_SECRET=<el que dio CORE>
```

Y levantá:

```bash
cd backend
npm run dev           # API en http://localhost:4000, contra https://core-api-production-e458.up.railway.app
```

En el frontend, la pestaña **UADEnet integrado** hace el login contra CORE. Para recibir eventos por webhook, CORE necesita una URL pública HTTPS (ver [Despliegue](#despliegue-en-railway)).

## Dos modos, la misma lógica

| | Integrado (`core`) | Demo (`demo`) |
|---|---|---|
| Login y token | CORE (`/api/v1/auth/login`, JWT RS256 validado con JWKS) | CORE simulado dentro de la API, mismas rutas y payloads |
| Saldo y cobros | Billetera de CORE (`/internal/v1/wallets/...`) | Billetera simulada con las mismas reglas |
| Sedes, tarifa y perfil | Backoffice (REST con token de servicio + eventos `backoffice.*.v1`) | Datos preseteados (`backend/src/integrations/demo/data.ts`) |
| Eventos publicados | `POST /internal/v1/events` de CORE (outbox) | Se validan contra el catálogo y quedan en el outbox |
| Base de datos | `backend/prisma/core.db` | `backend/prisma/demo.db` (se carga sola al arrancar) |
| Puerto por defecto | 4000 | 4001 |

Los services no saben en qué modo corren: usan las interfaces de `backend/src/integrations/types.ts`, y `INTEGRATION_MODE` elige la implementación real o la simulada.

## Estructura

```
backend/
  src/
    routes/         rutas HTTP
    controllers/    validación (zod) y respuesta
    services/       reglas de negocio, outbox e inbox de eventos
    integrations/   core/ (CORE y Backoffice reales) · demo/ (simulados)
    worker.ts       publica eventos, reintenta reintegros, vence reservas
  prisma/           esquema y migraciones (SQLite)
  scripts/start.mjs arranque en producción (migra y levanta)
frontend/
  src/main.tsx      portal (React)
  src/api.ts        cliente HTTP (todo por el gateway de UADEnet)
docs/               arquitectura, PDF de entrega y pedidos a otros equipos
```

## Variables de entorno

Backend (`backend/.env`):

| Variable | Default | Uso |
|---|---|---|
| `INTEGRATION_MODE` | `core` | `core` o `demo` (los scripts de npm ya la setean) |
| `PORT` | 4000 / 4001 | Puerto |
| `CORE_URL` | En Railway: `https://core-api-production-e458.up.railway.app`. Fuera de Railway, **obligatoria** en modo integrado | CORE (tokens, wallet, eventos). Así un arranque local sin `.env` no crea reservas ni débitos en el entorno compartido |
| `PUBLIC_API_URL` | El origen de `PUBLIC_WEBHOOK_URL`, o `http://localhost:<PORT>` | URL pública que muestra el Swagger |
| `INTERNAL_CALENDAR_SERVICES` | `student,teacher,analytics` | Módulos que pueden leer `/internal/v1/reservations*` (nombre del token de servicio) |
| `INTERNAL_BILLING_SERVICES` | `analytics` | Módulos que pueden leer `/internal/v1/reports/billing*` y `/internal/v1/purchases/{id}` |
| `CORE_CLIENT_ID` / `CORE_CLIENT_SECRET` | `dining-service` / vacío | Credenciales del token de servicio (las da CORE, nunca en Git) |
| `CORE_JWT_ISSUER` / `CORE_JWT_AUDIENCE` | `CORE_URL` / `uadenet` | Validación local del JWT |
| `STARTER_CATALOG` | `true` | Modo integrado: precarga un menú con fotos y turnos por sede de Backoffice para hoy y los próximos 3 días, solo donde el admin no cargó nada. `false` lo apaga |
| `CORS_ORIGINS` | `https://balanced-creation-production-1fb0.up.railway.app,http://localhost:5173` | Orígenes del frontend (separados por coma). Se devuelve el origin exacto con credenciales, nunca `*` |
| `CORE_GATEWAY_SECRET` | vacío | Secreto de la firma `X-Core-Signature` del gateway (lo da CORE, nunca en Git). Si está, las rutas de usuario solo aceptan requests firmadas por el gateway |
| `CORE_GATEWAY_MAX_SKEW_MS` | `300000` | Diferencia máxima con `X-Core-Timestamp` (5 minutos) |
| `PUBLIC_WEBHOOK_URL` | vacío | URL pública de `/internal/v1/webhooks/core-events` para suscribirse a eventos |
| `CORE_WEBHOOK_SECRET` | vacío | Secreto HMAC extra (los de cada suscripción se guardan en la base) |
| `EVENTS_TRANSPORT` | `webhook` | `webhook` o `amqp` |
| `AMQP_URL` / `AMQP_QUEUE` | vacío / `dining.backoffice-sync.v1` | Consumo por RabbitMQ |
| `BACKOFFICE_URL` | En Railway: `https://backend-integracion-41b2dbda.up.railway.app`. Fuera de Railway, **obligatoria** en modo integrado | Backoffice (se consulta directo, sin el gateway) |
| `BACKOFFICE_RATE_TTL_MS` | `60000` | Cada cuánto se relee la tarifa de Backoffice si no llega `backoffice.rate.changed.v1` (máximo que tarda en verse un cambio de precio) |
| `BACKOFFICE_FRESH_CHECK_TIMEOUT_MS` | `3000` | Cuánto se espera la relectura de la sede antes de reservar, comprar o crear turnos; pasado ese tiempo se usa la copia local |
| `BACKOFFICE_USER_PATH`, `BACKOFFICE_SITES_PATH`, `BACKOFFICE_LOCATIONS_PATH`, `BACKOFFICE_RATES_PATH` | `/internal/v1/...` | Rutas internas de Backoffice |
| `DINING_PURCHASE_CONCEPT` | `DINING_PURCHASE` | `concept` de las compras |
| `CORE_DATABASE_URL` / `DEMO_DATABASE_URL` | `file:./core.db` / `file:./demo.db` | Base de cada modo |

Frontend (se leen al compilar):

| Variable | Default |
|---|---|
| `VITE_CORE_GATEWAY_URL` | En el build publicado: `https://core-api-production-e458.up.railway.app`. En `npm run dev`: `http://localhost:4000` (indicarla en `frontend/.env` para usar otro gateway) |

## Despliegue en Railway

Servicios del proyecto, todos desde este repo. En cada uno: **Settings → Root Directory** y **Config file path** (el config no sigue al Root Directory). Puerto: `8080`, con la variable `PORT=8080`.

| Servicio | Root Directory | Config file path | Volumen |
|---|---|---|---|
| Backend integrado | `/backend` | `/backend/railway.json` | montado en `/data` |
| Backend demo (opcional) | `/backend` | `/backend/railway.json` | montado en `/data` |
| Frontend | `/frontend` | `/frontend/railway.json` | no |

Variables del backend integrado:

```
INTEGRATION_MODE=core
PORT=8080
CORE_DATABASE_URL=file:/data/core.db
CORE_CLIENT_ID=dining-service
CORE_CLIENT_SECRET=<el que dio CORE>
CORE_GATEWAY_SECRET=<secreto de la firma del gateway, lo dio CORE>
PUBLIC_WEBHOOK_URL=https://<dominio del backend>/internal/v1/webhooks/core-events
```

Al arrancar, el backend registra en CORE una suscripción por webhook por cada evento que consume y guarda el `secret` de cada una en la base (CORE lo devuelve una sola vez). Si una suscripción ya existía sin secreto guardado, la da de baja y la vuelve a crear.

Backend demo: `INTEGRATION_MODE=demo`, `PORT=8080`, `DEMO_DATABASE_URL=file:/data/demo.db`.

Frontend: `PORT=8080` y `VITE_CORE_GATEWAY_URL=https://core-api-production-e458.up.railway.app`. El portal publicado no tiene acceso a la demo.

El arranque (`npm run start:railway`) aplica las migraciones y levanta la API. Healthcheck: `/health/ready`.

## Endpoints

El gateway de CORE reescribe `/api/v1/dining/*` a `/api/v1/*`, por eso la API responde con los dos prefijos.

**Usuario** (token de usuario)
- `GET /sites`, `GET /rates/current`, `GET /profile/me`
- `GET /menus?siteId&date`, `GET /slots?siteId&date`
- `POST /reservations`, `GET /reservations/me`, `PATCH /reservations/:id/cancel`
- `POST /purchases`, `GET /purchases/me`
- `GET /calendar/me` (turnos para el calendario de los portales)

**Admin comedor** (permiso `dining:manage`, rol `OPERATIONS_ADMIN`): `/admin/menus`, `/admin/menu-items`, `/admin/slots`, `/admin/reservations`, `/admin/attendance`, `/admin/purchases` (retiro de pedidos con código), `/admin/dashboard`, `/admin/events/outbox`, `/admin/events/inbox`

**Internos** (token de servicio de otro módulo)
- `GET /internal/v1/reservations?userId&from&to` y `GET /internal/v1/reservations/:id`
- `GET /internal/v1/purchases/:id`
- Para Analítica (detalle en [docs/analitica-facturacion.md](docs/analitica-facturacion.md)):
  - `GET /internal/v1/reports/billing/daily?from&to[&siteId]` (facturación total por día)
  - `GET /internal/v1/reports/billing/transactions?from&to[&siteId&kind&cursor&limit]` (todos los movimientos)
  - `GET /internal/v1/reports/billing?from&to[&siteId]` (facturación por sede)
- `GET|POST /internal/v1/webhooks/core-events` (recepción de eventos de CORE)

**Health:** `GET /health/live`, `GET /health/ready`

## Eventos

| Publica | `data` |
|---|---|
| `dining.reservation.created.v1` | `reservationId, userId, siteId, slotAt, amount, currency` |
| `dining.reservation.cancelled.v1` | `reservationId, userId, slotAt, cancelledAt` (+ opcional `reason`: `USER` o `NO_SHOW`) |
| `dining.attendance.recorded.v1` | `reservationId, userId, attendedAt` (+ opcionales `siteId, refundAmount, currency`) |
| `dining.purchase.completed.v1` | `purchaseId, userId, siteId, total, currency` (+ opcional `items`) |

Consume: `backoffice.rate.changed.v1`, `backoffice.location.upserted.v1`, `backoffice.user.upserted.v1`, `backoffice.user.disabled.v1`. El evento avisa y el dato se vuelve a leer por REST de Backoffice.

Con `reason: "NO_SHOW"`, CORE le manda al alumno una notificación de que la reserva se canceló por ausencia y que el cobro no se reintegra. Con `USER` no hay aviso.

## Reglas de negocio

- El costo de la reserva lo define Backoffice, se muestra antes de reservar y queda fijado en la reserva.
- Al reservar se debita `DINING_RESERVATION` con `externalReference=reservation/{id}` e `Idempotency-Key` propia. Las compras se debitan con `DINING_PURCHASE`.
- Al registrar la asistencia se revierte el débito sin `amount` (el total exacto). `ALREADY_REVERSED` cuenta como éxito; si CORE no responde, el reintegro se reintenta.
- Tolerancia de 10 minutos desde el inicio del turno para registrar la asistencia. Si vence, la reserva se cancela (`NO_SHOW`), libera el cupo y no se reintegra.
- Máximo 2 reservas activas por persona en un mismo turno; sin cupo o fuera de la ventana de hoy a 3 días no se puede reservar.
- El cupo de un turno no puede quedar por debajo de sus reservas activas.
- Precios, cantidades y cupos tienen que ser positivos; los montos viajan como string con dos decimales.
- Solo se compran productos disponibles de un menú activo de la sede elegida.

## Problemas comunes

- **"No se pudo conectar con UADEnet" en el login local:** revisá `VITE_CORE_GATEWAY_URL` en `frontend/.env` y que ese backend esté corriendo (para la demo, `npm run dev:demo` en `backend`).
- **Error de Prisma al arrancar:** corré `npm run db:setup` en `backend`. Si dice `EPERM`, cerrá los servidores del backend y volvé a correrlo.
- **El puerto ya está en uso:** cambiá `PORT` (backend) o usá `npm run dev -- --port 5174` (frontend).

## Documentación adicional

- [docs/architecture.md](docs/architecture.md): arquitectura y flujos.
- [docs/entrega-comedor-vistas-y-arquitectura.pdf](docs/entrega-comedor-vistas-y-arquitectura.pdf): capturas por vista y arquitectura.
- [docs/pedidos-integracion.md](docs/pedidos-integracion.md): datos y preguntas para CORE y los otros módulos.
