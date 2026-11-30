-- Dos documentos más que el conductor debe subir para quedar verificado:
-- el certificado de antecedentes y la foto de su vehículo.
ALTER TYPE "DocumentType" ADD VALUE IF NOT EXISTS 'BACKGROUND_CHECK';
ALTER TYPE "DocumentType" ADD VALUE IF NOT EXISTS 'VEHICLE_PHOTO';
