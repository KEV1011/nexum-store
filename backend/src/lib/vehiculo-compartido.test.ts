import { describe, expect, it } from 'vitest';
import { documentosAHeredar, esDocumentoDelVehiculo, motivoParaNoEntregar } from './vehiculo-compartido';

const d = (type: string, vehicleId: string | null, status: string, dia: number) => ({
  type,
  vehicleId,
  status,
  uploadedAt: new Date(Date.UTC(2026, 11, dia)),
});

describe('documentos del vehículo', () => {
  it('solo SOAT, tarjeta de propiedad y foto son del carro', () => {
    expect(esDocumentoDelVehiculo('SOAT')).toBe(true);
    expect(esDocumentoDelVehiculo('PROPERTY_CARD')).toBe(true);
    expect(esDocumentoDelVehiculo('VEHICLE_PHOTO')).toBe(true);
    expect(esDocumentoDelVehiculo('LICENSE')).toBe(false);
    expect(esDocumentoDelVehiculo('CEDULA')).toBe(false);
    expect(esDocumentoDelVehiculo('BACKGROUND_CHECK')).toBe(false);
  });

  it('quien recibe el carro hereda sus papeles aprobados, no los de la persona', () => {
    const fuentes = [
      d('SOAT', 'v1', 'APPROVED', 1),
      d('PROPERTY_CARD', 'v1', 'APPROVED', 1),
      d('LICENSE', 'v1', 'APPROVED', 1),
    ];
    const r = documentosAHeredar(fuentes, [], 'v1');
    expect(r.map((x) => x.type).sort()).toEqual(['PROPERTY_CARD', 'SOAT']);
  });

  it('no hereda lo pendiente, lo rechazado ni lo de otro carro', () => {
    const fuentes = [
      d('SOAT', 'v1', 'PENDING', 5),
      d('PROPERTY_CARD', 'v1', 'REJECTED', 5),
      d('VEHICLE_PHOTO', 'v2', 'APPROVED', 5),
    ];
    expect(documentosAHeredar(fuentes, [], 'v1')).toEqual([]);
  });

  it('de varios aprobados del mismo tipo toma el más reciente', () => {
    const fuentes = [d('SOAT', 'v1', 'APPROVED', 1), d('SOAT', 'v1', 'APPROVED', 9)];
    const r = documentosAHeredar(fuentes, [], 'v1');
    expect(r).toHaveLength(1);
    expect(r[0]!.uploadedAt.getUTCDate()).toBe(9);
  });

  it('reemplaza el SOAT de otro carro que tuviera quien lo recibe', () => {
    const r = documentosAHeredar([d('SOAT', 'v1', 'APPROVED', 1)], [d('SOAT', 'v9', 'APPROVED', 8)], 'v1');
    expect(r).toHaveLength(1);
  });

  it('no pisa una renovación más nueva de este mismo carro', () => {
    const r = documentosAHeredar([d('SOAT', 'v1', 'APPROVED', 1)], [d('SOAT', 'v1', 'PENDING', 8)], 'v1');
    expect(r).toEqual([]);
  });

  it('sí actualiza uno más viejo de este mismo carro', () => {
    const r = documentosAHeredar([d('SOAT', 'v1', 'APPROVED', 8)], [d('SOAT', 'v1', 'APPROVED', 1)], 'v1');
    expect(r).toHaveLength(1);
  });
});

describe('entregar el vehículo', () => {
  const base = {
    vehiculoActivo: true,
    mismoConductor: false,
    serviciosDelQueLoTiene: 0,
    serviciosDelQueLoRecibe: 0,
    nombreDelQueLoTiene: 'Raúl',
    nombreDelQueLoRecibe: 'Gerson',
  };

  it('se entrega cuando nadie está en un servicio', () => {
    expect(motivoParaNoEntregar(base)).toBeNull();
  });

  it('no se entrega a mitad de un servicio del que lo maneja', () => {
    expect(motivoParaNoEntregar({ ...base, serviciosDelQueLoTiene: 1 })).toContain('Raúl está en un servicio');
  });

  it('no se entrega a quien está en un servicio con otro carro', () => {
    expect(motivoParaNoEntregar({ ...base, serviciosDelQueLoRecibe: 1 })).toContain('Gerson está en un servicio');
  });

  it('un carro guardado se entrega aunque el anterior esté trabajando con otro', () => {
    expect(motivoParaNoEntregar({ ...base, vehiculoActivo: false, serviciosDelQueLoTiene: 1 })).toBeNull();
  });

  it('entregárselo a quien ya lo maneja no hace nada', () => {
    expect(motivoParaNoEntregar({ ...base, mismoConductor: true })).toContain('ya tiene este vehículo');
  });
});
