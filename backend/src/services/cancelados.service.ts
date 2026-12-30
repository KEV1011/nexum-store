// La lista de servicios que se cayeron, con el motivo probable y a quién llamar.
// Las reglas del motivo viven puras en `lib/cancelados`. Solo lee.

import { prisma } from '../lib/prisma';
import { MOTIVOS, faltoConductor, motivoDeCancelado, type MotivoCancelado } from '../lib/cancelados';
import { MOTIVO_ATASCADO } from '../lib/servicio-atascado';
import { localDeLaCompra } from './errand.service';
import { inicioDeVentana } from './metricas-servicios.service';
import { quienCancelo } from './pedido-eventos.service';
import { nombreDeCiudadDeUso } from './uso-cliente.service';

export interface ServicioCancelado {
  tipo: 'trip' | 'order' | 'errand';
  servicio: string;
  ref: string;
  pedido: string;
  minutos: number;
  motivo: MotivoCancelado;
  motivoLegible: string;
  /** El local de la compra, o a dónde iba. */
  detalle: string;
  conductor: string | null;
  cliente: { id: string; nombre: string | null; telefono: string | null; ciudad: string | null } | null;
}

export interface CanceladosDTO {
  dias: number;
  total: number;
  personas: number;
  faltoConductor: number;
  porMotivo: Array<{ motivo: MotivoCancelado; nombre: string; total: number }>;
  /** Con una ciudad elegida los mandados quedan fuera: no guardan ciudad. */
  sinMandados: boolean;
  filas: ServicioCancelado[];
}

const MAX_FILAS = 300;
const SERVICIO: Record<string, string> = { TAXI: 'Taxi', PARTICULAR: 'Particular', MOTO: 'Moto', ENVIOS: 'Envío' };
const CLIENTE = { select: { id: true, name: true, phone: true, contactPhone: true, citySlug: true } } as const;
type Cliente = { id: string; name: string | null; phone: string | null; contactPhone: string | null; citySlug: string | null };

export async function listarCancelados(diasPedidos = 7, ciudad: string | null = null): Promise<CanceladosDTO> {
  const dias = Math.min(Math.max(Math.trunc(diasPedidos) || 7, 1), 90);
  // Por cuándo se PIDIÓ, igual que Métricas: así las dos cifras cuadran.
  const createdAt = { gte: inicioDeVentana(dias) };
  const [viajes, pedidos, mandados] = await Promise.all([
    prisma.trip.findMany({
      where: { createdAt, status: 'CANCELLED', ...(ciudad && { citySlug: ciudad }) },
      select: {
        id: true, requestRef: true, serviceType: true, createdAt: true, updatedAt: true, scheduledFor: true,
        cancelReason: true, originAddress: true, destAddress: true, driverId: true,
        driver: { select: { name: true } }, passenger: CLIENTE,
      },
    }),
    prisma.order.findMany({
      where: { createdAt, status: 'CANCELLED', mode: 'DELIVERY', counterSale: false, ...(ciudad && { business: { citySlug: ciudad } }) },
      select: {
        id: true, orderRef: true, createdAt: true, updatedAt: true, driverId: true, noDriverNotifiedAt: true,
        business: { select: { name: true } }, user: CLIENTE,
      },
    }),
    ciudad ? [] : prisma.errand.findMany({
      where: { createdAt, status: 'CANCELLED' },
      select: {
        id: true, requestRef: true, createdAt: true, updatedAt: true, driverId: true, driverName: true,
        noDriverNotifiedAt: true, cancelledBy: true, description: true, user: CLIENTE,
      },
    }),
  ]);

  const ids = [...viajes, ...pedidos, ...mandados].map((x) => x.id);
  const [casos, actor, repartidores] = await Promise.all([
    prisma.servicioNoRecibido.findMany({ where: { serviceId: { in: ids } }, select: { serviceId: true } }),
    quienCancelo(pedidos.map((p) => p.id)),
    prisma.driver.findMany({
      where: { id: { in: pedidos.flatMap((p) => (p.driverId ? [p.driverId] : [])) } }, select: { id: true, name: true },
    }),
  ]);
  const enCaso = new Set(casos.map((c) => c.serviceId));
  const nombre = new Map(repartidores.map((d) => [d.id, d.name]));

  // Cancelar es lo último que se le escribe a un servicio, así que `updatedAt`
  // es la hora en que se cayó.
  const minutos = (x: { createdAt: Date; updatedAt: Date }) =>
    Math.max(0, Math.round((x.updatedAt.getTime() - x.createdAt.getTime()) / 60_000));
  const persona = (u: Cliente | null) => u && {
    id: u.id, nombre: u.name, telefono: u.phone ?? u.contactPhone, ciudad: nombreDeCiudadDeUso(u.citySlug),
  };
  const fila = (
    x: { id: string; createdAt: Date; updatedAt: Date; driverId: string | null },
    d: { seRindio: boolean; quien: 'cliente' | 'local' | 'zipa' | null; reservaAntesDeHora?: boolean },
    r: Pick<ServicioCancelado, 'tipo' | 'servicio' | 'ref' | 'detalle' | 'conductor' | 'cliente'>,
  ): ServicioCancelado => {
    const motivo = motivoDeCancelado({
      minutos: minutos(x), conConductor: x.driverId !== null, noRecibido: enCaso.has(x.id), ...d,
    });
    return { ...r, pedido: x.createdAt.toISOString(), minutos: minutos(x), motivo, motivoLegible: MOTIVOS[motivo] };
  };

  const filas = [
    ...viajes.map((t) => fila(t, {
      seRindio: t.cancelReason === 'NO_DRIVERS_AVAILABLE' || t.cancelReason === MOTIVO_ATASCADO,
      quien: t.cancelReason === 'CANCELLED_BY_PASSENGER' ? 'cliente' : t.cancelReason && t.cancelReason !== 'NO_DRIVERS_AVAILABLE' ? 'zipa' : null,
      reservaAntesDeHora: t.scheduledFor !== null && t.updatedAt < t.scheduledFor,
    }, {
      tipo: 'trip', servicio: SERVICIO[t.serviceType] ?? 'Viaje', ref: t.requestRef,
      detalle: `${t.originAddress} → ${t.destAddress}`, conductor: t.driver?.name ?? null, cliente: persona(t.passenger),
    })),
    ...pedidos.map((o) => {
      const a = actor.get(o.id);
      return fila(o, {
        seRindio: o.noDriverNotifiedAt !== null,
        quien: a === 'cliente' ? 'cliente' : a === 'negocio' || a === 'sistema' ? 'local' : a ? 'zipa' : null,
      }, {
        tipo: 'order', servicio: 'Domicilio', ref: o.orderRef, detalle: o.business.name,
        conductor: o.driverId ? nombre.get(o.driverId) ?? null : null, cliente: persona(o.user),
      });
    }),
    ...mandados.map((e) => {
      const local = localDeLaCompra(e.description);
      return fila(e, {
        seRindio: e.noDriverNotifiedAt !== null,
        quien: e.cancelledBy === 'admin' ? 'zipa' : e.cancelledBy === 'cliente' ? 'cliente' : null,
      }, {
        tipo: 'errand', servicio: local ? 'Compra' : 'Mandado', ref: e.requestRef,
        detalle: local ?? e.description.slice(0, 120), conductor: e.driverName, cliente: persona(e.user),
      });
    }),
  ].sort((a, b) => b.pedido.localeCompare(a.pedido));

  const cuenta = new Map<MotivoCancelado, number>();
  for (const f of filas) cuenta.set(f.motivo, (cuenta.get(f.motivo) ?? 0) + 1);
  return {
    dias,
    total: filas.length,
    personas: new Set(filas.flatMap((f) => (f.cliente ? [f.cliente.id] : []))).size,
    faltoConductor: filas.filter((f) => faltoConductor(f.motivo)).length,
    porMotivo: [...cuenta].map(([motivo, total]) => ({ motivo, nombre: MOTIVOS[motivo], total })).sort((a, b) => b.total - a.total),
    sinMandados: ciudad !== null,
    filas: filas.slice(0, MAX_FILAS),
  };
}
