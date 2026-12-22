import { afterEach, describe, expect, it } from 'vitest';
import {
  AlcoholError, SIN_REGLA, esAlcohol, exigirMayoriaDeEdad, mandadoPideAlcohol, motivoSinAlcohol, saneaReglaAlcohol,
} from './alcohol';

describe('qué producto es licor', () => {
  it.each([
    ['Cerveza Club Colombia', 'Bebidas'], ['Copa de vino tinto', 'Bebidas'], ['Michelada', 'Bebidas'],
    ['Aguardiente Antioqueño 750 ml', 'Licores'], ['Margarita', 'Cócteles'], ['Pantera Rosa', 'Cócteles'],
    ['Águila', 'Cervezas'], ['Ron Viejo de Caldas', 'General'],
  ])('%s (%s) sí', (name, category) => {
    expect(esAlcohol({ name, category }, 'RESTAURANT')).toBe(true);
  });

  it.each([
    ['Margarita', 'PIZZAS'], ['Lomo al vino', 'Carnes'], ['Costillas en salsa de whisky', 'Fuertes'],
    ['Papas Margarita', 'Pasabocas'], ['Cerveza sin alcohol', 'Bebidas'], ['Hamburguesa costeña', 'Hamburguesas'],
    ['Limonada de coco', 'Bebidas'], ['Coronas de pollo', 'Entradas'], ['Soda michelada', 'Bebidas'],
    ['Vinagre', 'Despensa'], ['Bandeja antioqueña', 'Típicos'], ['Gaseosa', 'Cervezas y bebidas'],
  ])('%s (%s) no', (name, category) => {
    expect(esAlcohol({ name, category }, 'RESTAURANT')).toBe(false);
  });

  it('en una licorera la duda cae hacia pedir la cédula, menos lo que acompaña', () => {
    expect(esAlcohol({ name: 'Néctar azul media', category: 'General' }, 'LIQUOR')).toBe(true);
    expect(esAlcohol({ name: 'Hielo 2 kg', category: 'General' }, 'LIQUOR')).toBe(false);
    expect(esAlcohol({ name: 'Papas Margarita', category: 'Pasabocas' }, 'LIQUOR')).toBe(false);
  });

  it('lo que diga el dueño manda, en los dos sentidos', () => {
    expect(esAlcohol({ name: 'Michelada', isAlcohol: false }, 'RESTAURANT')).toBe(false);
    expect(esAlcohol({ name: 'La bestia', isAlcohol: true }, 'RESTAURANT')).toBe(true);
  });

  it('en un mandado, «vino» suele ser el verbo', () => {
    expect(mandadoPideAlcohol('Recoger el paquete del señor que vino ayer')).toBe(false);
    expect(mandadoPideAlcohol('Tráeme una botella de vino y pan')).toBe(true);
    expect(mandadoPideAlcohol('Dos cervezas y hielo')).toBe(true);
  });
});

describe('cuándo se puede vender', () => {
  // 21:30 en Colombia = 02:30 UTC del día siguiente.
  const noche = new Date('2026-12-23T02:30:00Z');
  const conHorario = { ...SIN_REGLA, desde: '10:00', hasta: '21:00' };

  it('sin regla se vende siempre', () => expect(motivoSinAlcohol(SIN_REGLA, noche)).toBeNull());

  it('el horario se mira en hora de Colombia y no toca la mesa', () => {
    expect(motivoSinAlcohol(conHorario, noche)).toContain('de 10:00 a 21:00');
    expect(motivoSinAlcohol(conHorario, noche, 'mesa')).toBeNull();
    expect(motivoSinAlcohol(conHorario, new Date('2026-12-23T01:30:00Z'))).toBeNull();
  });

  it('un horario que cruza la medianoche', () => {
    const r = { ...SIN_REGLA, desde: '10:00', hasta: '02:00' };
    expect(motivoSinAlcohol(r, new Date('2026-12-23T06:00:00Z'))).toBeNull(); // 01:00
    expect(motivoSinAlcohol(r, new Date('2026-12-23T08:00:00Z'))).not.toBeNull(); // 03:00
  });

  it('la ley seca corta también en la mesa y se levanta sola', () => {
    const r = { ...SIN_REGLA, pausadoHasta: new Date('2026-12-23T12:00:00Z'), motivo: 'elecciones' };
    expect(motivoSinAlcohol(r, noche, 'mesa')).toContain('elecciones');
    expect(motivoSinAlcohol(r, new Date('2026-12-23T12:00:01Z'))).toBeNull();
  });
});

describe('lo que escribe el admin', () => {
  const ahora = new Date('2026-12-22T15:00:00Z');
  it('la hora es la de Colombia, no UTC', () => {
    expect(saneaReglaAlcohol({ pausadoHasta: '2026-12-23T06:00' }, ahora).pausadoHasta?.toISOString())
      .toBe('2026-12-23T11:00:00.000Z');
  });
  it('rechaza lo pasado, lo exagerado y el horario a medias', () => {
    expect(() => saneaReglaAlcohol({ pausadoHasta: '2026-12-22T09:00' }, ahora)).toThrow(/ya pasó/);
    expect(() => saneaReglaAlcohol({ pausadoHasta: '2027-12-23T06:00' }, ahora)).toThrow(/15 días/);
    expect(() => saneaReglaAlcohol({ desde: '10:00' }, ahora)).toThrow(/dos horas/);
  });
  it('vacío quita la regla', () => expect(saneaReglaAlcohol({}, ahora)).toEqual(SIN_REGLA));
});

describe('la casilla de mayor de edad', () => {
  afterEach(() => { delete process.env['ALCOHOL_EXIGIR_MAYORIA']; });
  it('apagada, las apps instaladas siguen pidiendo', () => {
    expect(() => exigirMayoriaDeEdad(true, undefined)).not.toThrow();
  });
  it('encendida, corta solo lo que lleva licor sin declarar', () => {
    process.env['ALCOHOL_EXIGIR_MAYORIA'] = 'true';
    expect(() => exigirMayoriaDeEdad(true, false)).toThrow(AlcoholError);
    expect(() => exigirMayoriaDeEdad(true, true)).not.toThrow();
    expect(() => exigirMayoriaDeEdad(false, undefined)).not.toThrow();
  });
});

describe('un cóctel de camarón es comida', () => {
  const mar = 'Camarones, maíz tierno, mango, bañados en salsa coctel';
  it.each([
    ['CEVICHE PERUANO ( sin camarón )', 'Ceviches y cocteles', 'Pez blanco en leche de tigre'],
    ['Coctel frutos del mar', 'Ceviches y cocteles', ''],
    ['Coctel tropical', 'Ceviches y cocteles', mar],
    ['Cóctel del Caribe', 'De la Casa', mar],
    ['Cóctel de Camarón', 'Entradas & tapas', ''],
  ])('%s', (name, category, description) => {
    expect(esAlcohol({ name, category, description }, 'restaurant')).toBe(false);
  });
  it.each([
    ['Michelada de camarón', 'Micheladas', mar],
    ['Mojito', 'Ceviches y cocteles', ''],
    ['Daiquiri', 'Cocteles', ''],
    ['Cóctel de la casa', 'Bebidas', 'Ron, limón y menta'],
    ['Affogato', 'Especiales y con licor', ''],
  ])('%s sí lleva licor', (name, category, description) => {
    expect(esAlcohol({ name, category, description }, 'restaurant')).toBe(true);
  });
});
