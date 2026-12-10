import { describe, expect, it } from 'vitest';
import { decidirPlacaExistente, esChoqueDePlaca, normalizarPlaca } from './placa-flota';

const pedido = { driverId: 'gerson', operatorId: 'empresa-a' };

describe('placa que ya existe al registrar un vehículo de la flota', () => {
  it('se normaliza igual que en el registro del conductor', () => {
    expect(normalizarPlaca('tan 300')).toBe('TAN300');
    expect(normalizarPlaca('TAN-300')).toBe('TAN300');
  });

  it('sin vehículo con esa placa, se crea', () => {
    expect(decidirPlacaExistente('TAN300', null, pedido)).toEqual({ accion: 'crear' });
  });

  // El caso de todos los días: el taxista registró su carro en la app y
  // después la empresa lo registra en el portal.
  it('el carro que el mismo conductor registró en la app se adopta', () => {
    expect(
      decidirPlacaExistente('TAN300', { id: 'v1', driverId: 'gerson', operatorId: null }, pedido),
    ).toEqual({ accion: 'adoptar', vehiculoId: 'v1' });
  });

  // Reporte del 10 de diciembre: el carro era del dueño de la empresa (o de
  // una cuenta que se borró) y la empresa no podía registrarlo para que otro
  // conductor lo maneje.
  it('el carro del dueño de la empresa, de un conductor de la flota o de una cuenta borrada se adopta', () => {
    const base = { id: 'v1', driverId: 'raul', operatorId: null };
    expect(decidirPlacaExistente('TAN300', { ...base, conductorEsDeLaEmpresa: true }, pedido).accion).toBe('adoptar');
    expect(decidirPlacaExistente('TAN300', { ...base, conductorOperatorId: 'empresa-a' }, pedido).accion).toBe('adoptar');
    expect(decidirPlacaExistente('TAN300', { ...base, conductorBorrado: true }, pedido).accion).toBe('adoptar');
  });

  it('el carro de OTRA empresa no se adopta aunque su conductor sea de esta casa', () => {
    const d = decidirPlacaExistente(
      'TAN300',
      { id: 'v1', driverId: 'raul', operatorId: 'empresa-b', conductorEsDeLaEmpresa: true, conductorBorrado: true },
      pedido,
    );
    expect(d.accion).toBe('rechazar');
  });

  it('si ya está en esta flota, se dice que lo edite', () => {
    const d = decidirPlacaExistente('TAN300', { id: 'v1', driverId: 'gerson', operatorId: 'empresa-a' }, pedido);
    expect(d.accion).toBe('rechazar');
    if (d.accion === 'rechazar') expect(d.motivo).toMatch(/ya está en tu flota/);
  });

  it('de otro conductor o de otra empresa se rechaza, sin decir de quién es', () => {
    for (const e of [
      { id: 'v1', driverId: 'otro', operatorId: null },
      { id: 'v1', driverId: 'gerson', operatorId: 'empresa-b' },
      { id: 'v1', driverId: 'otro', operatorId: 'empresa-b' },
    ]) {
      const d = decidirPlacaExistente('TAN300', e, pedido);
      expect(d.accion).toBe('rechazar');
      if (d.accion === 'rechazar') {
        expect(d.motivo).toMatch(/ya está registrada en ZIPA/);
        expect(d.motivo).not.toMatch(/empresa-b/);
      }
    }
  });

  it('reconoce el choque de placa de Prisma y solo ese', () => {
    expect(esChoqueDePlaca({ code: 'P2002', meta: { target: ['plate'] } })).toBe(true);
    expect(esChoqueDePlaca({ code: 'P2002', meta: { target: 'vehicles_plate_key' } })).toBe(true);
    expect(esChoqueDePlaca({ code: 'P2002', meta: { target: ['documentNumber'] } })).toBe(false);
    expect(esChoqueDePlaca(new Error('x'))).toBe(false);
  });
});
