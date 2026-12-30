// Cuándo y en qué ciudad usa la app cada cliente.
//
// Las tiendas no dicen en qué ciudad se descargó (Google y Apple solo dan el
// país), así que se sabe cuando la persona abre la app con el permiso de
// ubicación dado. Se guarda el MUNICIPIO, nunca el punto.

import { prisma } from '../lib/prisma';
import { verifyClientToken } from './client.service';
import { clienteBorrado } from '../middleware/deleted-account';
import { listMunicipalities, municipioDeCoordenadas, nombreMunicipioSync } from './municipality.service';

/** Lejos de todos los municipios que conocemos. */
export const CIUDAD_FUERA = 'fuera';

/** Lo que manda la app cuando todavía no tiene GPS: no dice dónde está nadie. */
const CENTRO_POR_DEFECTO = { lat: 7.3754, lng: -72.6486 };

const CADA_MS = 60 * 60_000;
const _visto = new Map<string, number>();
const _ciudad = new Map<string, string>();

function _acotar(m: Map<string, unknown>): void {
  if (m.size > 20_000) m.clear();
}

/** Una escritura por hora y por cliente. Nunca lanza ni hace esperar. */
export function anotarUso(clientId: string, ahora = Date.now()): void {
  if (ahora - (_visto.get(clientId) ?? 0) < CADA_MS) return;
  _acotar(_visto);
  _visto.set(clientId, ahora);
  void prisma.user.updateMany({ where: { id: clientId }, data: { lastSeenAt: new Date(ahora) } })
    .catch((e: unknown) => {
      _visto.delete(clientId);
      console.warn('[Uso] No se pudo anotar:', e instanceof Error ? e.message : e);
    });
}

export async function anotarCiudad(clientId: string, lat: unknown, lng: unknown): Promise<void> {
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
  if (lat === 0 && lng === 0) return;
  if (lat === CENTRO_POR_DEFECTO.lat && lng === CENTRO_POR_DEFECTO.lng) return;
  try {
    // Sin municipios cargados no se sabe si está lejos o si falta la lista.
    if ((await listMunicipalities()).length === 0) return;
    const slug = (await municipioDeCoordenadas(lat, lng))?.slug ?? CIUDAD_FUERA;
    if (_ciudad.get(clientId) === slug) return;
    await prisma.user.updateMany({ where: { id: clientId }, data: { citySlug: slug } });
    _acotar(_ciudad);
    _ciudad.set(clientId, slug);
  } catch (e) {
    console.warn('[Uso] No se pudo anotar la ciudad:', e instanceof Error ? e.message : e);
  }
}

/** Para rutas públicas: anota si viene con sesión, y si no, no pasa nada. */
export async function anotarCiudadSiHaySesion(
  authorization: string | undefined, lat: number | null, lng: number | null,
): Promise<void> {
  if (!authorization?.startsWith('Bearer ')) return;
  try {
    const { clientId } = verifyClientToken(authorization.slice(7));
    if (!clientId || await clienteBorrado(clientId)) return;
    anotarUso(clientId);
    await anotarCiudad(clientId, lat, lng);
  } catch { /* token vencido o de otra sesión */ }
}

export function nombreDeCiudadDeUso(slug: string | null): string | null {
  if (!slug) return null;
  return slug === CIUDAD_FUERA ? 'Lejos de nuestras ciudades' : nombreMunicipioSync(slug);
}

// ── Lo que ve el panel ───────────────────────────────────────────────────────

export interface UsoClientes {
  total: number;
  abrieron7: number;
  abrieron30: number;
  /** Desde cuándo hay datos de apertura (la columna es nueva). Null = aún nada. */
  midiendoDesde: string | null;
  pidieron: number;
  completaron: number;
  conNotificaciones: number;
  /** Con un correo al que se puede escribir (sin los ocultos de Apple). */
  conCorreo: number;
  ciudades: Array<{ ciudad: string | null; nombre: string; clientes: number; abrieron30: number; pidieron: number }>;
}

export async function usoDeClientes(ahora = new Date()): Promise<UsoClientes> {
  const hace = (dias: number) => new Date(ahora.getTime() - dias * 86_400_000);
  const [clientes, viajes, pedidos, mandados, vHechos, pHechos, mHechos, primera] = await Promise.all([
    prisma.user.findMany({
      where: { deletedAt: null },
      select: { id: true, citySlug: true, lastSeenAt: true, email: true, fcmToken: true },
    }),
    prisma.trip.groupBy({ by: ['passengerId'] }),
    prisma.order.groupBy({ by: ['userId'] }),
    prisma.errand.groupBy({ by: ['userId'] }),
    prisma.trip.groupBy({ by: ['passengerId'], where: { status: 'COMPLETED' } }),
    prisma.order.groupBy({ by: ['userId'], where: { status: 'DELIVERED' } }),
    prisma.errand.groupBy({ by: ['userId'], where: { status: 'DELIVERED' } }),
    prisma.user.aggregate({ _min: { lastSeenAt: true } }),
    listMunicipalities(),
  ]);
  const juntar = (a: Array<{ passengerId: string | null }>, ...b: Array<Array<{ userId: string | null }>>) =>
    new Set([...a.map((x) => x.passengerId), ...b.flat().map((x) => x.userId)]);
  const pidio = juntar(viajes, pedidos, mandados);
  const recibio = juntar(vHechos, pHechos, mHechos);
  const abrio = (u: { lastSeenAt: Date | null }, dias: number) => u.lastSeenAt !== null && u.lastSeenAt >= hace(dias);

  const porCiudad = new Map<string | null, UsoClientes['ciudades'][number]>();
  for (const u of clientes) {
    let c = porCiudad.get(u.citySlug);
    if (!c) {
      c = {
        ciudad: u.citySlug, nombre: nombreDeCiudadDeUso(u.citySlug) ?? 'Sin saber (no ha dado su ubicación)',
        clientes: 0, abrieron30: 0, pidieron: 0,
      };
      porCiudad.set(u.citySlug, c);
    }
    c.clientes++;
    if (abrio(u, 30)) c.abrieron30++;
    if (pidio.has(u.id)) c.pidieron++;
  }
  return {
    total: clientes.length,
    abrieron7: clientes.filter((u) => abrio(u, 7)).length,
    abrieron30: clientes.filter((u) => abrio(u, 30)).length,
    midiendoDesde: primera._min.lastSeenAt?.toISOString() ?? null,
    pidieron: clientes.filter((u) => pidio.has(u.id)).length,
    completaron: clientes.filter((u) => recibio.has(u.id)).length,
    conNotificaciones: clientes.filter((u) => u.fcmToken).length,
    conCorreo: clientes.filter((u) => u.email && !/@privaterelay\.appleid\.com$/i.test(u.email)).length,
    // «Sin saber» siempre al final: no es una ciudad.
    ciudades: [...porCiudad.values()].sort((a, b) =>
      Number(a.ciudad === null) - Number(b.ciudad === null) || b.clientes - a.clientes),
  };
}
