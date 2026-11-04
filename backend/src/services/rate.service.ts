import { config, DINING_RATE_TYPE } from "../config";
import { integrations } from "../integrations";
import { prisma } from "../lib/prisma";
import { HttpError } from "../utils/http";
import { money, parseAmount } from "../utils/money";
import { throttled } from "./sync";

// El costo de la reserva lo define Backoffice (enunciado, modulo 4). Llega por
// backoffice.rate.changed.v1 (rateType=DINING_RESERVATION) y como respaldo se consulta su API.
const rateSync = throttled("tarifa", config.backoffice.cacheTtlMs, async () => {
  const rate = await integrations.backoffice.fetchDiningRate();
  if (rate) await saveRate(rate.amount, rate.currency, rate.effectiveFrom);
});

// Relectura forzada (llego backoffice.rate.changed.v1).
export function refreshRate() {
  return rateSync.run(true);
}

export async function saveRate(amount: string, currency: string, effectiveFrom: string, client: Pick<typeof prisma, "rateProjection"> = prisma) {
  const from = new Date(effectiveFrom);
  const amountCents = parseAmount(amount);

  await client.rateProjection.upsert({
    where: { rateType_effectiveFrom: { rateType: DINING_RATE_TYPE, effectiveFrom: from } },
    create: { rateType: DINING_RATE_TYPE, amountCents, currency, effectiveFrom: from },
    update: { amountCents, currency }
  });
}

// Tarifa vigente: la de effectiveFrom mas reciente que ya empezo a regir.
export async function currentRate() {
  await rateSync.run();

  const rate = await prisma.rateProjection.findFirst({
    where: { rateType: DINING_RATE_TYPE, effectiveFrom: { lte: new Date() } },
    orderBy: { effectiveFrom: "desc" }
  });

  if (!rate) {
    throw new HttpError(503, "DINING_RATE_UNAVAILABLE", "El costo de la reserva todavia no fue informado por Backoffice");
  }

  return rate;
}

export async function currentRateResponse() {
  const rate = await currentRate();
  return { rateType: rate.rateType, ...money(rate.amountCents, rate.currency), effectiveFrom: rate.effectiveFrom.toISOString(), source: "backoffice" };
}
