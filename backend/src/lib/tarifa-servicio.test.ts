import { afterEach, describe, expect, it } from 'vitest';
import { tablaTarifas, tarifaServicioTaxi } from './tarifa-categoria';
import { liquidarViaje, repartirConServicio } from './fare';

// Decisión del dueño: en el taxi el pasajero paga la carrera del decreto MÁS
// $500 de servicio; la carrera entera es del taxista y los $500 son de ZIPA.
const DECRETO = {
  TAXI_CARRERA_MINIMA_COP: '6000',
  TAXI_CARRERA_MAXIMA_COP: '12000',
  TAXI_TARIFAS_SECTOR_COP: '6000,7000,8000,9000,10000,12000',
  TAXI_KM_CARRERA_MAXIMA: '7',
};
const antes = { ...process.env };
afterEach(() => { process.env = { ...antes }; });
function conDecreto(extra: Record<string, string> = {}): void {
  Object.assign(process.env, DECRETO, extra);
  delete process.env['TAXI_RECARGO_NOCTURNO_COP'];
  delete process.env['TAXI_RECARGO_DOMINICAL_COP'];
}

describe('tarifa de servicio del taxi', () => {
  it('por defecto son $500', () => {
    delete process.env['TAXI_TARIFA_SERVICIO_COP'];
    expect(tarifaServicioTaxi()).toBe(500);
  });

  it('la carrera mínima: el pasajero paga $6.500, el taxista recibe $6.000 y ZIPA $500', () => {
    conDecreto();
    const r = liquidarViaje('TAXI', 0.8, 3);
    expect(r).toEqual({ grossFare: 6500, netEarning: 6000, commission: 500 });
  });

  it('la carrera del taxista no baja: no se le cobra además el porcentaje', () => {
    conDecreto();
    const r = liquidarViaje('TAXI', 3, 9, 1, 0.15);
    expect(r.commission).toBe(500);
    expect(r.grossFare - r.netEarning).toBe(500);
  });

  it('el servicio va encima del tope del decreto, no se lo come', () => {
    conDecreto();
    expect(liquidarViaje('TAXI', 30, 60).grossFare).toBe(12_500);
  });

  it('con 0 se apaga y vuelve la comisión porcentual', () => {
    conDecreto({ TAXI_TARIFA_SERVICIO_COP: '0' });
    const r = liquidarViaje('TAXI', 0.8, 3, 1, 0.15);
    expect(r).toEqual({ grossFare: 6000, commission: 900, netEarning: 5100 });
  });

  it('particular y moto no la llevan', () => {
    conDecreto();
    const t = tablaTarifas();
    expect(t.PARTICULAR.tarifaServicio).toBe(0);
    expect(t.MOTO.tarifaServicio).toBe(0);
  });

  it('la descripción NO lo menciona ni dice «autorizada» (decisión del dueño)', () => {
    conDecreto();
    expect(tablaTarifas().TAXI.descripcion).toBe('Servicio público de taxi');
    // Ni el recargo («+ $500») ni «autorizada»: el total ya no es la casilla
    // del decreto.
    expect(tablaTarifas().TAXI.descripcion).not.toMatch(/\$|servicio ZIPA|autorizada/i);
  });

  it('sin servicio, reparto de siempre', () => {
    expect(repartirConServicio(10_000, 0, 0.15)).toEqual({
      grossFare: 10_000, commission: 1500, netEarning: 8500,
    });
  });
});
