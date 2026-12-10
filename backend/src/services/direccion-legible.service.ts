import { reverseGeocode } from './geo.service';
import { acortarDireccion, esDireccionGenerica } from '../lib/direccion-legible';

/**
 * La dirección que se guarda: la que escribió la persona, salvo que sea un
 * texto de relleno («Mi ubicación actual») y haya coordenadas — entonces se
 * busca la calle real. Nunca lanza ni retrasa más de lo que tarde Google: sin
 * llave o sin respuesta, se queda el texto de antes.
 */
export async function direccionLegible(
  texto: string | null | undefined,
  lat: number | null | undefined,
  lng: number | null | undefined,
): Promise<string> {
  const original = (texto ?? '').trim();
  if (!esDireccionGenerica(original)) return original;
  if (typeof lat !== 'number' || typeof lng !== 'number') return original;
  try {
    const real = await reverseGeocode(lat, lng);
    return real ? acortarDireccion(real) : original;
  } catch {
    return original;
  }
}
