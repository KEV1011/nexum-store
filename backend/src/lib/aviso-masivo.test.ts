import { describe, expect, it } from 'vitest';
import {
  CUERPO_MAX, PAUSA_ENTRE_ENVIOS_MS, PLANTILLA_ACTUALIZAR, TITULO_MAX,
  minutosParaReenviar, validarAviso,
} from './aviso-masivo';

describe('aviso a todos', () => {
  it('exige público, título y mensaje, y los deja limpios', () => {
    expect(validarAviso({ titulo: 'a', cuerpo: 'b' })).toMatch(/Elige a quién/);
    expect(validarAviso({ publico: 'todos', titulo: '  ', cuerpo: 'b' })).toMatch(/título/);
    expect(validarAviso({ publico: 'todos', titulo: 'a', cuerpo: '' })).toMatch(/mensaje/);
    expect(validarAviso({ publico: 'pasajeros', titulo: '  Hola \n ZIPA ', cuerpo: 'x' }))
      .toEqual({ publico: 'pasajeros', titulo: 'Hola ZIPA', cuerpo: 'x' });
  });

  it('rechaza lo que el sistema cortaría', () => {
    expect(validarAviso({ publico: 'todos', titulo: 'x'.repeat(TITULO_MAX + 1), cuerpo: 'b' })).toMatch(/largo/);
    expect(validarAviso({ publico: 'todos', titulo: 'a', cuerpo: 'x'.repeat(CUERPO_MAX + 1) })).toMatch(/largo/);
  });

  it('la plantilla de actualizar cabe', () => {
    expect(typeof validarAviso({ publico: 'todos', ...PLANTILLA_ACTUALIZAR })).toBe('object');
  });

  it('no repite el envío al mismo público en la pausa; «todos» choca con los dos', () => {
    const t = 1_000_000;
    expect(minutosParaReenviar('pasajeros', {}, t)).toBe(0);
    expect(minutosParaReenviar('pasajeros', { pasajeros: t }, t + 60_000)).toBe(9);
    expect(minutosParaReenviar('conductores', { pasajeros: t }, t)).toBe(0);
    expect(minutosParaReenviar('todos', { conductores: t }, t)).toBe(10);
    expect(minutosParaReenviar('pasajeros', { pasajeros: t }, t + PAUSA_ENTRE_ENVIOS_MS)).toBe(0);
  });
});
