# Comedor (Dining): datos y preguntas para la integración

## Para CORE

### Lo que les pasamos

Hola! Somos Comedor (Dining). Ya actualizamos `iss` a la URL de Railway y autorizamos por `permissions` del JWT (`dining:manage` para el admin del comedor). Les pasamos nuestros datos:

| Dato | Valor |
|---|---|
| Módulo / cliente | `dining` / `dining-service` |
| `DINING_SERVICE_URL` (gateway) | `https://modulo-comedor-tp-desarrollo-de-apps-2-production.up.railway.app` |
| Origen del frontend (CORS) | `https://balanced-creation-production-1fb0.up.railway.app` |
| URL del webhook | `https://modulo-comedor-tp-desarrollo-de-apps-2-production.up.railway.app/internal/v1/webhooks/core-events` |
| Health checks | `/health/live` y `/health/ready` |
| Swagger | `https://modulo-comedor-tp-desarrollo-de-apps-2-production.up.railway.app/docs` |

**Permisos para `dining-service`:** hoy tenemos `events:publish`, `wallet:debit:any` y `webhooks:manage`. Nos falta **`backoffice:read`**, que lo piden las lecturas internas de Backoffice.

**Eventos a los que nos suscribimos por webhook:** `backoffice.rate.changed.v1`, `backoffice.location.upserted.v1`, `backoffice.user.upserted.v1` y `backoffice.user.disabled.v1`.

**Eventos que publicamos:**

| `eventType` | `data` | Ruta para releer (token de servicio) |
|---|---|---|
| `dining.reservation.created.v1` | `reservationId, userId, siteId, slotAt, amount, currency` | `GET /internal/v1/reservations/{reservationId}` |
| `dining.reservation.cancelled.v1` | `reservationId, userId, slotAt, cancelledAt` y, opcional, `reason` (`USER` o `NO_SHOW`) | `GET /internal/v1/reservations/{reservationId}` |
| `dining.attendance.recorded.v1` | `reservationId, userId, attendedAt` y, opcionales, `siteId, refundAmount, currency` | `GET /internal/v1/reservations/{reservationId}` |
| `dining.purchase.completed.v1` | `purchaseId, userId, siteId, total, currency` y, opcional, `items` | `GET /internal/v1/purchases/{purchaseId}` |

### Preguntas

1. **Refresh de sesión:** la cookie de refresh es `SameSite=Lax` y nuestro frontend está en otro dominio. ¿El refresh funciona así, o la sesión se corta a los 15 minutos?

Gracias!

### Ya respondido por CORE (23/11)

- **Gateway:** `DINING_SERVICE_URL` cargada; `/api/v1/dining/<ruta>` nos llega como `/api/v1/<ruta>`. CORS habilitado para el frontend.
- **Firma del gateway:** cada request trae `X-Core-Signature` (HMAC-SHA256 de método, ruta, `sub`, `X-Correlation-Id` y `X-Core-Timestamp`). El secreto va en `CORE_GATEWAY_SECRET` (Railway, nunca en Git). Ya la validamos.
- **Webhook:** dominio habilitado. Registramos las suscripciones al arrancar con el token de `dining-service` y guardamos el `secret` de cada una.

### Ya respondido por CORE (11/11)

- **Concept de las compras:** agregaron `DINING_PURCHASE`. Las reservas siguen con `DINING_RESERVATION`.
- **Catálogo:** `dining.purchase.completed.v1` dado de alta (obligatorios `purchaseId, userId, siteId, total, currency`; `items` opcional). Los opcionales de `dining.attendance.recorded.v1` se aceptan y se distribuyen sin cambios.
- **Aviso al alumno:** CORE lo genera a partir de `dining.reservation.cancelled.v1` solo cuando viene `reason: "NO_SHOW"`. No hace falta `notifications:write`.

### Pedido aparte, por privado

Hola! ¿Nos pasan las credenciales de los usuarios de prueba STUDENT y TEACHER? ¿Y podrían crear uno con rol `OPERATIONS_ADMIN` para probar el panel del comedor? Gracias!

---

## Para Backoffice

1. **Ejemplo de respuesta:** mientras no podamos entrar con el token real, ¿nos pasan un JSON de ejemplo de `GET /internal/v1/locations?type=COMEDOR` y de `GET /internal/v1/rates?rateType=DINING_RESERVATION` con datos reales de su despliegue? Así verificamos nuestro mapeo antes del 18/11.

Respuesta a su duda (un comedor por sede): **sí, uno por sede nos sirve.** Los cupos los manejamos nosotros por turno; del espacio `COMEDOR` usamos su `locationId` y su `capacity` como referencia.

Resuelto (03/12, I-26): la tarifa `DINING_RESERVATION` es POR_SEDE. Guardamos cada tarifa con su `siteId` (vacío = global), por evento y por REST, y cobramos la de la sede del turno o, si no tiene, la global. `GET /rates/current?siteId=` devuelve la de esa sede.

Ya respondido (23/11): la URL de integración es `https://backend-integracion-41b2dbda.up.railway.app` (card #104). Con nuestro token real de CORE, `/sites`, `/locations?type=COMEDOR` y `/rates?rateType=DINING_RESERVATION` responden 200. La URL vieja (`backend-production-e464`) devuelve 401. La ficha (`GET /internal/v1/users/{userId}`) pide además `backoffice:people:read`, que `dining-service` no tiene: da 403 y mostramos el email del token. Pedido a CORE por la card #78.

Ya respondido (09/11):
- `GET /internal/v1/locations?type=COMEDOR` (también acepta `siteId`) y `GET /internal/v1/rates?rateType=DINING_RESERVATION`: publicadas en `https://backend-production-e464.up.railway.app`. Ya las usamos.
- Token: hasta la presentación del 18/11 su despliegue valida solo tokens del CORE simulado; después pasan al CORE real. Hasta entonces, el modo integrado no puede leer sedes ni tarifa (401).
- `backoffice:read` para `dining-service`: aprobado por Backoffice, falta que CORE lo confirme (card #78).
- `type` opcional en `backoffice.location.upserted.v1`: pedido a CORE (card #86). Ya lo leemos si viene; mientras tanto, el tipo sale de `GET /internal/v1/locations`.

---

## Para Analítica

Les pasamos los endpoints de facturación (por día, todas las transacciones y por sede). El detalle está en [analitica-facturacion.md](analitica-facturacion.md).

---

## Para Calendario (portales)

¿Van a leer los turnos con `GET /internal/v1/reservations?userId=&from=&to=` o con los eventos `dining.reservation.created.v1` y `dining.reservation.cancelled.v1`?
