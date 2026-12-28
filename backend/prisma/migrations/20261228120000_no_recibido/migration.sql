-- CreateEnum
CREATE TYPE "EstadoNoRecibido" AS ENUM ('REPORTED', 'OWED', 'PAID', 'FORGIVEN');

-- CreateTable
CREATE TABLE "servicios_no_recibidos" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "origen" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "purchaseDeclared" INTEGER NOT NULL,
    "purchaseExpected" INTEGER NOT NULL DEFAULT 0,
    "deliveryFee" INTEGER NOT NULL,
    "paidOnline" BOOLEAN NOT NULL DEFAULT false,
    "receiptUrl" TEXT,
    "driverLat" DOUBLE PRECISION,
    "driverLng" DOUBLE PRECISION,
    "distanceM" INTEGER,
    "status" "EstadoNoRecibido" NOT NULL DEFAULT 'REPORTED',
    "clientOwes" INTEGER NOT NULL DEFAULT 0,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "payReference" TEXT,
    "payReportedAt" TIMESTAMP(3),
    "driverCredit" INTEGER,
    "driverCreditAt" TIMESTAMP(3),
    "driverCreditBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "servicios_no_recibidos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "servicios_no_recibidos_userId_status_idx" ON "servicios_no_recibidos"("userId", "status");

-- CreateIndex
CREATE INDEX "servicios_no_recibidos_status_createdAt_idx" ON "servicios_no_recibidos"("status", "createdAt");

-- CreateIndex
CREATE INDEX "servicios_no_recibidos_driverId_idx" ON "servicios_no_recibidos"("driverId");

-- CreateIndex
CREATE UNIQUE INDEX "servicios_no_recibidos_kind_serviceId_key" ON "servicios_no_recibidos"("kind", "serviceId");

-- AddForeignKey
ALTER TABLE "servicios_no_recibidos" ADD CONSTRAINT "servicios_no_recibidos_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "drivers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

