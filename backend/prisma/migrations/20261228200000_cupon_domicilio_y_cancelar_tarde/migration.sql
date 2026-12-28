-- Cupón que baja el domicilio, compra ligada a su local (para que la nota le
-- llegue) y cancelación tardía con cobro.
ALTER TABLE "orders" ADD COLUMN "couponCode" TEXT,
  ADD COLUMN "couponDiscount" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "errands" ADD COLUMN "couponCode" TEXT,
  ADD COLUMN "couponDiscount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "businessId" TEXT,
  ADD COLUMN "rating" INTEGER,
  ADD COLUMN "ratingComment" TEXT;
CREATE INDEX "errands_businessId_idx" ON "errands"("businessId");

ALTER TABLE "promo_redemptions" ADD COLUMN "serviceId" TEXT;
CREATE INDEX "promo_redemptions_serviceId_idx" ON "promo_redemptions"("serviceId");

ALTER TABLE "servicios_no_recibidos" ALTER COLUMN "driverId" DROP NOT NULL;
ALTER TABLE "servicios_no_recibidos" ADD COLUMN "purchasePending" BOOLEAN NOT NULL DEFAULT false;

-- Las compras anteriores guardaban el local solo en el texto («Compra en BETO:»).
-- Se ligan cuando el nombre es de UN solo local; si hay dos iguales, se dejan.
UPDATE "errands" e SET "businessId" = b."id"
FROM "businesses" b
WHERE starts_with(e."description", 'Compra en ' || b."name" || ':')
  AND (SELECT count(*) FROM "businesses" x WHERE x."name" = b."name") = 1;
