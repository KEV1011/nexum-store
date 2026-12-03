// ── Servicios en curso: verlos, liberarlos o cancelarlos desde el panel ──────
//
// Las reglas (qué código se enseña, cuándo no se cancela) están en
// `lib/servicio-en-curso-admin.ts`. Aquí la ejecución, y NO se escribe ningún
// estado a mano: liberar usa `soltarServicio` (lo mismo que hace el conductor
// al soltarlo desde su app: avisa al cliente y al negocio y vuelve a buscar
// sin ofrecérselo a él) y cancelar usa las cancelaciones que ya existen, que
// reponen existencias, apagan temporizadores y avisan.

import type { ErrandStatus, OrderStatus, TripStatus } from '@prisma/client';

import { prisma } from '../lib/prisma';
import { liberarConductorSiNoTieneMas } from '../lib/liberar-conductor';
import { motivoParaNoSoltar } from '../lib/servicio-abierto';
import {
  ESTADOS_EN_CURSO,
  codigosParaElAdmin,
  estadoLegible,
  motivoParaNoCancelar,
  nombreDelServicio,
  type CodigoServicio,
  type TipoEnCurso,
} from '../lib/servicio-en-curso-admin';
import { soltarServicio, ServicioAbiertoError } from './servicios-abiertos.service';
import { cancelClientTrip, cancelOrderByAdmin } from './client.service';
import { cancelErrandByAdmin } from './errand.service';
import { sendPushToClient } from './push.service';

export interface ServicioEnCursoAdmin {
  tipo: TipoEnCurso;
  /** «Viaje», «Envío», «Pedido» o «Mandado». */
  nombre: string;
  id: string;
  ref: string;
  estado: string;
  estadoLegible: string;
  conductor: { id: string; nombre: string; telefono: string };
  cliente: { nombre: string; telefono: string };
  detalle: string;
  /** Minutos desde que el conductor lo aceptó. */
  minutos: number;
  codigos: CodigoServicio[];
  /** null = se puede liberar; si no, por qué (en palabras para el admin). */
  motivoNoLiberar: string | null;
  motivoNoCancelar: string | null;
}

export class AdminServicioError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const NO_LIBERABLE: Record<TipoEnCurso, string> = {
  trip: 'El pasajero ya va en el carro: no se puede pasar a otro conductor. Que lo termine (dale el código si lo pide) o, si desapareció, usa «Liberar conductor».',
  order: 'El repartidor ya recogió el pedido: no se puede pasar a otro. Dale el código de entrega para que lo cierre, o cancélalo.',
  errand: 'El mandadero ya empezó la compra: no se puede pasar a otro. Dale el código de entrega para que lo cierre, o cancélalo.',
};

function _motivoNoLiberar(tipo: TipoEnCurso, status: string): string | null {
  return motivoParaNoSoltar(tipo, status) === null ? null : NO_LIBERABLE[tipo];
}

const minutosDesde = (d: Date | null | undefined, ahora = Date.now()): number =>
  d ? Math.max(0, Math.round((ahora - d.getTime()) / 60_000)) : 0;

/** Normaliza para buscar sin tildes ni mayúsculas. */
const plano = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Todo lo que tiene conductor y aún no se cerró. `q` filtra por referencia,
 * nombre o teléfono del cliente o del conductor.
 */
export async function listarServiciosEnCurso(q?: string): Promise<ServicioEnCursoAdmin[]> {
  const [viajes, pedidos, mandados] = await Promise.all([
    prisma.trip.findMany({
      where: { driverId: { not: null }, status: { in: ESTADOS_EN_CURSO.trip as TripStatus[] } },
      select: {
        id: true, status: true, serviceType: true, driverId: true, passengerId: true,
        originAddress: true, destAddress: true, recipientName: true, recipientPhone: true,
        deliveryPin: true, boardingPin: true, acceptedAt: true, updatedAt: true,
      },
      orderBy: { updatedAt: 'asc' }, take: 200,
    }),
    prisma.order.findMany({
      where: { driverId: { not: null }, status: { in: ESTADOS_EN_CURSO.order as OrderStatus[] } },
      select: {
        id: true, orderRef: true, status: true, driverId: true, deliveryAddress: true,
        pickupPin: true, deliveryPin: true, acceptedAt: true, updatedAt: true,
        business: { select: { name: true } },
        user: { select: { name: true, phone: true } },
      },
      orderBy: { updatedAt: 'asc' }, take: 200,
    }),
    prisma.errand.findMany({
      where: { driverId: { not: null }, status: { in: ESTADOS_EN_CURSO.errand as ErrandStatus[] } },
      select: {
        id: true, requestRef: true, status: true, driverId: true, description: true,
        dropoffAddress: true, deliveryPin: true, acceptedAt: true, updatedAt: true,
        user: { select: { name: true, phone: true } },
      },
      orderBy: { updatedAt: 'asc' }, take: 200,
    }),
  ]);

  // Conductores y pasajeros en lote: `Trip.passengerId` no tiene relación
  // declarada, y el nombre del conductor de un viaje no se desnormaliza.
  const idsConductores = [...new Set([...viajes, ...pedidos, ...mandados].map((s) => s.driverId!))];
  const idsPasajeros = [...new Set(viajes.map((t) => t.passengerId).filter((v): v is string => !!v))];
  const [conductores, pasajeros] = await Promise.all([
    prisma.driver.findMany({ where: { id: { in: idsConductores } }, select: { id: true, name: true, phone: true } }),
    idsPasajeros.length
      ? prisma.user.findMany({ where: { id: { in: idsPasajeros } }, select: { id: true, name: true, phone: true } })
      : Promise.resolve([]),
  ]);
  const conductor = new Map(conductores.map((d) => [d.id, d]));
  const pasajero = new Map(pasajeros.map((u) => [u.id, u]));
  const ficha = (id: string) => {
    const d = conductor.get(id);
    return { id, nombre: d?.name ?? 'Conductor', telefono: d?.phone ?? '' };
  };

  const filas: ServicioEnCursoAdmin[] = [
    ...viajes.map((t) => {
      const p = pasajero.get(t.passengerId ?? '');
      return {
        tipo: 'trip' as const,
        nombre: nombreDelServicio('trip', t.serviceType),
        id: t.id, ref: t.id.slice(-6).toUpperCase(),
        estado: t.status, estadoLegible: estadoLegible('trip', t.status),
        conductor: ficha(t.driverId!),
        cliente: { nombre: p?.name ?? 'Pasajero', telefono: p?.phone ?? '' },
        detalle: `${t.originAddress} → ${t.destAddress}` +
          (t.recipientName ? ` · recibe ${t.recipientName}${t.recipientPhone ? ' ' + t.recipientPhone : ''}` : ''),
        minutos: minutosDesde(t.acceptedAt ?? t.updatedAt),
        codigos: codigosParaElAdmin({
          tipo: 'trip', status: t.status, serviceType: t.serviceType,
          deliveryPin: t.deliveryPin, boardingPin: t.boardingPin,
        }),
        motivoNoLiberar: _motivoNoLiberar('trip', t.status),
        motivoNoCancelar: motivoParaNoCancelar('trip', t.status),
      };
    }),
    ...pedidos.map((o) => ({
      tipo: 'order' as const,
      nombre: nombreDelServicio('order'),
      id: o.id, ref: o.orderRef,
      estado: o.status, estadoLegible: estadoLegible('order', o.status),
      conductor: ficha(o.driverId!),
      cliente: { nombre: o.user?.name ?? 'Cliente', telefono: o.user?.phone ?? '' },
      detalle: `${o.business?.name ?? 'Negocio'} → ${o.deliveryAddress}`,
      minutos: minutosDesde(o.acceptedAt ?? o.updatedAt),
      codigos: codigosParaElAdmin({
        tipo: 'order', status: o.status, pickupPin: o.pickupPin, deliveryPin: o.deliveryPin,
      }),
      motivoNoLiberar: _motivoNoLiberar('order', o.status),
      motivoNoCancelar: motivoParaNoCancelar('order', o.status),
    })),
    ...mandados.map((e) => ({
      tipo: 'errand' as const,
      nombre: nombreDelServicio('errand'),
      id: e.id, ref: e.requestRef,
      estado: e.status, estadoLegible: estadoLegible('errand', e.status),
      conductor: ficha(e.driverId!),
      cliente: { nombre: e.user?.name ?? 'Cliente', telefono: e.user?.phone ?? '' },
      detalle: `${e.description} → ${e.dropoffAddress}`,
      minutos: minutosDesde(e.acceptedAt ?? e.updatedAt),
      codigos: codigosParaElAdmin({ tipo: 'errand', status: e.status, deliveryPin: e.deliveryPin }),
      motivoNoLiberar: _motivoNoLiberar('errand', e.status),
      motivoNoCancelar: motivoParaNoCancelar('errand', e.status),
    })),
  ];

  const buscado = plano((q ?? '').trim());
  const visibles = buscado
    ? filas.filter((f) => plano([
        f.ref, f.id, f.cliente.nombre, f.cliente.telefono, f.conductor.nombre, f.conductor.telefono,
      ].join(' ')).includes(buscado))
    : filas;
  // El que lleva más rato abierto, primero: es el que más probablemente se trabó.
  return visibles.sort((a, b) => b.minutos - a.minutos);
}

async function _conductorDe(tipo: TipoEnCurso, id: string): Promise<{ driverId: string | null; status: string } | null> {
  if (tipo === 'trip') return prisma.trip.findUnique({ where: { id }, select: { driverId: true, status: true } });
  if (tipo === 'order') return prisma.order.findUnique({ where: { id }, select: { driverId: true, status: true } });
  return prisma.errand.findUnique({ where: { id }, select: { driverId: true, status: true } });
}

/**
 * Le quita el servicio a su conductor y lo devuelve a la búsqueda, sin
 * ofrecérselo otra vez a él. Solo antes de que recoja: después, el pasajero o
 * la mercancía ya van con él y pasarlo a otro no es posible.
 */
export async function liberarServicioAdmin(tipo: TipoEnCurso, id: string): Promise<void> {
  const actual = await _conductorDe(tipo, id);
  if (!actual) throw new AdminServicioError('Ese servicio no existe.', 404);
  if (!actual.driverId) throw new AdminServicioError('Ese servicio ya no tiene conductor: ya está buscando otro.', 409);
  const motivo = _motivoNoLiberar(tipo, actual.status);
  if (motivo) throw new AdminServicioError(motivo, 409);
  try {
    await soltarServicio(actual.driverId, tipo, id);
  } catch (e) {
    // Entre la lectura y la escritura el conductor lo avanzó o el cliente lo
    // canceló: la guarda de `soltarServicio` lo detectó y no tocó nada.
    if (e instanceof ServicioAbiertoError) {
      throw new AdminServicioError('El servicio cambió mientras tanto. Recarga la lista.', 409);
    }
    throw e;
  }
  console.log(`[Admin] ${tipo} ${id} liberado: se quitó al conductor ${actual.driverId} y se busca otro.`);
}

const AVISO_CANCELADO: Record<TipoEnCurso, { title: string; body: string }> = {
  trip: { title: 'Viaje cancelado', body: 'Soporte de ZIPA canceló tu viaje. Si necesitas, puedes pedir otro.' },
  order: { title: 'Pedido cancelado', body: 'Soporte de ZIPA canceló tu pedido. Escríbenos si tienes dudas.' },
  errand: { title: 'Mandado cancelado', body: 'Soporte de ZIPA canceló tu mandado. Escríbenos si tienes dudas.' },
};

/**
 * Cancela un servicio en curso, avisa al cliente y al conductor y deja al
 * conductor disponible si no lleva nada más.
 */
export async function cancelarServicioAdmin(tipo: TipoEnCurso, id: string): Promise<void> {
  const actual = await _conductorDe(tipo, id);
  if (!actual) throw new AdminServicioError('Ese servicio no existe.', 404);
  const motivo = motivoParaNoCancelar(tipo, actual.status);
  if (motivo) throw new AdminServicioError(motivo, 409);

  let clienteId: string | null = null;
  let ok = false;
  if (tipo === 'trip') {
    const t = await prisma.trip.findUnique({ where: { id }, select: { passengerId: true } });
    clienteId = t?.passengerId ?? null;
    // El camino del pasajero: avisa al conductor (WS y push) y lo libera.
    ok = !!clienteId && await cancelClientTrip(clienteId, id);
    if (ok) await prisma.trip.update({ where: { id }, data: { cancelReason: 'CANCELLED_BY_ADMIN' } });
  } else if (tipo === 'order') {
    const o = await prisma.order.findUnique({ where: { id }, select: { userId: true } });
    clienteId = o?.userId ?? null;
    ok = await cancelOrderByAdmin(id);
  } else {
    const e = await prisma.errand.findUnique({ where: { id }, select: { userId: true } });
    clienteId = e?.userId ?? null;
    ok = await cancelErrandByAdmin(id);
  }
  if (!ok) throw new AdminServicioError('Ese servicio ya terminó o ya estaba cancelado. Recarga la lista.', 409);

  // Las cancelaciones de pedido y mandado avisan al conductor pero no lo
  // dejan en línea: sin esto quedaba «en viaje», fuera del despacho.
  if (actual.driverId) await liberarConductorSiNoTieneMas(actual.driverId);
  if (clienteId) {
    void sendPushToClient(clienteId, {
      ...AVISO_CANCELADO[tipo],
      data: { type: 'servicio_cancelado', servicioId: id },
    });
  }
  console.log(`[Admin] ${tipo} ${id} cancelado por el administrador.`);
}
