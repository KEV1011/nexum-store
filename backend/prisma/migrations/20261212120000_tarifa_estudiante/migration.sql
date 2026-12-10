-- Domicilio con tarifa de estudiante UP (ver lib/tarifa-domicilio-distancia.ts).
ALTER TABLE "orders" ADD COLUMN "studentRate" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "errands" ADD COLUMN "studentRate" BOOLEAN NOT NULL DEFAULT false;
