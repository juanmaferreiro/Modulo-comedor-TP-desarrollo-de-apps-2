import { Router } from "express";
import * as catalogController from "../controllers/catalog.controller";
import * as dashboardController from "../controllers/dashboard.controller";
import * as demoController from "../controllers/demo.controller";
import * as menuController from "../controllers/menu.controller";
import * as messagingController from "../controllers/messaging.controller";
import * as purchaseController from "../controllers/purchase.controller";
import * as reservationController from "../controllers/reservation.controller";
import * as slotController from "../controllers/slot.controller";
import { config } from "../config";
import { prisma } from "../lib/prisma";
import { requireAuth, requireDiningAdmin, requireService } from "../middlewares/auth";
import { asyncHandler } from "../utils/http";

// ---------------------------------------------------------------------------
// API del Comedor. El gateway reescribe /api/v1/dining/* -> /api/v1/* (contrato §6),
// por eso este router se monta en /api/v1 y tambien en /api/v1/dining.
// ---------------------------------------------------------------------------
export const diningRouter = Router();

// Datos de Backoffice que consume el portal del Comedor.
diningRouter.get("/sites", requireAuth, catalogController.listSites);
diningRouter.get("/rates/current", requireAuth, catalogController.currentRate);
diningRouter.get("/profile/me", requireAuth, catalogController.myProfile);

// Usuario (estudiantes, docentes y administrativos).
diningRouter.get("/menus", requireAuth, menuController.getActive);
diningRouter.get("/slots", requireAuth, slotController.listActive);
diningRouter.post("/reservations", requireAuth, reservationController.create);
diningRouter.get("/reservations/me", requireAuth, reservationController.listMine);
diningRouter.patch("/reservations/:id/cancel", requireAuth, reservationController.cancel);
diningRouter.post("/purchases", requireAuth, purchaseController.create);
diningRouter.get("/purchases/me", requireAuth, purchaseController.listMine);
// Para el calendario academico de los portales (con el token del usuario, via gateway).
diningRouter.get("/calendar/me", requireAuth, reservationController.myCalendar);

// Administrador del comedor.
const admin = [requireAuth, requireDiningAdmin];

diningRouter.get("/admin/menus", admin, menuController.listAll);
diningRouter.post("/admin/menus", admin, menuController.create);
diningRouter.put("/admin/menus/:id", admin, menuController.update);
diningRouter.patch("/admin/menus/:id/status", admin, menuController.setStatus);
diningRouter.post("/admin/menus/:menuId/items", admin, menuController.createItem);
diningRouter.put("/admin/menu-items/:id", admin, menuController.updateItem);
diningRouter.patch("/admin/menu-items/:id/status", admin, menuController.setItemStatus);

diningRouter.get("/admin/slots", admin, slotController.listAll);
diningRouter.post("/admin/slots", admin, slotController.create);
diningRouter.put("/admin/slots/:id", admin, slotController.update);
diningRouter.patch("/admin/slots/:id/status", admin, slotController.setStatus);

diningRouter.get("/admin/reservations", admin, reservationController.listByDay);
diningRouter.post("/admin/attendance", admin, reservationController.registerAttendance);
// Retiro de pedidos con codigo en la sede de la compra.
diningRouter.get("/admin/purchases", admin, purchaseController.listForPickup);
diningRouter.get("/admin/purchases/by-code", admin, purchaseController.findByCode);
diningRouter.post("/admin/purchases/:id/pickup", admin, purchaseController.registerPickup);
diningRouter.get("/admin/dashboard", admin, dashboardController.get);
diningRouter.get("/admin/events/outbox", admin, messagingController.listOutbox);
diningRouter.get("/admin/events/inbox", admin, messagingController.listInbox);

// ---------------------------------------------------------------------------
// Internos: los llama CORE u otros modulos, nunca el navegador.
// ---------------------------------------------------------------------------
export const internalRouter = Router();

internalRouter.get("/webhooks/core-events", messagingController.webhookChallenge);
internalRouter.post("/webhooks/core-events", messagingController.webhookReceive);
// Cada grupo de rutas solo acepta los modulos que la usan (W-29). Listas en config.internalAccess.
const calendarReaders = requireService(config.internalAccess.calendar);
const billingReaders = requireService(config.internalAccess.billing);

internalRouter.get("/reservations", calendarReaders, messagingController.userCalendar);
internalRouter.get("/reservations/:id", calendarReaders, messagingController.reservationById);
internalRouter.get("/purchases/:id", billingReaders, messagingController.purchaseById);
internalRouter.get("/reports/billing", billingReaders, messagingController.billing);
internalRouter.get("/reports/billing/daily", billingReaders, messagingController.billingDaily);
internalRouter.get("/reports/billing/transactions", billingReaders, messagingController.billingTransactions);

// ---------------------------------------------------------------------------
// Health checks (contrato §6)
// ---------------------------------------------------------------------------
export const healthRouter = Router();

healthRouter.get("/health/live", (_req, res) => {
  res.json({ status: "ok", service: "uadenet-dining-api" });
});

healthRouter.get("/health/ready", asyncHandler(async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ready", checks: { database: "ok" } });
  } catch {
    res.status(503).json({ status: "not-ready", checks: { database: "error" } });
  }
}));

// ---------------------------------------------------------------------------
// CORE simulado: solo se monta en modo demo.
// ---------------------------------------------------------------------------
export const demoCoreRouter = Router();

demoCoreRouter.get("/.well-known/jwks.json", demoController.jwks);
demoCoreRouter.post("/api/v1/auth/login", demoController.login);
demoCoreRouter.post("/api/v1/auth/logout", demoController.logout);
demoCoreRouter.get("/api/v1/auth/me", requireAuth, demoController.me);
demoCoreRouter.get("/api/v1/wallets/me", requireAuth, demoController.walletMe);
demoCoreRouter.get("/api/v1/wallets/me/transactions", requireAuth, demoController.walletTransactions);
demoCoreRouter.post("/api/v1/wallets/me/top-ups", requireAuth, demoController.topUp);
demoCoreRouter.post("/internal/v1/service-auth/token", demoController.serviceToken);
demoCoreRouter.get("/api/v1/demo/info", demoController.info);
demoCoreRouter.post("/api/v1/demo/backoffice-events", requireAuth, requireDiningAdmin, demoController.injectBackofficeEvent);
