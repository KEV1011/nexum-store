// ── El conductor que cerró la app sin desconectarse ──────────────────────────
//
// POR QUÉ EXISTE. Reportado: «no llegan notificaciones cuando se solicita un
// servicio, no suena nada; solo cuando se entra a la app conductor suena y
// está la solicitud». Medido en el código, no supuesto: la posición del
// conductor viaja POR EL SOCKET, y al cerrarse el socket el servidor lo marca
// fuera de línea (`noteDriverDisconnected`). Un conductor fuera de línea no es
// candidato del despacho, así que no se le manda ni la oferta ni el push que
// va con ella: el aviso «en paralelo al WS» solo le llega a quien ya tiene la
// app abierta, que es justo quien no lo necesita.
//
// No se le puede seguir ofreciendo como si estuviera conectado: su posición
// se congela al cerrar, tiene 15 s para aceptar y desde una notificación no
// le da tiempo; y ponerlo en la lista retrasaría a los que SÍ están en línea.
// Lo que se hace es DESPERTARLO: cuando un servicio no encuentra a nadie en
// línea cerca, se le avisa por push al que cerró la app hace poco y estaba
// cerca, para que la abra; al abrirla vuelve solo a «En línea» y la búsqueda
// —que sigue insistiendo— se la ofrece.
//
// La distinción que lo sostiene: quien tocó «Desconectarse» NO se despierta.
// La app cierra entonces el socket con una trama de cierre (código 1000 o
// 1005); una app cerrada a la fuerza, suspendida por el sistema o sin señal no
// manda nada, y el servidor ve 1006 (o 1001 si el sistema se la lleva). Así se
// distingue también con las apps ya instaladas, sin tocar nada en ellas.

import { kmEntre, Punto } from './ubicacion-comercio';

/** El tipo de servicio que busca conductor. */
export type ServicioQueDespierta = 'trip' | 'errand' | 'order';

/**
 * ¿Este cierre deja al conductor «dormido» (cerró la app) o lo desconectó él?
 *
 * Sin código (un error del socket, no un cierre) cuenta como dormido: no se
 * despidió.
 */
export function cierreLoDejaDormido(code?: number): boolean {
  return code === undefined || code === 1001 || code === 1006;
}

/**
 * Hasta cuánto después de cerrar la app se le sigue despertando. Pasado ese
 * rato lo más probable es que terminó su jornada, y avisarle sería molestar.
 */
export function ventanaDormidoMs(): number {
  const min = Number(process.env['DORMIDO_VENTANA_MIN'] ?? 60);
  return (Number.isFinite(min) && min > 0 ? min : 60) * 60_000;
}

/**
 * Entre dos avisos al mismo conductor: una ráfaga de pedidos suena UNA vez. Era
 * de tres minutos, y un taxi se busca tres minutos: sonaba una sola vez y, si no
 * lo oía, el servicio se perdía.
 */
export const AVISO_DORMIDO_CADA_MS = 45_000;

/** El radio en que se despierta: el mismo del despacho de cada servicio. */
export const RADIO_DESPERTAR_KM: Record<ServicioQueDespierta, number> = {
  trip: 5,
  errand: 5,
  order: 5,
};

export interface Dormido {
  /** Cuándo se cerró la app. */
  desde: number;
  /** Último aviso que se le mandó por estar dormido. */
  ultimoAviso?: number;
}

/** ¿Se le puede avisar ahora? Dentro de la ventana y sin haberle avisado hace nada. */
export function puedeDespertar(d: Dormido, ahora: number, ventanaMs = ventanaDormidoMs()): boolean {
  if (ahora - d.desde > ventanaMs) return false;
  if (d.ultimoAviso !== undefined && ahora - d.ultimoAviso < AVISO_DORMIDO_CADA_MS) return false;
  return true;
}

/** ¿Su última posición está a distancia de recoger este servicio? Sin posición, no. */
export function estaCerca(
  ultima: { lat: number | null; lng: number | null },
  servicio: Punto,
  kind: ServicioQueDespierta,
): boolean {
  if (ultima.lat == null || ultima.lng == null) return false;
  if (ultima.lat === 0 && ultima.lng === 0) return false;
  return kmEntre({ lat: ultima.lat, lng: ultima.lng }, servicio) <= RADIO_DESPERTAR_KM[kind];
}

/**
 * Lo que dice el aviso. No promete el servicio —para cuando abra la app puede
 * habérselo llevado otro—, dice que hay trabajo cerca y qué hacer.
 */
export function mensajeDespertar(kind: ServicioQueDespierta): { title: string; body: string } {
  const que: Record<ServicioQueDespierta, string> = {
    trip: 'Hay un pasajero buscando conductor cerca de ti',
    errand: 'Hay un mandado esperando repartidor cerca de ti',
    order: 'Hay un pedido esperando repartidor cerca de ti',
  };
  return { title: que[kind], body: 'Abre ZIPA para recibirlo. Cerraste la app y no te llegan solicitudes.' };
}
