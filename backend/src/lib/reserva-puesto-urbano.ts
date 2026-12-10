/**
 * Las reglas de la reserva de un viaje por puestos URBANO que no son de la
 * salida intermunicipal: dónde recoger a la persona y cómo va a pagar.
 *
 * POR QUÉ EXISTE. La reserva se hacía con una dirección escrita y OPCIONAL
 * («¿Dónde te recogemos? (opcional)»). En un taxi por puestos eso deja al
 * conductor con cuatro pasajeros, ningún punto en el mapa y ninguna forma de
 * planear el orden de las recogidas — o, sin dirección, sin saber a dónde ir.
 * Y no había forma de decir cómo se iba a pagar, así que el conductor se
 * enteraba en la puerta de que le iban a transferir.
 *
 * Solo aplica a URBANO: la salida intermunicipal tiene sus puntos de embarque
 * y su propio cobro (`lib/cobro-pasaje.ts`), y esas reglas no se tocan.
 */
import { metodoPorValor } from './metodos-pago';

/** A cuántos km del origen del viaje puede quedar una recogida. */
export const RECOGIDA_MAX_KM = 25;

/**
 * Cuánto se puede apartar una recogida de la RUTA del viaje (la recta de donde
 * sale a donde llega), en metros. Por puestos el taxista cobra poco por
 * persona: si cada pasajero lo hace desviarse varias cuadras, el viaje deja de
 * ser rentable. Se cambia con `PUESTO_DESVIO_MAX_M` (800 por defecto).
 */
export function desvioMaximoM(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number((env['PUESTO_DESVIO_MAX_M'] ?? '').trim());
  return Number.isFinite(n) && n >= 100 && n <= 10_000 ? n : 800;
}

/**
 * Distancia (m) de un punto al segmento A→B. Proyección en un plano local
 * (equirectangular): a escala de ciudad el error es de metros.
 */
export function metrosAlSegmento(
  p: { lat: number; lng: number },
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const k = Math.cos((a.lat * Math.PI) / 180);
  const x = (q: { lat: number; lng: number }) => (q.lng - a.lng) * 111_320 * k;
  const y = (q: { lat: number; lng: number }) => (q.lat - a.lat) * 110_540;
  const bx = x(b); const by = y(b); const px = x(p); const py = y(p);
  const largo2 = bx * bx + by * by;
  const t = largo2 === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / largo2));
  return Math.hypot(px - t * bx, py - t * by);
}

export const RECOGIDA_FALTA =
  'Marca en el mapa dónde te recogemos: el taxista necesita el punto para ir por ti.';

export interface RecogidaPuesto {
  direccion: string;
  lat: number;
  lng: number;
}

function _coordValida(lat: unknown, lng: unknown): lat is number {
  return typeof lat === 'number' && typeof lng === 'number'
    && Number.isFinite(lat) && Number.isFinite(lng)
    && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    // (0,0) es el Golfo de Guinea: en la práctica significa «falta el dato».
    && !(lat === 0 && lng === 0);
}

function _km(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = (x: number) => (x * Math.PI) / 180;
  const dLat = r(bLat - aLat);
  const dLng = r(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * La recogida saneada, o el motivo para rechazarla.
 *
 * Exige las DOS cosas, dirección y punto: el punto es lo que el conductor
 * navega, y la dirección es lo que le dice por qué esquina entrar. Un punto a
 * más de `RECOGIDA_MAX_KM` del origen del viaje se rechaza: es otro municipio,
 * o un toque equivocado en el mapa, y el conductor lo descubriría manejando.
 */
export function recogidaDePuesto(p: {
  direccion: unknown;
  lat: unknown;
  lng: unknown;
  origenLat?: number | null;
  origenLng?: number | null;
  /** Con destino, la recogida tiene que quedar cerca de la ruta. */
  destinoLat?: number | null;
  destinoLng?: number | null;
  desvioMaxM?: number;
}): { recogida: RecogidaPuesto } | { motivo: string } {
  const direccion = typeof p.direccion === 'string' ? p.direccion.trim().slice(0, 200) : '';
  if (!direccion || !_coordValida(p.lat, p.lng)) return { motivo: RECOGIDA_FALTA };
  const lat = p.lat as number;
  const lng = p.lng as number;
  if (p.origenLat != null && p.origenLng != null
    && _km(p.origenLat, p.origenLng, lat, lng) > RECOGIDA_MAX_KM) {
    return {
      motivo: 'Ese punto queda muy lejos de donde sale el viaje. Revisa el pin en el mapa.',
    };
  }
  if (p.origenLat != null && p.origenLng != null && p.destinoLat != null && p.destinoLng != null) {
    const max = p.desvioMaxM ?? desvioMaximoM();
    const fuera = metrosAlSegmento(
      { lat, lng },
      { lat: p.origenLat, lng: p.origenLng },
      { lat: p.destinoLat, lng: p.destinoLng },
    );
    if (fuera > max) {
      return {
        motivo: `Ese punto se sale de la ruta del viaje (a unos ${Math.round(fuera / 100) * 100} m; `
          + `el máximo es ${max} m). El taxista no pasa por ahí: marca un punto sobre el camino.`,
      };
    }
  }
  return { recogida: { direccion, lat, lng } };
}

/**
 * El método de pago de un puesto, o el motivo para rechazarlo.
 *
 * Sin método se acepta y se guarda NULL: las apps ya instaladas no lo mandan,
 * y dejarlas sin poder reservar sería peor que un «no indicado». Lo que SÍ se
 * rechaza es el pago en línea: el puesto se le paga al conductor en la mano y
 * por la app no pasa un peso, así que aceptarlo haría creer al pasajero que
 * ya pagó y al conductor que ya cobró.
 */
export function metodoDePuesto(v: unknown): { metodo: string | null } | { motivo: string } {
  if (v == null || v === '') return { metodo: null };
  const m = metodoPorValor(typeof v === 'string' ? v : null);
  if (!m) return { motivo: 'Ese método de pago no lo conocemos.' };
  if (m.quienCobra !== 'conductor') {
    return {
      motivo: 'El puesto se le paga al conductor: elige efectivo o una transferencia.',
    };
  }
  return { metodo: m.valor };
}

/** Lo que ve el conductor junto a «Cobrar $X». */
export function etiquetaDePagoDePuesto(metodo: string | null | undefined): string {
  return metodoPorValor(metodo)?.etiqueta ?? 'Pago no indicado';
}
