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
  /** Desde cuándo se anotan las aperturas. Null = todavía ninguna. */
  midiendoDesde: string | null;
  abrieron7: number;
  /** Al menos una vez desde el lanzamiento, aunque se haya cancelado. */
  pidieron: number;
  completaron: number;
  conNotificaciones: number;
  /** Con un correo al que se puede escribir (sin los ocultos de Apple). */
  conCorreo: number;
  /** De cuántos se sabe la ciudad. */
  conCiudad: number;
  /** De quienes NO se sabe la ciudad no se dice nada: no hay fila «sin saber». */
  ciudades: Array<{ nombre: string; pidieron: number; completaron: number; abrieron: number }>;
  /** Quiénes más piden: ahí se ven las cuentas de prueba del equipo. */
  masPiden: Array<{ id: string; nombre: string | null; telefono: string | null; pedidos: number; recibidos: number }>;
  cuentasDePrueba: Array<{ id: string; nombre: string | null; telefono: string | null }>;
}

const MAS_PIDEN = 10;

export async function usoDeClientes(ahora = new Date()): Promise<UsoClientes> {
  const hace7 = new Date(ahora.getTime() - 7 * 86_400_000);
  const n = { _count: { _all: true } } as const;
  const [todos, viajes, pedidos, mandados, vHechos, pHechos, mHechos] = await Promise.all([
    prisma.user.findMany({
      where: { deletedAt: null },
      select: {
        id: true, name: true, phone: true, contactPhone: true, citySlug: true, lastSeenAt: true, email: true,
        fcmToken: true, isTest: true,
      },
    }),
    prisma.trip.groupBy({ by: ['passengerId'], ...n }),
    prisma.order.groupBy({ by: ['userId'], ...n }),
    prisma.errand.groupBy({ by: ['userId'], ...n }),
    prisma.trip.groupBy({ by: ['passengerId'], where: { status: 'COMPLETED' }, ...n }),
    prisma.order.groupBy({ by: ['userId'], where: { status: 'DELIVERED' }, ...n }),
    prisma.errand.groupBy({ by: ['userId'], where: { status: 'DELIVERED' }, ...n }),
    listMunicipalities(),
  ]);
  const sumar = (
    a: Array<{ passengerId: string | null; _count: { _all: number } }>,
    ...b: Array<Array<{ userId: string | null; _count: { _all: number } }>>
  ) => {
    const m = new Map<string, number>();
    const mas = (id: string | null, k: number) => { if (id) m.set(id, (m.get(id) ?? 0) + k); };
    for (const x of a) mas(x.passengerId, x._count._all);
    for (const x of b.flat()) mas(x.userId, x._count._all);
    return m;
  };
  const pidio = sumar(viajes, pedidos, mandados);
  const recibio = sumar(vHechos, pHechos, mHechos);
  const clientes = todos.filter((u) => !u.isTest);
  const ficha = (u: (typeof todos)[number]) => ({ id: u.id, nombre: u.name, telefono: u.phone ?? u.contactPhone });

  const porCiudad = new Map<string, UsoClientes['ciudades'][number]>();
  for (const u of clientes) {
    if (!u.citySlug) continue;
    const c = porCiudad.get(u.citySlug)
      ?? { nombre: nombreDeCiudadDeUso(u.citySlug)!, pidieron: 0, completaron: 0, abrieron: 0 };
    porCiudad.set(u.citySlug, c);
    if (pidio.has(u.id)) c.pidieron++;
    if (recibio.has(u.id)) c.completaron++;
    if (u.lastSeenAt) c.abrieron++;
  }
  const vistos = clientes.flatMap((u) => (u.lastSeenAt ? [u.lastSeenAt.getTime()] : []));
  return {
    total: clientes.length,
    midiendoDesde: vistos.length ? new Date(Math.min(...vistos)).toISOString() : null,
    abrieron7: clientes.filter((u) => u.lastSeenAt !== null && u.lastSeenAt >= hace7).length,
    pidieron: clientes.filter((u) => pidio.has(u.id)).length,
    completaron: clientes.filter((u) => recibio.has(u.id)).length,
    conNotificaciones: clientes.filter((u) => u.fcmToken).length,
    conCorreo: clientes.filter((u) => u.email && !/@privaterelay\.appleid\.com$/i.test(u.email)).length,
    conCiudad: clientes.filter((u) => u.citySlug).length,
    ciudades: [...porCiudad.values()].sort((a, b) => b.pidieron + b.abrieron - a.pidieron - a.abrieron),
    masPiden: clientes
      .map((u) => ({ ...ficha(u), pedidos: pidio.get(u.id) ?? 0, recibidos: recibio.get(u.id) ?? 0 }))
      .filter((u) => u.pedidos > 0)
      .sort((a, b) => b.pedidos - a.pedidos)
      .slice(0, MAS_PIDEN),
    cuentasDePrueba: todos.filter((u) => u.isTest).map(ficha),
  };
}
