import { WALLET_CONCEPTS } from "../config";
import { prisma } from "../lib/prisma";
import { daysBetween, localDateOf, localDayRange } from "../utils/dates";
import { money, toAmount } from "../utils/money";
import { siteNames } from "./site.service";

// ---------------------------------------------------------------------------
// Facturacion del comedor para Analitica (endpoints internos /internal/v1/reports/*).
//
// Todo sale de una misma lista de movimientos de dinero, asi los reportes cierran entre si:
//  - PURCHASE            compra cobrada (DINING_PURCHASE)                 +
//  - RESERVATION_CHARGE  cobro de una reserva (DINING_RESERVATION)        +
//  - RESERVATION_REFUND  reintegro de la reserva al registrar asistencia  -
// Facturado = compras + reservas cobradas - reintegros. Si la persona cancela o no se
// presenta, el cobro de la reserva queda (no hay reintegro).
// Cada movimiento se fecha en el momento en que ocurrio, por dia calendario de Argentina:
// el reintegro cae el dia de la asistencia, no el dia en que se hizo la reserva.
// ---------------------------------------------------------------------------

export type MovementKind = "PURCHASE" | "RESERVATION_CHARGE" | "RESERVATION_REFUND";

type RawMovement = {
  kind: MovementKind;
  referenceType: "purchase" | "reservation";
  referenceId: string;
  userId: string;
  siteId: string;
  cents: number;
  currency: string;
  occurredAt: Date;
  coreTransactionId: string | null;
};

export type ReportFilter = { from: string; to: string; siteId?: string };

const CHARGED_RESERVATION_STATUSES = ["RESERVED", "ATTENDED", "CANCELLED"];

async function loadMovements({ from, to, siteId }: ReportFilter): Promise<RawMovement[]> {
  const range = localDayRange(from, to);
  const slotFilter = siteId ? { slot: { siteId } } : {};

  const [purchases, charges, refunds] = await Promise.all([
    prisma.purchase.findMany({
      where: { status: "COMPLETED", createdAt: range, ...(siteId ? { siteId } : {}) }
    }),
    prisma.reservation.findMany({
      where: { status: { in: CHARGED_RESERVATION_STATUSES }, transactionId: { not: null }, createdAt: range, ...slotFilter },
      include: { slot: { select: { siteId: true } } }
    }),
    prisma.reservation.findMany({
      where: { refundStatus: "DONE", refundedAt: range, ...slotFilter },
      include: { slot: { select: { siteId: true } } }
    })
  ]);

  const movements: RawMovement[] = [
    ...purchases.map((purchase) => ({
      kind: "PURCHASE" as const,
      referenceType: "purchase" as const,
      referenceId: purchase.id,
      userId: purchase.userId,
      siteId: purchase.siteId,
      cents: purchase.totalCents,
      currency: purchase.currency,
      occurredAt: purchase.createdAt,
      coreTransactionId: purchase.transactionId
    })),
    ...charges.map((reservation) => ({
      kind: "RESERVATION_CHARGE" as const,
      referenceType: "reservation" as const,
      referenceId: reservation.id,
      userId: reservation.userId,
      siteId: reservation.slot.siteId,
      cents: reservation.costCents,
      currency: reservation.currency,
      occurredAt: reservation.createdAt,
      coreTransactionId: reservation.transactionId
    })),
    ...refunds.map((reservation) => ({
      kind: "RESERVATION_REFUND" as const,
      referenceType: "reservation" as const,
      referenceId: reservation.id,
      userId: reservation.userId,
      siteId: reservation.slot.siteId,
      cents: -reservation.costCents,
      currency: reservation.currency,
      occurredAt: reservation.refundedAt!,
      coreTransactionId: reservation.refundTransactionId
    }))
  ];

  return movements.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || a.kind.localeCompare(b.kind) || a.referenceId.localeCompare(b.referenceId));
}

// Acumulador comun a los reportes por dia y por sede.
function emptyTotals() {
  return { purchasesCount: 0, purchasesCents: 0, chargesCount: 0, chargesCents: 0, refundsCount: 0, refundsCents: 0 };
}

type Totals = ReturnType<typeof emptyTotals>;

function add(totals: Totals, movement: RawMovement) {
  if (movement.kind === "PURCHASE") {
    totals.purchasesCount++;
    totals.purchasesCents += movement.cents;
  } else if (movement.kind === "RESERVATION_CHARGE") {
    totals.chargesCount++;
    totals.chargesCents += movement.cents;
  } else {
    totals.refundsCount++;
    totals.refundsCents += -movement.cents;
  }
}

function serializeTotals(totals: Totals) {
  return {
    purchasesCount: totals.purchasesCount,
    purchasesTotal: toAmount(totals.purchasesCents),
    reservationsChargedCount: totals.chargesCount,
    reservationsCharged: toAmount(totals.chargesCents),
    refundsCount: totals.refundsCount,
    reservationsRefunded: toAmount(totals.refundsCents),
    total: toAmount(totals.purchasesCents + totals.chargesCents - totals.refundsCents)
  };
}

// Facturacion total por dia (con todos los dias del rango, aunque no tengan movimientos).
export async function billingByDay(filter: ReportFilter) {
  const movements = await loadMovements(filter);
  const byDay = new Map(daysBetween(filter.from, filter.to).map((day) => [day, emptyTotals()]));
  const overall = emptyTotals();

  for (const movement of movements) {
    add(byDay.get(localDateOf(movement.occurredAt))!, movement);
    add(overall, movement);
  }

  return {
    range: { from: filter.from, to: filter.to },
    siteId: filter.siteId ?? null,
    currency: "ARS",
    days: [...byDay.entries()].map(([date, totals]) => ({ date, ...serializeTotals(totals) })),
    totals: serializeTotals(overall)
  };
}

// Facturacion por sede para el rango.
export async function billingBySite(filter: ReportFilter) {
  const movements = await loadMovements(filter);
  const bySite = new Map<string, Totals>();
  const overall = emptyTotals();

  for (const movement of movements) {
    if (!bySite.has(movement.siteId)) bySite.set(movement.siteId, emptyTotals());
    add(bySite.get(movement.siteId)!, movement);
    add(overall, movement);
  }

  const sites = await siteNames([...bySite.keys()]);
  return {
    range: { from: filter.from, to: filter.to },
    currency: "ARS",
    sites: [...bySite.entries()].map(([siteId, totals]) => ({ siteId, siteName: sites.get(siteId)?.name ?? null, ...serializeTotals(totals) })),
    totals: serializeTotals(overall)
  };
}

// Detalle de cada movimiento, para que Analitica haga sus propias sumas.
// La suma de signedAmount del rango es igual a totals.total de billingByDay / billingBySite.
export async function listTransactions(filter: ReportFilter & { kind?: MovementKind }, limit: number, offset: number) {
  const movements = (await loadMovements(filter)).filter((movement) => !filter.kind || movement.kind === filter.kind);
  const pageRows = movements.slice(offset, offset + limit + 1);
  const sites = await siteNames(pageRows.map((movement) => movement.siteId));

  return pageRows.map((movement) => ({
    movementId: `${movement.kind}:${movement.referenceId}`,
    kind: movement.kind,
    concept: movement.kind === "PURCHASE" ? WALLET_CONCEPTS.purchase : WALLET_CONCEPTS.reservation,
    // Desde la billetera del usuario: los cobros son DEBIT y el reintegro es CREDIT.
    direction: movement.cents < 0 ? "CREDIT" : "DEBIT",
    amount: money(Math.abs(movement.cents), movement.currency).amount,
    signedAmount: toAmount(movement.cents),
    currency: movement.currency,
    occurredAt: movement.occurredAt.toISOString(),
    date: localDateOf(movement.occurredAt),
    siteId: movement.siteId,
    siteName: sites.get(movement.siteId)?.name ?? null,
    userId: movement.userId,
    referenceType: movement.referenceType,
    referenceId: movement.referenceId,
    coreTransactionId: movement.coreTransactionId
  }));
}
