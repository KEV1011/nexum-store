// Las métricas de TODO lo que se trabaja en las dos apps, servicio por
// servicio. Las reglas (cohorte, porcentajes sin denominador, totales) viven
// puras en `lib/metricas-servicios.ts`.
//
// El ingreso de ZIPA sale de las MISMAS funciones que liquidan cada servicio
// (las que escriben la billetera): si este tablero calculara la comisión por
// su cuenta, diría una cifra y la billetera otra.

import { prisma } from '../lib/prisma';
import { HORAS_UTC_COLOMBIA } from '../lib/horario-tienda';
import { repartoDeCarrera } from '../lib/puesto-urbano';
import {
  SERVICIOS, cerrarFila, conteoVacio, totalizar,
  type ClaveServicio, type ConteoServicio, type FilaServicio,
} from '../lib/metricas-servicios';
import { tasaComision } from './comision.service';
import { coordsOf } from './municipality.service';
import { liquidacionDeMandado } from './errand.service';

export interface MetricasServicios {
  desde: string;
  hasta: string;
  dias: number;
  ciudad: string | null;
  filas: FilaServicio[];
  total: FilaServicio;
  /** Por día de Colombia: lo pedido y lo completado de TODOS los servicios. */
  serie: Array<{ dia: string; solicitados: number; completados: number }>;
}

const TRIP_POR_TIPO: Record<string, ClaveServicio> = {
  TAXI: 'taxi', PARTICULAR: 'particular', MOTO: 'moto', ENVIOS: 'envios', MANDADO: 'mandados',
};
const TRIP_ACTIVO = ['SCHEDULED', 'SEARCHING', 'ACCEPTED', 'ARRIVING', 'ARRIVED', 'IN_PROGRESS'] as const;

function diaColombia(d: Date): string {
  return new Date(d.getTime() + HORAS_UTC_COLOMBIA * 3_600_000).toISOString().slice(0, 10);
}

/** Medianoche (Colombia) de hace `dias - 1` días: «hoy» es dias = 1. */
export function inicioDeVentana(dias: number, ahora = new Date()): Date {
  const hoy = diaColombia(ahora);
  // HORAS_UTC_COLOMBIA es −5: la medianoche de aquí son las 05:00 UTC.
  const inicioHoy = Date.parse(`${hoy}T00:00:00.000Z`) - HORAS_UTC_COLOMBIA * 3_600_000;
  return new Date(inicioHoy - (dias - 1) * 24 * 3_600_000);
}

export async function getMetricasServicios(diasPedidos = 7, ciudad?: string | null): Promise<MetricasServicios> {
  const dias = Math.min(Math.max(Math.trunc(diasPedidos) || 7, 1), 90);
  const ahora = new Date();
  const desde = inicioDeVentana(dias, ahora);
  const plaza = ciudad ?? null;

  const conteo = new Map<ClaveServicio, ConteoServicio>(SERVICIOS.map((s) => [s.clave, conteoVacio()]));
  const c = (k: ClaveServicio) => conteo.get(k)!;
  const porDia = new Map<string, { solicitados: number; completados: number }>();
  const marcarDia = (creado: Date, completado: boolean) => {
    const d = diaColombia(creado);
    const x = porDia.get(d) ?? { solicitados: 0, completados: 0 };
    x.solicitados++;
    if (completado) x.completados++;
    porDia.set(d, x);
  };
  // La tasa se resuelve con consultas; un día con cien pedidos del mismo
  // repartidor no tiene por qué preguntar cien veces.
  const tasas = new Map<string, Promise<number>>();
  const tasa = (ctx: { operatorId?: string | null; driverId?: string | null; lat?: number | null; lng?: number | null }) => {
    const k = JSON.stringify(ctx);
    if (!tasas.has(k)) tasas.set(k, tasaComision(ctx));
    return tasas.get(k)!;
  };
  const sinPlaza = new Set<ClaveServicio>();

  // ── Viajes (taxi, particular, moto, envíos) ────────────────────────────────
  const deViaje = plaza ? { citySlug: plaza } : {};
  const [viajes, viajesActivos] = await Promise.all([
    prisma.trip.findMany({
      where: { createdAt: { gte: desde }, ...deViaje },
      select: { serviceType: true, status: true, finalFare: true, commission: true, cancelReason: true, createdAt: true },
    }),
    prisma.trip.groupBy({
      by: ['serviceType'], where: { status: { in: [...TRIP_ACTIVO] }, ...deViaje }, _count: { _all: true },
    }),
  ]);
  for (const t of viajes) {
    const k = TRIP_POR_TIPO[t.serviceType] ?? 'particular';
    const x = c(k);
    x.solicitados++;
    const hecho = t.status === 'COMPLETED';
    if (hecho) {
      x.completados++;
      x.valorMovido += t.finalFare ?? 0;
      x.ingresoZipa += t.commission ?? 0;
    } else if (t.status === 'CANCELLED') {
      x.cancelados++;
      if (t.cancelReason === 'NO_DRIVERS_AVAILABLE') x.sinConductor++;
    }
    marcarDia(t.createdAt, hecho);
  }
  for (const g of viajesActivos) c(TRIP_POR_TIPO[g.serviceType] ?? 'particular').enCurso += g._count._all;

  // ── Pedidos a comercios (domicilio, y en el local: mesa / para llevar) ─────
  const dePedido = plaza ? { business: { citySlug: plaza } } : {};
  const [pedidos, pedidosActivos] = await Promise.all([
    prisma.order.findMany({
      where: { createdAt: { gte: desde }, counterSale: false, ...dePedido },
      select: {
        mode: true, status: true, total: true, deliveryFee: true, createdAt: true, noDriverNotifiedAt: true,
        driverId: true, operatorId: true, deliveryLat: true, deliveryLng: true,
      },
    }),
    prisma.order.groupBy({
      by: ['mode'], where: { status: { notIn: ['DELIVERED', 'CANCELLED'] }, ...dePedido }, _count: { _all: true },
    }),
  ]);
  for (const o of pedidos) {
    const k: ClaveServicio = o.mode === 'DELIVERY' ? 'domicilios' : 'mesa';
    const x = c(k);
    x.solicitados++;
    const hecho = o.status === 'DELIVERED';
    if (hecho) {
      x.completados++;
      x.valorMovido += o.total;
      // En el local no hay repartidor: ZIPA no se lleva comisión de esa venta.
      if (k === 'domicilios' && o.driverId && o.deliveryFee > 0) {
        const t = await tasa({ operatorId: o.operatorId, driverId: o.driverId, lat: o.deliveryLat, lng: o.deliveryLng });
        x.ingresoZipa += Math.round(o.deliveryFee * t);
      }
    } else if (o.status === 'CANCELLED') {
      x.cancelados++;
    }
    if (k === 'domicilios' && o.noDriverNotifiedAt) x.sinConductor++;
    marcarDia(o.createdAt, hecho);
  }
  for (const g of pedidosActivos) c(g.mode === 'DELIVERY' ? 'domicilios' : 'mesa').enCurso += g._count._all;

  // ── Mandados y compras en locales sin portal ───────────────────────────────
  // No llevan ciudad sellada: con una plaza elegida no se pueden atribuir.
  if (plaza) {
    sinPlaza.add('mandados');
  } else {
    const [mandados, abiertos] = await Promise.all([
      prisma.errand.findMany({
        where: { createdAt: { gte: desde } },
        select: {
          status: true, serviceFee: true, actualCost: true, createdAt: true, noDriverNotifiedAt: true,
          driverId: true, operatorId: true, pickupLat: true, pickupLng: true,
        },
      }),
      prisma.errand.count({ where: { status: { notIn: ['DELIVERED', 'CANCELLED'] } } }),
    ]);
    const x = c('mandados');
    for (const e of mandados) {
      x.solicitados++;
      const hecho = e.status === 'DELIVERED';
      if (hecho) {
        x.completados++;
        x.valorMovido += e.serviceFee + (e.actualCost ?? 0);
        x.ingresoZipa += (await liquidacionDeMandado(e)).commission;
      } else if (e.status === 'CANCELLED') {
        x.cancelados++;
      }
      if (e.noDriverNotifiedAt) x.sinConductor++;
      marcarDia(e.createdAt, hecho);
    }
    x.enCurso = abiertos;
  }

  // ── Intermunicipal a demanda ───────────────────────────────────────────────
  const deOrigen = plaza ? { origin: plaza } : {};
  const [reservas, reservasAbiertas] = await Promise.all([
    prisma.intercityBooking.findMany({
      where: { createdAt: { gte: desde }, ...deOrigen },
      select: {
        status: true, finalFare: true, offeredFare: true, createdAt: true, noDriverNotifiedAt: true,
        driverId: true, operatorId: true, origin: true,
      },
    }),
    prisma.intercityBooking.count({ where: { status: { notIn: ['COMPLETED', 'CANCELLED'] }, ...deOrigen } }),
  ]);
  {
    const x = c('intermunicipal');
    for (const b of reservas) {
      x.solicitados++;
      const hecho = b.status === 'COMPLETED';
      if (hecho) {
        const valor = Math.round(b.finalFare ?? b.offeredFare);
        x.completados++;
        x.valorMovido += valor;
        const origen = await coordsOf(b.origin);
        const t = await tasa({ operatorId: b.operatorId, driverId: b.driverId, lat: origen?.lat, lng: origen?.lng });
        x.ingresoZipa += Math.round(valor * t);
      } else if (b.status === 'CANCELLED') {
        x.cancelados++;
      }
      if (b.noDriverNotifiedAt) x.sinConductor++;
      marcarDia(b.createdAt, hecho);
    }
    x.enCurso = reservasAbiertas;
  }

  // ── Viajes por puestos (urbano e intermunicipal de empresas) ───────────────
  // Una fila por reserva (cada persona que se subió), no por salida.
  const dePuesto = plaza ? { trip: { origin: plaza } } : {};
  const [puestos, puestosAbiertos] = await Promise.all([
    prisma.seatBooking.findMany({
      where: { bookedAt: { gte: desde }, ...dePuesto },
      select: {
        status: true, fareTotal: true, discount: true, seatsBooked: true, bookedAt: true,
        trip: { select: { kind: true, status: true, driverId: true, farePerSeat: true } },
      },
    }),
    prisma.seatBooking.count({
      where: { status: 'CONFIRMED', trip: { status: { in: ['OPEN', 'FULL', 'DEPARTED'] }, ...(plaza ? { origin: plaza } : {}) } },
    }),
  ]);
  {
    const x = c('puestos');
    for (const s of puestos) {
      x.solicitados++;
      const hecho = s.status === 'CONFIRMED' && s.trip.status === 'COMPLETED';
      if (hecho) {
        const valor = s.fareTotal != null
          ? Math.max(0, s.fareTotal - (s.discount ?? 0))
          : s.trip.farePerSeat * s.seatsBooked;
        x.completados++;
        x.valorMovido += valor;
        // En el intermunicipal de una empresa el pasaje lo cobra la empresa:
        // ZIPA no se lleva nada. En el urbano, su parte del reparto.
        if (s.trip.kind === 'URBANO') x.ingresoZipa += repartoDeCarrera(valor).comision;
      } else if (s.status === 'CANCELLED' || s.trip.status === 'CANCELLED') {
        x.cancelados++;
        if (s.trip.status === 'CANCELLED' && !s.trip.driverId) x.sinConductor++;
      }
      marcarDia(s.bookedAt, hecho);
    }
    x.enCurso = puestosAbiertos;
  }

  // ── Fletes de carga ────────────────────────────────────────────────────────
  if (plaza) {
    sinPlaza.add('fletes');
  } else {
    const [fletes, fletesAbiertos] = await Promise.all([
      prisma.freightRequest.findMany({
        where: { createdAt: { gte: desde } },
        select: { status: true, finalPrice: true, offeredPrice: true, commission: true, createdAt: true },
      }),
      prisma.freightRequest.count({ where: { status: { in: ['REQUESTED', 'ACCEPTED', 'IN_PROGRESS'] } } }),
    ]);
    const x = c('fletes');
    for (const f of fletes) {
      x.solicitados++;
      const hecho = f.status === 'COMPLETED';
      if (hecho) {
        x.completados++;
        x.valorMovido += f.finalPrice ?? f.offeredPrice;
        x.ingresoZipa += f.commission ?? 0;
      } else if (f.status === 'CANCELLED') {
        x.cancelados++;
      }
      marcarDia(f.createdAt, hecho);
    }
    x.enCurso = fletesAbiertos;
  }

  const filas = SERVICIOS.map((s) => cerrarFila(s.clave, s.etiqueta, c(s.clave), sinPlaza.has(s.clave)));

  // Todos los días de la ventana, incluidos los vacíos: un día sin nada ES el dato.
  const serie: MetricasServicios['serie'] = [];
  for (let i = 0; i < dias; i++) {
    const d = diaColombia(new Date(desde.getTime() + i * 24 * 3_600_000 + 3_600_000));
    const x = porDia.get(d) ?? { solicitados: 0, completados: 0 };
    serie.push({ dia: d, ...x });
  }

  return {
    desde: desde.toISOString(),
    hasta: ahora.toISOString(),
    dias,
    ciudad: plaza,
    filas,
    total: totalizar(filas),
    serie,
  };
}
