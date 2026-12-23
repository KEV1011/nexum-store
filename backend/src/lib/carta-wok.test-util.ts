import type { FraseFalsa } from './carta-vision-falsa.test-util';

/**
 * «La casa del Wok» (diciembre de 2026), con las medidas de la foto del dueño:
 * una tabla con el encabezado de tamaños suelto arriba a la derecha, puntos
 * guía entre el nombre y los precios, precios que bajan unos píxeles respecto
 * al nombre, los ingredientes entre paréntesis pegados debajo (y uno partido
 * en dos renglones), y al pie una sección de adicionales centrada.
 *
 * Los puntos guía pueden llegar pegados a la última palabra, sueltos o no
 * llegar; y en esta tipografía el cero parece una «O» (`cero`).
 */
export type PuntosGuia = 'pegados' | 'sueltos' | 'sin';

const MAY = 12.4;
const MIN = 5.6;

export function cartaWok(guia: PuntosGuia = 'pegados', cero = '0'): FraseFalsa[] {
  const precio = (t: string) => t.replace(/0/g, cero);
  /** El nombre y sus puntos hasta `fin`, como los devuelva el lector. */
  const conGuia = (texto: string, x: number, y: number, fin: number): FraseFalsa[] => {
    const ancho = texto.length * MAY;
    const n = Math.max(3, Math.floor((fin - x - ancho) / 5.4));
    if (guia === 'sin') return [{ texto, x, y, alto: 14, letra: MAY }];
    if (guia === 'sueltos') {
      return [
        { texto, x, y, alto: 14, letra: MAY },
        { texto: '.'.repeat(n), x: x + ancho, y, alto: 14, letra: 5.4 },
      ];
    }
    const palabras = texto.split(' ');
    const ultima = palabras.pop()!;
    const previo = palabras.join(' ');
    const xu = x + (previo ? (previo.length + 1) * MAY : 0);
    return [
      ...(previo ? [{ texto: previo, x, y, alto: 14, letra: MAY }] : []),
      { texto: ultima + '.'.repeat(n), x: xu, y, alto: 14, letra: (fin - xu) / (ultima.length + n) },
    ];
  };
  const fila = (
    y: number, nombre: string, precios: [string, string, string], ing: string[], dy = 2,
  ): FraseFalsa[] => [
    ...conGuia(nombre, 97, y, 443),
    { texto: precio(precios[0]), x: 466, y: y + dy, alto: 14, letra: 12.3 },
    { texto: precio(precios[1]), x: 604, y: y + dy, alto: 14, letra: 12.3 },
    { texto: precio(precios[2]), x: 733, y: y + dy - 1, alto: 14, letra: 12.8 },
    ...ing.map((t, i) => ({ texto: t, x: 98, y: y + 21 + i * 17, alto: 12, letra: MIN })),
  ];
  const tamanos = (y: number): FraseFalsa[] => [
    { texto: 'PERSONAL', x: 455, y, alto: 14, letra: 13.6 },
    { texto: 'COMPLETO', x: 599, y: y - 1, alto: 14, letra: 14.3 },
    { texto: 'FAMILIAR', x: 735, y: y - 1, alto: 14, letra: 12.2 },
  ];
  const titulo = (texto: string, x: number, y: number): FraseFalsa => ({ texto, x, y, alto: 15, letra: 10.4 });
  const adicional = (texto: string, valor: string, y: number): FraseFalsa[] => [
    ...conGuia(texto, 210, y, 641),
    { texto: precio(valor), x: 645, y: y + 2, alto: 14, letra: 12.6 },
  ];
  return [
    { texto: 'La casa del', x: 298, y: 385, alto: 32, letra: 17 },
    { texto: 'Wok', x: 360, y: 420, alto: 100, letra: 90 },
    { texto: 'Restaurante', x: 536, y: 510, alto: 40, letra: 19 },
    titulo('CHOW FAN', 443, 604),
    titulo('(ARROZ CHINO)', 426, 628),
    ...tamanos(680),
    ...fila(715, 'ARROZ WOK', ['$28.400', '$43.800', '$57.000'], ['(Res, pollo, cerdo, jamón, camarón y raíces)']),
    ...fila(764, 'ARROZ WOK ESPECIAL', ['$33.400', '$48.800', '$62.000'],
      ['(Res, pollo, cerdo, jamón, camarón, raíces, vegelates y huevo', 'opcional)'], 4),
    ...fila(825, 'ARROZ TRES CARNES', ['$21.800', '$33.900', '$46.000'], ['(Res, pollo, cerdo, jamón y raíces)']),
    ...fila(867, 'ARROZ POLLO CAMARÓN', ['$33.900', '$49.300', '$66.900'], ['(Pollo, camarón, jamón y raíces)']),
    ...fila(915, 'ARROZ MAR Y TIERRA', ['$48.200', '$66.900', '$86.700'], ['(Res, pollo, cerdo, jamón, exquisitos mariscos y raíces)']),
    ...fila(962, 'ARROZ FRUTOS DEL MAR', ['$48.200', '$66.900', '$86.700'], ['(Exquisitos mariscos y raíces)']),
    ...fila(1009, 'ARROZ VEGETARIANO', ['$26.500', '$36.500', '$48.500'], ['(vegetales salteados)'], 5),
    titulo('CHOP SUEY', 436, 1066),
    titulo('(VEGETALES SALTEADOS)', 376, 1088),
    ...tamanos(1147),
    ...fila(1179, 'CHOP SUEY WOK', ['$33.200', '$51.400', '$67.000'], ['(Res, pollo, cerdo, jamón y camarón)']),
    ...fila(1232, 'CHOP SUEY TRES CARNES', ['$25.400', '$39.700', '$54.000'], ['(Res, pollo, cerdo y jamón)'], 0),
    ...fila(1276, 'CHOP SUEY POLLO CAMARÓN', ['$39.700', '$57.900', '$78.700'], ['(Pollo, camarón y jamón)']),
    ...fila(1321, 'CHOP SUEY MAR Y TIERRA', ['$56.600', '$78.700', '$102.000'], ['(Res, pollo, cerdo, jamón y exquisitos mariscos)'], 0),
    ...fila(1365, 'CHOP SUEY FRUTOS DEL MAR', ['$56.600', '$78.700', '$102.000'], ['(Exquisitos mariscos)'], -3),
    ...fila(1407, 'CHOP SUEY VEGETARIANO', ['$26.000', '$36.500', '$54.600'], ['(vegetales salteados)'], 1),
    titulo('ADICIONALES', 411, 1491),
    ...adicional('PORCIÓN DE PAPAS', '$10.000', 1547),
    ...adicional('PORCIÓN DE PATACONES', '$10.000', 1578),
    { texto: 'PORCIÓN DE COSTILLITAS O ALITAS BBQ', x: 210, y: 1607, alto: 14, letra: 11.9 },
    { texto: precio('$18.000'), x: 646, y: 1609, alto: 14, letra: 12.6 },
  ];
}
