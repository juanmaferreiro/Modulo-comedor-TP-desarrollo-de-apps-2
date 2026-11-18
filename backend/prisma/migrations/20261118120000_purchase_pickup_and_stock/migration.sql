-- Retiro de pedidos con codigo en la sede de la compra.
ALTER TABLE "Purchase" ADD COLUMN "pickupCode" TEXT;
ALTER TABLE "Purchase" ADD COLUMN "pickupDate" DATETIME;
ALTER TABLE "Purchase" ADD COLUMN "pickedUpAt" DATETIME;
ALTER TABLE "Purchase" ADD COLUMN "pickedUpByUserId" TEXT;

CREATE UNIQUE INDEX "Purchase_pickupCode_key" ON "Purchase"("pickupCode");
CREATE INDEX "Purchase_siteId_pickupDate_idx" ON "Purchase"("siteId", "pickupDate");

-- Stock de los productos. Los platos nuevos arrancan en 0 (el admin carga el stock);
-- los que ya existian quedan con 50 unidades para que no aparezcan agotados de golpe.
ALTER TABLE "MenuItem" ADD COLUMN "stock" INTEGER NOT NULL DEFAULT 0;
UPDATE "MenuItem" SET "stock" = 50;
