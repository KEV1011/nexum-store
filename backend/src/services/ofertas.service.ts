// A qué conductores les salió cada solicitud.
//
// Hasta el 30 dic 2026 esto solo quedaba en el registro del servidor, y ante
// «esas solicitudes nunca salieron» el panel no tenía cómo responder.

import { prisma } from '../lib/prisma';

export type ClaseOfrecida = 'trip' | 'order' | 'errand' | 'intercity';

/** Una fila por conductor y servicio; repetírsela solo suma. Nunca lanza. */
export function registrarOferta(kind: ClaseOfrecida, serviceId: string, driverId: string): void {
  void prisma.servicioOfrecido.upsert({
    where: { kind_serviceId_driverId: { kind, serviceId, driverId } },
    create: { kind, serviceId, driverId },
    update: { veces: { increment: 1 }, lastAt: new Date() },
  }).catch((e: unknown) => {
    console.warn('[Ofertas] No se pudo anotar:', e instanceof Error ? e.message : e);
  });
}

/** Desde cuándo se guarda. Null si no se sabe: entonces no se mide nada. */
export async function ofertasDesde(): Promise<Date | null> {
  const f = await prisma.servicioOfrecido.findUnique({ where: { id: 'inicio' }, select: { firstAt: true } });
  return f?.firstAt ?? null;
}

/** Cuántos conductores distintos recibieron cada servicio. */
export async function conductoresOfrecidos(serviceIds: string[]): Promise<Map<string, number>> {
  if (serviceIds.length === 0) return new Map();
  const g = await prisma.servicioOfrecido.groupBy({
    by: ['serviceId'], where: { serviceId: { in: serviceIds } }, _count: { _all: true },
  });
  return new Map(g.map((x) => [x.serviceId, x._count._all]));
}
