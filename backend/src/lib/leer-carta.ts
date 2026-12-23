// ── De lo que devolvió el OCR a la carta leída: el camino ENTERO ────────────
//
// Se hacen dos lecturas —por la posición de las palabras y por el texto
// corrido— y se queda la mejor. Vivía dentro de la ruta, y ahí se escondió un
// fallo: las pruebas medían cada lectura por separado y las dos estaban bien,
// pero al compararlas se escogía la mala. Lo que se prueba es ESTO.

import {
  mejorLectura, parsearCarta, parsearCartaMedida, type CartaLeida,
} from './carta-foto';
import { altoDelCuerpo, esTituloPorTamano, lineasDeLaFoto, type PalabraOcr } from './carta-geometria';

export function leerCarta(lectura: { texto: string; palabras?: PalabraOcr[] }): CartaLeida {
  // Con la geometría de la foto se lee columna por columna y el título se
  // reconoce por el TAMAÑO de su letra. Sin ella —proveedor que no la manda, o
  // `fake`— queda el texto plano, que es como funcionaba antes.
  const medidas = lectura.palabras ? lineasDeLaFoto(lectura.palabras) : [];
  const porTexto = parsearCarta(lectura.texto);
  // Una foto que engaña a la geometría —de lado, torcida, con un plegado— no
  // puede dejar la carta peor que el texto corrido de Vision.
  return medidas.length > 0
    ? mejorLectura(parsearCartaMedida(medidas, altoDelCuerpo(medidas), esTituloPorTamano), porTexto)
    : porTexto;
}
