import { describe, expect, it } from 'vitest';
import { parsearCarta, parsearCartaMedida } from './carta-foto';
import { altoDelCuerpo, cerosDePrecio, esTituloPorTamano, lineasDeLaFoto, palabrasDeRespuestaVision } from './carta-geometria';
import { sugerirVariantes } from './carta-variantes';
import { seOfreceAlPagar } from './carta-rol';
import { corregirErratas } from './erratas-carta';
import { respuestaDeVision } from './carta-vision-falsa.test-util';
import { cartaWok, type PuntosGuia } from './carta-wok.test-util';

function leer(frases = cartaWok(), inclinacion = 0) {
  const medidas = lineasDeLaFoto(palabrasDeRespuestaVision(respuestaDeVision(frases, inclinacion)));
  return parsearCartaMedida(medidas, altoDelCuerpo(medidas), esTituloPorTamano);
}

const CHOW = 'Chow fan (arroz chino)';
const SUEY = 'Chop suey (vegetales salteados)';

describe('la carta de La casa del Wok', () => {
  const casos: Array<[string, PuntosGuia, string, number]> = [
    ['puntos pegados al nombre', 'pegados', '0', 0],
    ['puntos sueltos', 'sueltos', '0', 0],
    ['sin puntos', 'sin', '0', 0],
    ['los ceros leídos como letra O', 'sueltos', 'O', 0],
    ['la foto torcida 3°', 'pegados', '0', 3],
    ['la foto torcida −3°', 'pegados', '0', -3],
    ['la foto de lado', 'pegados', '0', 90],
  ];
  it.each(casos)('%s: 13 platos con sus tres tamaños y 3 adicionales', (_n, guia, cero, giro) => {
    const { lineas } = leer(cartaWok(guia, cero), giro);
    expect(lineas).toHaveLength(16);
    const platos = lineas.filter((l) => l.rol === 'plato');
    expect(platos.map((l) => l.seccion)).toEqual([...Array(7).fill(CHOW), ...Array(6).fill(SUEY)]);
    for (const p of platos) {
      expect(p.precios).toHaveLength(3);
      expect(p.tamanos).toEqual(['Personal', 'Completo', 'Familiar']);
      expect(p.descripcion).toBeTruthy();
    }
    expect(lineas.filter((l) => l.rol === 'adicional').map((l) => [l.nombre, l.precio])).toEqual([
      ['PORCIÓN DE PAPAS', 10_000],
      ['PORCIÓN DE PATACONES', 10_000],
      ['PORCIÓN DE COSTILLITAS O ALITAS BBQ', 18_000],
    ]);
  });

  it('cada precio queda en su plato, y los ingredientes partidos se juntan', () => {
    const { lineas } = leer();
    expect(lineas[0]).toMatchObject({ nombre: 'ARROZ WOK', precios: [28_400, 43_800, 57_000] });
    expect(lineas[1]!.descripcion).toMatch(/huevo opcional/i);
    expect(lineas.find((l) => /SUEY MAR/.test(l.nombre))!.precios).toEqual([56_600, 78_700, 102_000]);
  });

  it('los 13 platos se proponen con sus tamaños ya nombrados', () => {
    const v = sugerirVariantes(leer().lineas);
    expect(v).toHaveLength(13);
    expect(v.every((x) => !x.faltanNombres)).toBe(true);
  });

  it('el recorte sin el título de arriba también se lee', () => {
    const frases = cartaWok().filter((f) => !/CASA DEL WOK|CHOW FAN|ARROZ CHINO/.test(f.texto));
    const { lineas } = leer(frases);
    expect(lineas).toHaveLength(16);
    expect(lineas[0]).toMatchObject({ nombre: 'ARROZ WOK', tamanos: ['Personal', 'Completo', 'Familiar'] });
  });
});

describe('las mismas piezas, sueltas', () => {
  it('en texto corrido también: título, aclaración, tamaños y filas', () => {
    const c = parsearCarta('CHOW FAN\n(ARROZ CHINO)\nPERSONAL COMPLETO FAMILIAR\nARROZ WOK ..... $28.4OO $43.8OO $57.OOO\n(Res, pollo y raíces)');
    expect(c.lineas).toHaveLength(1);
    expect(c.lineas[0]).toMatchObject({ seccion: CHOW, precios: [28_400, 43_800, 57_000], descripcion: 'Res, pollo y raíces' });
  });

  it('un plato gritado sin precio NO se vuelve sección', () => {
    // Todo de la misma letra: sin una tabla de tamaños debajo, no es título.
    const { lineas } = leer([
      { texto: 'POLLO ASADO', x: 100, y: 100 }, { texto: '$22.000', x: 600, y: 100 },
      { texto: 'PECHUGA GRATINADA', x: 100, y: 160 },
      { texto: 'CARNE ASADA', x: 100, y: 220 }, { texto: '$24.000', x: 600, y: 220 },
    ]);
    expect(lineas.map((l) => l.nombre)).toEqual(['POLLO ASADO', 'PECHUGA GRATINADA', 'CARNE ASADA']);
  });

  it('la O solo es cero dentro de un precio', () => {
    expect(cerosDePrecio('ARROZ $28.4OO O $5.OOO')).toBe('ARROZ $28.400 O $5.000');
    expect(cerosDePrecio('POLLO 1OO% COCO 500')).toBe('POLLO 1OO% COCO 500');
  });

  it('un diminutivo no es una errata, y la errata de verdad se sigue corrigiendo', () => {
    expect(corregirErratas('Costillitas BBQ').texto).toBe('Costillitas BBQ');
    expect(corregirErratas('Hamburgesa').texto).toBe('Hamburguesa');
  });
});

describe('qué se le ofrece al cliente al pagar', () => {
  // Productos reales de producción, todos marcados «se ofrece al pagar».
  it.each([
    ['Gourmet', 'Pizzas especiales'], ['Hierbabuena especial', 'Pizzas especiales'],
    ['Camaron y Pollo', 'Pizza porciones'], ['Toto', 'Hamburguesas'], ['Hamburguesa sencilla', 'General'],
    ['ARROZ WOK', CHOW],
  ])('«%s» de «%s» es un plato: no', (n, s) => expect(seOfreceAlPagar(n, s)).toBe(false));

  it.each([
    ['Cola y Pola 330 ml', 'General'], ['PONI MALTA PERSONAL', 'General'], ['Ginger Ale', 'General'],
    ['Maracuya', 'Sodas Italianas'], ['CEREZADA', 'FRAPPES'], ['Maracuyá', 'Micheladas'],
    ['Papas fritas', 'Antes del sushi'], ['Patacones dinamita (4U)', 'Antes del sushi'],
    ['Cebolla', 'Porciones adicionales'], ['Tres leches', 'Postres'],
  ])('«%s» de «%s» sí', (n, s) => expect(seOfreceAlPagar(n, s)).toBe(true));
});
