-- La tarifa de la reserva es POR_SEDE en Backoffice (incongruencia I-26): se guarda por sede.
-- siteId "" = tarifa global.
ALTER TABLE "RateProjection" ADD COLUMN "siteId" TEXT NOT NULL DEFAULT '';

-- Las filas existentes se guardaron sin mirar la sede: una tarifa de una sede pudo quedar como
-- global. Es una proyeccion de Backoffice, asi que se descarta y se vuelve a leer por REST.
DELETE FROM "RateProjection";

DROP INDEX "RateProjection_rateType_effectiveFrom_key";
CREATE UNIQUE INDEX "RateProjection_rateType_siteId_effectiveFrom_key" ON "RateProjection"("rateType", "siteId", "effectiveFrom");
