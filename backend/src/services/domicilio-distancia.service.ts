// La parte con efectos del domicilio por distancia: medir por las calles,
// recordar si está lloviendo y decidir de dónde sale el pedido. La regla de
// precio vive pura en `lib/tarifa-domicilio-distancia.ts`.

import { prisma } from '../lib/prisma';
import { precioDomicilio, type PrecioDomicilio } from '../lib/tarifa-domicilio-distancia';
import { anclaDeCompra, kmEntre, COMPRA_MAX_KM } from '../lib/ubicacion-comercio';
import { INTERCITY_CITY_COORDS } from '../config/constants';
import { ciudadQueOpera, CIUDAD_BASE, coordsOf, plazaDeCoordenadas } from './municipality.service';
import { conCiudad } from '../lib/tarifas-ciudad';
import { geocodeAddress } from './geo.service';

type Punto = { lat: number; lng: number };

/**
 * ¿Se cobra por distancia? Por defecto sí. `DOMICILIO_TARIFA=fijo` vuelve al
 * domicilio fijo de antes (`DOMICILIO_FIJO_COP`) sin desplegar código.
 */
export function domicilioPorDistancia(): boolean {
  return (process.env['DOMICILIO_TARIFA'] ?? '').trim().toLowerCase() !== 'fijo';
}

// ─── Modo lluvia ───────────────────────────────────────────────────────────────
//
// Lo enciende un administrador desde el panel y se apaga solo: un servicio del
// clima no sabe si está lloviendo en Pamplona ahora, y un recargo que se queda
// puesto porque nadie se acordó de quitarlo sería un cobro de más. En memoria a
// propósito: un reinicio lo apaga, que es el lado seguro. Por CIUDAD: que llueva
// en Pamplona no encarece los domicilios de Ocaña.

const lluviaHasta = new Map<string, Date>();

export function lluviaActiva(ahora = new Date(), ciudad: string | null = null): boolean {
  const hasta = lluviaHasta.get(ciudad ?? CIUDAD_BASE);
  return hasta != null && hasta > ahora;
}

export function lluviaHastaCuando(ciudad: string | null = null): Date | null {
  return lluviaActiva(new Date(), ciudad) ? lluviaHasta.get(ciudad ?? CIUDAD_BASE)! : null;
}

/** Enciende (por `horas`, entre 0,5 y 6) o apaga el recargo por lluvia. */
export function fijarLluvia(
  activa: boolean, horas = 2, ahora = new Date(), ciudad: string | null = null,
): Date | null {
  const donde = ciudad ?? CIUDAD_BASE;
  if (!activa) { lluviaHasta.delete(donde); return null; }
  const h = Math.min(6, Math.max(0.5, Number.isFinite(horas) ? horas : 2));
  const hasta = new Date(ahora.getTime() + h * 3_600_000);
  lluviaHasta.set(donde, hasta);
  return hasta;
}

// ─── Distancia ─────────────────────────────────────────────────────────────────
//
// La pantalla cotiza y minutos después la caja vuelve a cotizar: con la misma
// medición en caché, el tramo no puede cambiar entre una y otra por una
// diferencia de metros en la ruta.

const cacheDistancia = new Map<string, { km: number; hasta: number }>();
const CACHE_MS = 30 * 60_000;

function clave(a: Punto, b: Punto): string {
  const r = (n: number) => n.toFixed(4);
  return `${r(a.lat)},${r(a.lng)}>${r(b.lat)},${r(b.lng)}`;
}

export async function medirKm(desde: Punto, hasta: Punto): Promise<number> {
  const k = clave(desde, hasta);
  const guardado = cacheDistancia.get(k);
  if (guardado && guardado.hasta > Date.now()) return guardado.km;
  const { medirTrayecto } = await import('./trip-options.service');
  const { distanceKm } = await medirTrayecto(desde.lat, desde.lng, hasta.lat, hasta.lng);
  cacheDistancia.set(k, { km: distanceKm, hasta: Date.now() + CACHE_MS });
  if (cacheDistancia.size > 5000) {
    const ahora = Date.now();
    for (const [c, v] of cacheDistancia) if (v.hasta <= ahora) cacheDistancia.delete(c);
  }
  return distanceKm;
}

/**
 * Precio del domicilio entre dos puntos. `desde` null (no se sabe de dónde
 * sale: un mandado «a criterio del mensajero») cobra el primer tramo, más el
 * piso y los recargos.
 */
export async function cotizarDomicilio(
  desde: Punto | null,
  entrega: Punto,
  minimo?: number,
  estudiante = false,
  /** Mandados: la recogida también puede estar en una loma. */
  recogidaCuenta = false,
): Promise<PrecioDomicilio> {
  const km = desde ? await medirKm(desde, entrega) : 0;
  // La ciudad de donde sale, que es la que lo reparte.
  const ciudad = await ciudadQueOpera((desde ?? entrega).lat, (desde ?? entrega).lng);
  return conCiudad(ciudad, () => precioDomicilio({
    distanciaKm: km, entrega, lluvia: lluviaActiva(new Date(), ciudad), minimo, estudiante,
    recogida: recogidaCuenta ? desde : null,
  }));
}

/** Lo que lee el repartidor en la nota: el descuento se sostiene con el carnet. */
export const NOTA_ESTUDIANTE = 'Estudiante UP: pide el carnet al entregar.';

/**
 * De dónde sale el pedido de un comercio: su punto si es de fiar respecto a la
 * entrega; si no, el centro de su ciudad. La MISMA regla que usan la oferta
 * del repartidor y la compra (`anclaDeCompra`): si cada uno eligiera distinto,
 * se cobraría una distancia y se mandaría al repartidor a otra.
 */
export async function salidaDelComercio(businessId: string, entrega: Punto): Promise<Punto | null> {
  const b = await prisma.business.findUnique({
    where: { id: businessId },
    select: { lat: true, lng: true, citySlug: true },
  });
  if (!b) return null;
  const local = b.lat != null && b.lng != null ? { lat: b.lat, lng: b.lng } : null;
  const plaza = b.citySlug ? await coordsOf(b.citySlug) : null;
  const ancla = anclaDeCompra(local, plaza, entrega, INTERCITY_CITY_COORDS.pamplona);
  // Si no se supo nada mejor que la propia entrega, no hay distancia que medir.
  return ancla.origen === 'entrega' ? null : { lat: ancla.lat, lng: ancla.lng };
}

/**
 * La dirección escrita, ubicada en el mapa. Se usa cuando la app no mandó el
 * punto (apps viejas, direcciones guardadas sin punto). Solo se acepta si cae
 * cerca de la referencia (el comercio): «Calle 5 # 3-40» existe en todos los
 * pueblos.
 */
export async function ubicarDireccion(
  direccion: string | null | undefined,
  referencia: Punto | null,
): Promise<Punto | null> {
  if (!direccion?.trim() || !referencia) return null;
  try {
    const slug = await plazaDeCoordenadas(referencia.lat, referencia.lng);
    const { getMunicipality } = await import('./municipality.service');
    const ciudad = slug ? (await getMunicipality(slug))?.name : undefined;
    if (!ciudad) return null;
    const p = await geocodeAddress(direccion, ciudad);
    return p && kmEntre(p, referencia) <= COMPRA_MAX_KM ? p : null;
  } catch {
    return null;
  }
}

/** Punto de referencia de un comercio (su local o el centro de su ciudad). */
export async function referenciaDelComercio(businessId: string): Promise<Punto | null> {
  const b = await prisma.business.findUnique({
    where: { id: businessId },
    select: { lat: true, lng: true, citySlug: true },
  });
  if (!b) return null;
  if (b.lat != null && b.lng != null) return { lat: b.lat, lng: b.lng };
  return b.citySlug ? await coordsOf(b.citySlug) : null;
}
