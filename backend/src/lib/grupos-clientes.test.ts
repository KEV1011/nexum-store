import { describe, expect, it } from 'vitest';
import { SIN_HISTORIAL, grupoDe } from './grupos-clientes';

const g = (h: Partial<typeof SIN_HISTORIAL>) => grupoDe({ ...SIN_HISTORIAL, ...h });

describe('en qué grupo está cada cliente', () => {
  it('nunca pidió, pidió y no recibió, ya es cliente', () => {
    expect(g({})).toBe('nunca_pidio');
    expect(g({ pidio: 3 })).toBe('sin_recibir');
    expect(g({ pidio: 3, recibio: 1 })).toBe('ya_clientes');
  });

  it('a quien está esperando un pedido no se le dice que no se completó', () => {
    expect(g({ pidio: 1, enMarcha: true })).toBeNull();
    expect(g({ pidio: 5, recibio: 4, enMarcha: true })).toBe('ya_clientes');
  });

  it('a quien no abrió la puerta no se le regala un cupón', () => {
    expect(g({ pidio: 1, conCaso: true })).toBeNull();
  });
});
