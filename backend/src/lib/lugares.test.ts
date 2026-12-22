import { describe, expect, it } from 'vitest';
import {
  celdaDe, idDePunto, lugaresDeGoogle, masCercanos, mejorDireccion, puntoDeId, puntoExacto,
} from './lugares';

const AQUI = { lat: 7.3754, lng: -72.6486 };
const res = (tipo: string, dir: string, lat: number, lng: number) => ({
  types: [tipo], formatted_address: dir, geometry: { location: { lat, lng } },
});

describe('la dirección que se propone para un punto', () => {
  it('la puerta, si está al lado', () => {
    expect(mejorDireccion([
      res('street_address', 'Cra. 6 #7-12, Pamplona', 7.37545, -72.64862),
      res('route', 'Cra. 6, Pamplona', 7.38, -72.65),
    ], AQUI)).toBe('Cra. 6 #7-12, Pamplona');
  });

  it('solo la calle, si la puerta más cercana queda a una cuadra', () => {
    expect(mejorDireccion([
      res('street_address', 'Pje. la Curia #6, Pamplona', 7.3764, -72.6480),
      res('route', 'Calle 7, Pamplona', 7.38, -72.65),
    ], AQUI)).toBe('Calle 7, Pamplona');
  });

  it('de varias puertas, la más cercana y no la primera', () => {
    expect(mejorDireccion([
      res('street_address', 'lejos', 7.3757, -72.6486),
      res('premise', 'cerca', 7.37541, -72.6486),
    ], AQUI)).toBe('cerca');
  });

  it('sin calle ni puerta cerca, lo que haya; sin nada, null', () => {
    expect(mejorDireccion([res('neighborhood', 'El Centro, Pamplona', 7.37, -72.64)], AQUI))
      .toBe('El Centro, Pamplona');
    expect(mejorDireccion([], AQUI)).toBeNull();
  });
});

describe('una dirección escrita', () => {
  it('solo vale si Google resolvió ESA dirección y cerca de aquí', () => {
    expect(puntoExacto(res('street_address', 'x', 7.376, -72.65), AQUI)).toEqual({ lat: 7.376, lng: -72.65 });
    // El centro del municipio o la calle entera: no la encontró.
    expect(puntoExacto(res('locality', 'Pamplona', 7.375, -72.648), AQUI)).toBeNull();
    expect(puntoExacto(res('route', 'Calle 6', 7.375, -72.648), AQUI)).toBeNull();
    expect(puntoExacto(res('street_address', 'Bogotá', 4.6, -74.08), AQUI)).toBeNull();
  });

  it('el punto viaja en el id de la sugerencia y vuelve igual', () => {
    expect(puntoDeId(idDePunto(AQUI))).toEqual(AQUI);
    expect(puntoDeId('ChIJabc')).toBeNull();
    expect(puntoDeId('zipa_99.0_-72.0')).toBeNull();
  });
});

describe('lugares cercanos', () => {
  it('lee lo que manda Google, sin filas rotas ni repetidas, del más cercano al más lejano', () => {
    const lugares = lugaresDeGoogle({ places: [
      { id: 'b', displayName: { text: 'Hospital San Juan de Dios' }, location: { latitude: 7.377, longitude: -72.6486 }, primaryType: 'hospital' },
      { id: 'a', displayName: { text: 'Plazuela Bolívar' }, location: { latitude: 7.3756, longitude: -72.6486 } },
      { id: 'c', displayName: { text: 'Plazuela Bolívar' }, location: { latitude: 7.3756, longitude: -72.6486 } },
      { id: 'd', location: { latitude: 7.3, longitude: -72 } },
      { id: 'e', displayName: { text: 'Sin punto' } },
    ] });
    const cerca = masCercanos(lugares, AQUI);
    expect(cerca.map((l) => l.nombre)).toEqual(['Plazuela Bolívar', 'Hospital San Juan de Dios']);
    expect(cerca[0]!.metros).toBeLessThan(30);
    expect(lugaresDeGoogle({})).toEqual([]);
  });

  it('mover el pin en la misma cuadra no vuelve a preguntar', () => {
    expect(celdaDe(7.37541, -72.64861).clave).toBe(celdaDe(7.37519, -72.64855).clave);
    expect(celdaDe(7.3754, -72.6486).clave).not.toBe(celdaDe(7.3774, -72.6486).clave);
  });
});
