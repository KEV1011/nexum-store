import { afterEach, describe, expect, it } from 'vitest';
import { carreraDeSector, sectoresTaxi } from './sector-taxi';
import { precioCategoria, tablaTarifas } from './tarifa-categoria';
import { liquidarViaje } from './fare';

const CENTRO = { lat: 7.3754, lng: -72.6486 };
const CRISTO = { lat: 7.3640, lng: -72.6410 }; // punto de prueba
const SECTORES = [
  { nombre: 'Cristo Rey', lat: CRISTO.lat, lng: CRISTO.lng, radioM: 400, minimo: 9500 },
  { nombre: 'Periferia', lat: 7.390, lng: -72.650, radioM: 600, minimo: 7500 },
];

afterEach(() => { delete process.env['TAXI_SECTORES']; delete process.env['TAXI_TARIFA_SERVICIO_COP']; });

describe('carrera de taxi por sector del decreto', () => {
  it('si una punta cae en un sector, la carrera es su casilla', () => {
    expect(carreraDeSector(CENTRO, CRISTO, SECTORES)).toEqual({ precio: 9500, sector: 'Cristo Rey' });
    expect(carreraDeSector(CRISTO, CENTRO, SECTORES)?.precio).toBe(9500); // de ida o de vuelta
  });

  it('entre dos sectores manda el más caro', () => {
    expect(carreraDeSector({ lat: 7.390, lng: -72.650 }, CRISTO, SECTORES)?.sector).toBe('Cristo Rey');
  });

  it('fuera de todo sector, o sin sectores cargados, se estima como antes', () => {
    expect(carreraDeSector(CENTRO, { lat: 7.3760, lng: -72.6480 }, SECTORES)).toBeNull();
    expect(carreraDeSector(CENTRO, CRISTO, [])).toBeNull();
    expect(carreraDeSector({ lat: 0, lng: 0 }, null, SECTORES)).toBeNull();
  });

  it('los sectores del taxi aceptan «precio» en el JSON', () => {
    process.env['TAXI_SECTORES'] = JSON.stringify([{ nombre: 'Cristo Rey', lat: 7.36, lng: -72.64, radioM: 500, precio: 9500 }]);
    expect(sectoresTaxi()[0]?.minimo).toBe(9500);
  });

  it('en tarifa regulada la casilla reemplaza la estimación, sin multiplicador; los recargos van encima', () => {
    const taxi = { ...tablaTarifas().TAXI, regulada: true };
    const p = precioCategoria(taxi, 9, 25, 2, 1000, 9500);
    expect(p.fare).toBe(10_500);
    expect(p.surgeAplicado).toBe(1);
    // Una categoría no regulada la ignora.
    const moto = tablaTarifas().MOTO;
    expect(precioCategoria(moto, 3, 8, 1, 0, 9500).fare).not.toBe(9500);
  });

  it('la liquidación cobra la misma casilla más el servicio de ZIPA', () => {
    process.env['TAXI_TARIFA_SERVICIO_COP'] = '500';
    process.env['TAXI_CARRERA_MINIMA_COP'] = '6000';
    process.env['TAXI_CARRERA_MAXIMA_COP'] = '12000';
    process.env['TAXI_TARIFAS_SECTOR_COP'] = '6000,7000,8000,9000,9500,12000';
    try {
      // Miércoles a mediodía: sin recargos.
      const r = liquidarViaje('TAXI', 5, 15, 1, 0.15, new Date('2026-12-09T17:00:00Z'), 9500);
      expect(r.grossFare).toBe(10_000);
      expect(r.netEarning).toBe(9500); // la carrera entera es del taxista
      expect(r.commission).toBe(500);
    } finally {
      for (const k of ['TAXI_CARRERA_MINIMA_COP', 'TAXI_CARRERA_MAXIMA_COP', 'TAXI_TARIFAS_SECTOR_COP']) delete process.env[k];
    }
  });
});
