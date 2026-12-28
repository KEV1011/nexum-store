import { describe, expect, it } from 'vitest';

import { motivoParaNoCancelarCliente, SEGUNDOS_GRATIS } from './cancelacion-cliente';
import {
  cobroSugerido, compraDeclarada, esMotivo, mensajeDeSaldo, montoValido, topeDelCaso, valorEnPesos,
} from './no-recibido';

const T0 = new Date('2026-12-28T15:00:00Z');
const a = (seg: number) => new Date(T0.getTime() + seg * 1000);
const pedido = (status: string, tieneRepartidor = false) =>
  ({ tipo: 'order' as const, status, tieneRepartidor, createdAt: T0 });
const mandado = (status: string, tieneRepartidor = false) =>
  ({ tipo: 'errand' as const, status, tieneRepartidor, createdAt: T0 });

describe('cancelar un pedido o un mandado', () => {
  it('el primer minuto se puede aunque ya lo hayan aceptado', () => {
    expect(motivoParaNoCancelarCliente(pedido('PREPARING'), a(SEGUNDOS_GRATIS))).toBeNull();
    expect(motivoParaNoCancelarCliente(pedido('DRIVER_TO_PICKUP', true), a(30))).toBeNull();
    expect(motivoParaNoCancelarCliente(mandado('ACCEPTED', true), a(59))).toBeNull();
  });

  it('pasado el minuto, solo si nadie lo aceptó', () => {
    expect(motivoParaNoCancelarCliente(pedido('PENDING'), a(3600))).toBeNull();
    expect(motivoParaNoCancelarCliente(mandado('SEARCHING'), a(3600))).toBeNull();
    expect(motivoParaNoCancelarCliente(pedido('PREPARING'), a(61))).toMatch(/minuto.*local ya lo está preparando.*soporte/);
    expect(motivoParaNoCancelarCliente(pedido('AT_PICKUP', true), a(61))).toMatch(/repartidor/);
    expect(motivoParaNoCancelarCliente(mandado('ACCEPTED', true), a(61))).toMatch(/repartidor/);
  });

  it('comprado, en camino, entregado o cancelado no se cancela ni en el primer segundo', () => {
    expect(motivoParaNoCancelarCliente(mandado('SHOPPING', true), a(1))).toMatch(/en camino/);
    expect(motivoParaNoCancelarCliente(pedido('IN_TRANSIT', true), a(1))).toMatch(/en camino/);
    expect(motivoParaNoCancelarCliente(pedido('AT_DESTINATION_HUB'), a(1))).toMatch(/en camino/);
    expect(motivoParaNoCancelarCliente(pedido('DELIVERED', true), a(1))).toMatch(/se entregó/);
    expect(motivoParaNoCancelarCliente(pedido('CANCELLED'), a(1))).toMatch(/ya estaba cancelado/);
  });
});

describe('el cliente que no recibió', () => {
  const caso = { purchaseDeclared: 25_000, purchaseExpected: 28_000, deliveryFee: 5_000, paidOnline: false };

  it('lee valores en pesos: el punto separa miles', () => {
    expect(valorEnPesos('$25.000')).toBe(25_000);
    expect(valorEnPesos('')).toBeNull();
    expect(valorEnPesos('veinte')).toBeNull();
    expect(compraDeclarada('0')).toBe(0);
    expect(() => compraDeclarada(undefined)).toThrow(/cuánto pusiste/);
    expect(() => compraDeclarada(25_000_000)).toThrow(/demasiado/);
  });

  it('se le cobra la compra más el domicilio, y nada si ya había pagado', () => {
    expect(cobroSugerido(caso)).toBe(30_000);
    expect(cobroSugerido({ ...caso, paidOnline: true })).toBe(0);
  });

  it('un cero de más no pasa', () => {
    expect(topeDelCaso(caso)).toBe(33_000);
    expect(montoValido('33.000', caso)).toBe(33_000);
    expect(() => montoValido(300_000, caso)).toThrow(/33\.000/);
    expect(() => montoValido(0, caso)).toThrow(/mayor que cero/);
  });

  it('solo motivos conocidos', () => {
    expect(esMotivo('no_contesta')).toBe(true);
    expect(esMotivo('toString')).toBe(false);
  });

  it('al que debe se le dice cuánto, de qué y a dónde pagar', () => {
    const m = mensajeDeSaldo(30_000, ['NX-1'], {});
    expect(m).toContain('$30.000');
    expect(m).toContain('NX-1');
    expect(m).toContain('@PLATA3243144665');
  });
});
