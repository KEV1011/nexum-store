import { describe, expect, it } from 'vitest';
import { DocumentType } from '@prisma/client';
import { REQUIRED_DOCS, DOC_HINTS } from './driver-profile.service';
import { ALLOWED_TYPES } from '../lib/upload';

// Un documento obligatorio que la subida no acepta deja al conductor sin
// forma de verificarse: la app le pide algo que el servidor rechaza.
describe('documentos obligatorios del conductor', () => {
  it('se piden antecedentes y foto del vehículo', () => {
    expect(REQUIRED_DOCS).toContain(DocumentType.BACKGROUND_CHECK);
    expect(REQUIRED_DOCS).toContain(DocumentType.VEHICLE_PHOTO);
  });

  it('todo documento obligatorio se puede subir', () => {
    for (const t of REQUIRED_DOCS) expect(ALLOWED_TYPES).toContain(t);
  });

  it('los dos nuevos dicen qué subir', () => {
    expect(DOC_HINTS.BACKGROUND_CHECK).toMatch(/antecedentes\.policia\.gov\.co/);
    expect(DOC_HINTS.VEHICLE_PHOTO).toMatch(/placa/);
  });
});
