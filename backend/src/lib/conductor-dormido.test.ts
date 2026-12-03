import { describe, expect, it } from 'vitest';
import {
  AVISO_DORMIDO_CADA_MS,
  cierreLoDejaDormido,
  estaCerca,
  mensajeDespertar,
  puedeDespertar,
} from './conductor-dormido';

describe('cierreLoDejaDormido', () => {
  it('la app cerrada a la fuerza o suspendida (sin trama de cierre) queda dormida', () => {
    expect(cierreLoDejaDormido(1006)).toBe(true);
    expect(cierreLoDejaDormido(1001)).toBe(true);
    expect(cierreLoDejaDormido(undefined)).toBe(true);
  });

  it('quien tocó «Desconectarse» (cierre con trama) NO se despierta', () => {
    expect(cierreLoDejaDormido(1000)).toBe(false);
    expect(cierreLoDejaDormido(1005)).toBe(false);
    // El servidor cerró por su cuenta (sin identificarse, bloqueado).
    expect(cierreLoDejaDormido(1008)).toBe(false);
  });
});

describe('puedeDespertar', () => {
  const ventana = 60 * 60_000;

  it('dentro de la ventana y sin aviso previo, sí', () => {
    expect(puedeDespertar({ desde: 0 }, 10 * 60_000, ventana)).toBe(true);
  });

  it('pasada la ventana, no: terminó su jornada', () => {
    expect(puedeDespertar({ desde: 0 }, ventana + 1, ventana)).toBe(false);
  });

  it('una ráfaga de servicios suena una vez', () => {
    const d = { desde: 0, ultimoAviso: 60_000 };
    expect(puedeDespertar(d, 60_000 + AVISO_DORMIDO_CADA_MS - 1, ventana)).toBe(false);
    expect(puedeDespertar(d, 60_000 + AVISO_DORMIDO_CADA_MS, ventana)).toBe(true);
  });
});

describe('estaCerca', () => {
  const pamplona = { lat: 7.3754, lng: -72.6486 };

  it('a dos cuadras sí; en otra ciudad no', () => {
    expect(estaCerca({ lat: 7.378, lng: -72.649 }, pamplona, 'order')).toBe(true);
    expect(estaCerca({ lat: 7.8939, lng: -72.5078 }, pamplona, 'order')).toBe(false); // Cúcuta
  });

  it('sin posición, o en (0,0), no se despierta a nadie', () => {
    expect(estaCerca({ lat: null, lng: null }, pamplona, 'trip')).toBe(false);
    expect(estaCerca({ lat: 0, lng: 0 }, pamplona, 'trip')).toBe(false);
  });
});

describe('mensajeDespertar', () => {
  it('no promete el servicio: dice que hay trabajo cerca y que abra la app', () => {
    for (const k of ['trip', 'errand', 'order'] as const) {
      const m = mensajeDespertar(k);
      expect(m.title).toMatch(/cerca de ti/);
      expect(m.body).toMatch(/Abre ZIPA/);
    }
  });
});
