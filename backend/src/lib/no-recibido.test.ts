import { describe, expect, it } from 'vitest';

import {
  MINUTOS_GRATIS, cancelacionDTO, estadoDeCancelacion, estadoDeCancelacionViaje, type ServicioACancelar, type ViajeACancelar,
} from './cancelacion-cliente';
import {
  cobroSugerido, compraDeclarada, esMotivo, mensajeDeSaldo, montoValido, topeDelCaso, valorEnPesos,
} from './no-recibido';

const T0 = new Date('2026-12-28T15:00:00Z');
const min = (m: number) => new Date(T0.getTime() + m * 60_000);
const pedido = (status: string, x: Partial<ServicioACancelar> = {}): ServicioACancelar => ({
  tipo: 'order', status, tieneRepartidor: false, createdAt: T0, acceptedAt: T0, compra: 20_000, domicilio: 5_000, ...x,
});
const mandado = (status: string, x: Partial<ServicioACancelar> = {}): ServicioACancelar => ({
  tipo: 'errand', status, tieneRepartidor: status !== 'SEARCHING', createdAt: T0, acceptedAt: T0,
  compra: 20_000, domicilio: 5_000, ...x,
});

describe('cancelar un pedido o un mandado', () => {
  it('gratis hasta 5 minutos después de aceptado, y el reloj dice cuándo se acaba', () => {
    expect(MINUTOS_GRATIS).toBe(5);
    expect(estadoDeCancelacion(pedido('PREPARING'), min(5))).toMatchObject({ modo: 'gratis', hasta: min(5) });
    expect(estadoDeCancelacion(mandado('ACCEPTED'), min(4)).modo).toBe('gratis');
    // Cuenta desde que lo aceptan, no desde que se pidió.
    expect(estadoDeCancelacion(pedido('PREPARING', { acceptedAt: min(30) }), min(34)).modo).toBe('gratis');
  });

  it('mientras nadie lo acepta no corre ningún reloj', () => {
    expect(estadoDeCancelacion(pedido('PENDING', { acceptedAt: null }), min(60))).toMatchObject({ modo: 'gratis', hasta: null });
    expect(estadoDeCancelacion(mandado('SEARCHING', { acceptedAt: null }), min(60))).toMatchObject({ modo: 'gratis', hasta: null });
  });

  it('pasado el tiempo se cancela pagando: la comida, y el domicilio solo si ya hay repartidor', () => {
    expect(estadoDeCancelacion(pedido('PREPARING'), min(6))).toMatchObject({ modo: 'con_cobro', cobro: 20_000 });
    expect(estadoDeCancelacion(pedido('DRIVER_TO_PICKUP', { tieneRepartidor: true }), min(6)))
      .toMatchObject({ modo: 'con_cobro', cobro: 25_000, motivo: expect.stringContaining('$25.000') });
    // Aunque el repartidor no haya llegado: el local ya la está haciendo.
    expect(estadoDeCancelacion(mandado('ACCEPTED'), min(6)))
      .toMatchObject({ modo: 'con_cobro', cobro: 25_000, motivo: expect.stringContaining('hasta $25.000') });
    // Un mandado sin compra solo debe el servicio.
    expect(estadoDeCancelacion(mandado('ACCEPTED', { compra: 0 }), min(6))).toMatchObject({ cobro: 5_000 });
  });

  it('si ya está listo o ya están comprando, se cierra antes de los 5 minutos', () => {
    expect(estadoDeCancelacion(pedido('PREPARING', { listo: true }), min(1)).modo).toBe('con_cobro');
    expect(estadoDeCancelacion(pedido('AT_PICKUP', { tieneRepartidor: true }), min(1)).modo).toBe('con_cobro');
    expect(estadoDeCancelacion(mandado('SHOPPING'), min(1))).toMatchObject({ modo: 'con_cobro', cobro: 25_000 });
    expect(estadoDeCancelacion(pedido('IN_TRANSIT', { tieneRepartidor: true }), min(1))).toMatchObject({ cobro: 25_000 });
  });

  it('lo que ya lleva algo del cliente, viaja en bus o terminó, no se cancela', () => {
    expect(estadoDeCancelacion(mandado('ON_THE_WAY', { compra: 0 }), min(1)).modo).toBe('no');
    expect(estadoDeCancelacion(pedido('AT_DESTINATION_HUB'), min(1)).modo).toBe('no');
    expect(estadoDeCancelacion(pedido('DELIVERED'), min(1))).toMatchObject({ motivo: expect.stringContaining('se entregó') });
    expect(estadoDeCancelacion(pedido('CANCELLED'), min(1))).toMatchObject({ motivo: expect.stringContaining('ya estaba cancelado') });
  });

  it('lo que ve la app sale de la misma regla', () => {
    expect(cancelacionDTO(pedido('PREPARING'), min(1))).toEqual({
      modo: 'gratis', minutosGratis: 5, gratisHasta: min(5).toISOString(), cobro: 20_000,
    });
    expect(cancelacionDTO(pedido('DELIVERED'), min(1))).toEqual({ modo: 'no', minutosGratis: 5 });
  });
});

describe('cancelar un taxi, particular, moto o envío', () => {
  const viaje = (status: string, extra: Partial<ViajeACancelar> = {}): ViajeACancelar => ({
    status, driverId: 'd1', createdAt: min(0), acceptedAt: min(0), serviceType: 'PARTICULAR',
    citySlug: null, estimatedFare: 14_000, promoDiscount: null, ...extra,
  });

  it('gratis 2 minutos después de aceptado; luego la carrera mínima', () => {
    expect(estadoDeCancelacionViaje(viaje('ACCEPTED'), min(2))).toMatchObject({ modo: 'gratis', hasta: min(2) });
    expect(estadoDeCancelacionViaje(viaje('ARRIVING'), min(3))).toMatchObject({ modo: 'con_cobro', cobro: 5_000 });
    expect(estadoDeCancelacionViaje(viaje('ARRIVING', { serviceType: 'MOTO' }), min(3))).toMatchObject({ cobro: 3_500 });
    expect(estadoDeCancelacionViaje(viaje('ARRIVING', { serviceType: 'ENVIOS' }), min(3))).toMatchObject({ cobro: 5_000 });
  });

  it('si el conductor ya llegó se cobra aunque no hayan pasado los 2 minutos', () => {
    expect(estadoDeCancelacionViaje(viaje('ARRIVED'), min(1)))
      .toMatchObject({ modo: 'con_cobro', motivo: expect.stringContaining('ya llegó') });
  });

  it('sin conductor, o reservado para más tarde, no corre ningún reloj', () => {
    expect(estadoDeCancelacionViaje(viaje('SEARCHING', { driverId: null }), min(30))).toMatchObject({ modo: 'gratis', hasta: null });
    expect(estadoDeCancelacionViaje(viaje('SCHEDULED'), min(600))).toMatchObject({ modo: 'gratis', hasta: null });
  });

  it('nunca más de lo que valía el viaje, y empezado ya no se cancela', () => {
    expect(estadoDeCancelacionViaje(viaje('ARRIVING', { estimatedFare: 5_000, promoDiscount: 2_000 }), min(3))).toMatchObject({ cobro: 3_000 });
    expect(estadoDeCancelacionViaje(viaje('IN_PROGRESS'), min(3)).modo).toBe('no');
  });

  it('en taxi es la mínima del decreto, sin los $500 de servicio', () => {
    const antes = { ...process.env };
    Object.assign(process.env, {
      TAXI_CARRERA_MINIMA_COP: '6000', TAXI_CARRERA_MAXIMA_COP: '12000',
      TAXI_TARIFAS_SECTOR_COP: '6000,7000,12000', TAXI_KM_CARRERA_MAXIMA: '7',
    });
    try {
      expect(estadoDeCancelacionViaje(viaje('ARRIVING', { serviceType: 'TAXI' }), min(3))).toMatchObject({ cobro: 6_000 });
    } finally { process.env = antes; }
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

  it('al que canceló tarde se le cobra lo que aceptó en la app, ni un peso más', () => {
    const tarde = { ...caso, reason: 'cancelo_tarde', purchaseDeclared: 40_000 };
    expect(cobroSugerido(tarde)).toBe(33_000);
    expect(() => montoValido(45_000, tarde)).toThrow(/33\.000/);
  });

  it('en un mandado cancelado se cobra lo que puso el repartidor, sin pasar del «hasta»', () => {
    const m = { ...caso, kind: 'errand', reason: 'cancelo_tarde' };
    expect(cobroSugerido({ ...m, purchasePending: true, purchaseDeclared: 0 })).toBe(33_000);
    expect(cobroSugerido({ ...m, purchasePending: false, purchaseDeclared: 21_500 })).toBe(26_500);
    expect(cobroSugerido({ ...m, purchasePending: false, purchaseDeclared: 0 })).toBe(5_000);
    expect(cobroSugerido({ ...m, purchasePending: false, purchaseDeclared: 90_000 })).toBe(33_000);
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
