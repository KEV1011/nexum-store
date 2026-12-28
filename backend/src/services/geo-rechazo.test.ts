import { describe, expect, it } from 'vitest';
import { esRechazoDeGoogle } from './geo.service';

// Google apagó la cuenta por falta de pago y nada lo decía. Lo que se anota es
// lo que NO se arregla esperando; un corte o una ruta que no existe, no.
describe('cuándo Google nos está rechazando', () => {
  it('la llave o la facturación, sí', () => {
    expect(esRechazoDeGoogle(403, 'The caller does not have permission')).toBe(true);
    expect(esRechazoDeGoogle(401)).toBe(true);
    expect(esRechazoDeGoogle(400, 'You must enable Billing on the Google Cloud Project')).toBe(true);
  });
  it('un corte, un límite o una ruta que no existe, no', () => {
    for (const s of [404, 429, 500, 503]) expect(esRechazoDeGoogle(s, 'otra cosa')).toBe(false);
  });
});
