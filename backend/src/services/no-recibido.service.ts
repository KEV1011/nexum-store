// «Pidió y no recibió»: el reporte del repartidor, el saldo del cliente y la
// revisión del administrador. Las reglas viven puras en `lib/no-recibido.ts`.

import { prisma } from '../lib/prisma';
import { datosDePago, type DatosDePago } from '../lib/cobro-comision';
import { liberarConductorSiNoTieneMas } from '../lib/liberar-conductor';
import { metrosEntre } from '../lib/lugares';
import {
  MOTIVOS_NO_RECIBIDO, NoRecibidoError, REPORTABLES, cobroSugerido, compraDeclarada, esMotivo,
  mensajeDeSaldo, montoValido, pesos, topeDelCaso, type MotivoNoRecibido,
} from '../lib/no-recibido';
import { avisarCambioDePedido } from './client.service';
import { avisarEstadoMandado } from './errand.service';
import { registrarEventoPedido } from './pedido-eventos.service';
import { sendPushToClient, sendPushToDriver } from './push.service';

export { NoRecibidoError };
export type TipoNoRecibido = 'order' | 'errand';

// ─── Repartidor ───────────────────────────────────────────────────────────────

interface Servicio {
  ref: string;
  origen: string;
  userId: string;
  purchaseExpected: number;
  deliveryFee: number;
  paidOnline: boolean;
  lat: number | null;
  lng: number | null;
  /** La foto que tomó al recoger: sirve de recibo si no manda otra. */
  fotoRecogida: string | null;
}

async function _servicio(tipo: TipoNoRecibido, id: string, driverId: string): Promise<Servicio | null> {
  if (tipo === 'order') {
    const o = await prisma.order.findFirst({
      where: { id, driverId },
      include: { business: { select: { name: true } } },
    });
    // Un pedido en mesa no tiene cliente con cuenta ni repartidor.
    if (!o?.userId) return null;
    const pago = await prisma.payment.findFirst({
      where: { orderId: id, status: 'approved' }, select: { id: true },
    });
    return {
      ref: o.orderRef, origen: o.business.name, userId: o.userId,
      purchaseExpected: Math.round(Math.max(0, o.subtotal - (o.promoDiscount ?? 0))),
      deliveryFee: Math.round(o.deliveryFee), paidOnline: pago !== null,
      lat: o.deliveryLat, lng: o.deliveryLng, fotoRecogida: o.pickupPhotoUrl,
    };
  }
  const e = await prisma.errand.findFirst({ where: { id, driverId } });
  if (!e) return null;
  // «Compra en BETO:» → BETO. En un mandado cualquiera, la dirección.
  const local = /^Compra en (.+?):/.exec(e.description)?.[1];
  return {
    ref: e.requestRef, origen: local ?? e.pickupAddress, userId: e.userId,
    purchaseExpected: Math.round(e.actualCost ?? e.purchaseBudget ?? 0),
    deliveryFee: Math.round(e.serviceFee), paidOnline: false,
    lat: e.dropoffLat, lng: e.dropoffLng, fotoRecogida: e.proofPhotoUrl,
  };
}

/**
 * El repartidor reporta que el cliente no recibió. Cierra el servicio sin
 * liquidarlo, lo devuelve al despacho y deja el caso para que ZIPA lo revise.
 *
 * Repetirlo (la respuesta se perdió) responde lo mismo y no crea dos casos.
 */
export async function reportarNoRecibido(
  driverId: string,
  tipo: TipoNoRecibido,
  serviceId: string,
  body: { motivo?: unknown; compra?: unknown; nota?: unknown },
  receiptUrl: string | null,
): Promise<{ id: string; ref: string }> {
  const previo = await prisma.servicioNoRecibido.findUnique({
    where: { kind_serviceId: { kind: tipo, serviceId } },
    select: { id: true, ref: true, driverId: true },
  });
  if (previo) {
    if (previo.driverId !== driverId) throw new NoRecibidoError('Ese servicio no está asignado a ti.', 404);
    return { id: previo.id, ref: previo.ref };
  }

  const motivo = body.motivo;
  if (!esMotivo(motivo)) throw new NoRecibidoError('Elige qué pasó con el cliente.');
  const compra = compraDeclarada(body.compra);
  const nota = typeof body.nota === 'string' ? body.nota.trim().slice(0, 300) : '';

  const s = await _servicio(tipo, serviceId, driverId);
  if (!s) throw new NoRecibidoError('Ese servicio no está asignado a ti.', 404);

  // La posición sale del último latido del GPS, no de lo que diga la petición.
  const d = await prisma.driver.findUnique({ where: { id: driverId }, select: { lastLat: true, lastLng: true } });
  const donde = d?.lastLat != null && d.lastLng != null ? { lat: d.lastLat, lng: d.lastLng } : null;
  const distanceM = donde && s.lat != null && s.lng != null
    ? Math.round(metrosEntre(donde, { lat: s.lat, lng: s.lng }))
    : null;

  const caso = await prisma.$transaction(async (tx) => {
    // Cerrar y anotar van juntos: un caso sin servicio cerrado cobraría algo
    // que todavía se puede entregar.
    const cerrado = tipo === 'order'
      ? await tx.order.updateMany({
          where: { id: serviceId, driverId, status: { in: [...REPORTABLES.order] } },
          data: { status: 'CANCELLED' },
        })
      : await tx.errand.updateMany({
          where: { id: serviceId, driverId, status: { in: [...REPORTABLES.errand] } },
          data: { status: 'CANCELLED' },
        });
    if (cerrado.count === 0) {
      throw new NoRecibidoError('Solo se puede reportar cuando ya vas a entregar y el servicio sigue abierto.', 409);
    }
    return tx.servicioNoRecibido.create({
      data: {
        kind: tipo, serviceId, ref: s.ref, origen: s.origen.slice(0, 160), userId: s.userId, driverId,
        reason: motivo, note: nota || null,
        purchaseDeclared: compra, purchaseExpected: s.purchaseExpected, deliveryFee: s.deliveryFee,
        paidOnline: s.paidOnline, receiptUrl: receiptUrl ?? s.fotoRecogida,
        driverLat: donde?.lat ?? null, driverLng: donde?.lng ?? null, distanceM,
      },
      select: { id: true, ref: true },
    });
  });

  // No se devuelve el inventario: la mercancía salió del local.
  if (tipo === 'order') {
    await registrarEventoPedido(serviceId, 'CANCELLED', { actor: 'conductor', note: 'El cliente no lo recibió' });
    void avisarCambioDePedido(serviceId).catch(() => undefined);
  } else {
    void avisarEstadoMandado(serviceId).catch(() => undefined);
  }
  await liberarConductorSiNoTieneMas(driverId);
  void sendPushToClient(s.userId, {
    title: 'No pudimos entregarte',
    body: `El repartidor reportó: ${MOTIVOS_NO_RECIBIDO[motivo].toLowerCase()}. Vamos a revisarlo; si es un error, escríbenos por Ayuda y soporte.`,
    data: { type: 'no_recibido', servicioId: serviceId },
  });
  console.log(`[NoRecibido] ${caso.ref} reportado por ${driverId}: ${motivo}, puso ${compra}`);
  return caso;
}

// ─── Cliente ──────────────────────────────────────────────────────────────────

export interface SaldoPendienteDTO {
  total: number;
  /** Ya dijo que pagó y lo estamos revisando. */
  enRevision: boolean;
  casos: { id: string; ref: string; origen: string; total: number; fecha: string }[];
  mensaje: string | null;
  pago: DatosDePago;
}

export async function saldoPendiente(userId: string): Promise<SaldoPendienteDTO> {
  const filas = await prisma.servicioNoRecibido.findMany({
    where: { userId, status: 'OWED' }, orderBy: { createdAt: 'asc' },
  });
  const total = filas.reduce((a, f) => a + f.clientOwes, 0);
  return {
    total,
    enRevision: filas.length > 0 && filas.every((f) => f.payReportedAt !== null),
    casos: filas.map((f) => ({
      id: f.id, ref: f.ref, origen: f.origen, total: f.clientOwes, fecha: f.createdAt.toISOString(),
    })),
    mensaje: total > 0 ? mensajeDeSaldo(total, filas.map((f) => f.ref)) : null,
    pago: datosDePago(),
  };
}

/** El cliente dice que ya pagó. Sigue sin poder pedir hasta que se confirme. */
export async function reportarPagoDeSaldo(userId: string, referencia: unknown): Promise<SaldoPendienteDTO> {
  const ref = typeof referencia === 'string' ? referencia.trim().slice(0, 120) : '';
  if (!ref) throw new NoRecibidoError('Escribe el número del comprobante o a qué hora pagaste.');
  const r = await prisma.servicioNoRecibido.updateMany({
    where: { userId, status: 'OWED' }, data: { payReference: ref, payReportedAt: new Date() },
  });
  if (r.count === 0) throw new NoRecibidoError('No tienes saldos pendientes.');
  return saldoPendiente(userId);
}

// ─── Admin ────────────────────────────────────────────────────────────────────

export interface CasoNoRecibidoDTO {
  id: string;
  tipo: TipoNoRecibido;
  ref: string;
  origen: string;
  motivo: string;
  nota: string | null;
  estado: 'REPORTED' | 'OWED' | 'PAID' | 'FORGIVEN';
  fecha: string;
  compraDeclarada: number;
  compraEsperada: number;
  domicilio: number;
  pagadoEnLinea: boolean;
  /** El recibo que mandó o, si no, la foto que tomó al recoger. */
  reciboUrl: string | null;
  distanciaM: number | null;
  lat: number | null;
  lng: number | null;
  cobroSugerido: number;
  tope: number;
  debe: number;
  pagoReferencia: string | null;
  creditoRepartidor: number | null;
  cliente: { nombre: string; telefono: string; casosAnteriores: number };
  repartidor: { nombre: string; telefono: string };
}

export async function listarNoRecibidos(filtro: 'abiertos' | 'todos' = 'abiertos'): Promise<CasoNoRecibidoDTO[]> {
  const filas = await prisma.servicioNoRecibido.findMany({
    where: filtro === 'abiertos'
      // Queda abierto mientras falte algo: revisar, cobrar, o decidir si se le
      // reconoce al repartidor lo que puso.
      ? { OR: [{ status: { in: ['REPORTED', 'OWED'] } }, { driverCredit: null, purchaseDeclared: { gt: 0 } }] }
      : {},
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: { driver: { select: { name: true, phone: true } } },
  });
  const ids = [...new Set(filas.map((f) => f.userId))];
  const [clientes, conteos] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: ids } }, select: { id: true, name: true, phone: true, contactPhone: true },
    }),
    prisma.servicioNoRecibido.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _count: { _all: true } }),
  ]);
  const porId = new Map(clientes.map((c) => [c.id, c]));
  const veces = new Map(conteos.map((c) => [c.userId, c._count._all]));
  return filas.map((f) => {
    const c = porId.get(f.userId);
    return {
      id: f.id, tipo: f.kind as TipoNoRecibido, ref: f.ref, origen: f.origen,
      motivo: MOTIVOS_NO_RECIBIDO[f.reason as MotivoNoRecibido] ?? f.reason, nota: f.note,
      estado: f.status, fecha: f.createdAt.toISOString(),
      compraDeclarada: f.purchaseDeclared, compraEsperada: f.purchaseExpected, domicilio: f.deliveryFee,
      pagadoEnLinea: f.paidOnline, reciboUrl: f.receiptUrl,
      distanciaM: f.distanceM, lat: f.driverLat, lng: f.driverLng,
      cobroSugerido: cobroSugerido(f), tope: topeDelCaso(f), debe: f.clientOwes,
      pagoReferencia: f.payReference, creditoRepartidor: f.driverCredit,
      cliente: {
        nombre: c?.name ?? 'Pasajero', telefono: c?.phone ?? c?.contactPhone ?? '',
        casosAnteriores: Math.max(0, (veces.get(f.userId) ?? 1) - 1),
      },
      repartidor: { nombre: f.driver.name, telefono: f.driver.phone },
    };
  });
}

export async function contarNoRecibidosPorRevisar(): Promise<number> {
  return prisma.servicioNoRecibido.count({ where: { status: 'REPORTED' } });
}

async function _caso(id: string) {
  const c = await prisma.servicioNoRecibido.findUnique({ where: { id } });
  if (!c) throw new NoRecibidoError('Ese caso no existe.', 404);
  return c;
}

/** Confirma el caso: desde aquí el cliente debe y no puede pedir. */
export async function cobrarAlCliente(id: string, monto: unknown, admin: string): Promise<void> {
  const c = await _caso(id);
  if (c.paidOnline) throw new NoRecibidoError('Este cliente ya había pagado en línea: no hay nada que cobrarle.');
  const valor = montoValido(monto, c);
  const r = await prisma.servicioNoRecibido.updateMany({
    where: { id, status: 'REPORTED' },
    data: { status: 'OWED', clientOwes: valor, reviewedBy: admin, reviewedAt: new Date() },
  });
  if (r.count === 0) throw new NoRecibidoError('Ese caso ya se había revisado.', 409);
  void sendPushToClient(c.userId, {
    title: `Tienes un saldo pendiente de ${pesos(valor)}`,
    body: mensajeDeSaldo(valor, [c.ref]),
    data: { type: 'saldo_pendiente' },
  });
}

/** El cliente pagó (`pagado`) o ZIPA decide no cobrarle (`perdonado`). */
export async function cerrarSaldo(id: string, como: 'pagado' | 'perdonado', admin: string): Promise<void> {
  const c = await _caso(id);
  const r = await prisma.servicioNoRecibido.updateMany({
    where: { id, status: como === 'pagado' ? 'OWED' : { in: ['REPORTED', 'OWED'] } },
    data: {
      status: como === 'pagado' ? 'PAID' : 'FORGIVEN', closedAt: new Date(),
      reviewedBy: admin, ...(c.reviewedAt ? {} : { reviewedAt: new Date() }),
    },
  });
  if (r.count === 0) throw new NoRecibidoError('Ese caso ya estaba cerrado.', 409);
  // A quien nunca se le cobró no hay nada que contarle.
  if (c.status !== 'OWED') return;
  const queda = await prisma.servicioNoRecibido.count({ where: { userId: c.userId, status: 'OWED' } });
  void sendPushToClient(c.userId, {
    title: como === 'pagado' ? 'Recibimos tu pago' : 'Ya no tienes que pagar este saldo',
    body: queda > 0 ? `Lo de ${c.ref} quedó al día. Aún tienes otro saldo pendiente.` : 'Ya puedes volver a pedir. ¡Gracias!',
    data: { type: 'saldo_pendiente' },
  });
}

/**
 * ZIPA le reconoce al repartidor lo que puso: entra como un pago de su
 * comisión, así que baja lo que debe hoy y, si sobra, lo que vaya a deber.
 * Una sola vez por caso (la guarda va en el `where`, dentro de la transacción).
 */
export async function reconocerAlRepartidor(id: string, monto: unknown, admin: string): Promise<number> {
  const c = await _caso(id);
  const valor = montoValido(monto, c);
  await prisma.$transaction(async (tx) => {
    const r = await tx.servicioNoRecibido.updateMany({
      where: { id, driverCredit: null },
      data: { driverCredit: valor, driverCreditAt: new Date(), driverCreditBy: admin },
    });
    if (r.count === 0) throw new NoRecibidoError('A este repartidor ya se le respondió por este caso.', 409);
    await tx.commissionPayment.create({
      data: {
        driverId: c.driverId, amount: valor, method: 'compensacion', reference: `No recibido ${c.ref}`,
        status: 'APPROVED', reviewedBy: admin, reviewedAt: new Date(),
      },
    });
  });
  void sendPushToDriver(c.driverId, {
    title: 'ZIPA te reconoció lo que pusiste',
    body: `${pesos(valor)} por ${c.ref}. Se descuentan de tu comisión.`,
    data: { type: 'comision' },
  });
  return valor;
}

/** El admin decide que al repartidor no se le reconoce nada. */
export async function noReconocerAlRepartidor(id: string, admin: string): Promise<void> {
  const r = await prisma.servicioNoRecibido.updateMany({
    where: { id, driverCredit: null },
    data: { driverCredit: 0, driverCreditAt: new Date(), driverCreditBy: admin },
  });
  if (r.count === 0) throw new NoRecibidoError('A este repartidor ya se le respondió por este caso.', 409);
}
