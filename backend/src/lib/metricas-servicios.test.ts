import { describe, expect, it } from 'vitest';
import { SERVICIOS, cerrarFila, conteoVacio, totalizar } from './metricas-servicios';

describe('métricas por servicio', () => {
  it('están todos los servicios de las dos apps, una vez cada uno', () => {
    const claves = SERVICIOS.map((s) => s.clave);
    expect(new Set(claves).size).toBe(claves.length);
    for (const k of ['taxi', 'particular', 'moto', 'envios', 'domicilios', 'mesa', 'mandados', 'intermunicipal', 'puestos', 'fletes']) {
      expect(claves).toContain(k);
    }
  });

  it('sin solicitudes no hay porcentaje; sin completados no hay ticket', () => {
    const f = cerrarFila('taxi', 'Taxi', conteoVacio());
    expect(f.exito).toBeNull();
    expect(f.ticket).toBeNull();
  });

  it('éxito con un decimal y ticket redondeado', () => {
    const f = cerrarFila('domicilios', 'Domicilios', {
      ...conteoVacio(), solicitados: 3, completados: 2, valorMovido: 45_001, ingresoZipa: 1500.4,
    });
    expect(f.exito).toBe(66.7);
    expect(f.ticket).toBe(22_501);
    expect(f.ingresoZipa).toBe(1500);
  });

  it('el total suma todo menos las filas que no son de la ciudad elegida', () => {
    const a = cerrarFila('taxi', 'Taxi', { ...conteoVacio(), solicitados: 4, completados: 3, valorMovido: 21_000, ingresoZipa: 1500, enCurso: 1 });
    const b = cerrarFila('domicilios', 'Dom', { ...conteoVacio(), solicitados: 2, completados: 1, sinConductor: 1, valorMovido: 30_000, ingresoZipa: 750 });
    const fuera = cerrarFila('mandados', 'Mand', { ...conteoVacio(), solicitados: 9, completados: 9 }, true);
    const t = totalizar([a, b, fuera], 5);
    expect(t.personas).toBe(5);
    expect(t.solicitados).toBe(6);
    expect(t.completados).toBe(4);
    expect(t.sinConductor).toBe(1);
    expect(t.valorMovido).toBe(51_000);
    expect(t.ingresoZipa).toBe(2250);
    expect(t.exito).toBe(66.7);
    expect(t.enCurso).toBe(1);
  });
});
