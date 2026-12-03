-- Estado del comedor de cada sede (I-28): un comedor que no esta ACTIVE (ej. MAINTENANCE) no se reserva.
ALTER TABLE "SiteProjection" ADD COLUMN "diningStatus" TEXT;
