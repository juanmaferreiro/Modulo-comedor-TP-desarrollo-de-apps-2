import { config, DINING_RATE_TYPE } from "../config";
import { integrations } from "../integrations";
import { prisma } from "../lib/prisma";
import { HttpError } from "../utils/http";
import { money, parseAmount } from "../utils/money";
import { throttled } from "./sync";

// El costo de la reserva lo define Backoffice (enunciado, modulo 4). Su ambito es POR_SEDE:
// hay una tarifa global y una sede puede tener la suya. Llega por backoffice.rate.changed.v1
// (con siteId opcional) y como respaldo se consulta su API.
// Se guarda cada una con su sede (siteId "" = global) y se cobra la de la sede del turno;
// si esa sede no tiene tarifa propia vigente, la global.

const GLOBAL = "";

const rateSync = throttled("tarifa", config.backoffice.cacheTtlMs, async () => {
  const rates = await integrations.backoffice.fetchDiningRates();
  for (const rate of rates ?? []) {
    await saveRate({ siteId: rate.siteId, amount: rate.amount, currency: rate.currency, effectiveFrom: rate.effectiveFrom });
  }
});

// Relectura forzada (llego backoffice.rate.changed.v1).
export function refreshRate() {
  return rateSync.run(true);
}

type RateInput = { siteId?: string | null; amount: string; currency: string; effectiveFrom: string };

export async function saveRate(input: RateInput, client: Pick<typeof prisma, "rateProjection"> = prisma) {
  const siteId = input.siteId ? String(input.siteId) : GLOBAL;
  const effectiveFrom = new Date(input.effectiveFrom);
  const amountCents = parseAmount(input.amount);

  await client.rateProjection.upsert({
    where: { rateType_siteId_effectiveFrom: { rateType: DINING_RATE_TYPE, siteId, effectiveFrom } },
    create: { rateType: DINING_RATE_TYPE, siteId, amountCents, currency: input.currency, effectiveFrom },
    update: { amountCents, currency: input.currency }
  });
}

// La vigente de un ambito: la de effectiveFrom mas reciente que ya empezo a regir.
function latestEffective(siteId: string) {
  return prisma.rateProjection.findFirst({
    where: { rateType: DINING_RATE_TYPE, siteId, effectiveFrom: { lte: new Date() } },
    orderBy: { effectiveFrom: "desc" }
  });
}

// Tarifa que se cobra en una sede: la propia de la sede o, si no tiene, la global.
// Sin sede (ej. el panel sin sede elegida) devuelve la global.
export async function currentRate(siteId?: string | null) {
  await rateSync.run();

  const rate = (siteId ? await latestEffective(siteId) : null) ?? await latestEffective(GLOBAL);

  if (!rate) {
    throw new HttpError(503, "DINING_RATE_UNAVAILABLE", "El costo de la reserva todavía no está disponible. Probá de nuevo en unos minutos.");
  }

  return rate;
}

export async function currentRateResponse(siteId?: string | null) {
  const rate = await currentRate(siteId);
  return {
    rateType: rate.rateType,
    ...money(rate.amountCents, rate.currency),
    effectiveFrom: rate.effectiveFrom.toISOString(),
    // null = se aplica la tarifa global de Backoffice.
    siteId: rate.siteId || null,
    source: "backoffice"
  };
}
