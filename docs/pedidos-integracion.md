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
| `dining.reservation.cancelled.v1` | `reservationId, userId, slotAt, cancelledAt` | `GET /internal/v1/reservations/{reservationId}` |
| `dining.attendance.recorded.v1` | `reservationId, userId, attendedAt` y, **opcionales nuevos**, `siteId, refundAmount, currency` | `GET /internal/v1/reservations/{reservationId}` |
| `dining.purchase.completed.v1` (**nuevo**, pedimos el alta en el catálogo) | `purchaseId, userId, siteId, total, currency, completedAt` | `GET /internal/v1/purchases/{purchaseId}` |

### Preguntas

1. **Concept de las compras:** `DINING_PURCHASE` no está en el enum de `concept` de `POST /internal/v1/wallets/{userId}/debits`, así que toda compra en el comedor da 400. ¿Lo agregan, o qué concept del catálogo usamos?
2. **Catálogo:** ¿pueden dar de alta `dining.purchase.completed.v1` y sumar `siteId`, `refundAmount` y `currency` como opcionales en `dining.attendance.recorded.v1`? Los dos los necesita Analítica para la facturación por sede.
3. **Refresh de sesión:** la cookie de refresh es `SameSite=Lax` y nuestro frontend está en otro dominio. ¿El refresh funciona así, o la sesión se corta a los 15 minutos?
4. **Aviso al alumno:** cuando una reserva se cancela por ausencia, el cobro no se devuelve. ¿Pueden generar una notificación a partir de `dining.reservation.cancelled.v1`? Si no, ¿nos dan `notifications:write`?

Gracias!

### Pedido aparte, por privado

Hola! ¿Nos pasan las credenciales de los usuarios de prueba STUDENT y TEACHER? ¿Y podrían crear uno con rol `OPERATIONS_ADMIN` para probar el panel del comedor? Gracias!

---

## Para Backoffice

1. **Token del CORE real:** hoy (05/11) `GET /internal/v1/sites`, `/locations` y `/rates` responden `401 UNAUTHORIZED` ("Falta un token válido de CORE") con nuestro token de servicio del CORE de Railway (`iss = https://core-api-production-e458.up.railway.app`, `sub = service:dining`). No es por el permiso `backoffice:read`, que dijeron que queda apagado: el token no pasa la validación. ¿Están validando contra el JWKS de ese CORE?

Ya respondido:
- `GET /internal/v1/locations?type=COMEDOR` y `GET /internal/v1/rates?rateType=DINING_RESERVATION`: las publican y avisan. Ya las usamos.
- `type` opcional en `backoffice.location.upserted.v1`: lo agregan cuando CORE lo acepte en el catálogo (card #86). Ya lo leemos si viene.

---

## Para Analítica

¿Van a calcular la facturación por sede con nuestros eventos, o con `GET /internal/v1/reports/billing?from=YYYY-MM-DD&to=YYYY-MM-DD`, que ya la devuelve calculada por sede?

---

## Para Calendario (portales)

¿Van a leer los turnos con `GET /internal/v1/reservations?userId=&from=&to=` o con los eventos `dining.reservation.created.v1` y `dining.reservation.cancelled.v1`?
