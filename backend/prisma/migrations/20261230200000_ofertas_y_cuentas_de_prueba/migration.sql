-- A qué conductores se les ofreció cada servicio. Antes solo quedaba en el
-- registro del servidor, así que nadie podía saber si una solicitud «salió».
CREATE TABLE "servicios_ofrecidos" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "veces" INTEGER NOT NULL DEFAULT 1,
    "firstAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "servicios_ofrecidos_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "servicios_ofrecidos_kind_serviceId_driverId_key" ON "servicios_ofrecidos"("kind", "serviceId", "driverId");
CREATE INDEX "servicios_ofrecidos_serviceId_idx" ON "servicios_ofrecidos"("serviceId");

-- Desde cuándo se mide: de lo anterior no se sabe, y no puede salir como cero.
INSERT INTO "servicios_ofrecidos" ("id", "kind", "serviceId", "driverId") VALUES ('inicio', 'inicio', 'inicio', 'inicio');

-- Cuentas de prueba del equipo: no cuentan en ninguna métrica.
ALTER TABLE "users" ADD COLUMN "isTest" BOOLEAN NOT NULL DEFAULT false;
