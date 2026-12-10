-- CreateEnum
CREATE TYPE "CommissionPaymentStatus" AS ENUM ('REPORTED', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "commission_payments" (
    "id" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "reference" TEXT,
    "proofUrl" TEXT,
    "status" "CommissionPaymentStatus" NOT NULL DEFAULT 'REPORTED',
    "rejectionReason" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "commission_payments_driverId_status_idx" ON "commission_payments"("driverId", "status");

-- CreateIndex
CREATE INDEX "commission_payments_status_createdAt_idx" ON "commission_payments"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "commission_payments" ADD CONSTRAINT "commission_payments_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "drivers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

