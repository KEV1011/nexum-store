import { describe, expect, it } from 'vitest';
import { mejorLectura, parsearCarta, parsearCartaMedida, type CartaLeida } from './carta-foto';
import { altoDelCuerpo, cerosDePrecio, esTituloPorTamano, lineasDeLaFoto, palabrasDeRespuestaVision } from './carta-geometria';
import { sugerirVariantes } from './carta-variantes';
import { seOfreceAlPagar } from './carta-rol';
import { corregirErratas } from './erratas-carta';
import { respuestaDeVision } from './carta-vision-falsa.test-util';
import { cartaWok, type PuntosGuia } from './carta-wok.test-util';
import { respuestaDeFoto, textoPartido, WOK_COMPLETA, WOK_RECORTE } from './carta-wok-fotos.test-util';
import { leerCarta } from './leer-carta';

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

describe('las FOTOS del dueño, por el camino entero del portal', () => {
  const PLATOS: Array<[string, number[]]> = [
    ['ARROZ WOK', [28_400, 43_800, 57_000]],
    ['ARROZ WOK ESPECIAL', [33_400, 48_800, 62_000]],
    ['ARROZ TRES CARNES', [21_800, 33_900, 46_000]],
    ['ARROZ POLLO CAMARÓN', [33_900, 49_300, 66_900]],
    ['ARROZ MAR Y TIERRA', [48_200, 66_900, 86_700]],
    ['ARROZ FRUTOS DEL MAR', [48_200, 66_900, 86_700]],
    ['ARROZ VEGETARIANO', [26_500, 36_500, 48_500]],
    ['CHOP SUEY WOK', [33_200, 51_400, 67_000]],
    ['CHOP SUEY TRES CARNES', [25_400, 39_700, 54_000]],
    ['CHOP SUEY POLLO CAMARÓN', [39_700, 57_900, 78_700]],
    ['CHOP SUEY MAR Y TIERRA', [56_600, 78_700, 102_000]],
    ['CHOP SUEY FRUTOS DEL MAR', [56_600, 78_700, 102_000]],
    ['CHOP SUEY VEGETARIANO', [26_000, 36_500, 54_600]],
  ];
  const casos = [
    ['el recorte', WOK_RECORTE, 7, true, 'partidas'], ['el recorte', WOK_RECORTE, 7, true, 'enteras'],
    ['la carta completa', WOK_COMPLETA, 13, true, 'partidas'], ['la carta completa', WOK_COMPLETA, 13, true, 'enteras'],
    // Lo que se vio en el portal: solo el texto corrido, con las filas partidas.
    ['el recorte sin posiciones', WOK_RECORTE, 7, false, ''], ['la completa sin posiciones', WOK_COMPLETA, 13, false, ''],
  ] as const;
  it.each(casos)('%s: %#', (_n, foto, cuantos, conPosicion, forma) => {
    const c = leerCarta({
      texto: textoPartido([...foto]),
      ...(conPosicion && { palabras: palabrasDeRespuestaVision(respuestaDeFoto([...foto], forma === 'partidas')) }),
    });
    const conTamanos = c.lineas.filter((l) => l.tamanos);
    expect(conTamanos.map((l) => [l.nombre, l.precios])).toEqual(PLATOS.slice(0, cuantos));
    for (const l of conTamanos) {
      expect(l.tamanos).toEqual(['Personal', 'Completo', 'Familiar']);
      expect(l.descripcion, l.nombre).toBeTruthy();
    }
    // Ni un plato llamado «$43.800 $57.000», ni unos ingredientes sueltos.
    expect(c.lineas.filter((l) => /^[($]/.test(l.nombre))).toEqual([]);
    expect(c.lineas).toHaveLength(cuantos === 7 ? 7 : 16);
  });

  it('entre una tabla bien leída y otra partida, gana la bien leída', () => {
    const plato = { linea: 1, nombre: 'ARROZ WOK', seccion: '', rol: 'plato' as const };
    const entera = { precios: [28_400, 43_800, 57_000], tamanos: ['Personal', 'Completo', 'Familiar'], precio: null };
    const carta = (...lineas: object[]) => ({ lineas, secciones: [], notas: [], ignoradas: [] }) as unknown as CartaLeida;
    const bien = carta({ ...plato, ...entera }, { ...plato, ...entera });
    const partida = carta(
      { ...plato, precio: 28_400 }, { ...plato, nombre: '$43.800 $57.000', precio: null },
      { ...plato, precio: 33_400 }, { ...plato, nombre: '$48.800 $62.000', precio: null },
    );
    expect(mejorLectura(bien, partida)).toBe(bien);
    expect(mejorLectura(partida, bien)).toBe(bien);
  });

  it('una lista de tamaños sin su tabla no se toma por encabezado', () => {
    const c = parsearCarta('HAMBURGUESAS\nSencilla\nDoble\nPerro caliente 9.000');
    expect(c.lineas.map((l) => l.nombre)).toEqual(expect.arrayContaining(['Perro caliente']));
    expect(c.lineas.find((l) => l.nombre === 'Perro caliente')?.precio).toBe(9_000);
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
