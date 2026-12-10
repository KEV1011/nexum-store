import { afterEach, describe, expect, it } from 'vitest';
import {
  TRAMOS_POR_DEFECTO, esHorarioNocturno, leerSectores, leerTramos, precioDelTramo, precioDomicilio,
} from './tarifa-domicilio-distancia';

const ENV = ['DOMICILIO_RECARGO_NOCHE_COP', 'DOMICILIO_RECARGO_DOMINGO_COP', 'DOMICILIO_RECARGO_LLUVIA_COP'];
afterEach(() => { for (const k of ENV) delete process.env[k]; });

// Martes 8 de diciembre de 2026 es festivo; el 9 (miércoles) no.
const MIERCOLES_MEDIODIA = new Date('2026-12-09T17:00:00Z'); // 12:00 en Colombia
const MIERCOLES_NOCHE = new Date('2026-12-10T03:00:00Z'); // 22:00 del miércoles
const DOMINGO_MEDIODIA = new Date('2026-12-13T17:00:00Z');
const CENTRO = { lat: 7.3754, lng: -72.6486 };
const CRISTO_REY = { lat: 7.3640, lng: -72.6410 }; // punto de prueba, no el real
const SECTORES = [{ nombre: 'Cristo Rey', lat: CRISTO_REY.lat, lng: CRISTO_REY.lng, radioM: 400, minimo: 11_000 }];

describe('domicilio por distancia (opción C)', () => {
  it('los tramos de la propuesta', () => {
    expect(precioDelTramo(0.5, TRAMOS_POR_DEFECTO)).toBe(4000);
    expect(precioDelTramo(2, TRAMOS_POR_DEFECTO)).toBe(4000); // el límite es del tramo de abajo
    expect(precioDelTramo(2.1, TRAMOS_POR_DEFECTO)).toBe(6000);
    expect(precioDelTramo(3.5, TRAMOS_POR_DEFECTO)).toBe(6000);
    expect(precioDelTramo(4.2, TRAMOS_POR_DEFECTO)).toBe(8000);
    expect(precioDelTramo(9, TRAMOS_POR_DEFECTO)).toBe(10_000);
  });

  it('el centro (donde viven los estudiantes) queda en $4.000 a mediodía de semana', () => {
    const p = precioDomicilio({ distanciaKm: 1.2, entrega: CENTRO, cuando: MIERCOLES_MEDIODIA, sectores: SECTORES });
    expect(p.total).toBe(4000);
    expect(p.recargos).toEqual([]);
    expect(p.detalle).toBe('Domicilio 1,2 km');
  });

  it('un sector especial cobra su mínimo aunque esté cerca', () => {
    const p = precioDomicilio({ distanciaKm: 1.5, entrega: CRISTO_REY, cuando: MIERCOLES_MEDIODIA, sectores: SECTORES });
    expect(p.total).toBe(11_000);
    expect(p.sector).toBe('Cristo Rey');
  });

  it('recargos de noche, domingo y lluvia se suman y se dicen', () => {
    expect(esHorarioNocturno(MIERCOLES_NOCHE)).toBe(true);
    expect(esHorarioNocturno(MIERCOLES_MEDIODIA)).toBe(false);
    const noche = precioDomicilio({ distanciaKm: 3, entrega: CENTRO, cuando: MIERCOLES_NOCHE, sectores: [] });
    expect(noche.total).toBe(7000);
    expect(noche.detalle).toBe('Domicilio 3,0 km · incluye recargo nocturno');
    const domingoLluvia = precioDomicilio({ distanciaKm: 3, entrega: CENTRO, cuando: DOMINGO_MEDIODIA, lluvia: true, sectores: [] });
    expect(domingoLluvia.total).toBe(6000 + 1000 + 1500);
    // El festivo cuenta como domingo.
    const festivo = precioDomicilio({ distanciaKm: 1, entrega: CENTRO, cuando: new Date('2026-12-08T17:00:00Z'), sectores: [] });
    expect(festivo.total).toBe(5000);
  });

  it('el piso del servicio manda (un mandado no baja de $6.000)', () => {
    expect(precioDomicilio({ distanciaKm: 1, entrega: CENTRO, cuando: MIERCOLES_MEDIODIA, minimo: 6000, sectores: [] }).total).toBe(6000);
  });

  it('los recargos se configuran y en cero se apagan', () => {
    process.env['DOMICILIO_RECARGO_NOCHE_COP'] = '0';
    expect(precioDomicilio({ distanciaKm: 1, entrega: CENTRO, cuando: MIERCOLES_NOCHE, sectores: [] }).total).toBe(4000);
  });

  it('tramos por variable; algo ilegible vuelve a los de la propuesta', () => {
    expect(leerTramos('1:3000,*:9000')).toEqual([{ hastaKm: 1, precio: 3000 }, { hastaKm: null, precio: 9000 }]);
    expect(leerTramos('2:4000,banana')).toBe(TRAMOS_POR_DEFECTO);
    expect(leerTramos('2:4000')).toBe(TRAMOS_POR_DEFECTO); // sin «*» no hay precio para lo lejano
    expect(leerTramos('2:4000,*:9000000')).toBe(TRAMOS_POR_DEFECTO); // un cero de más
  });

  it('sectores por JSON; uno mal escrito se descarta solo', () => {
    const s = leerSectores(JSON.stringify([
      { nombre: 'Cristo Rey', lat: 7.36, lng: -72.64, radioM: 400, minimo: 11000 },
      { nombre: '', lat: 7.36, lng: -72.64, radioM: 400, minimo: 11000 },
      { nombre: 'Sin radio', lat: 7.36, lng: -72.64, minimo: 11000 },
    ]));
    expect(s.map((x) => x.nombre)).toEqual(['Cristo Rey']);
    expect(leerSectores('no es json')).toEqual([]);
  });
});
