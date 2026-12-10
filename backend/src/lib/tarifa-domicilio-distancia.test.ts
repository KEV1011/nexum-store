import { afterEach, describe, expect, it } from 'vitest';
import {
  TRAMOS_POR_DEFECTO, domicilioMaximo, esHorarioNocturno, leerSectores, leerTramos, minimoDeZona, precioDelTramo, precioDomicilio,
} from './tarifa-domicilio-distancia';

const ENV = [
  'DOMICILIO_RECARGO_NOCHE_COP', 'DOMICILIO_RECARGO_DOMINGO_COP', 'DOMICILIO_RECARGO_LLUVIA_COP',
  'DOMICILIO_ESTUDIANTE_COP', 'DOMICILIO_ESTUDIANTE_HASTA_KM',
];
afterEach(() => { for (const k of ENV) delete process.env[k]; });

// Martes 8 de diciembre de 2026 es festivo; el 9 (miércoles) no.
const MIERCOLES_MEDIODIA = new Date('2026-12-09T17:00:00Z'); // 12:00 en Colombia
const MIERCOLES_NOCHE = new Date('2026-12-10T03:00:00Z'); // 22:00 del miércoles
const DOMINGO_MEDIODIA = new Date('2026-12-13T17:00:00Z');
const CENTRO = { lat: 7.3754, lng: -72.6486 };
const CRISTO_REY = { lat: 7.3640, lng: -72.6410 }; // punto de prueba, no el real
const SECTORES = [{ nombre: 'Cristo Rey', lat: CRISTO_REY.lat, lng: CRISTO_REY.lng, radioM: 400, minimo: 11_000 }];

describe('domicilio por distancia (opción C)', () => {
  it('los tramos: el centro hasta 3 km a $5.000, y nada pasa de $8.000', () => {
    expect(precioDelTramo(0.5, TRAMOS_POR_DEFECTO)).toBe(5000);
    expect(precioDelTramo(3, TRAMOS_POR_DEFECTO)).toBe(5000); // el límite es del tramo de abajo
    expect(precioDelTramo(3.1, TRAMOS_POR_DEFECTO)).toBe(6000);
    expect(precioDelTramo(4, TRAMOS_POR_DEFECTO)).toBe(6000);
    expect(precioDelTramo(4.2, TRAMOS_POR_DEFECTO)).toBe(8000);
    expect(precioDelTramo(9, TRAMOS_POR_DEFECTO)).toBe(8000);
  });

  it('el centro queda en $5.000 a mediodía de semana, y ofrece $4.000 al estudiante', () => {
    const p = precioDomicilio({ distanciaKm: 1.2, entrega: CENTRO, cuando: MIERCOLES_MEDIODIA, sectores: SECTORES });
    expect(p.total).toBe(5000);
    expect(p.recargos).toEqual([]);
    expect(p.detalle).toBe('Domicilio 1,2 km');
    expect(p.totalEstudiante).toBe(4000);
    expect(p.tarifaEstudiante).toBe(false);
  });

  it('el estudiante UP paga $4.000 en el centro, con los mismos recargos', () => {
    const p = precioDomicilio({ distanciaKm: 2.5, entrega: CENTRO, cuando: MIERCOLES_MEDIODIA, sectores: [], estudiante: true });
    expect(p.total).toBe(4000);
    expect(p.tarifaEstudiante).toBe(true);
    expect(p.detalle).toBe('Domicilio 2,5 km · tarifa estudiante UP');
    const noche = precioDomicilio({ distanciaKm: 1, entrega: CENTRO, cuando: MIERCOLES_NOCHE, sectores: [], estudiante: true });
    expect(noche.total).toBe(5000);
  });

  it('la tarifa de estudiante no aplica lejos, en un sector ni bajo el piso del servicio', () => {
    const lejos = precioDomicilio({ distanciaKm: 3.2, entrega: CENTRO, cuando: MIERCOLES_MEDIODIA, sectores: [], estudiante: true });
    expect(lejos.total).toBe(6000);
    expect(lejos.totalEstudiante).toBeNull();
    expect(lejos.tarifaEstudiante).toBe(false);
    const sector = precioDomicilio({ distanciaKm: 1, entrega: CRISTO_REY, cuando: MIERCOLES_MEDIODIA, sectores: SECTORES, estudiante: true });
    expect(sector.total).toBe(8000);
    expect(sector.totalEstudiante).toBeNull();
    const mandado = precioDomicilio({ distanciaKm: 1, entrega: CENTRO, cuando: MIERCOLES_MEDIODIA, minimo: 6000, sectores: [], estudiante: true });
    expect(mandado.total).toBe(6000);
  });

  it('la tarifa de estudiante se configura y en cero se apaga', () => {
    process.env['DOMICILIO_ESTUDIANTE_COP'] = '0';
    expect(precioDomicilio({ distanciaKm: 1, entrega: CENTRO, cuando: MIERCOLES_MEDIODIA, sectores: [], estudiante: true }).total).toBe(5000);
    process.env['DOMICILIO_ESTUDIANTE_COP'] = '3500';
    process.env['DOMICILIO_ESTUDIANTE_HASTA_KM'] = '1,5';
    expect(precioDomicilio({ distanciaKm: 1, entrega: CENTRO, cuando: MIERCOLES_MEDIODIA, sectores: [], estudiante: true }).total).toBe(3500);
    expect(precioDomicilio({ distanciaKm: 2, entrega: CENTRO, cuando: MIERCOLES_MEDIODIA, sectores: [], estudiante: true }).total).toBe(5000);
  });

  it('un sector especial cobra su mínimo aunque esté cerca', () => {
    const p = precioDomicilio({ distanciaKm: 1.5, entrega: CRISTO_REY, cuando: MIERCOLES_MEDIODIA, sectores: SECTORES });
    expect(p.total).toBe(8000);
    expect(p.sector).toBe('Cristo Rey');
  });

  it('recargos de noche, domingo y lluvia se suman y se dicen', () => {
    expect(esHorarioNocturno(MIERCOLES_NOCHE)).toBe(true);
    expect(esHorarioNocturno(MIERCOLES_MEDIODIA)).toBe(false);
    const noche = precioDomicilio({ distanciaKm: 3.5, entrega: CENTRO, cuando: MIERCOLES_NOCHE, sectores: [] });
    expect(noche.total).toBe(7000);
    expect(noche.detalle).toBe('Domicilio 3,5 km · incluye recargo nocturno');
    const domingoLluvia = precioDomicilio({ distanciaKm: 3.5, entrega: CENTRO, cuando: DOMINGO_MEDIODIA, lluvia: true, sectores: [] });
    expect(domingoLluvia.total).toBe(6000 + 1000 + 1500);
    // El festivo cuenta como domingo.
    const festivo = precioDomicilio({ distanciaKm: 1, entrega: CENTRO, cuando: new Date('2026-12-08T17:00:00Z'), sectores: [] });
    expect(festivo.total).toBe(6000);
  });

  it('el piso del servicio manda (un mandado no baja de $6.000)', () => {
    expect(precioDomicilio({ distanciaKm: 1, entrega: CENTRO, cuando: MIERCOLES_MEDIODIA, minimo: 6000, sectores: [] }).total).toBe(6000);
  });

  it('los recargos se configuran y en cero se apagan', () => {
    process.env['DOMICILIO_RECARGO_NOCHE_COP'] = '0';
    expect(precioDomicilio({ distanciaKm: 1, entrega: CENTRO, cuando: MIERCOLES_NOCHE, sectores: [] }).total).toBe(5000);
  });

  it('tramos por variable; algo ilegible vuelve a los de la propuesta', () => {
    expect(leerTramos('1:3000,*:9000')).toEqual([{ hastaKm: 1, precio: 3000 }, { hastaKm: null, precio: 9000 }]);
    expect(leerTramos('2:4000,banana')).toBe(TRAMOS_POR_DEFECTO);
    expect(leerTramos('2:4000')).toBe(TRAMOS_POR_DEFECTO); // sin «*» no hay precio para lo lejano
    expect(leerTramos('2:4000,*:9000000')).toBe(TRAMOS_POR_DEFECTO); // un cero de más
  });

  it('una loma en la RECOGIDA cuenta cuando se pide (mandados y envíos)', () => {
    const entregaEnLoma = precioDomicilio({ distanciaKm: 1, entrega: CRISTO_REY, cuando: MIERCOLES_MEDIODIA, sectores: SECTORES });
    expect(entregaEnLoma.total).toBe(8000);
    const sinRecogida = precioDomicilio({ distanciaKm: 1, entrega: CENTRO, cuando: MIERCOLES_MEDIODIA, sectores: SECTORES });
    expect(sinRecogida.total).toBe(5000);
    const recogeEnLoma = precioDomicilio({
      distanciaKm: 1, entrega: CENTRO, recogida: CRISTO_REY, cuando: MIERCOLES_MEDIODIA, sectores: SECTORES,
    });
    expect(recogeEnLoma.total).toBe(8000);
    expect(recogeEnLoma.sector).toBe('Cristo Rey');
  });

  it('el mínimo de la zona mira las dos puntas', () => {
    expect(minimoDeZona([CENTRO, CRISTO_REY], SECTORES)).toBe(8000);
    expect(minimoDeZona([CENTRO, null], SECTORES)).toBe(0);
  });

  it('sectores pegados uno detrás de otro («[{…}] , [{…}]») se leen todos', () => {
    const a = '[{"nombre":"Cristo Rey","lat":7.3834,"lng":-72.6398,"radioM":500,"minimo":11000}]';
    const b = '[{"nombre":"Zona Picnic","lat":7.391,"lng":-72.6485,"radioM":500,"minimo":11000}]';
    expect(leerSectores(`${a} , ${b}`).map((x) => x.nombre)).toEqual(['Cristo Rey', 'Zona Picnic']);
    expect(leerSectores('{"nombre":"Solo","lat":7.38,"lng":-72.64,"radioM":300,"minimo":9000}')).toHaveLength(1);
    expect(leerSectores('esto no es json')).toEqual([]);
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

describe('tope del domicilio', () => {
  it('por defecto $8.000: ni la loma a $11.000 ni el último tramo lo pasan', () => {
    expect(domicilioMaximo({})).toBe(8000);
    expect(domicilioMaximo({ DOMICILIO_MAXIMO_COP: '9.000' })).toBe(9000);
    expect(domicilioMaximo({ DOMICILIO_MAXIMO_COP: 'sin-tope' })).toBeNull();
    expect(domicilioMaximo({ DOMICILIO_MAXIMO_COP: 'abc' })).toBe(8000);
    expect(precioDomicilio({ distanciaKm: 2.8, entrega: CRISTO_REY, cuando: MIERCOLES_MEDIODIA, sectores: SECTORES }).total).toBe(8000);
    expect(precioDomicilio({ distanciaKm: 9, entrega: CENTRO, cuando: MIERCOLES_MEDIODIA, sectores: [] }).total).toBe(8000);
  });

  it('los recargos van encima del tope', () => {
    const noche = new Date('2026-12-10T03:00:00Z'); // miércoles 9 dic, 22:00 en Colombia
    expect(precioDomicilio({ distanciaKm: 2.8, entrega: CRISTO_REY, cuando: noche, sectores: SECTORES }).total).toBe(9000);
  });

  it('sin tope, la loma vuelve a su mínimo', () => {
    process.env['DOMICILIO_MAXIMO_COP'] = 'sin-tope';
    try {
      expect(precioDomicilio({ distanciaKm: 2.8, entrega: CRISTO_REY, cuando: MIERCOLES_MEDIODIA, sectores: SECTORES }).total).toBe(11_000);
    } finally {
      delete process.env['DOMICILIO_MAXIMO_COP'];
    }
  });
});
