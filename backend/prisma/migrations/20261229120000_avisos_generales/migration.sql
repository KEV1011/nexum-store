-- El aviso del panel deja de vivir solo en la notificación: se queda en la app.
CREATE TABLE "avisos_generales" (
    "id" TEXT NOT NULL,
    "publico" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "cuerpo" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "avisos_generales_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "avisos_generales_expiresAt_idx" ON "avisos_generales"("expiresAt");
