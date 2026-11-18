import { z } from "zod";
import { MAX_ITEM_PRICE_CENTS, MAX_ITEM_QUANTITY, MAX_ITEM_STOCK, MAX_SLOT_CAPACITY } from "../config";
import { isWithinBookingWindow, outsideWindowMessage, parseDate } from "../utils/dates";
import { HttpError } from "../utils/http";
import { AMOUNT_PATTERN, parseAmount, toAmount } from "../utils/money";

// Mensajes propios que se devuelven tal cual al cliente; cualquier otro error de zod se informa como "Datos invalidos".
const clientMessages = new Set<string>([outsideWindowMessage]);

function message(text: string) {
  clientMessages.add(text);
  return text;
}

function validationMessage(error: z.ZodError) {
  const issueMessage = error.issues[0]?.message;
  return issueMessage && clientMessages.has(issueMessage) ? issueMessage : "Datos invalidos";
}

// Valida y devuelve el body tipado, o corta con 400 VALIDATION_ERROR en formato problem+json.
export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);

  if (!result.success) {
    const code = result.error.issues[0]?.message === outsideWindowMessage ? "DINING_OUTSIDE_BOOKING_WINDOW" : "VALIDATION_ERROR";
    throw new HttpError(400, code, validationMessage(result.error), {
      errors: result.error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message }))
    });
  }

  return result.data;
}

const uuid = z.string().uuid();

export const createReservationSchema = z.object({ slotId: uuid });

export const createPurchaseSchema = z.object({
  siteId: uuid,
  items: z.array(z.object({
    menuItemId: uuid,
    quantity: z.number()
      .int(message("La cantidad debe ser un numero entero"))
      .positive(message("La cantidad debe ser mayor a 0"))
      .max(MAX_ITEM_QUANTITY, message(`No se pueden comprar mas de ${MAX_ITEM_QUANTITY} unidades de un mismo producto`))
  })).min(1, message("El pedido debe tener al menos un producto"))
    .refine((items) => new Set(items.map((item) => item.menuItemId)).size === items.length, message("Un producto no puede repetirse en el pedido"))
});

const bookingDate = z.string().min(10).refine((value) => isWithinBookingWindow(parseDate(value)), outsideWindowMessage);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, message("El horario debe tener formato HH:MM"));

// Precio como string decimal con hasta dos decimales (contrato CORE §2). Se convierte a centavos.
const price = z.string()
  .regex(AMOUNT_PATTERN, message("El precio debe ser un numero positivo con hasta dos decimales"))
  .transform(parseAmount)
  .refine((cents) => cents > 0, message("El precio debe ser mayor a 0"))
  .refine((cents) => cents <= MAX_ITEM_PRICE_CENTS, message(`El precio no puede superar ${toAmount(MAX_ITEM_PRICE_CENTS)}`));

export const menuPayload = z.object({
  siteId: uuid,
  date: bookingDate,
  title: z.string().min(3),
  active: z.boolean().optional()
});

// Imagen de un plato: foto incluida en el frontend (/images/x.jpg), link http(s) o un archivo subido,
// que el portal achica y manda como data URL (solo formatos raster; SVG queda afuera).
const IMAGE_PATTERN = /^(\/images\/[\w.-]+|https?:\/\/\S+|data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+)$/i;
const MAX_IMAGE_LENGTH = 400_000;

const imageUrl = z.string()
  .max(MAX_IMAGE_LENGTH, message("La imagen es demasiado grande"))
  .refine((value) => value === "" || IMAGE_PATTERN.test(value), message("La imagen tiene que ser un link http(s) o un archivo png, jpg, webp o gif"));

export const menuItemPayload = z.object({
  name: z.string().min(2, message("El nombre del plato tiene que tener al menos 2 letras")),
  description: z.string().min(2, message("Completá la descripción del plato (al menos 2 letras)")),
  category: z.enum(["MAIN", "DRINK", "DESSERT", "SNACK"]),
  price,
  imageUrl: imageUrl.optional(),
  available: z.boolean().optional(),
  // Unidades disponibles para vender (0 = agotado). Si no se manda: 0 al crear y sin cambios al modificar.
  stock: z.number()
    .int(message("El stock debe ser un numero entero"))
    .min(0, message("El stock no puede ser negativo"))
    .max(MAX_ITEM_STOCK, message(`El stock no puede superar ${MAX_ITEM_STOCK} unidades`))
    .optional()
});

export const createMenuPayload = menuPayload.extend({ items: z.array(menuItemPayload).optional() });

export const slotPayload = z.object({
  siteId: uuid,
  date: bookingDate,
  startTime: time,
  endTime: time,
  capacity: z.number()
    .int(message("El cupo debe ser un numero entero"))
    .positive(message("El cupo debe ser mayor a 0"))
    .max(MAX_SLOT_CAPACITY, message(`El cupo no puede superar ${MAX_SLOT_CAPACITY} lugares`)),
  active: z.boolean().optional()
}).refine((slot) => slot.startTime < slot.endTime, { message: message("La hora de fin debe ser posterior a la de inicio"), path: ["endTime"] });

export const activeStatusSchema = z.object({ active: z.boolean() });
export const availableStatusSchema = z.object({ available: z.boolean() });
export const attendanceSchema = z.object({ reservationId: uuid });
// El retiro se confirma desde la sede donde esta el admin: tiene que ser la de la compra.
export const pickupSchema = z.object({ siteId: uuid });
export const pickupCodeQuery = z.object({
  siteId: uuid,
  code: z.string().regex(/^\d{6}$/, message("El codigo de retiro tiene 6 digitos"))
});

// Reportes de facturacion para Analitica: rango de fechas (dias de Argentina), maximo un año.
const MAX_REPORT_DAYS = 366;
const reportDate = z.string({ required_error: message("from y to son obligatorios, con formato YYYY-MM-DD") }).regex(/^\d{4}-\d{2}-\d{2}$/, message("from y to son obligatorios, con formato YYYY-MM-DD"))
  .refine((value) => !Number.isNaN(parseDate(value).getTime()), message("from y to tienen que ser fechas validas"));

export const reportQuery = z.object({
  from: reportDate,
  to: reportDate,
  siteId: uuid.optional()
}).refine((query) => query.from <= query.to, { message: message("from no puede ser posterior a to"), path: ["to"] })
  .refine((query) => (parseDate(query.to).getTime() - parseDate(query.from).getTime()) / 86_400_000 < MAX_REPORT_DAYS,
    { message: message(`El rango no puede superar ${MAX_REPORT_DAYS} dias`), path: ["to"] });

export const transactionsQuery = reportQuery.and(z.object({
  kind: z.enum(["PURCHASE", "RESERVATION_CHARGE", "RESERVATION_REFUND"]).optional()
}));

// Envelope de eventos entrantes (contrato CORE §9.1).
export const eventEnvelopeSchema = z.object({
  specVersion: z.string(),
  eventId: uuid,
  eventType: z.string().min(3),
  source: z.string(),
  occurredAt: z.string(),
  subject: z.string().optional(),
  correlationId: z.string().optional(),
  causationId: z.string().nullable().optional(),
  data: z.record(z.unknown())
});

export const topUpSchema = z.object({
  amount: z.string().regex(AMOUNT_PATTERN, message("El monto debe tener hasta dos decimales")).transform(parseAmount)
    .refine((cents) => cents > 0, message("El monto debe ser mayor a 0")),
  currency: z.literal("ARS"),
  paymentMethodToken: z.string()
});

export const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });

export type MenuPayload = z.infer<typeof menuPayload>;
export type CreateMenuPayload = z.infer<typeof createMenuPayload>;
export type MenuItemPayload = z.infer<typeof menuItemPayload>;
export type SlotPayload = z.infer<typeof slotPayload>;
export type PurchasePayload = z.infer<typeof createPurchaseSchema>;
export type EventEnvelopeInput = z.infer<typeof eventEnvelopeSchema>;
