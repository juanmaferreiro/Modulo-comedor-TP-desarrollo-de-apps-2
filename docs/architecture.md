# Arquitectura y Flujo de Datos

## Vision general

El Sistema de Comedor es un modulo de UADEnet orientado a reservas, menus y pagos con saldo institucional.

```text
React Frontend
  -> Express API
    -> Dominio Comedor
      -> Prisma ORM
        -> SQLite local
      -> Auth Mock CORE
      -> Wallet Mock CORE
      -> Pricing Mock Backoffice
      -> Event Mock Analitica
```

## Componentes

- Frontend: portal de usuario y panel admin.
- Backend API: valida datos, aplica reglas de negocio y expone contratos REST.
- Prisma ORM: implementa la persistencia real del modulo.
- SQLite local: almacena usuarios, sedes, menus, platos, turnos, reservas, asistencias, compras y transacciones para la demo.
- Auth mock: simula autenticacion del modulo CORE.
- Wallet mock: simula saldo institucional del modulo CORE.
- Pricing mock: simula costo de reserva configurado en Backoffice Administrativo.
- Postman: documenta y permite probar los endpoints.

## Flujo de registro e ingreso

1. El usuario crea cuenta con nombre, mail `@uade.edu.ar` y contraseña.
2. El backend valida dominio institucional y longitud minima.
3. La contraseña se guarda hasheada.
4. El login compara la contraseña ingresada contra el hash.
5. El backend emite un token JWT sin exponer datos sensibles.

## Flujo de reserva

1. El usuario inicia sesion con mail institucional y contraseña.
2. El frontend consulta sedes, menus y turnos.
3. El usuario selecciona un turno.
4. El backend informa el costo de reserva en el listado de turnos.
5. Al confirmar, el backend valida cupo y saldo.
6. Se crea la reserva.
7. Se descuenta saldo institucional.
8. Se registra una transaccion de debito.
9. El frontend actualiza saldo e historial.

## Flujo de asistencia

1. El admin comedor consulta reservas por sede y fecha.
2. El admin registra asistencia de una reserva activa.
3. El backend marca la reserva como `ATTENDED`.
4. El backend reintegra el costo de reserva.
5. Se registra una transaccion de credito.

## Flujo de compra

1. El usuario consulta el menu disponible.
2. El usuario agrega productos al carrito lateral.
3. El usuario confirma la compra antes de debitar saldo.
4. El backend calcula el total.
5. El backend valida saldo suficiente.
6. Se crea la compra y su detalle.
7. Se descuenta saldo institucional.
8. Se registra una transaccion de debito.

## Flujo admin de menu

1. El admin comedor selecciona sede y fecha.
2. El frontend consulta menus del dia.
3. El admin crea o modifica el menu.
4. El admin agrega platos con categoria, descripcion, precio, imagen local y disponibilidad.
5. El backend persiste los cambios en PostgreSQL.
6. Los usuarios ven solo menus activos y platos disponibles.

## Flujo admin de turnos

1. El admin comedor selecciona sede y fecha.
2. El frontend consulta turnos configurados.
3. El admin crea o modifica horarios y cupos.
4. El backend persiste los cambios.
5. La reserva de usuario calcula cupos disponibles en base a reservas activas.

## Eventos para integracion futura

- `DiningReservationCreated`
- `DiningPurchaseCreated`
- `DiningAttendanceRegistered`
- `WalletDebited`
- `WalletCredited`

## Decision tecnica

El modulo usa SQLite + Prisma para persistencia real local sin depender de Docker/PostgreSQL instalado. Las integraciones externas siguen mockeadas porque los modulos CORE, Backoffice y Analitica no estan implementados dentro de este alcance. Para despliegue o integracion final puede migrarse a PostgreSQL manteniendo Prisma y los contratos HTTP.
