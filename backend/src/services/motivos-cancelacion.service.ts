// El motivo de cada servicio cancelado, para la pestaña Cancelados Y para la
// columna «Sin conductor» de Métricas: calculado aparte, cada una decía un
// número distinto del mismo día.

import { prisma } from '../lib/prisma';
import { motivoDeCancelado, type MotivoCancelado } from '../lib/cancelados';
import { MOTIVO_ATASCADO } from '../lib/servicio-atascado';
import { quienCancelo } from './pedido-eventos.service';

interface Base { id: string; createdAt: Date; updatedAt: Date; driverId: string | null }
export interface ViajeCancelado extends Base { cancelReason: string | null; scheduledFor: Date | null }
export interface PedidoCancelado extends Base { noDriverNotifiedAt: Date | null; acceptedAt: Date | null }
export interface MandadoCancelado extends Base { noDriverNotifiedAt: Date | null; cancelledBy: string | null }

/** Cancelar es lo último que se le escribe: `updatedAt` es la hora en que cayó. */
export function minutosVivo(x: { createdAt: Date; updatedAt: Date }): number {
  return Math.max(0, Math.round((x.updatedAt.getTime() - x.createdAt.getTime()) / 60_000));
}

export async function motivosDeCancelados(s: {
  viajes?: ViajeCancelado[]; pedidos?: PedidoCancelado[]; mandados?: MandadoCancelado[];
}): Promise<Map<string, MotivoCancelado>> {
  const viajes = s.viajes ?? [];
  const pedidos = s.pedidos ?? [];
  const mandados = s.mandados ?? [];
  const ids = [...viajes, ...pedidos, ...mandados].map((x) => x.id);
  if (ids.length === 0) return new Map();
  const [casos, actor] = await Promise.all([
    prisma.servicioNoRecibido.findMany({ where: { serviceId: { in: ids } }, select: { serviceId: true } }),
    quienCancelo(pedidos.map((p) => p.id)),
  ]);
  const enCaso = new Set(casos.map((c) => c.serviceId));
  const comun = (x: Base) => ({
    minutos: minutosVivo(x), conConductor: x.driverId !== null, noRecibido: enCaso.has(x.id),
  });
  const r = new Map<string, MotivoCancelado>();
  for (const t of viajes) {
    const seRindio = t.cancelReason === 'NO_DRIVERS_AVAILABLE' || t.cancelReason === MOTIVO_ATASCADO;
    r.set(t.id, motivoDeCancelado({
      ...comun(t), seRindio,
      quien: t.cancelReason === 'CANCELLED_BY_PASSENGER' ? 'cliente' : t.cancelReason && !seRindio ? 'zipa' : null,
      reservaAntesDeHora: t.scheduledFor !== null && t.updatedAt < t.scheduledFor,
    }));
  }
  for (const o of pedidos) {
    const a = actor.get(o.id);
    r.set(o.id, motivoDeCancelado({
      ...comun(o), seRindio: o.noDriverNotifiedAt !== null, sinAceptarLocal: o.acceptedAt === null,
      quien: a === 'cliente' ? 'cliente' : a === 'negocio' || a === 'sistema' ? 'local' : a ? 'zipa' : null,
    }));
  }
  for (const e of mandados) {
    r.set(e.id, motivoDeCancelado({
      ...comun(e), seRindio: e.noDriverNotifiedAt !== null,
      quien: e.cancelledBy === 'admin' ? 'zipa' : e.cancelledBy === 'cliente' ? 'cliente' : null,
    }));
  }
  return r;
}
