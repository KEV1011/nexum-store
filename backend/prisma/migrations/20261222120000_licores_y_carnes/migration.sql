-- Rubros «Licores» y «Carnes y charcutería», y lo que exige vender licor.
--
-- Todo aditivo. Los productos ya cargados quedan con `isAlcohol` en NULL: se
-- deduce del nombre (`lib/alcohol.ts`) hasta que el dueño lo diga. Ningún
-- comercio cambia de categoría.
ALTER TYPE "BusinessCategory" ADD VALUE IF NOT EXISTS 'LIQUOR' BEFORE 'OTHER';
ALTER TYPE "BusinessCategory" ADD VALUE IF NOT EXISTS 'BUTCHER' BEFORE 'OTHER';

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "isAlcohol" BOOLEAN;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "ageCheckedAt" TIMESTAMP(3),
ADD COLUMN     "ageDeclaredAt" TIMESTAMP(3),
ADD COLUMN     "hasAlcohol" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "errands" ADD COLUMN     "ageCheckedAt" TIMESTAMP(3),
ADD COLUMN     "ageDeclaredAt" TIMESTAMP(3),
ADD COLUMN     "hasAlcohol" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "municipalities" ADD COLUMN     "alcoholFrom" TEXT,
ADD COLUMN     "alcoholPauseReason" TEXT,
ADD COLUMN     "alcoholPausedUntil" TIMESTAMP(3),
ADD COLUMN     "alcoholTo" TEXT;

