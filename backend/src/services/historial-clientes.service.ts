// Qué ha pedido y qué ha recibido cada cliente, contando TODOS los servicios.
// Una sola cuenta para «Registrados» y para los grupos de avisos: con dos, el
// panel diría que han pedido 230 y el aviso iría a otros.

import { prisma } from '../lib/prisma';
import { GRUPOS, SIN_HISTORIAL, grupoDe, type GrupoCliente, type HistorialCliente } from '../lib/grupos-clientes';

/** Uno abierto hace más de esto quedó olvidado: nadie lo está esperando. */
const EN_MARCHA_MS = 24 * 60 * 60_000;

/** Con [soloId], el de una persona; sin él, el de todas las que han pedido algo. */
export async function historialDeClientes(
  soloId?: string, ahora = new Date(),
): Promise<Map<string, HistorialCliente>> {
  const cuenta = { _count: { _all: true }, _max: { createdAt: true } } as const;
  const de = { userId: soloId ?? { not: null } };
  const uno = soloId ? { userId: soloId } : {};
  const [viajes, pedidos, enMesa, mandados, inter, fletes, puestos, casos] = await Promise.all([
    prisma.trip.groupBy({ by: ['passengerId', 'status'], where: { passengerId: soloId ?? { not: null } }, ...cuenta }),
    prisma.order.groupBy({ by: ['userId', 'status'], where: de, ...cuenta }),
    prisma.order.groupBy({
      by: ['dinerUserId', 'status'], where: { userId: null, dinerUserId: soloId ?? { not: null } }, ...cuenta,
    }),
    prisma.errand.groupBy({ by: ['userId', 'status'], where: uno, ...cuenta }),
    prisma.intercityBooking.groupBy({ by: ['userId', 'status'], where: uno, ...cuenta }),
    prisma.freightRequest.groupBy({ by: ['clientId', 'status'], where: soloId ? { clientId: soloId } : {}, ...cuenta }),
    prisma.seatBooking.findMany({
      where: uno, select: { userId: true, status: true, bookedAt: true, trip: { select: { status: true } } },
    }),
    prisma.servicioNoRecibido.findMany({
      where: { status: { in: ['REPORTED', 'OWED'] }, ...uno }, select: { userId: true },
    }),
  ]);

  const m = new Map<string, HistorialCliente>();
  const ficha = (id: string) => {
    let h = m.get(id);
    if (!h) { h = { ...SIN_HISTORIAL }; m.set(id, h); }
    return h;
  };
  const sumar = (id: string | null, estado: string, n: number, ultimo: Date | null) => {
    if (!id) return;
    const h = ficha(id);
    h.pidio += n;
    if (estado === 'COMPLETED' || estado === 'DELIVERED') h.recibio += n;
    else if (estado !== 'CANCELLED') {
      // Una reserva espera días a que llegue su hora y sigue viva.
      const viva = estado === 'SCHEDULED' || (ultimo !== null && ahora.getTime() - ultimo.getTime() < EN_MARCHA_MS);
      if (viva) h.enMarcha = true;
    }
  };
  for (const x of viajes) sumar(x.passengerId, x.status, x._count._all, x._max.createdAt);
  for (const x of pedidos) sumar(x.userId, x.status, x._count._all, x._max.createdAt);
  for (const x of enMesa) sumar(x.dinerUserId, x.status, x._count._all, x._max.createdAt);
  for (const x of mandados) sumar(x.userId, x.status, x._count._all, x._max.createdAt);
  for (const x of inter) sumar(x.userId, x.status, x._count._all, x._max.createdAt);
  for (const x of fletes) sumar(x.clientId, x.status, x._count._all, x._max.createdAt);
  for (const s of puestos) {
    sumar(s.userId, s.status === 'CANCELLED' ? 'CANCELLED' : s.trip.status, 1, s.bookedAt);
  }
  for (const c of casos) ficha(c.userId).conCaso = true;
  return m;
}

/** Los clientes de cada grupo. Las cuentas de prueba no entran en ninguno. */
export async function clientesPorGrupo(): Promise<Record<GrupoCliente, Array<{ id: string; fcmToken: string | null }>>> {
  const [clientes, historial] = await Promise.all([
    prisma.user.findMany({ where: { deletedAt: null, isTest: false }, select: { id: true, fcmToken: true } }),
    historialDeClientes(),
  ]);
  const r: Record<GrupoCliente, Array<{ id: string; fcmToken: string | null }>> = {
    nunca_pidio: [], sin_recibir: [], ya_clientes: [],
  };
  for (const c of clientes) {
    const g = grupoDe(historial.get(c.id) ?? SIN_HISTORIAL);
    if (g) r[g].push(c);
  }
  return r;
}

export type AlcanceGrupos = Record<GrupoCliente, { total: number; conAvisos: number }>;

export async function alcancePorGrupo(): Promise<AlcanceGrupos> {
  const g = await clientesPorGrupo();
  return Object.fromEntries(GRUPOS.map((k) => [k, {
    total: g[k].length, conAvisos: g[k].filter((c) => c.fcmToken).length,
  }])) as AlcanceGrupos;
}

export async function grupoDelCliente(id: string): Promise<GrupoCliente | null> {
  return grupoDe((await historialDeClientes(id)).get(id) ?? SIN_HISTORIAL);
}
