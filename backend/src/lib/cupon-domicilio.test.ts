import { describe, expect, it } from 'vitest';

import { cabeSinSaberElDomicilio, descuentoDeDomicilio, notaDeCupon } from './cupon-domicilio';
import { movimientoDeLiquidacion } from './saldo-conductor';

const fijo = (value: number) => ({ type: 'FIXED' as const, value, maxDiscount: null });
const pct = (value: number, maxDiscount: number | null = null) => ({ type: 'PERCENT' as const, value, maxDiscount });

describe('cupón en domicilios', () => {
  it('baja el domicilio hasta dejarlo gratis, nunca la comida', () => {
    expect(descuentoDeDomicilio(fijo(4000), 5000)).toBe(4000);
    expect(descuentoDeDomicilio(fijo(20_000), 5000)).toBe(5000);
    expect(descuentoDeDomicilio(pct(50), 5000)).toBe(2500);
    expect(descuentoDeDomicilio(pct(100, 3000), 5000)).toBe(3000);
    expect(descuentoDeDomicilio(fijo(4000), 0)).toBe(0);
  });

  it('a una app que no dice el domicilio solo se le promete lo que cabe seguro', () => {
    expect(cabeSinSaberElDomicilio(fijo(4000))).toBe(true);
    expect(cabeSinSaberElDomicilio(fijo(6000))).toBe(false);
    expect(cabeSinSaberElDomicilio(pct(50))).toBe(false);
  });

  it('el repartidor sabe cuánto cobrar y que no pierde nada', () => {
    expect(notaDeCupon(5000, 0)).toBeNull();
    expect(notaDeCupon(5000, 4000)).toBe('Cupón: cóbrale $1.000 de domicilio; ZIPA te abona $4.000');
    expect(notaDeCupon(5000, 5000)).toContain('no le cobres el domicilio');
  });

  it('gana lo mismo con cupón o sin él', () => {
    // Domicilio de 5.000 con comisión de 1.000: sin cupón le entran 5.000 y
    // debe 1.000. Con cupón de 4.000 le entran 1.000 y se le abonan 3.000.
    const sin = movimientoDeLiquidacion(5000, 4000, 'efectivo');
    const con = movimientoDeLiquidacion(5000, 4000, 'efectivo', 4000);
    expect(5000 - sin.deudaDelConductor).toBe(4000);
    expect(5000 - 4000 - con.deudaDelConductor).toBe(4000);
    // Lo que cobró ZIPA en línea ya trae su neto completo.
    expect(movimientoDeLiquidacion(5000, 4000, 'en_linea', 4000)).toEqual({ aFavorDelConductor: 4000, deudaDelConductor: 0 });
  });
});
