# Modulo-comedor-TP-desarrollo-de-apps-2

Modulo del comedor universitario para el TPO de Desarrollo de Aplicaciones II.

## Alcance

- Registro e ingreso con mail institucional y contraseña.
- Consulta de sedes.
- Consulta de menu por sede y fecha.
- Visualizacion de platos con imagenes locales.
- Consulta de turnos disponibles.
- Reserva de turno con descuento de saldo institucional.
- Carrito lateral con confirmacion antes de comprar.
- Compra de productos del comedor con feedback y saldo institucional.
- Historial de reservas y movimientos.
- Panel admin para registrar asistencia.
- Panel admin para crear/modificar menus.
- Panel admin para agregar, modificar, ocultar y mostrar platos.
- Panel admin para seleccionar imagen local de cada plato.
- Panel admin para crear/modificar/activar/desactivar turnos.
- Dashboard operativo admin con reservas, asistencias, cupo y facturacion.
- Reintegro automatico del costo de reserva cuando el usuario asiste.

## Stack

- Frontend: React, Vite, TypeScript.
- Backend: Node.js, Express, TypeScript.
- Documentacion API: Postman.
- Persistencia local: SQLite + Prisma.
- Persistencia sugerida para despliegue/integracion final: PostgreSQL + Prisma.

## Estructura

```text
backend/   API REST del modulo comedor
frontend/  Portal web usuario/admin
docs/      Arquitectura y flujo de datos
postman/   Coleccion y environment de Postman
```

## Usuarios Demo

- Alumno: `sofia.perez@uade.edu.ar`
- Docente: `martin.gomez@uade.edu.ar`
- Admin comedor: `laura.admin@uade.edu.ar`

Password demo para los tres: `uade1234`

## Como ejecutar

Backend:

```bash
cd backend
npm install
npm run prisma:generate
npm run prisma:migrate
npm run prisma:seed
npm run dev
```

Frontend:

```bash
cd frontend
npm install
npm run dev
```

URLs:

- API: `http://localhost:4000`
- Frontend: `http://localhost:5173`

## Variables de entorno

Backend opcional:

```env
DATABASE_URL="file:./dev.db"
JWT_SECRET="uadenet-comedor-dev-secret"
PORT=4000
```

Frontend opcional:

```env
VITE_API_URL=http://localhost:4000
```

## Reglas de negocio implementadas

- El usuario solo puede ingresar con mail `@uade.edu.ar`.
- El registro exige mail `@uade.edu.ar` y contraseña de al menos 8 caracteres.
- El costo de reserva se informa antes de confirmar.
- La reserva descuenta saldo institucional.
- No se puede reservar sin saldo suficiente.
- No se puede reservar si el turno no tiene cupo.
- No se puede duplicar reserva activa para el mismo turno.
- Las compras descuentan saldo institucional.
- La asistencia reintegra el costo de reserva.
- Todo debito o credito genera una transaccion auditable.

## Administracion de comedor

- Crear y modificar menus por sede y fecha.
- Activar o desactivar menus sin borrado fisico.
- Agregar platos a un menu.
- Modificar nombre, descripcion, categoria, precio y disponibilidad de platos.
- Ocultar o mostrar platos sin perder historial de compras.
- Crear y modificar turnos por sede y fecha.
- Activar o desactivar turnos sin borrar reservas historicas.
- Registrar asistencia de reservas activas.
- Consultar metricas operativas del dia.

## Integraciones mockeadas

- CORE: login, token y saldo institucional.
- Backoffice Administrativo: costo de reserva y sedes.
- Analitica Institucional: eventos preparados conceptualmente desde reserva, compra y asistencia.

## Base de datos

El modelo Prisma esta en `backend/prisma/schema.prisma` y genera una base local en `backend/prisma/dev.db`.

El seed inicial esta en `backend/prisma/seed.ts` e incluye:

- usuarios demo
- sedes
- turnos
- menus
- platos
- imagenes locales de platos

Para una integracion final con PostgreSQL, cambiar el provider de Prisma a `postgresql`, actualizar `DATABASE_URL` y ejecutar nuevamente migraciones.

## Documentacion Postman

Importar en Postman:

- `postman/UADEnet-Comedor.postman_collection.json`
- `postman/UADEnet-Comedor.postman_environment.json`

## Documentacion adicional

- `docs/architecture.md`
