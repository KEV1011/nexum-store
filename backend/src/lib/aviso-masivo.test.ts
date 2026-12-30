import { describe, expect, it } from 'vitest';
import {
  CUERPO_MAX, DIAS_EN_APP_POR_DEFECTO, PAUSA_ENTRE_ENVIOS_MS, HUECO_CODIGO, PLANTILLA_ACTUALIZAR, PLANTILLAS_GRUPO, TITULO_MAX,
  diasEnApp, minutosParaReenviar, validarAviso,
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

  it('cuánto se queda en la app: lo ilegible cae al valor por defecto', () => {
    expect(diasEnApp(3)).toBe(3);
    expect(diasEnApp('30')).toBe(30);
    for (const v of [undefined, '', 0, -1, 31, 1.5, 'x']) expect(diasEnApp(v)).toBe(DIAS_EN_APP_POR_DEFECTO);
  });

  it('los grupos no chocan entre sí, pero sí con «pasajeros» y «todos»', () => {
    const t = 1_000_000;
    expect(minutosParaReenviar('sin_recibir', { nunca_pidio: t }, t)).toBe(0);
    expect(minutosParaReenviar('nunca_pidio', { nunca_pidio: t }, t)).toBe(10);
    expect(minutosParaReenviar('nunca_pidio', { pasajeros: t }, t)).toBe(10);
    expect(minutosParaReenviar('pasajeros', { ya_clientes: t }, t)).toBe(10);
    expect(minutosParaReenviar('todos', { ya_clientes: t }, t)).toBe(10);
    expect(minutosParaReenviar('conductores', { ya_clientes: t }, t)).toBe(0);
  });

  it('los textos sugeridos caben, y no salen con el código sin poner', () => {
    for (const [publico, p] of Object.entries(PLANTILLAS_GRUPO)) {
      const r = validarAviso({ publico, ...p });
      if (p.titulo.includes(HUECO_CODIGO)) expect(r).toMatch(/Cambia \[CÓDIGO\]/);
      const listo = { publico, titulo: p.titulo.replace(HUECO_CODIGO, 'PRIMERPEDIDO'), cuerpo: p.cuerpo };
      expect(validarAviso(listo)).toEqual(listo);
    }
    expect(validarAviso({ publico: 'todos', titulo: 'Usa [código]', cuerpo: 'x' })).toMatch(/Cambia/);
    expect(validarAviso({ publico: 'los_ricos', titulo: 'a', cuerpo: 'b' })).toMatch(/Elige a quién/);
  });
});
