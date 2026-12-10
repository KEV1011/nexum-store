import { describe, expect, it } from 'vitest';
import { liquidarViaje } from './fare';
import { factorTopeRuta, kmCobrable } from '../services/trip-options.service';
import { rutaMasCorta } from '../services/geo.service';

// Lo que el pasajero aceptó al pedir es lo máximo que paga: ni el rodeo de
// Google, ni un recargo que entró mientras viajaba, suben la carrera.

describe('no se cobra el rodeo', () => {
  it('de las rutas que da Google se toma la más corta', () => {
    const r = rutaMasCorta([
      { distanceMeters: 2000, polyline: { encodedPolyline: 'larga' } },
      { distanceMeters: 1100, polyline: { encodedPolyline: 'corta' } },
      { distanceMeters: 1600 },
    ]);
    expect(r?.['distanceMeters']).toBe(1100);
    expect(rutaMasCorta([{ polyline: {} }])).toEqual({ polyline: {} }); // sin distancia, la primera
    expect(rutaMasCorta([])).toBeUndefined();
  });

  it('la distancia cobrada no pasa de 1,4 veces la línea recta', () => {
    expect(kmCobrable(2.0, 0.9)).toBe(1.3); // el rodeo de la captura: se cobra 1,3 km, no 2,0
    expect(kmCobrable(1.1, 0.9)).toBe(1.1); // una ruta razonable se cobra tal cual
    expect(kmCobrable(1.5, 0)).toBe(1.5); // sin recta (mismo punto), la ruta
  });

  it('el tope se configura, con límites', () => {
    expect(factorTopeRuta({})).toBe(1.4);
    expect(factorTopeRuta({ RUTA_TOPE_FACTOR: '1,6' })).toBe(1.6);
    expect(factorTopeRuta({ RUTA_TOPE_FACTOR: '0.5' })).toBe(1.4);
    expect(factorTopeRuta({ RUTA_TOPE_FACTOR: '9' })).toBe(1.4);
  });
});

describe('al cerrar el viaje manda el precio cotizado', () => {
  it('si el cálculo de cierre da más, se cobra lo cotizado (y el servicio sigue siendo de ZIPA)', () => {
    const sinTope = liquidarViaje('TAXI', 6, 20, 1, 0.15, new Date('2026-12-09T17:00:00Z'));
    const tope = sinTope.grossFare - 1500;
    const conTope = liquidarViaje('TAXI', 6, 20, 1, 0.15, new Date('2026-12-09T17:00:00Z'), null, tope);
    expect(conTope.grossFare).toBe(tope);
    expect(conTope.netEarning + conTope.commission).toBe(tope);
  });

  it('si da menos, se cobra menos (el tope nunca sube el precio)', () => {
    const base = liquidarViaje('PARTICULAR', 2, 8, 1, 0.15);
    const conTope = liquidarViaje('PARTICULAR', 2, 8, 1, 0.15, new Date(), null, base.grossFare + 5000);
    expect(conTope.grossFare).toBe(base.grossFare);
  });

  it('sin precio cotizado (viajes viejos) se liquida como antes', () => {
    const a = liquidarViaje('PARTICULAR', 3, 10, 1, 0.15);
    const b = liquidarViaje('PARTICULAR', 3, 10, 1, 0.15, new Date(), null, null);
    expect(b).toEqual(a);
  });

  it('un envío se liquida por lo cotizado (con su mínimo de loma), no por la fórmula', () => {
    const r = liquidarViaje('ENVIOS', 1, 5, 1, 0.15, new Date(), null, 11_000);
    expect(r.grossFare).toBe(11_000);
    expect(r.netEarning + r.commission).toBe(11_000);
    // Sin cotización, la fórmula de siempre.
    expect(liquidarViaje('ENVIOS', 1, 5, 1, 0.15).grossFare).toBeLessThan(11_000);
  });
});
