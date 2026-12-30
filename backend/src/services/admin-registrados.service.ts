// ── Registrados: todas las personas con cuenta, clientes y conductores ───────
//
// POR QUÉ EXISTE. Reportado: «la torre de control no tiene dónde ver quiénes
// están registrados, para que en casos tengamos toda la información». La
// pestaña Clientes solo lista a quien inició la verificación de identidad (casi
// nadie) y para ver a otro había que saber ya a quién buscar; y de ninguno se
// veía qué había pedido, con quién ni cuándo.
//
// Solo lee. Las cuentas eliminadas no salen: están anonimizadas a propósito.
// Lo que no se devuelve tampoco es un olvido: ni claves, ni los identificadores
// de Google/Apple, ni la cuenta bancaria completa — nada de eso ayuda a
// resolver un caso.

import type { Prisma } from '@prisma/client';

import { prisma } from '../lib/prisma';
import { DOC_LABELS } from './driver-profile.service';
import { getDriverBalance } from './payout.service';
import { nombreDeCiudadDeUso } from './uso-cliente.service';

export type TipoRegistrado = 'cliente' | 'conductor';
export const REGISTRADOS_POR_PAGINA = 50;

export interface RegistradoFila {
  tipo: TipoRegistrado;
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  createdAt: string;
  /** Cliente: con qué entra. Conductor: si puede trabajar. */
  estado: string;
  /** Conductor: «Renault Logan · ABC123». */
  vehiculo: string | null;
  servicios: number;
  /** Cliente: dónde usa la app. Null = no ha dado su ubicación. */
  ciudad: string | null;
}

export interface RegistradosDTO {
  clientes: number;
  conductores: number;
  /** Cuentas abiertas en los últimos 7 días. */
  clientesNuevos: number;
  conductoresNuevos: number;
  /** Cuántos cumplen la búsqueda (para saber si hay más páginas). */
  total: number;
  pagina: number;
  porPagina: number;
  filas: RegistradoFila[];
}

function comoEntra(u: { googleSub: string | null; appleSub: string | null; phone: string | null }): string {
  const vias = [u.googleSub && 'Google', u.appleSub && 'Apple', u.phone && 'Número'].filter(Boolean);
  return vias.join(' y ') || '—';
}

function estadoConductor(d: { isVerified: boolean; complianceStatus: string }): string {
  if (d.complianceStatus === 'BLOCKED') return 'Bloqueado';
  return d.isVerified ? 'Aprobado' : 'Sin aprobar';
}

/** Solo dígitos, sin el +57: «300 111 2233» encuentra a «+573001112233». */
function digitos(q: string): string {
  const d = q.replace(/\D/g, '');
  return d.length === 12 && d.startsWith('57') ? d.slice(2) : d;
}

function filtroCliente(q: string): Prisma.UserWhereInput {
  const tel = digitos(q);
  return {
    deletedAt: null,
    ...(q && {
      OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        ...(tel.length >= 3 ? [{ phone: { contains: tel } }] : []),
      ],
    }),
  };
}

function filtroConductor(q: string, ciudad: string | null): Prisma.DriverWhereInput {
  const tel = digitos(q);
  const placa = q.replace(/[^a-z0-9]/gi, '');
  return {
    deletedAt: null,
    ...(ciudad && { citySlug: ciudad }),
    ...(q && {
      OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        ...(tel.length >= 3
          ? [{ phone: { contains: tel } }, { documentNumber: { contains: tel } }]
          : []),
        // La placa se guardó con guion o sin él, según quién la escribió.
        ...(placa.length >= 3
          ? [placa, `${placa.slice(0, 3)}-${placa.slice(3)}`, `${placa.slice(0, 3)} ${placa.slice(3)}`].map(
            (p) => ({ vehicles: { some: { plate: { contains: p, mode: 'insensitive' as const } } } }),
          )
          : []),
      ],
    }),
  };
}

/** Cuántos servicios ha pedido cada cliente, sumando los cinco tipos. */
async function _serviciosPorCliente(ids: string[]): Promise<Map<string, number>> {
  const suma = new Map<string, number>();
  if (ids.length === 0) return suma;
  const [viajes, pedidos, mandados, inter, puestos] = await Promise.all([
    prisma.trip.groupBy({ by: ['passengerId'], where: { passengerId: { in: ids } }, _count: { _all: true } }),
    prisma.order.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _count: { _all: true } }),
    prisma.errand.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _count: { _all: true } }),
    prisma.intercityBooking.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _count: { _all: true } }),
    prisma.seatBooking.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _count: { _all: true } }),
  ]);
  const mas = (id: string | null, n: number) => { if (id) suma.set(id, (suma.get(id) ?? 0) + n); };
  for (const r of viajes) mas(r.passengerId, r._count._all);
  for (const g of [pedidos, mandados, inter, puestos]) for (const r of g) mas(r.userId, r._count._all);
  return suma;
}

/** Cuántos servicios ha tomado cada conductor (no solo los liquidados). */
async function _serviciosPorConductor(ids: string[]): Promise<Map<string, number>> {
  const suma = new Map<string, number>();
  if (ids.length === 0) return suma;
  const grupos = await Promise.all([
    prisma.trip.groupBy({ by: ['driverId'], where: { driverId: { in: ids } }, _count: { _all: true } }),
    prisma.order.groupBy({ by: ['driverId'], where: { driverId: { in: ids } }, _count: { _all: true } }),
    prisma.errand.groupBy({ by: ['driverId'], where: { driverId: { in: ids } }, _count: { _all: true } }),
    prisma.intercityBooking.groupBy({ by: ['driverId'], where: { driverId: { in: ids } }, _count: { _all: true } }),
  ]);
  for (const g of grupos) {
    for (const r of g) if (r.driverId) suma.set(r.driverId, (suma.get(r.driverId) ?? 0) + r._count._all);
  }
  return suma;
}

export async function listarRegistrados(opciones: {
  tipo: TipoRegistrado;
  q?: string;
  pagina?: number;
  ciudad?: string | null;
}): Promise<RegistradosDTO> {
  const q = (opciones.q ?? '').trim().slice(0, 80);
  const pagina = Math.max(1, Math.floor(opciones.pagina ?? 1) || 1);
  const ciudad = opciones.ciudad ?? null;
  const semana = new Date(Date.now() - 7 * 86_400_000);
  const vivosC = filtroCliente('');
  const vivosD = filtroConductor('', ciudad);
  const paginado = {
    orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
    skip: (pagina - 1) * REGISTRADOS_POR_PAGINA,
    take: REGISTRADOS_POR_PAGINA,
  };

  const [clientes, conductores, clientesNuevos, conductoresNuevos] = await Promise.all([
    prisma.user.count({ where: vivosC }),
    prisma.driver.count({ where: vivosD }),
    prisma.user.count({ where: { ...vivosC, createdAt: { gte: semana } } }),
    prisma.driver.count({ where: { ...vivosD, createdAt: { gte: semana } } }),
  ]);

  let total: number;
  let filas: RegistradoFila[];
  if (opciones.tipo === 'cliente') {
    const where = filtroCliente(q);
    const rows = await prisma.user.findMany({
      where,
      ...paginado,
      select: { id: true, name: true, phone: true, email: true, createdAt: true, googleSub: true, appleSub: true, citySlug: true },
    });
    total = await prisma.user.count({ where });
    const servicios = await _serviciosPorCliente(rows.map((r) => r.id));
    filas = rows.map((u) => ({
      tipo: 'cliente',
      id: u.id,
      name: u.name,
      phone: u.phone,
      email: u.email,
      createdAt: u.createdAt.toISOString(),
      estado: comoEntra(u),
      vehiculo: null,
      servicios: servicios.get(u.id) ?? 0,
      ciudad: nombreDeCiudadDeUso(u.citySlug),
    }));
  } else {
    const where = filtroConductor(q, ciudad);
    const rows = await prisma.driver.findMany({
      where,
      ...paginado,
      select: {
        id: true, name: true, phone: true, email: true, createdAt: true,
        isVerified: true, complianceStatus: true,
        vehicles: { where: { isActive: true }, take: 1, select: { brand: true, model: true, plate: true } },
      },
    });
    total = await prisma.driver.count({ where });
    const servicios = await _serviciosPorConductor(rows.map((r) => r.id));
    filas = rows.map((d) => ({
      tipo: 'conductor',
      id: d.id,
      name: d.name,
      phone: d.phone,
      email: d.email,
      createdAt: d.createdAt.toISOString(),
      estado: estadoConductor(d),
      vehiculo: d.vehicles[0] ? `${d.vehicles[0].brand} ${d.vehicles[0].model} · ${d.vehicles[0].plate}` : null,
      servicios: servicios.get(d.id) ?? 0,
      ciudad: null,
    }));
  }
  return {
    clientes, conductores, clientesNuevos, conductoresNuevos,
    total, pagina, porPagina: REGISTRADOS_POR_PAGINA, filas,
  };
}

// ── La ficha ────────────────────────────────────────────────────────────────

export interface DatoFicha { etiqueta: string; valor: string }

export interface ServicioFicha {
  servicio: string;
  ref: string;
  fecha: string;
  estado: string;
  detalle: string;
  valor: number | null;
  /** El otro lado: el conductor en la ficha del cliente, y al revés. */
  con: string | null;
}

export interface FichaRegistrado {
  tipo: TipoRegistrado;
  id: string;
  name: string | null;
  phone: string | null;
  fotoUrl: string | null;
  createdAt: string;
  datos: DatoFicha[];
  /** Cuántos de cada servicio. Solo los que tienen alguno. */
  conteos: Array<{ servicio: string; total: number }>;
  servicios: ServicioFicha[];
  vehiculos: Array<{ nombre: string; placa: string; tipo: string; activo: boolean }>;
  documentos: Array<{ nombre: string; estado: string; vence: string | null; url: string }>;
  /** Cuenta del equipo: no se cuenta en las métricas. Solo clientes. */
  esPrueba?: boolean;
}

const MAX_SERVICIOS_FICHA = 25;

/** Un estado de la base en palabras. Uno desconocido se ve tal cual, no se esconde. */
const ESTADO: Record<string, string> = {
  SCHEDULED: 'Programado', SEARCHING: 'Buscando conductor', ACCEPTED: 'Aceptado',
  ARRIVING: 'En camino a recoger', ARRIVED: 'En el punto', IN_PROGRESS: 'En curso',
  COMPLETED: 'Completado', CANCELLED: 'Cancelado', PENDING: 'Por aceptar', CONFIRMED: 'Confirmado',
  PREPARING: 'Preparando', DRIVER_TO_PICKUP: 'Van a recoger', AT_PICKUP: 'Recogiendo',
  IN_INTERCITY_TRANSIT: 'En ruta a otra ciudad', AT_DESTINATION_HUB: 'En la taquilla',
  IN_TRANSIT: 'En camino', DELIVERED: 'Entregado', SHOPPING: 'Comprando', ON_THE_WAY: 'En camino',
  DRIVER_FOUND: 'Con conductor',
};
const legible = (s: string): string => ESTADO[s] ?? s;
const KYC: Record<string, string> = {
  PENDING: 'Pendiente', IN_REVIEW: 'En revisión', VERIFIED: 'Verificada', REJECTED: 'Rechazada',
};
const DOC: Record<string, string> = { PENDING: 'Por revisar', APPROVED: 'Aprobado', REJECTED: 'Rechazado' };
const ANTECEDENTES: Record<string, string> = {
  UNCHECKED: 'Sin consultar', PENDING: 'En consulta', CLEAR: 'Sin novedades', HIT: 'Con hallazgo: revisar',
};
const EN_LINEA: Record<string, string> = { OFFLINE: 'Desconectado', ONLINE: 'En línea', ON_TRIP: 'En servicio' };

const cuando = (d: Date): string =>
  d.toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'medium', timeStyle: 'short', hour12: false });
const persona = (nombre?: string | null, tel?: string | null): string | null =>
  [nombre, tel].filter(Boolean).join(' · ') || null;
const pesos = (n: number): string => `$${Math.round(n).toLocaleString('es-CO')}`;
const nota = (rating: number | null, votos: number): string =>
  rating !== null && votos > 0 ? `${rating.toFixed(1).replace('.', ',')} (${votos})` : 'Sin calificaciones';
const servicioDeViaje = (t: string): string => (/ENVIO/i.test(t) ? 'Envío' : 'Viaje');

function datos(pares: Array<[string, string | null | undefined | false]>): DatoFicha[] {
  return pares.flatMap(([etiqueta, valor]) => (valor ? [{ etiqueta, valor }] : []));
}

function conteos(pares: Array<[string, number]>): FichaRegistrado['conteos'] {
  return pares.flatMap(([servicio, total]) => (total > 0 ? [{ servicio, total }] : []));
}

function recientes(filas: Array<Omit<ServicioFicha, 'fecha'> & { fecha: Date }>): ServicioFicha[] {
  return filas
    .sort((a, b) => b.fecha.getTime() - a.fecha.getTime())
    .slice(0, MAX_SERVICIOS_FICHA)
    .map((f) => ({ ...f, fecha: f.fecha.toISOString() }));
}

export async function fichaDeCliente(id: string): Promise<FichaRegistrado | null> {
  const u = await prisma.user.findFirst({
    where: { id, deletedAt: null },
    include: { addresses: true },
  });
  if (!u) return null;
  const orden = { orderBy: { createdAt: 'desc' as const }, take: MAX_SERVICIOS_FICHA };
  const [viajes, pedidos, mandados, inter, puestos, nViajes, nPedidos, nMandados, nInter, nPuestos] = await Promise.all([
    prisma.trip.findMany({ where: { passengerId: id }, ...orden, include: { driver: { select: { name: true, phone: true } } } }),
    prisma.order.findMany({ where: { userId: id }, ...orden, include: { business: { select: { name: true } } } }),
    prisma.errand.findMany({ where: { userId: id }, ...orden }),
    prisma.intercityBooking.findMany({ where: { userId: id }, ...orden }),
    prisma.seatBooking.findMany({
      where: { userId: id }, orderBy: { bookedAt: 'desc' }, take: MAX_SERVICIOS_FICHA, include: { trip: true },
    }),
    prisma.trip.count({ where: { passengerId: id } }),
    prisma.order.count({ where: { userId: id } }),
    prisma.errand.count({ where: { userId: id } }),
    prisma.intercityBooking.count({ where: { userId: id } }),
    prisma.seatBooking.count({ where: { userId: id } }),
  ]);
  // El pedido guarda al repartidor solo por id.
  const repartidores = await _conductoresPorId(pedidos.map((p) => p.driverId));

  return {
    tipo: 'cliente',
    id: u.id,
    esPrueba: u.isTest,
    name: u.name,
    phone: u.phone,
    fotoUrl: u.avatarUrl,
    createdAt: u.createdAt.toISOString(),
    datos: datos([
      ['Teléfono', u.phone ?? 'No lo ha dado'],
      ['Correo', u.email],
      ['Entra con', comoEntra(u)],
      ['Registro', cuando(u.createdAt)],
      ['Última vez en la app', u.lastSeenAt && cuando(u.lastSeenAt)],
      ['Dónde la usa', nombreDeCiudadDeUso(u.citySlug)],
      ['Identidad', KYC[u.kycStatus] ?? u.kycStatus],
      ['Calificación como pasajero', nota(u.rating, u.ratingCount)],
      ['Contacto de confianza', persona(u.trustedContactName, u.trustedContactPhone)],
      ['Direcciones guardadas', u.addresses.map((a) => a.fullAddress).join(' · ')],
      ['Avisos al teléfono', u.fcmToken ? 'Activos' : 'No le llegan (no los aceptó o no ha abierto la app)'],
    ]),
    conteos: conteos([
      ['Viajes y envíos', nViajes], ['Pedidos', nPedidos], ['Mandados', nMandados],
      ['Intermunicipales', nInter], ['Puestos', nPuestos],
    ]),
    servicios: recientes([
      ...viajes.map((t) => ({
        servicio: servicioDeViaje(t.serviceType), ref: t.requestRef, fecha: t.createdAt, estado: legible(t.status),
        detalle: `${t.originAddress} → ${t.destAddress}`, valor: t.finalFare ?? t.estimatedFare,
        con: persona(t.driver?.name, t.driver?.phone),
      })),
      ...pedidos.map((o) => ({
        servicio: 'Pedido', ref: o.orderRef, fecha: o.createdAt, estado: legible(o.status),
        detalle: `${o.business.name} → ${o.deliveryAddress}`, valor: o.total,
        con: repartidores.get(o.driverId ?? '') ?? null,
      })),
      ...mandados.map((e) => ({
        servicio: 'Mandado', ref: e.requestRef, fecha: e.createdAt, estado: legible(e.status),
        detalle: `${e.description.slice(0, 120)} → ${e.dropoffAddress}`, valor: e.serviceFee + (e.actualCost ?? 0),
        con: persona(e.driverName, e.driverPhone),
      })),
      ...inter.map((b) => ({
        servicio: 'Intermunicipal', ref: b.requestRef, fecha: b.createdAt, estado: legible(b.status),
        detalle: `${b.origin} → ${b.destination}`, valor: b.finalFare ?? b.offeredFare,
        con: persona(b.driverName, b.driverPhone),
      })),
      ...puestos.map((s) => ({
        servicio: 'Puesto', ref: s.ticketCode ?? s.id.slice(-6), fecha: s.bookedAt, estado: legible(s.status),
        detalle: s.trip.routeName ?? `${s.trip.origin} → ${s.trip.destination}`, valor: s.fareTotal,
        con: s.trip.driverName,
      })),
    ]),
    vehiculos: [],
    documentos: [],
  };
}

async function _conductoresPorId(ids: Array<string | null>): Promise<Map<string, string>> {
  const unicos = [...new Set(ids.filter((x): x is string => !!x))];
  if (unicos.length === 0) return new Map();
  const rows = await prisma.driver.findMany({
    where: { id: { in: unicos } }, select: { id: true, name: true, phone: true },
  });
  return new Map(rows.map((d) => [d.id, persona(d.name, d.phone) ?? '']));
}

export async function fichaDeConductor(id: string, ciudad: string | null = null): Promise<FichaRegistrado | null> {
  const d = await prisma.driver.findFirst({
    where: { id, deletedAt: null, ...(ciudad && { citySlug: ciudad }) },
    include: {
      vehicles: { orderBy: { createdAt: 'desc' } },
      documents: { orderBy: { uploadedAt: 'desc' } },
      operator: { select: { tradeName: true, legalName: true } },
    },
  });
  if (!d) return null;
  const orden = { orderBy: { createdAt: 'desc' as const }, take: MAX_SERVICIOS_FICHA };
  const [viajes, pedidos, mandados, inter, nViajes, nPedidos, nMandados, nInter, saldo] = await Promise.all([
    prisma.trip.findMany({ where: { driverId: id }, ...orden, include: { passenger: { select: { name: true, phone: true } } } }),
    prisma.order.findMany({ where: { driverId: id }, ...orden, include: { business: { select: { name: true } }, user: { select: { name: true, phone: true } } } }),
    prisma.errand.findMany({ where: { driverId: id }, ...orden, include: { user: { select: { name: true, phone: true } } } }),
    prisma.intercityBooking.findMany({ where: { driverId: id }, ...orden, include: { user: { select: { name: true, phone: true } } } }),
    prisma.trip.count({ where: { driverId: id } }),
    prisma.order.count({ where: { driverId: id } }),
    prisma.errand.count({ where: { driverId: id } }),
    prisma.intercityBooking.count({ where: { driverId: id } }),
    getDriverBalance(id),
  ]);

  return {
    tipo: 'conductor',
    id: d.id,
    name: d.name,
    phone: d.phone,
    fotoUrl: d.avatarUrl ?? d.selfieUrl,
    createdAt: d.createdAt.toISOString(),
    datos: datos([
      ['Teléfono', d.phone],
      ['Correo', d.email],
      ['Documento', d.documentNumber && `${d.documentType ?? 'CC'} ${d.documentNumber}`],
      ['Licencia', d.licenseNumber],
      ['Registro', cuando(d.createdAt)],
      ['Cuenta', `${estadoConductor(d)}${d.blockedReason ? ` (${d.blockedReason})` : ''}`],
      ['Identidad', KYC[d.kycStatus] ?? d.kycStatus],
      ['Antecedentes', ANTECEDENTES[d.backgroundStatus] ?? d.backgroundStatus],
      ['Ahora', EN_LINEA[d.status] ?? d.status],
      ['Última señal', d.lastSeenAt ? cuando(d.lastSeenAt) : 'Nunca se ha conectado'],
      ['Empresa', d.operator && (d.operator.tradeName ?? d.operator.legalName)],
      ['Calificación', nota(d.rating, d.ratingCount)],
      ['Ha ganado en total', pesos(saldo.totalEarned)],
      ['Debe de comisión', saldo.owed > 0 && pesos(saldo.owed)],
      ['Banco', d.bankName && `${d.bankName}${d.bankAccountNumber ? ` · termina en ${d.bankAccountNumber.slice(-4)}` : ''}`],
      ['Contacto de confianza', persona(d.trustedContactName, d.trustedContactPhone)],
      ['Avisos al teléfono', d.fcmToken ? 'Activos' : 'No le llegan (no los aceptó o no ha abierto la app)'],
    ]),
    conteos: conteos([
      ['Viajes y envíos', nViajes], ['Pedidos', nPedidos], ['Mandados', nMandados], ['Intermunicipales', nInter],
    ]),
    servicios: recientes([
      ...viajes.map((t) => ({
        servicio: servicioDeViaje(t.serviceType), ref: t.requestRef, fecha: t.createdAt, estado: legible(t.status),
        detalle: `${t.originAddress} → ${t.destAddress}`, valor: t.finalFare ?? t.estimatedFare,
        con: persona(t.passenger?.name, t.passenger?.phone),
      })),
      ...pedidos.map((o) => ({
        servicio: 'Pedido', ref: o.orderRef, fecha: o.createdAt, estado: legible(o.status),
        detalle: `${o.business.name} → ${o.deliveryAddress}`, valor: o.total,
        con: persona(o.user?.name, o.user?.phone),
      })),
      ...mandados.map((e) => ({
        servicio: 'Mandado', ref: e.requestRef, fecha: e.createdAt, estado: legible(e.status),
        detalle: `${e.description.slice(0, 120)} → ${e.dropoffAddress}`, valor: e.serviceFee + (e.actualCost ?? 0),
        con: persona(e.user.name, e.user.phone),
      })),
      ...inter.map((b) => ({
        servicio: 'Intermunicipal', ref: b.requestRef, fecha: b.createdAt, estado: legible(b.status),
        detalle: `${b.origin} → ${b.destination}`, valor: b.finalFare ?? b.offeredFare,
        con: persona(b.user.name, b.user.phone),
      })),
    ]),
    vehiculos: d.vehicles.map((v) => ({
      nombre: `${v.brand} ${v.model} ${v.year} · ${v.color}`, placa: v.plate, tipo: v.type, activo: v.isActive,
    })),
    documentos: d.documents.map((x) => ({
      nombre: DOC_LABELS[x.type] ?? x.type,
      estado: `${DOC[x.status] ?? x.status}${x.rejectionReason ? `: ${x.rejectionReason}` : ''}`,
      vence: x.expiresAt,
      url: x.fileUrl,
    })),
  };
}
