import { describe, expect, it } from 'vitest';
import { aQuienLeSalio, faltoConductor, motivoDeCancelado, type DatosCancelado } from './cancelados';

const base: DatosCancelado = { minutos: 6, conConductor: false, seRindio: false, noRecibido: false, quien: 'cliente' };
const m = (d: Partial<DatosCancelado>) => motivoDeCancelado({ ...base, ...d });

describe('por qué se cayó un servicio', () => {
  it('quien esperó y se fue sin que nadie lo tomara es falta de conductor, no arrepentimiento', () => {
    expect(m({})).toBe('no_espero');
    expect(m({ quien: null })).toBe('no_espero');
    expect(faltoConductor(m({}))).toBe(true);
    expect(faltoConductor(m({ seRindio: true }))).toBe(true);
  });

  it('en menos de dos minutos cambió de idea', () => {
    expect(m({ minutos: 1 })).toBe('arrepentido');
    expect(m({ minutos: 2 })).toBe('no_espero');
    expect(faltoConductor('arrepentido')).toBe(false);
  });

  it('una reserva cancelada antes de su hora no es una espera', () => {
    expect(m({ minutos: 900, reservaAntesDeHora: true })).toBe('arrepentido');
  });

  it('lo que ZIPA cierra porque nadie lo tomó se cayó porque nadie lo tomó', () => {
    expect(m({ quien: 'zipa', seRindio: true })).toBe('sin_conductor');
    expect(m({ quien: 'zipa' })).toBe('zipa');
  });

  it('con conductor asignado no se culpa a la falta de conductores', () => {
    expect(m({ conConductor: true, seRindio: true })).toBe('ya_aceptado');
    expect(m({ conConductor: true, quien: 'zipa' })).toBe('zipa');
    expect(m({ conConductor: true, noRecibido: true })).toBe('no_recibido');
  });

  it('el local que no lo tomó', () => expect(m({ quien: 'local' })).toBe('local'));

  it('un pedido que el local nunca aceptó no es falta de conductor: todavía no se buscaba', () => {
    expect(m({ sinAceptarLocal: true })).toBe('local');
    expect(m({ sinAceptarLocal: true, minutos: 1 })).toBe('arrepentido');
  });

  it('«no se sabe a quién le salió» no se dice como «no le salió a nadie»', () => {
    expect(aQuienLeSalio(null, null)).toBe('Nadie lo aceptó');
    expect(aQuienLeSalio(0, null)).toBe('No le salió a ningún conductor');
    expect(aQuienLeSalio(1, null)).toBe('Le salió a 1 y no lo aceptó');
    expect(aQuienLeSalio(3, null)).toBe('Le salió a 3 y no lo aceptaron');
    expect(aQuienLeSalio(3, 'Steve')).toBe('Steve');
  });
});
