import { describe, expect, it } from 'vitest';

import {
  codigosParaElAdmin,
  esTipoEnCurso,
  estadoLegible,
  motivoParaNoCancelar,
  nombreDelServicio,
} from './servicio-en-curso-admin';

describe('códigos que el admin le puede dar al conductor', () => {
  it('pedido sin recoger: el de recogida (lo da el negocio) y el de entrega', () => {
    const c = codigosParaElAdmin({ tipo: 'order', status: 'AT_PICKUP', pickupPin: '1111', deliveryPin: '2222' });
    expect(c.map((x) => [x.etiqueta, x.valor, x.quienLoDa])).toEqual([
      ['Código de recogida', '1111', 'el negocio'],
      ['Código de entrega', '2222', 'el cliente'],
    ]);
  });

  it('pedido ya recogido: solo el de entrega (el de recogida ya no sirve)', () => {
    const c = codigosParaElAdmin({ tipo: 'order', status: 'IN_TRANSIT', pickupPin: '1111', deliveryPin: '2222' });
    expect(c.map((x) => x.valor)).toEqual(['2222']);
  });

  it('envío: el de entrega lo da quien recibe; un viaje normal no lo enseña', () => {
    expect(codigosParaElAdmin({ tipo: 'trip', status: 'IN_PROGRESS', serviceType: 'ENVIOS', deliveryPin: '3333' }))
      .toEqual([{ etiqueta: 'Código de entrega', valor: '3333', quienLoDa: 'quien recibe el envío' }]);
    expect(codigosParaElAdmin({ tipo: 'trip', status: 'IN_PROGRESS', serviceType: 'TAXI', deliveryPin: '3333' }))
      .toEqual([]);
  });

  it('viaje: el de abordaje solo antes de que el pasajero suba', () => {
    expect(codigosParaElAdmin({ tipo: 'trip', status: 'ARRIVED', serviceType: 'TAXI', boardingPin: '4444' })
      .map((x) => x.valor)).toEqual(['4444']);
    expect(codigosParaElAdmin({ tipo: 'trip', status: 'IN_PROGRESS', serviceType: 'TAXI', boardingPin: '4444' }))
      .toEqual([]);
  });

  it('mandado: solo el de entrega (el servidor no pide el de recogida)', () => {
    expect(codigosParaElAdmin({ tipo: 'errand', status: 'SHOPPING', pickupPin: '5555', deliveryPin: '6666' })
      .map((x) => x.valor)).toEqual(['6666']);
  });

  it('sin código guardado no se inventa ninguno', () => {
    expect(codigosParaElAdmin({ tipo: 'order', status: 'IN_TRANSIT' })).toEqual([]);
    expect(codigosParaElAdmin({ tipo: 'errand', status: 'ON_THE_WAY' })).toEqual([]);
  });
});

describe('cómo se nombra y qué se puede hacer', () => {
  it('un viaje de envíos se llama envío', () => {
    expect(nombreDelServicio('trip', 'ENVIOS')).toBe('Envío');
    expect(nombreDelServicio('trip', 'MOTO')).toBe('Viaje');
    expect(nombreDelServicio('order')).toBe('Pedido');
    expect(nombreDelServicio('errand')).toBe('Mandado');
  });

  it('el estado se dice en palabras y un estado raro no se pierde', () => {
    expect(estadoLegible('order', 'in_transit')).toBe('Llevando el pedido');
    expect(estadoLegible('errand', 'RARO')).toBe('RARO');
  });

  it('con el pasajero a bordo no se cancela; lo demás sí', () => {
    expect(motivoParaNoCancelar('trip', 'IN_PROGRESS')).toMatch(/a bordo/);
    expect(motivoParaNoCancelar('trip', 'ARRIVED')).toBeNull();
    expect(motivoParaNoCancelar('order', 'IN_TRANSIT')).toBeNull();
    expect(motivoParaNoCancelar('errand', 'ON_THE_WAY')).toBeNull();
  });

  it('solo acepta los tres tipos', () => {
    expect(esTipoEnCurso('order')).toBe(true);
    expect(esTipoEnCurso('intercity')).toBe(false);
    expect(esTipoEnCurso(undefined)).toBe(false);
  });
});
