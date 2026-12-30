// La lista de servicios que se cayeron, con el motivo probable y a quién llamar.
// Solo lee.

import { prisma } from '../lib/prisma';
import { MOTIVOS, aQuienLeSalio, faltoConductor, type MotivoCancelado } from '../lib/cancelados';
import { idsDePrueba, sinPruebas } from './cuentas-prueba.service';
import { localDeLaCompra } from './errand.service';
import { inicioDeVentana } from './metricas-servicios.service';
import { minutosVivo, motivosDeCancelados } from './motivos-cancelacion.service';
import { conductoresOfrecidos, ofertasDesde } from './ofertas.service';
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
  /** El conductor, o a cuántos les salió la solicitud. */
  conductor: string;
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
  const pruebas = await idsDePrueba();
  // Por cuándo se PIDIÓ, igual que Métricas: así las dos cifras cuadran.
  const createdAt = { gte: inicioDeVentana(dias) };
  const [viajes, pedidos, mandados] = await Promise.all([
    prisma.trip.findMany({
      where: { createdAt, status: 'CANCELLED', ...(ciudad && { citySlug: ciudad }), ...sinPruebas('passengerId', pruebas) },
      select: {
        id: true, requestRef: true, serviceType: true, createdAt: true, updatedAt: true, scheduledFor: true,
        cancelReason: true, originAddress: true, destAddress: true, driverId: true,
        driver: { select: { name: true } }, passenger: CLIENTE,
      },
    }),
    prisma.order.findMany({
      where: {
        createdAt, status: 'CANCELLED', mode: 'DELIVERY', counterSale: false,
        ...(ciudad && { business: { citySlug: ciudad } }), ...sinPruebas('userId', pruebas),
      },
      select: {
        id: true, orderRef: true, createdAt: true, updatedAt: true, acceptedAt: true, driverId: true,
        noDriverNotifiedAt: true, business: { select: { name: true } }, user: CLIENTE,
      },
    }),
    ciudad ? [] : prisma.errand.findMany({
      where: { createdAt, status: 'CANCELLED', userId: { notIn: pruebas } },
      select: {
        id: true, requestRef: true, createdAt: true, updatedAt: true, driverId: true, driverName: true,
        noDriverNotifiedAt: true, cancelledBy: true, description: true, user: CLIENTE,
      },
    }),
  ]);

  const [motivos, ofertas, desde, repartidores] = await Promise.all([
    motivosDeCancelados({ viajes, pedidos, mandados }),
    conductoresOfrecidos([...viajes, ...pedidos, ...mandados].map((x) => x.id)),
    ofertasDesde(),
    prisma.driver.findMany({
      where: { id: { in: pedidos.flatMap((p) => (p.driverId ? [p.driverId] : [])) } }, select: { id: true, name: true },
    }),
  ]);
  const nombre = new Map(repartidores.map((d) => [d.id, d.name]));
  const persona = (u: Cliente | null) => u && {
    id: u.id, nombre: u.name, telefono: u.phone ?? u.contactPhone, ciudad: nombreDeCiudadDeUso(u.citySlug),
  };
  const fila = (
    x: { id: string; createdAt: Date; updatedAt: Date },
    conductor: string | null,
    r: Pick<ServicioCancelado, 'tipo' | 'servicio' | 'ref' | 'detalle' | 'cliente'>,
  ): ServicioCancelado => {
    const motivo = motivos.get(x.id)!;
    const medido = desde !== null && x.createdAt >= desde;
    return {
      ...r, pedido: x.createdAt.toISOString(), minutos: minutosVivo(x), motivo, motivoLegible: MOTIVOS[motivo],
      conductor: aQuienLeSalio(medido ? ofertas.get(x.id) ?? 0 : null, conductor),
    };
  };

  const filas = [
    ...viajes.map((t) => fila(t, t.driver?.name ?? null, {
      tipo: 'trip', servicio: SERVICIO[t.serviceType] ?? 'Viaje', ref: t.requestRef,
      detalle: `${t.originAddress} → ${t.destAddress}`, cliente: persona(t.passenger),
    })),
    ...pedidos.map((o) => fila(o, o.driverId ? nombre.get(o.driverId) ?? 'Conductor' : null, {
      tipo: 'order', servicio: 'Domicilio', ref: o.orderRef, detalle: o.business.name, cliente: persona(o.user),
    })),
    ...mandados.map((e) => {
      const local = localDeLaCompra(e.description);
      return fila(e, e.driverId ? e.driverName ?? 'Conductor' : null, {
        tipo: 'errand', servicio: local ? 'Compra' : 'Mandado', ref: e.requestRef,
        detalle: local ?? e.description.slice(0, 120), cliente: persona(e.user),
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
