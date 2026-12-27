import { afterEach, describe, expect, it } from 'vitest';
import { conCiudad, registrarTarifasDeCiudades, sanearTarifas, valorTarifa } from './tarifas-ciudad';
import { tablaTarifas, modoTarifaTaxi } from './tarifa-categoria';
import { precioDomicilio } from './tarifa-domicilio-distancia';
import { recargosDeCarrera } from './tarifa-decreto';

const ENV = { ...process.env };
afterEach(() => { process.env = { ...ENV }; registrarTarifasDeCiudades(new Map()); });

const MARTES = new Date('2026-06-16T15:00:00Z');
const punto = { lat: 8.24, lng: -73.35 };

describe('tarifas por ciudad', () => {
  it('cada ciudad cobra su decreto y al salir vuelve el de siempre', () => {
    process.env['TAXI_CARRERA_MINIMA_COP'] = '6000';
    process.env['TAXI_CARRERA_MAXIMA_COP'] = '12000';
    registrarTarifasDeCiudades(new Map([['ocana', { TAXI_CARRERA_MINIMA_COP: '7000', TAXI_CARRERA_MAXIMA_COP: '15000' }]]));
    expect(conCiudad('ocana', () => tablaTarifas().TAXI.minimo)).toBe(7000);
    expect(tablaTarifas().TAXI.minimo).toBe(6000);
    expect(conCiudad('pamplona', () => tablaTarifas().TAXI.minimo)).toBe(6000);
    expect(conCiudad(null, () => tablaTarifas().TAXI.minimo)).toBe(6000);
  });

  it('una ciudad abierta SIN decreto no hereda el de la ciudad principal', () => {
    process.env['TAXI_CARRERA_MINIMA_COP'] = '6000';
    process.env['TAXI_CARRERA_MAXIMA_COP'] = '12000';
    process.env['TAXI_RECARGO_DOMINICAL_COP'] = '1000';
    registrarTarifasDeCiudades(new Map([['ocana', {}]]));
    expect(conCiudad('ocana', () => modoTarifaTaxi())).toBe('generica');
    const domingo = new Date('2026-06-14T15:00:00Z');
    expect(recargosDeCarrera(domingo).total).toBe(1000);
    expect(conCiudad('ocana', () => recargosDeCarrera(domingo).total)).toBe(0);
  });

  it('las lomas y el descuento de estudiante de Pamplona no salen de Pamplona', () => {
    process.env['DOMICILIO_SECTORES'] = JSON.stringify([{ nombre: 'Loma', ...punto, radioM: 900, minimo: 8000 }]);
    registrarTarifasDeCiudades(new Map([['ocana', {}]]));
    const cotiza = () => precioDomicilio({ distanciaKm: 1, entrega: punto, cuando: MARTES });
    expect(cotiza().total).toBe(8000);
    const alla = conCiudad('ocana', cotiza);
    expect(alla.total).toBe(5000);
    expect(alla.totalEstudiante).toBeNull();
  });

  it('usa los tramos de la ciudad', () => {
    registrarTarifasDeCiudades(new Map([['ocana', { DOMICILIO_TRAMOS: '2:4000,*:7000' }]]));
    const cotiza = () => precioDomicilio({ distanciaKm: 1.5, entrega: punto, cuando: MARTES }).total;
    expect(conCiudad('ocana', cotiza)).toBe(4000);
  });

  it('lo que es de toda la plataforma se sigue leyendo del entorno', () => {
    process.env['TAXI_TARIFA_SERVICIO_COP'] = '700';
    registrarTarifasDeCiudades(new Map([['ocana', {}]]));
    expect(conCiudad('ocana', () => valorTarifa('TAXI_TARIFA_SERVICIO_COP'))).toBe('700');
  });

  it('si el cálculo falla, la tarifa de la ciudad no se queda puesta', () => {
    process.env['TAXI_CARRERA_MINIMA_COP'] = '6000';
    registrarTarifasDeCiudades(new Map([['ocana', { TAXI_CARRERA_MINIMA_COP: '7000' }]]));
    expect(() => conCiudad('ocana', () => { throw new Error('x'); })).toThrow('x');
    expect(valorTarifa('TAXI_CARRERA_MINIMA_COP')).toBe('6000');
    expect(() => conCiudad('ocana', () => Promise.resolve(1))).toThrow(/síncronos/);
  });
});

describe('sanearTarifas', () => {
  it('entiende los pesos como se escriben aquí', () => {
    expect(sanearTarifas({ TAXI_CARRERA_MINIMA_COP: '$7.000', TAXI_TARIFAS_SECTOR_COP: '7.000, 8000', DOMICILIO_MAXIMO_COP: '' }))
      .toEqual({ TAXI_CARRERA_MINIMA_COP: '7000', TAXI_TARIFAS_SECTOR_COP: '7000,8000' });
  });
  it('rechaza lo que no se entiende en vez de callarse', () => {
    expect(() => sanearTarifas({ TAXI_CARRERA_MINIMA_COP: 'siete mil' })).toThrow(/Carrera mínima/);
    expect(() => sanearTarifas({ TAXI_CARRERA_MINIMA_COP: '700000' })).toThrow();
    expect(() => sanearTarifas({ COMMISSION: '1' })).toThrow(/desconocida/);
    expect(() => sanearTarifas({ TAXI_CARRERA_MINIMA_COP: '9000', TAXI_CARRERA_MAXIMA_COP: '8000' })).toThrow(/mayor/);
    expect(() => sanearTarifas({ TAXI_KM_CARRERA_MAXIMA: '700' })).toThrow(/entre/);
  });
});
