// Dónde está la recogida y la entrega de un mandado.
//
// Reporte del 9 de diciembre: al repartidor el «local» le salía SIEMPRE en el
// Pasaje La Curia — el centro de Pamplona, que es el respaldo cuando falta el
// punto. Pasaba porque:
//  - si el cliente escribía la recogida a mano («PARQUE PRINCIPAL») o la
//    dejaba «A criterio del mensajero», la app mandaba SU GPS como si fuera la
//    recogida (o nada, y el repartidor caía al centro);
//  - la entrega nunca viajaba con coordenadas.
// Estas reglas deciden qué punto es de fiar; el servicio geocodifica lo
// escrito cuando sabe en qué ciudad está el cliente.

import { kmEntre, COMPRA_MAX_KM } from './ubicacion-comercio';

export type Punto = { lat: number; lng: number };

/** Lo que la app del cliente escribe cuando no se indicó recogida. */
export const RECOGIDA_A_CRITERIO = 'A criterio del mensajero';

export function esRecogidaACriterio(direccion: string | null | undefined): boolean {
  return (direccion ?? '').trim().toLowerCase() === RECOGIDA_A_CRITERIO.toLowerCase();
}

/** Un par de números que de verdad es un punto: en rango y no (0,0) («falta el dato»). */
export function puntoValido(lat: unknown, lng: unknown): Punto | null {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

/**
 * Un punto geocodificado solo se cree si cae cerca de donde está el cliente:
 * «Parque Principal» existe en todos los pueblos, y Google puede devolver el
 * de otro. Sin referencia no se puede comprobar, y entonces no se usa.
 */
export function cercaDe(p: Punto | null, referencia: Punto | null): Punto | null {
  if (!p || !referencia) return null;
  return kmEntre(p, referencia) <= COMPRA_MAX_KM ? p : null;
}

/**
 * Separa lo que manda la app en recogida, entrega y posición del cliente.
 *
 * Las apps anteriores mandaban el GPS del cliente como `pickupLat/Lng` cuando
 * la recogida quedaba «A criterio del mensajero»: ahí ese punto NO es una
 * recogida (no hay local), es dónde está el cliente.
 */
export function separarPuntos(dto: {
  pickupAddress: string;
  pickupLat?: unknown; pickupLng?: unknown;
  dropoffLat?: unknown; dropoffLng?: unknown;
  clienteLat?: unknown; clienteLng?: unknown;
}): { recogida: Punto | null; entrega: Punto | null; cliente: Punto | null } {
  let recogida = puntoValido(dto.pickupLat, dto.pickupLng);
  let cliente = puntoValido(dto.clienteLat, dto.clienteLng);
  if (esRecogidaACriterio(dto.pickupAddress)) {
    cliente = cliente ?? recogida;
    recogida = null;
  }
  return { recogida, entrega: puntoValido(dto.dropoffLat, dto.dropoffLng), cliente };
}
