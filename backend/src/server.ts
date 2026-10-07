import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import cors from "cors";
import express, { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";

const app = express();
const prisma = new PrismaClient();
const port = Number(process.env.PORT ?? 4000);
const jwtSecret = process.env.JWT_SECRET ?? "uadenet-comedor-dev-secret";
const reservationCost = 1500;

app.use(cors());
app.use(express.json());

type AuthUser = {
  id: number;
  name: string;
  email: string;
  role: string;
  balance: number;
};

function publicUser<T extends object>(user: T) {
  const safeUser = { ...user } as T & { passwordHash?: string };
  delete safeUser.passwordHash;
  return safeUser;
}

type AuthRequest = Request & { user?: AuthUser };

function parseDate(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

function toDateInput(value: Date) {
  return value.toISOString().slice(0, 10);
}

// Se puede reservar (y el admin cargar menus/turnos) desde hoy hasta 3 dias despues.
const BOOKING_WINDOW_DAYS = 3;

function todayInput() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
}

function bookingWindow() {
  const from = parseDate(todayInput());
  const to = new Date(from);
  to.setUTCDate(to.getUTCDate() + BOOKING_WINDOW_DAYS);
  return { from, to };
}

function isWithinBookingWindow(value: Date) {
  const { from, to } = bookingWindow();
  return value >= from && value <= to;
}

const outsideWindowMessage = `Solo se permiten fechas entre hoy y los proximos ${BOOKING_WINDOW_DAYS} dias`;

async function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;

  if (!header?.startsWith("Bearer ")) {
    res.status(401).json({ message: "Token requerido" });
    return;
  }

  try {
    const payload = jwt.verify(header.slice(7), jwtSecret) as { userId: number };
    const user = await prisma.user.findUnique({ where: { id: payload.userId } });

    if (!user) {
      res.status(401).json({ message: "Usuario inexistente" });
      return;
    }

    req.user = user;
    next();
  } catch {
    res.status(401).json({ message: "Token invalido" });
  }
}

function requireDiningAdmin(req: AuthRequest, res: Response, next: NextFunction) {
  if (req.user?.role !== "DINING_ADMIN") {
    res.status(403).json({ message: "Permisos insuficientes" });
    return;
  }

  next();
}

function asyncHandler(handler: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req as AuthRequest, res, next).catch(next);
  };
}

async function getSlotAvailability(slotId: number) {
  const slot = await prisma.diningSlot.findUnique({ where: { id: slotId } });

  if (!slot) return null;

  const reservedCount = await prisma.reservation.count({
    where: { slotId: slot.id, status: "RESERVED" }
  });

  return {
    ...slot,
    date: toDateInput(slot.date),
    reservationCost,
    reservedCount,
    availableSeats: Math.max(slot.capacity - reservedCount, 0)
  };
}

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "uadenet-comedor-api" });
});

app.post("/auth/register", asyncHandler(async (req, res) => {
  const body = z.object({
    name: z.string().min(2),
    email: z.string().email(),
    password: z.string().min(8)
  }).safeParse(req.body);

  if (!body.success) {
    res.status(400).json({ message: "Datos invalidos. La contraseña debe tener al menos 8 caracteres." });
    return;
  }

  if (!body.data.email.endsWith("@uade.edu.ar")) {
    res.status(403).json({ message: "Debe ingresar con mail institucional" });
    return;
  }

  const existingUser = await prisma.user.findUnique({ where: { email: body.data.email } });

  if (existingUser) {
    res.status(409).json({ message: "Ya existe una cuenta con ese mail" });
    return;
  }

  const passwordHash = await bcrypt.hash(body.data.password, 10);
  const user = await prisma.user.create({
    data: {
      name: body.data.name,
      email: body.data.email,
      passwordHash,
      role: "STUDENT",
      balance: 10000
    }
  });

  const token = jwt.sign({ userId: user.id, role: user.role }, jwtSecret, { expiresIn: "8h" });
  res.status(201).json({ token, user: publicUser(user) });
}));

app.post("/auth/login", asyncHandler(async (req, res) => {
  const body = z.object({ email: z.string().email(), password: z.string().min(1) }).safeParse(req.body);

  if (!body.success) {
    res.status(400).json({ message: "Email y contraseña requeridos" });
    return;
  }

  if (!body.data.email.endsWith("@uade.edu.ar")) {
    res.status(403).json({ message: "Debe ingresar con mail institucional" });
    return;
  }

  const user = await prisma.user.findUnique({ where: { email: body.data.email } });

  if (!user || !await bcrypt.compare(body.data.password, user.passwordHash)) {
    res.status(401).json({ message: "Credenciales invalidas" });
    return;
  }

  const token = jwt.sign({ userId: user.id, role: user.role }, jwtSecret, { expiresIn: "8h" });
  res.json({ token, user: publicUser(user) });
}));

app.get("/auth/me", requireAuth, asyncHandler(async (req, res) => {
  res.json({ user: req.user ? publicUser(req.user) : null });
}));

app.get("/campuses", requireAuth, asyncHandler(async (_req, res) => {
  const campuses = await prisma.campus.findMany({ where: { active: true }, orderBy: { name: "asc" } });
  res.json({ campuses });
}));

app.get("/menus", requireAuth, asyncHandler(async (req, res) => {
  const campusId = Number(req.query.campusId);
  const date = String(req.query.date ?? "");

  const menu = await prisma.menu.findFirst({
    where: { campusId, date: parseDate(date), active: true },
    include: { items: { where: { available: true }, orderBy: { id: "asc" } } }
  });

  if (!menu) {
    res.status(404).json({ message: "Menu no encontrado" });
    return;
  }

  res.json({ menu: { ...menu, date: toDateInput(menu.date) }, items: menu.items });
}));

app.get("/slots", requireAuth, asyncHandler(async (req, res) => {
  const campusId = Number(req.query.campusId);
  const date = String(req.query.date ?? "");

  const slots = await prisma.diningSlot.findMany({
    where: { active: true, campusId, date: parseDate(date) },
    orderBy: { startTime: "asc" }
  });

  const slotsWithAvailability = await Promise.all(slots.map((slot) => getSlotAvailability(slot.id)));
  res.json({ slots: slotsWithAvailability.filter(Boolean) });
}));

app.post("/reservations", requireAuth, asyncHandler(async (req, res) => {
  const body = z.object({ slotId: z.number().int().positive() }).safeParse(req.body);

  if (!body.success || !req.user) {
    res.status(400).json({ message: "Datos invalidos" });
    return;
  }

  const slot = await prisma.diningSlot.findUnique({ where: { id: body.data.slotId } });

  if (!slot || !slot.active) {
    res.status(404).json({ message: "Turno no encontrado" });
    return;
  }

  if (!isWithinBookingWindow(slot.date)) {
    res.status(422).json({ message: outsideWindowMessage });
    return;
  }

  const existingReservation = await prisma.reservation.findFirst({
    where: { userId: req.user.id, slotId: slot.id, status: "RESERVED" }
  });

  if (existingReservation) {
    res.status(409).json({ message: "El usuario ya tiene una reserva activa para este turno" });
    return;
  }

  const availability = await getSlotAvailability(slot.id);

  if (!availability || availability.availableSeats <= 0) {
    res.status(422).json({ message: "No hay cupo disponible" });
    return;
  }

  const currentUser = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });

  if (currentUser.balance < reservationCost) {
    res.status(422).json({ message: "Saldo insuficiente" });
    return;
  }

  const result = await prisma.$transaction(async (tx) => {
    const reservation = await tx.reservation.create({
      data: { userId: currentUser.id, slotId: slot.id, reservationCost }
    });
    const updatedUser = await tx.user.update({
      where: { id: currentUser.id },
      data: { balance: { decrement: reservationCost } }
    });
    await tx.walletTransaction.create({
      data: {
        userId: currentUser.id,
        type: "DEBIT",
        amount: reservationCost,
        reason: "Reserva de comedor",
        referenceType: "RESERVATION",
        referenceId: reservation.id
      }
    });

    return { reservation, remainingBalance: updatedUser.balance };
  });

  res.status(201).json(result);
}));

app.get("/reservations/me", requireAuth, asyncHandler(async (req, res) => {
  const reservations = await prisma.reservation.findMany({
    where: { userId: req.user!.id },
    include: { slot: { include: { campus: true } } },
    orderBy: { createdAt: "desc" }
  });

  res.json({
    reservations: reservations.map((reservation) => ({
      ...reservation,
      slot: { ...reservation.slot, date: toDateInput(reservation.slot.date) },
      campus: reservation.slot.campus
    }))
  });
}));

app.patch("/reservations/:id/cancel", requireAuth, asyncHandler(async (req, res) => {
  const reservation = await prisma.reservation.findUnique({ where: { id: Number(req.params.id) } });

  if (!reservation || reservation.userId !== req.user!.id) {
    res.status(404).json({ message: "Reserva no encontrada" });
    return;
  }

  if (reservation.status !== "RESERVED") {
    res.status(409).json({ message: "La reserva no puede cancelarse" });
    return;
  }

  const updatedReservation = await prisma.reservation.update({
    where: { id: reservation.id },
    data: { status: "CANCELLED" }
  });
  res.json({ reservation: updatedReservation });
}));

app.get("/wallet/me", requireAuth, asyncHandler(async (req, res) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  res.json({ balance: user.balance, currency: "ARS" });
}));

app.get("/wallet/transactions", requireAuth, asyncHandler(async (req, res) => {
  const transactions = await prisma.walletTransaction.findMany({
    where: { userId: req.user!.id },
    orderBy: { createdAt: "desc" }
  });
  res.json({ transactions });
}));

app.post("/purchases", requireAuth, asyncHandler(async (req, res) => {
  const body = z.object({
    campusId: z.number().int().positive(),
    items: z.array(z.object({ menuItemId: z.number().int().positive(), quantity: z.number().int().positive() })).min(1)
  }).safeParse(req.body);

  if (!body.success || !req.user) {
    res.status(400).json({ message: "Datos invalidos" });
    return;
  }

  const menuItems = await prisma.menuItem.findMany({
    where: { id: { in: body.data.items.map((item) => item.menuItemId) }, available: true }
  });

  if (menuItems.length !== body.data.items.length) {
    res.status(404).json({ message: "Uno o mas productos no existen" });
    return;
  }

  const items = body.data.items.map((requestedItem) => {
    const menuItem = menuItems.find((item) => item.id === requestedItem.menuItemId)!;
    return { menuItem, quantity: requestedItem.quantity, subtotal: menuItem.price * requestedItem.quantity };
  });
  const total = items.reduce((sum, item) => sum + item.subtotal, 0);
  const currentUser = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });

  if (currentUser.balance < total) {
    res.status(422).json({ message: "Saldo insuficiente" });
    return;
  }

  const result = await prisma.$transaction(async (tx) => {
    const purchase = await tx.purchase.create({ data: { userId: currentUser.id, campusId: body.data.campusId, total } });
    const createdItems = await Promise.all(items.map((item) => tx.purchaseItem.create({
      data: {
        purchaseId: purchase.id,
        menuItemId: item.menuItem.id,
        quantity: item.quantity,
        unitPrice: item.menuItem.price,
        subtotal: item.subtotal
      }
    })));
    const updatedUser = await tx.user.update({ where: { id: currentUser.id }, data: { balance: { decrement: total } } });
    await tx.walletTransaction.create({
      data: { userId: currentUser.id, type: "DEBIT", amount: total, reason: "Compra en comedor", referenceType: "PURCHASE", referenceId: purchase.id }
    });

    return { purchase, items: createdItems, remainingBalance: updatedUser.balance };
  });

  res.status(201).json(result);
}));

app.get("/purchases/me", requireAuth, asyncHandler(async (req, res) => {
  const purchases = await prisma.purchase.findMany({
    where: { userId: req.user!.id },
    include: { items: { include: { menuItem: true } }, campus: true },
    orderBy: { createdAt: "desc" }
  });
  res.json({ purchases });
}));

const menuPayload = z.object({
  campusId: z.number().int().positive(),
  date: z.string().min(10).refine((value) => isWithinBookingWindow(parseDate(value)), outsideWindowMessage),
  title: z.string().min(3),
  active: z.boolean().optional()
});

const menuItemPayload = z.object({
  name: z.string().min(2),
  description: z.string().min(2),
  category: z.enum(["MAIN", "DRINK", "DESSERT", "SNACK"]),
  price: z.number().int().positive(),
  imageUrl: z.string().optional(),
  available: z.boolean().optional()
});

const slotPayload = z.object({
  campusId: z.number().int().positive(),
  date: z.string().min(10).refine((value) => isWithinBookingWindow(parseDate(value)), outsideWindowMessage),
  startTime: z.string().min(4),
  endTime: z.string().min(4),
  capacity: z.number().int().positive(),
  active: z.boolean().optional()
});

app.get("/admin/menus", requireAuth, requireDiningAdmin, asyncHandler(async (req, res) => {
  const campusId = Number(req.query.campusId);
  const date = String(req.query.date ?? "");
  const menus = await prisma.menu.findMany({
    where: { campusId, date: parseDate(date) },
    include: { items: { orderBy: { id: "asc" } }, campus: true },
    orderBy: { id: "asc" }
  });

  res.json({ menus: menus.map((menu) => ({ ...menu, date: toDateInput(menu.date) })) });
}));

app.post("/admin/menus", requireAuth, requireDiningAdmin, asyncHandler(async (req, res) => {
  const body = menuPayload.extend({ items: z.array(menuItemPayload).optional() }).safeParse(req.body);

  if (!body.success) {
    res.status(400).json({ message: body.error.issues[0]?.message === outsideWindowMessage ? outsideWindowMessage : "Datos invalidos" });
    return;
  }

  const menu = await prisma.menu.create({
    data: {
      campusId: body.data.campusId,
      date: parseDate(body.data.date),
      title: body.data.title,
      active: body.data.active ?? true,
      items: body.data.items ? { create: body.data.items.map((item) => ({ ...item, imageUrl: item.imageUrl ?? "", available: item.available ?? true })) } : undefined
    },
    include: { items: true }
  });
  res.status(201).json({ menu: { ...menu, date: toDateInput(menu.date) }, items: menu.items });
}));

app.put("/admin/menus/:id", requireAuth, requireDiningAdmin, asyncHandler(async (req, res) => {
  const body = menuPayload.safeParse(req.body);

  if (!body.success) {
    res.status(400).json({ message: body.error.issues[0]?.message === outsideWindowMessage ? outsideWindowMessage : "Datos invalidos" });
    return;
  }

  const menu = await prisma.menu.update({
    where: { id: Number(req.params.id) },
    data: { campusId: body.data.campusId, date: parseDate(body.data.date), title: body.data.title, active: body.data.active ?? true },
    include: { items: true }
  });
  res.json({ menu: { ...menu, date: toDateInput(menu.date) }, items: menu.items });
}));

app.patch("/admin/menus/:id/status", requireAuth, requireDiningAdmin, asyncHandler(async (req, res) => {
  const body = z.object({ active: z.boolean() }).safeParse(req.body);

  if (!body.success) {
    res.status(400).json({ message: "Datos invalidos" });
    return;
  }

  const menu = await prisma.menu.update({ where: { id: Number(req.params.id) }, data: { active: body.data.active } });
  res.json({ menu: { ...menu, date: toDateInput(menu.date) } });
}));

app.post("/admin/menus/:menuId/items", requireAuth, requireDiningAdmin, asyncHandler(async (req, res) => {
  const body = menuItemPayload.safeParse(req.body);

  if (!body.success) {
    res.status(400).json({ message: "Datos invalidos" });
    return;
  }

  const item = await prisma.menuItem.create({
    data: { menuId: Number(req.params.menuId), ...body.data, imageUrl: body.data.imageUrl ?? "", available: body.data.available ?? true }
  });
  res.status(201).json({ item });
}));

app.put("/admin/menu-items/:id", requireAuth, requireDiningAdmin, asyncHandler(async (req, res) => {
  const body = menuItemPayload.safeParse(req.body);

  if (!body.success) {
    res.status(400).json({ message: "Datos invalidos" });
    return;
  }

  const item = await prisma.menuItem.update({
    where: { id: Number(req.params.id) },
    data: { ...body.data, imageUrl: body.data.imageUrl ?? "", available: body.data.available ?? true }
  });
  res.json({ item });
}));

app.patch("/admin/menu-items/:id/status", requireAuth, requireDiningAdmin, asyncHandler(async (req, res) => {
  const body = z.object({ available: z.boolean() }).safeParse(req.body);

  if (!body.success) {
    res.status(400).json({ message: "Datos invalidos" });
    return;
  }

  const item = await prisma.menuItem.update({ where: { id: Number(req.params.id) }, data: { available: body.data.available } });
  res.json({ item });
}));

app.get("/admin/slots", requireAuth, requireDiningAdmin, asyncHandler(async (req, res) => {
  const campusId = Number(req.query.campusId);
  const date = String(req.query.date ?? "");
  const slots = await prisma.diningSlot.findMany({ where: { campusId, date: parseDate(date) }, orderBy: { startTime: "asc" } });
  const slotsWithAvailability = await Promise.all(slots.map((slot) => getSlotAvailability(slot.id)));
  res.json({ slots: slotsWithAvailability.filter(Boolean) });
}));

app.post("/admin/slots", requireAuth, requireDiningAdmin, asyncHandler(async (req, res) => {
  const body = slotPayload.safeParse(req.body);

  if (!body.success) {
    res.status(400).json({ message: body.error.issues[0]?.message === outsideWindowMessage ? outsideWindowMessage : "Datos invalidos" });
    return;
  }

  const slot = await prisma.diningSlot.create({ data: { ...body.data, date: parseDate(body.data.date), active: body.data.active ?? true } });
  res.status(201).json({ slot: { ...slot, date: toDateInput(slot.date) } });
}));

app.put("/admin/slots/:id", requireAuth, requireDiningAdmin, asyncHandler(async (req, res) => {
  const body = slotPayload.safeParse(req.body);

  if (!body.success) {
    res.status(400).json({ message: body.error.issues[0]?.message === outsideWindowMessage ? outsideWindowMessage : "Datos invalidos" });
    return;
  }

  const slot = await prisma.diningSlot.update({
    where: { id: Number(req.params.id) },
    data: { ...body.data, date: parseDate(body.data.date), active: body.data.active ?? true }
  });
  res.json({ slot: { ...slot, date: toDateInput(slot.date) } });
}));

app.patch("/admin/slots/:id/status", requireAuth, requireDiningAdmin, asyncHandler(async (req, res) => {
  const body = z.object({ active: z.boolean() }).safeParse(req.body);

  if (!body.success) {
    res.status(400).json({ message: "Datos invalidos" });
    return;
  }

  const slot = await prisma.diningSlot.update({ where: { id: Number(req.params.id) }, data: { active: body.data.active } });
  res.json({ slot: { ...slot, date: toDateInput(slot.date) } });
}));

app.get("/admin/reservations", requireAuth, requireDiningAdmin, asyncHandler(async (req, res) => {
  const campusId = Number(req.query.campusId);
  const date = String(req.query.date ?? "");
  const reservations = await prisma.reservation.findMany({
    where: { slot: { campusId, date: parseDate(date) } },
    include: { user: { select: { id: true, name: true, email: true, role: true, balance: true } }, slot: true },
    orderBy: { createdAt: "desc" }
  });

  res.json({ reservations: reservations.map((reservation) => ({ ...reservation, slot: { ...reservation.slot, date: toDateInput(reservation.slot.date) } })) });
}));

app.post("/admin/attendance", requireAuth, requireDiningAdmin, asyncHandler(async (req, res) => {
  const body = z.object({ reservationId: z.number().int().positive() }).safeParse(req.body);

  if (!body.success || !req.user) {
    res.status(400).json({ message: "Datos invalidos" });
    return;
  }

  const reservation = await prisma.reservation.findUnique({ where: { id: body.data.reservationId } });

  if (!reservation) {
    res.status(404).json({ message: "Reserva no encontrada" });
    return;
  }

  if (reservation.status !== "RESERVED") {
    res.status(409).json({ message: "La reserva no esta activa" });
    return;
  }

  const result = await prisma.$transaction(async (tx) => {
    const attendance = await tx.attendance.create({
      data: { reservationId: reservation.id, validatedByUserId: req.user!.id }
    });
    const updatedReservation = await tx.reservation.update({
      where: { id: reservation.id },
      data: { status: "ATTENDED", refundedAt: new Date() }
    });
    const updatedUser = await tx.user.update({
      where: { id: reservation.userId },
      data: { balance: { increment: reservation.reservationCost } }
    });
    await tx.walletTransaction.create({
      data: {
        userId: reservation.userId,
        type: "CREDIT",
        amount: reservation.reservationCost,
        reason: "Reintegro por asistencia al comedor",
        referenceType: "ATTENDANCE",
        referenceId: attendance.id
      }
    });

    return { attendance, reservation: updatedReservation, refundAmount: reservation.reservationCost, updatedBalance: updatedUser.balance };
  });

  res.status(201).json(result);
}));

app.get("/admin/dashboard", requireAuth, requireDiningAdmin, asyncHandler(async (req, res) => {
  const campusId = Number(req.query.campusId);
  const date = String(req.query.date ?? "");
  const day = parseDate(date);
  const slots = await prisma.diningSlot.findMany({ where: { campusId, date: day }, select: { id: true, capacity: true } });
  const slotIds = slots.map((slot) => slot.id);
  const reservationsTotal = await prisma.reservation.count({ where: { slotId: { in: slotIds } } });
  const reservationsAttended = await prisma.reservation.count({ where: { slotId: { in: slotIds }, status: "ATTENDED" } });
  const purchases = await prisma.purchase.findMany({ where: { campusId, createdAt: { gte: day, lt: new Date(day.getTime() + 24 * 60 * 60 * 1000) } } });
  const purchaseRevenue = purchases.reduce((sum, purchase) => sum + purchase.total, 0);

  res.json({
    reservationsTotal,
    reservationsAttended,
    totalCapacity: slots.reduce((sum, slot) => sum + slot.capacity, 0),
    purchasesTotal: purchases.length,
    purchaseRevenue
  });
}));

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  res.status(500).json({ message: "Error interno", detail: err.message });
});

app.listen(port, () => {
  console.log(`UADEnet comedor API escuchando en http://localhost:${port}`);
});
