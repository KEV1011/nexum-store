-- Un vehículo de flota que pasa de un conductor a otro (ver lib/vehiculo-compartido.ts).

-- Los papeles del carro quedan atados al carro.
ALTER TABLE "driver_documents" ADD COLUMN "vehicleId" TEXT;
CREATE INDEX "driver_documents_vehicleId_idx" ON "driver_documents"("vehicleId");

-- Relleno: solo cuando no hay duda de a qué carro pertenecen (el conductor
-- tiene un único vehículo). Con varios no se adivina.
UPDATE "driver_documents" dd
SET "vehicleId" = v."id"
FROM "vehicles" v
WHERE dd."type" IN ('SOAT', 'PROPERTY_CARD', 'VEHICLE_PHOTO')
  AND v."driverId" = dd."driverId"
  AND (SELECT count(*) FROM "vehicles" v2 WHERE v2."driverId" = dd."driverId") = 1;

-- El carro que un conductor afiliado registró en su app es de la flota que lo
-- afilió: antes quedaba sin empresa y el portal no lo mostraba.
UPDATE "vehicles" v
SET "operatorId" = d."operatorId"
FROM "drivers" d
WHERE v."driverId" = d."id"
  AND v."operatorId" IS NULL
  AND d."operatorId" IS NOT NULL;
