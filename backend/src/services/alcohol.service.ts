// La regla de licor de cada ciudad, leída de `municipalities`. Las reglas
// están en `lib/alcohol.ts`; aquí solo se guardan y se consultan.

import { prisma } from '../lib/prisma';
import {
  AlcoholError, SIN_REGLA, motivoSinAlcohol, saneaReglaAlcohol, type ReglaAlcohol,
} from '../lib/alcohol';

/** Se consulta en cada carta: medio minuto de memoria evita una lectura por visita. */
const TTL_MS = 30_000;
let _cache: Map<string, ReglaAlcohol> | null = null;
let _cacheAt = 0;

async function _reglas(): Promise<Map<string, ReglaAlcohol>> {
  if (_cache && Date.now() - _cacheAt < TTL_MS) return _cache;
  const filas = await prisma.municipality.findMany({
    where: { OR: [{ alcoholPausedUntil: { not: null } }, { alcoholFrom: { not: null } }] },
    select: { slug: true, alcoholPausedUntil: true, alcoholPauseReason: true, alcoholFrom: true, alcoholTo: true },
  });
  _cache = new Map(filas.map((m) => [m.slug, {
    pausadoHasta: m.alcoholPausedUntil, motivo: m.alcoholPauseReason, desde: m.alcoholFrom, hasta: m.alcoholTo,
  }]));
  _cacheAt = Date.now();
  return _cache;
}

/**
 * Por qué este local no puede vender licor ahora, o `null`.
 *
 * Un local sin ciudad registrada respeta la ley seca de CUALQUIER plaza: no
 * sabemos dónde está, y vender en plena ley seca es el error caro.
 */
export async function motivoSinAlcoholEn(
  citySlug: string | null | undefined,
  canal: 'domicilio' | 'mesa' = 'domicilio',
  ahora: Date = new Date(),
): Promise<string | null> {
  const reglas = await _reglas();
  if (citySlug) return motivoSinAlcohol(reglas.get(citySlug) ?? SIN_REGLA, ahora, canal);
  for (const r of reglas.values()) {
    const m = motivoSinAlcohol(r, ahora, canal);
    if (m) return m;
  }
  return null;
}

export interface ReglaCiudadDTO {
  slug: string; name: string;
  pausadoHasta: string | null; motivo: string | null; desde: string | null; hasta: string | null;
  /** Lo que rige en este momento, en palabras. Null = se vende normal. */
  ahora: string | null;
}

export async function listarReglasAlcohol(): Promise<ReglaCiudadDTO[]> {
  const filas = await prisma.municipality.findMany({
    where: { isActive: true, OR: [{ alcoholPausedUntil: { gt: new Date() } }, { alcoholFrom: { not: null } }] },
    orderBy: { name: 'asc' },
  });
  return filas.map((m) => ({
    slug: m.slug, name: m.name,
    pausadoHasta: m.alcoholPausedUntil?.toISOString() ?? null,
    motivo: m.alcoholPauseReason, desde: m.alcoholFrom, hasta: m.alcoholTo,
    ahora: motivoSinAlcohol({
      pausadoHasta: m.alcoholPausedUntil, motivo: m.alcoholPauseReason, desde: m.alcoholFrom, hasta: m.alcoholTo,
    }),
  }));
}

export async function fijarReglaAlcohol(slug: string, cuerpo: Parameters<typeof saneaReglaAlcohol>[0]): Promise<ReglaAlcohol> {
  const r = saneaReglaAlcohol(cuerpo);
  const n = await prisma.municipality.updateMany({
    where: { slug },
    data: {
      alcoholPausedUntil: r.pausadoHasta, alcoholPauseReason: r.motivo, alcoholFrom: r.desde, alcoholTo: r.hasta,
    },
  });
  if (n.count === 0) throw new AlcoholError('Esa ciudad no está registrada.');
  _cache = null;
  return r;
}
