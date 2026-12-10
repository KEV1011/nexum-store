import { afterEach, describe, expect, it, vi } from 'vitest';
import { acortarDireccion, esDireccionGenerica } from './direccion-legible';

describe('dirección de relleno (reporte: «sale mi ubicación pero no la dirección»)', () => {
  it('reconoce los rellenos de la app, con o sin tildes y mayúsculas', () => {
    for (const t of ['Mi ubicación actual', 'mi ubicacion', ' TU UBICACIÓN ', 'Punto en el mapa', '', '   ']) {
      expect(esDireccionGenerica(t), t).toBe(true);
    }
    expect(esDireccionGenerica(null)).toBe(true);
  });

  it('una dirección de verdad no se toca', () => {
    for (const t of ['Calle 5 # 3-40', 'Parque principal', 'A criterio del mensajero', 'Mi casa, Calle 6']) {
      expect(esDireccionGenerica(t), t).toBe(false);
    }
  });

  it('se queda con la calle y la ciudad', () => {
    expect(acortarDireccion('Cra. 1 #3 Norte-98, Pamplona, Norte de Santander, Colombia'))
      .toBe('Cra. 1 #3 Norte-98, Pamplona');
    expect(acortarDireccion('Pamplona, Norte de Santander, Colombia')).toBe('Pamplona, Norte de Santander');
  });
});

describe('direccionLegible', () => {
  afterEach(() => { vi.resetModules(); vi.doUnmock('./../services/geo.service'); });

  async function conGoogle(respuesta: string | null | Error) {
    vi.doMock('../services/geo.service', () => ({
      reverseGeocode: vi.fn(async () => {
        if (respuesta instanceof Error) throw respuesta;
        return respuesta;
      }),
    }));
    return (await import('../services/direccion-legible.service')).direccionLegible;
  }

  it('cambia el relleno por la calle real cuando hay punto', async () => {
    const f = await conGoogle('Cra. 1 #3 Norte-98, Pamplona, Norte de Santander, Colombia');
    expect(await f('Mi ubicación actual', 7.38, -72.65)).toBe('Cra. 1 #3 Norte-98, Pamplona');
  });

  it('no toca lo que escribió la persona, ni llama a Google', async () => {
    const f = await conGoogle(new Error('no debía llamarse'));
    expect(await f('Calle 9 #2-30', 7.38, -72.65)).toBe('Calle 9 #2-30');
  });

  it('sin punto o si Google falla, se queda como estaba (nunca lanza)', async () => {
    expect(await (await conGoogle('X, Y'))('Mi ubicación actual', null, null)).toBe('Mi ubicación actual');
    vi.resetModules();
    expect(await (await conGoogle(new Error('503')))('Mi ubicación actual', 7.38, -72.65)).toBe('Mi ubicación actual');
  });
});
