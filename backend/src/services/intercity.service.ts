import { registrarOferta } from './ofertas.service';
import { sanitizeStops, stopsFromDb } from '../lib/trip-stops';
import {
  fichaFromDriver, DRIVER_CARD_SELECT, VEHICLE_CARD_SELECT,
} from '../lib/driver-card';
import {
  IntercityCity,
  IntercitySeats,
  IntercityStatus,
  RequestIntercityDTO,
  IntercityBookingDTO,
} from '../types';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { nuevaReferencia } from '../lib/referencia';
import { pilotSkipVerification } from './kyc.service';
import { docKillSwitchEnforced } from './document-expiry.service';
import { maskPhone } from './safe-contact.service';
import {
  recalcularReputacionConductor,
  recalcularReputacionEmpresa,
} from './reputacion.service';
import { getDriverProfile } from './driver-profile.service';
import { sendPushToDriver, sendPushToClient } from './push.service';
import {
  routeRequiresLicensedOperator,
  getIntercityRoute,
  INTERCITY_DUAL_MODEL,
  INTERCITY_SIMULATE,
  INTERCITY_CITY_COORDS,
} from '../config/constants';
import { recordCompletedTrip } from './earnings.service';
import { scheduleSearchRetry, cancelSearchRetry, reintentoPendiente } from './matching.service';
import { coordsOf, getMunicipality } from './municipality.service';
import { tasaComision } from './comision.service';

export class IntercityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IntercityError';
  }
}

// ─── Ephemeral WS subscription state ──────────────────────────────────────────
type BookingCallback = (bookingId: string, booking: IntercityBookingDTO) => void;
const bookingListeners = new Map<string, Set<BookingCallback>>();

// ─── Enum mappings ─────────────────────────────────────────────────────────────

const SEATS_TO_PRISMA: Record<IntercitySeats, 'ONE' | 'TWO' | 'THREE' | 'FLEET'> = {
  one: 'ONE', two: 'TWO', three: 'THREE', fleet: 'FLEET',
};

const SEATS_FROM_PRISMA: Record<string, IntercitySeats> = {
  ONE: 'one', TWO: 'two', THREE: 'three', FLEET: 'fleet',
};

const STATUS_FROM_PRISMA: Record<string, IntercityStatus> = {
  SEARCHING: 'searching', DRIVER_FOUND: 'driver_found', CONFIRMED: 'confirmed',
  DRIVER_TO_PICKUP: 'driver_to_pickup', AT_PICKUP: 'at_pickup',
  IN_PROGRESS: 'in_progress', COMPLETED: 'completed', CANCELLED: 'cancelled',
};

// La columna ya guarda el slug del municipio, así que no hay conversión que
// hacer. Se mantienen los nombres antiguos para no tocar 22 sitios de golpe, y
// el mapa cubre las reservas creadas cuando aún era un enum en MAYÚSCULAS.
const CITY_TO_PRISMA = new Proxy({} as Record<string, string>, {
  get: (_t, slug: string) => slug,
});

const CITY_FROM_PRISMA: Record<string, IntercityCity> = {
  PAMPLONA: 'pamplona', CUCUTA: 'cucuta', BUCARAMANGA: 'bucaramanga',
  CHITAGA: 'chitaga', MALAGA: 'malaga', OCANA: 'ocana', BOGOTA: 'bogota',
};

/**
 * Slug del municipio guardado en la reserva.
 *
 * El mapa de arriba solo cubre los siete valores del enum viejo (MAYÚSCULAS).
 * Desde que los municipios son una tabla, la columna guarda el slug tal cual,
 * así que hay que caer a él: con un `?? 'pamplona'` cualquiera de los treinta y
 * ocho municipios nuevos buscaba conductores en Pamplona.
 */
function _slugCiudad(valor: string): IntercityCity {
  return (CITY_FROM_PRISMA[valor] ?? valor.toLowerCase()) as IntercityCity;
}

// ─── Mock driver pool for simulation (solo con INTERCITY_SIMULATE=true) ──────
const MOCK_INTERCITY_DRIVERS = [
  { name: 'Hernán Castellanos', phone: '+57 311 789 0123', vehicle: 'Toyota Fortuner Gris 2022 • TJK 451' },
  { name: 'Wilson Durán', phone: '+57 317 654 3210', vehicle: 'Chevrolet Captiva Blanca 2021 • MPN 334' },
  { name: 'Ramiro Sepúlveda', phone: '+57 313 456 0987', vehicle: 'Nissan X-Trail Negra 2023 • OPS 876' },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

type DbBooking = {
  id: string; requestRef: string; userId: string;
  origin: string; destination: string; departureTime: Date; seats: string;
  offeredFare: number; counterFare: number | null; status: string;
  driverName: string | null; driverPhone: string | null; driverVehicle: string | null;
  pickupAddress: string | null; dropoffAddress: string | null; notes: string | null;
  stops?: unknown;
  createdAt: Date; confirmedAt: Date | null;
  finalFare?: number | null; completedAt?: Date | null;
  rating?: number | null; ratingComment?: string | null;
  enRouteAt?: Date | null;
  arrivedAt?: Date | null;
};

function _toDTO(b: DbBooking): IntercityBookingDTO {
  return {
    id: b.id,
    requestRef: b.requestRef,
    origin: _slugCiudad(b.origin),
    destination: _slugCiudad(b.destination),
    departureTime: b.departureTime.toISOString(),
    seats: (SEATS_FROM_PRISMA[b.seats] ?? 'one') as IntercitySeats,
    offeredFare: b.offeredFare,
    counterFare: b.counterFare ?? undefined,
    status: (STATUS_FROM_PRISMA[b.status] ?? 'searching') as IntercityStatus,
    driverName: b.driverName ?? undefined,
    // Privacy: masked reference only, communication via in-app chat.
    driverPhone: maskPhone(b.driverPhone),
    contactChannel: 'in_app_chat',
    maskedPhone: maskPhone(b.driverPhone),
    driverVehicle: b.driverVehicle ?? undefined,
    pickupAddress: b.pickupAddress ?? undefined,
    dropoffAddress: b.dropoffAddress ?? undefined,
    notes: b.notes ?? undefined,
    stops: stopsFromDb(b.stops),
    createdAt: b.createdAt.toISOString(),
    confirmedAt: b.confirmedAt?.toISOString(),
    // Importe REAL cobrado al completar, no el ofrecido ni el contraofertado.
    finalFare: b.finalFare ?? undefined,
    completedAt: b.completedAt?.toISOString(),
    rating: b.rating ?? undefined,
    ratingComment: b.ratingComment ?? undefined,
    enRouteAt: b.enRouteAt?.toISOString(),
    arrivedAt: b.arrivedAt?.toISOString(),
  };
}

function _notify(bookingId: string, dto: IntercityBookingDTO): void {
  for (const cb of bookingListeners.get(bookingId) ?? []) cb(bookingId, dto);
}

/**
 * Enriquece el DTO con la posición EN VIVO del conductor asignado (el heartbeat
 * GPS ya escribe lastLat/lastLng cada pocos segundos). Solo aplica con viaje
 * CONFIRMED/IN_PROGRESS — el cliente pinta el carro moviéndose en el mapa de
 * seguimiento (paridad con el viaje urbano).
 */
async function _withDriverPosition(
  dto: IntercityBookingDTO,
  b: { driverId?: string | null; status: string },
): Promise<IntercityBookingDTO> {
  if (!b.driverId || (b.status !== 'CONFIRMED' && b.status !== 'IN_PROGRESS')) return dto;
  const d = await prisma.driver.findUnique({
    where: { id: b.driverId },
    select: {
      lastLat: true,
      lastLng: true,
      ...DRIVER_CARD_SELECT,
      vehicles: {
        where: { isActive: true }, take: 1,
        select: VEHICLE_CARD_SELECT,
      },
    },
  });
  if (d?.lastLat != null && d.lastLng != null) {
    dto.driverLat = d.lastLat;
    dto.driverLng = d.lastLng;
  }
  // Misma ficha que en el viaje urbano (foto, calificación, verificación,
  // placa y color): esta consulta ya estaba aquí, solo traía menos campos.
  // `driverVehicleType` sale de ella y decide el ícono del mapa.
  Object.assign(dto, fichaFromDriver(d, d?.vehicles[0]));
  return dto;
}

function _scheduleDriverResponse(bookingId: string, offeredFare: number): void {
  const delayMs = Math.random() * 6000 + 6000;
  const hasCounter = Math.random() > 0.45;

  setTimeout(() => {
    void (async () => {
      const b = await prisma.intercityBooking.findUnique({ where: { id: bookingId } });
      if (!b || b.status !== 'SEARCHING') return;

      const driver = MOCK_INTERCITY_DRIVERS[Math.floor(Math.random() * MOCK_INTERCITY_DRIVERS.length)]!;

      let updated: DbBooking;
      if (hasCounter) {
        const pct = 0.05 + Math.random() * 0.10;
        const counterFare = Math.round((offeredFare * (1 + pct)) / 1000) * 1000;
        updated = await prisma.intercityBooking.update({
          where: { id: bookingId },
          data: {
            status: 'DRIVER_FOUND',
            driverName: driver.name,
            driverPhone: driver.phone,
            driverVehicle: driver.vehicle,
            counterFare,
          },
        }) as DbBooking;
      } else {
        updated = await prisma.intercityBooking.update({
          where: { id: bookingId },
          data: {
            status: 'CONFIRMED',
            driverName: driver.name,
            driverPhone: driver.phone,
            driverVehicle: driver.vehicle,
            confirmedAt: new Date(),
          },
        }) as DbBooking;
      }
      _notify(bookingId, _toDTO(updated));
    })();
  }, delayMs);
}

// ─── Real driver matching (PostGIS offer cycle) ───────────────────────────────
//
// Cuando se crea una IntercityBooking en SEARCHING se busca conductores
// reales: ONLINE, verificados, con `intercityEnabled` y cerca de la ciudad de
// origen (PostGIS, centroide municipal). La reserva se ofrece a un conductor a
// la vez por WebSocket (`intercity_request`), con timeout y avance al
// siguiente candidato — el mismo patrón que los viajes urbanos
// (matching.service.ts). El mock _scheduleDriverResponse queda solo detrás de
// INTERCITY_SIMULATE para demos.

const INTERCITY_OFFER_TIMEOUT_MS = 30_000;
const INTERCITY_SEARCH_RADIUS_M = 25_000; // cubre el casco urbano del municipio
const INTERCITY_MAX_CANDIDATES = 5;
const INTERCITY_GEO_FRESHNESS_S = 600;    // intermunicipal tolera fixes de 10 min

interface IntercityOfferState {
  bookingId: string;
  candidates: string[];
  candidateIndex: number;
  currentDriverId: string;
  timeout: NodeJS.Timeout;
}

// bookingId → oferta activa (a lo sumo una a la vez por reserva)
const intercityOffers = new Map<string, IntercityOfferState>();
// bookingId → conductores que ya rechazaron (no volver a ofrecerles)
const intercityDeclined = new Map<string, Set<string>>();

// Inyectado por ws.handler.ts al arrancar — este servicio no conoce sockets.
let _sendToDriver: ((driverId: string, msg: Record<string, unknown>) => void) | null = null;

export function registerIntercitySendToDriver(
  fn: (driverId: string, msg: Record<string, unknown>) => void,
): void {
  _sendToDriver = fn;
}

async function _findIntercityDrivers(
  origin: IntercityCity,
  dest: IntercityCity,
  exclude: Set<string>,
  requireLicensed: boolean,
): Promise<string[]> {
  // Centroide desde la TABLA de municipios (la lista fija de siete solo sirve
  // de respaldo): con `INTERCITY_CITY_COORDS[origin]` un municipio nuevo daba
  // `undefined` y la consulta reventaba al leer `c.lng`.
  const c = (await coordsOf(origin)) ?? INTERCITY_CITY_COORDS.pamplona;

  // Ruta troncal (Option B): solo conductores afiliados a una empresa INTERCITY
  // o MIXTA habilitada (ACTIVE + verificada) que tenga AUTORIZADA esa ruta
  // origen→destino en operator_routes. Los códigos de ciudad provienen de un
  // mapa fijo (no de strings de usuario) y van parametrizados igualmente.
  const licensedFilter = requireLicensed
    ? Prisma.sql`
      AND d."operatorId" IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM "operators" o
        WHERE o."id" = d."operatorId"
          AND o."status"::text = 'ACTIVE'
          AND o."isVerified" = true
          AND o."type"::text IN ('INTERCITY', 'MIXED')
      )
      AND EXISTS (
        SELECT 1 FROM "operator_routes" r
        WHERE r."operatorId" = d."operatorId"
          AND lower(r."originCity") = ${CITY_TO_PRISMA[origin]}
          AND lower(r."destCity") = ${CITY_TO_PRISMA[dest]}
          AND r."authorized" = true
      )`
    : Prisma.empty;

  // Piloto: despacha a conductores intercity aún no verificados (default off).
  const verifiedFilter = pilotSkipVerification()
    ? Prisma.empty
    : Prisma.sql`AND d."isVerified" = true`;

  // Kill-switch documental: BLOCKED no recibe intermunicipales (con enforce).
  const complianceFilter = docKillSwitchEnforced()
    ? Prisma.sql`AND d."complianceStatus"::text <> 'BLOCKED'`
    : Prisma.empty;

  // Parámetros internos (constantes + centroide de tabla fija): sin strings de
  // usuario. SQL parametrizado vía tagged template — nunca interpolación.
  const rows = await prisma.$queryRaw<Array<{ driver_id: string; distance_m: number }>>`
    SELECT d."id" AS driver_id,
           ST_Distance(
             d."geo",
             ST_SetSRID(ST_MakePoint(${c.lng}, ${c.lat}), 4326)::geography
           ) AS distance_m
    FROM "drivers" d
    WHERE d."geo" IS NOT NULL
      AND d."status" = 'ONLINE'
      ${verifiedFilter}
      ${complianceFilter}
      AND d."intercityEnabled" = true
      AND d."lastSeenAt" >= now() - ${INTERCITY_GEO_FRESHNESS_S} * INTERVAL '1 second'
      AND ST_DWithin(
            d."geo",
            ST_SetSRID(ST_MakePoint(${c.lng}, ${c.lat}), 4326)::geography,
            ${INTERCITY_SEARCH_RADIUS_M}
          )${licensedFilter}
    ORDER BY distance_m ASC
    LIMIT ${INTERCITY_MAX_CANDIDATES + 5}`;
  return rows
    .map((r) => r.driver_id)
    .filter((id) => !exclude.has(id))
    .slice(0, INTERCITY_MAX_CANDIDATES);
}

/** Arranca (o reinicia) el ciclo de oferta a conductores reales. */
export async function startIntercityMatching(bookingId: string, attempt = 0): Promise<void> {
  const b = await prisma.intercityBooking.findUnique({ where: { id: bookingId } });
  if (!b || b.status !== 'SEARCHING') {
    cancelSearchRetry(`intercity:${bookingId}`);
    return;
  }

  const origin = _slugCiudad(b.origin);
  const dest = _slugCiudad(b.destination);
  // En el modelo dual, las rutas troncales solo se ofrecen a flotas habilitadas.
  const requireLicensed = INTERCITY_DUAL_MODEL && routeRequiresLicensedOperator(origin, dest);
  const declined = intercityDeclined.get(bookingId) ?? new Set<string>();
  const candidates = await _findIntercityDrivers(origin, dest, declined, requireLicensed);
  if (candidates.length === 0) {
    // Sin datos personales en logs: solo ids técnicos.
    console.log(
      `[Intercity] No drivers available for booking ${bookingId} (intento ${attempt + 1})`,
    );
    _retryOrSurrenderIntercity(bookingId, attempt);
    return;
  }
  await _offerIntercityTo(bookingId, candidates, 0, attempt);
}

/**
 * Un intermunicipal se reserva con antelación: insistir tiene todo el sentido,
 * porque el conductor que hace la ruta puede conectarse minutos después. Antes
 * se buscaba una sola vez y la reserva quedaba en SEARCHING para siempre, sin
 * que el pasajero lo supiera.
 */
function _retryOrSurrenderIntercity(bookingId: string, attempt: number): void {
  const sigue = scheduleSearchRetry(`intercity:${bookingId}`, attempt, (n) => {
    void startIntercityMatching(bookingId, n);
  });
  if (!sigue) void _notifyIntercityNoDriver(bookingId);
}

/**
 * ¿Sigue viva en memoria la búsqueda de esta reserva? La usa el barrido de
 * rescate para no reanudar ni cerrar lo que está funcionando.
 */
export function busquedaIntercityEnCurso(bookingId: string): boolean {
  return intercityOffers.has(bookingId) || reintentoPendiente(`intercity:${bookingId}`);
}

/**
 * Cierra la búsqueda de una reserva sin ofrecérsela a nadie más. Exportada para
 * la recuperación del arranque: una reserva colgada desde hace horas se cierra
 * avisando, no se reanuda.
 */
export function rendirBusquedaIntercity(bookingId: string): void {
  cancelSearchRetry(`intercity:${bookingId}`);
  void _notifyIntercityNoDriver(bookingId);
}

async function _notifyIntercityNoDriver(bookingId: string): Promise<void> {
  const b = await prisma.intercityBooking.findUnique({
    where: { id: bookingId },
    select: { userId: true, status: true, driverId: true },
  });
  if (!b || b.status !== 'SEARCHING' || b.driverId != null || !b.userId) return;

  // Una sola vez, pase lo que pase.
  //
  // La reserva se queda en SEARCHING a propósito —el pasajero decide si mira
  // las salidas programadas o insiste—, así que el barrido de rescate la vuelve
  // a encontrar cada cinco minutos. Sin esta marca, cada barrido repetía el
  // mismo push: en producción se vio a dos pasajeros recibiendo «sin conductor»
  // cada 5 minutos durante más de media hora.
  //
  // El `updateMany` con `noDriverNotifiedAt: null` en el WHERE es lo que lo
  // hace atómico: si Render levanta dos instancias, solo una escribe la fila y
  // solo esa avisa.
  const marca = await prisma.intercityBooking.updateMany({
    where: { id: bookingId, noDriverNotifiedAt: null },
    data: { noDriverNotifiedAt: new Date() },
  });
  if (marca.count === 0) return;

  console.log(`[Intercity] Sin conductor para la reserva ${bookingId} tras agotar los reintentos`);
  void sendPushToClient(b.userId, {
    title: 'Sin conductor por ahora',
    body: 'No encontramos conductor para tu viaje intermunicipal. Mira las salidas programadas o inténtalo más tarde.',
    data: { type: 'intercity_no_driver', bookingId },
  });
}

async function _offerIntercityTo(
  bookingId: string,
  candidates: string[],
  index: number,
  attempt = 0,
): Promise<void> {
  if (index >= candidates.length) {
    console.log(`[Intercity] All ${candidates.length} candidates exhausted for booking ${bookingId}`);
    // Los de la ruta no contestaron: puede que otro se conecte en un minuto.
    _retryOrSurrenderIntercity(bookingId, attempt);
    return;
  }
  const driverId = candidates[index]!;

  // La reserva pudo cancelarse mientras tanto.
  const b = await prisma.intercityBooking.findUnique({ where: { id: bookingId } });
  if (!b || b.status !== 'SEARCHING') return;

  const dto = _toDTO(b as DbBooking);
  const route = getIntercityRoute(dto.origin, dto.destination);

  // Identidad del pasajero para que el conductor SEPA a quién lleva (antes la
  // tarjeta del viaje activo solo mostraba tarifa + botones; "no muestra el
  // viaje"). El teléfono va también para que pueda coordinar la recogida.
  const passenger = await prisma.user.findUnique({
    where: { id: b.userId },
    select: { name: true, phone: true },
  });

  const timeout = setTimeout(() => {
    void driverRejectIntercity(driverId, bookingId, true);
  }, INTERCITY_OFFER_TIMEOUT_MS);

  intercityOffers.set(bookingId, {
    bookingId,
    candidates,
    candidateIndex: index,
    currentDriverId: driverId,
    timeout,
  });

  _sendToDriver?.(driverId, {
    type: 'intercity_request',
    booking: dto,
    passengerName: passenger?.name ?? 'Pasajero',
    passengerPhone: passenger?.phone ?? null,
    route: route
      ? { distanceKm: route.distanceKm, durationMinutes: route.durationMinutes }
      : null,
    timeoutSeconds: Math.round(INTERCITY_OFFER_TIMEOUT_MS / 1000),
  });
  registrarOferta('intercity', bookingId, driverId);
  // Push FCM en paralelo al WS: despierta la app si está en background.
  void sendPushToDriver(driverId, {
    title: 'Solicitud intermunicipal',
    body: `${dto.origin} → ${dto.destination} · oferta $${Math.round(dto.offeredFare)}`,
    data: { type: 'intercity_request', bookingId },
  });
  console.log(
    `[Intercity] Offered booking ${bookingId} to driver ${driverId} ` +
      `(candidate ${index + 1}/${candidates.length})`,
  );
}

/**
 * El conductor acepta la reserva. Sin contraoferta queda CONFIRMED; con
 * contraoferta queda DRIVER_FOUND y el cliente decide (confirmar/rechazar),
 * igual que el contrato que ya consume la app cliente.
 */
export async function driverAcceptIntercity(
  driverId: string,
  bookingId: string,
  counterFare?: number,
): Promise<IntercityBookingDTO | null> {
  // El conductor apareció (o el pasajero desistió): deja de insistir.
  cancelSearchRetry(`intercity:${bookingId}`);
  const state = intercityOffers.get(bookingId);
  if (!state || state.currentDriverId !== driverId) return null;
  clearTimeout(state.timeout);
  intercityOffers.delete(bookingId);

  let driverName = 'Conductor ZIPA';
  let driverPhone: string | null = null;
  let driverVehicle: string | null = null;
  try {
    const profile = await getDriverProfile(driverId);
    driverName = profile.fullName;
    driverPhone = profile.phone;
    driverVehicle = profile.vehicleDescription;
  } catch { /* sin perfil completo; se ofrece igual */ }

  // La reserva queda SELLADA con la empresa del conductor (liquidación +
  // trazabilidad legal de troncales). Independientes → null.
  const driverInfo = await prisma.driver.findUnique({
    where: { id: driverId },
    select: { operatorId: true },
  });
  const operatorSeal = driverInfo?.operatorId
    ? { operatorId: driverInfo.operatorId }
    : {};

  const hasCounter =
    typeof counterFare === 'number' && counterFare > 0;

  const updated = await prisma.$transaction(async (tx) => {
    const current = await tx.intercityBooking.findUnique({
      where: { id: bookingId },
      select: { status: true },
    });
    if (!current || current.status !== 'SEARCHING') return null;
    return tx.intercityBooking.update({
      where: { id: bookingId },
      data: hasCounter
        ? {
            status: 'DRIVER_FOUND',
            driverId,
            driverName,
            driverPhone,
            driverVehicle,
            counterFare: Math.round(counterFare),
            ...operatorSeal,
          }
        : {
            status: 'CONFIRMED',
            driverId,
            driverName,
            driverPhone,
            driverVehicle,
            confirmedAt: new Date(),
            ...operatorSeal,
          },
    });
  });
  if (!updated) return null;

  const dto = _toDTO(updated as DbBooking);
  _notify(bookingId, dto);

  // Push FCM en paralelo al WS: el pasajero se entera aunque tenga la app cerrada.
  void sendPushToClient(updated.userId, {
    title: hasCounter ? 'Contraoferta de un conductor' : 'Viaje intermunicipal confirmado',
    body: hasCounter
      ? `${driverName} ofrece llevarte por $${Math.round(counterFare!)}. Entra a confirmar o rechazar.`
      : `${driverName} te llevará. Revisa los detalles en la app.`,
    data: { type: 'intercity_update', bookingId },
  });
  console.log(`[Intercity] Driver ${driverId} accepted booking ${bookingId}`);
  return dto;
}

/**
 * El conductor rechaza (o expira el timeout): avanza al siguiente candidato.
 * `fromTimeout` evita que un timeout viejo pise una oferta ya resuelta.
 */
export async function driverRejectIntercity(
  driverId: string,
  bookingId: string,
  fromTimeout = false,
): Promise<void> {
  const state = intercityOffers.get(bookingId);
  if (!state || state.currentDriverId !== driverId) return;
  if (!fromTimeout) clearTimeout(state.timeout);
  intercityOffers.delete(bookingId);

  const declined = intercityDeclined.get(bookingId) ?? new Set<string>();
  declined.add(driverId);
  intercityDeclined.set(bookingId, declined);

  await _offerIntercityTo(bookingId, state.candidates, state.candidateIndex + 1);
}

/** El conductor asignado inicia el viaje (CONFIRMED → IN_PROGRESS). */
export async function driverStartIntercity(
  driverId: string,
  bookingId: string,
): Promise<IntercityBookingDTO | null> {
  const updated = await prisma.$transaction(async (tx) => {
    const current = await tx.intercityBooking.findUnique({
      where: { id: bookingId },
      select: { status: true, driverId: true },
    });
    // Se puede arrancar desde cualquier punto previo: hay conductores que
    // recogen y arrancan sin tocar los estados intermedios, y eso no debe
    // bloquear el viaje.
    const previos: string[] = ['CONFIRMED', 'DRIVER_TO_PICKUP', 'AT_PICKUP'];
    if (!current || current.driverId !== driverId || !previos.includes(current.status)) return null;
    return tx.intercityBooking.update({
      where: { id: bookingId },
      data: { status: 'IN_PROGRESS' },
    });
  });
  if (!updated) return null;

  const dto = _toDTO(updated as DbBooking);
  _notify(bookingId, dto);
  console.log(`[Intercity] Driver ${driverId} started booking ${bookingId}`);
  return dto;
}

/**
 * Etapas intermedias del intermunicipal: «voy en camino» y «llegué».
 *
 * Sin ellas el pasajero veía "confirmado" durante una hora y de golpe "en
 * viaje" — justo los dos momentos en que más quiere saber algo eran los que no
 * existían. Los otros servicios sí los tenían desde el principio.
 */
export async function driverIntercityStage(
  driverId: string,
  bookingId: string,
  stage: 'en_route' | 'arrived',
): Promise<IntercityBookingDTO | null> {
  const destino = stage === 'en_route' ? 'DRIVER_TO_PICKUP' : 'AT_PICKUP';
  // Solo se avanza; nunca se retrocede (un toque doble no debe devolver el
  // viaje a un estado anterior ni reescribir la hora ya registrada).
  const desde: string[] =
    stage === 'en_route' ? ['CONFIRMED'] : ['CONFIRMED', 'DRIVER_TO_PICKUP'];

  const updated = await prisma.$transaction(async (tx) => {
    const current = await tx.intercityBooking.findUnique({
      where: { id: bookingId },
      select: { status: true, driverId: true },
    });
    if (!current || current.driverId !== driverId || !desde.includes(current.status)) return null;
    return tx.intercityBooking.update({
      where: { id: bookingId },
      data: {
        status: destino,
        ...(stage === 'en_route' ? { enRouteAt: new Date() } : { arrivedAt: new Date() }),
      },
    });
  });
  if (!updated) return null;

  const dto = await _withDriverPosition(_toDTO(updated as DbBooking), updated);
  _notify(bookingId, dto);
  if (updated.userId) {
    void sendPushToClient(updated.userId, {
      title: stage === 'en_route' ? 'Tu conductor va en camino' : 'Tu conductor ya llegó',
      body: stage === 'en_route'
        ? 'Va hacia el punto de recogida. Ve alistando tu equipaje.'
        : 'Está esperándote en el punto de recogida.',
      data: { type: 'intercity_update', bookingId },
    });
  }
  console.log(`[Intercity] Driver ${driverId} → ${destino} en ${bookingId}`);
  return dto;
}

/**
 * El conductor asignado finaliza el viaje: sella finalFare/completedAt, pasa a
 * COMPLETED (habilita historial y calificación del cliente) y liquida la
 * ganancia real del conductor (wallet + dashboard), igual que un viaje urbano.
 */
export async function driverCompleteIntercity(
  driverId: string,
  bookingId: string,
): Promise<IntercityBookingDTO | null> {
  const updated = await prisma.$transaction(async (tx) => {
    const current = await tx.intercityBooking.findUnique({
      where: { id: bookingId },
      select: { status: true, driverId: true, offeredFare: true, counterFare: true, finalFare: true },
    });
    // Se permite completar desde CONFIRMED por si el conductor no marcó el inicio.
    if (!current || current.driverId !== driverId) return null;
    if (current.status !== 'CONFIRMED' && current.status !== 'IN_PROGRESS') return null;
    const finalFare = current.finalFare ?? current.counterFare ?? current.offeredFare;
    return tx.intercityBooking.update({
      where: { id: bookingId },
      data: { status: 'COMPLETED', completedAt: new Date(), finalFare: Math.round(finalFare) },
    });
  });
  if (!updated) return null;

  const grossFare = Math.round(updated.finalFare ?? updated.offeredFare);
  // Comisión de la flota o de la plaza de ORIGEN, resuelta al liquidar. Se usa
  // el origen y no el destino porque es donde se prestó el servicio y donde
  // está el conductor: un viaje Pamplona→Cúcuta lo cobra la plaza de Pamplona.
  const origen = await coordsOf(updated.origin);
  const tasa = await tasaComision({
    operatorId: updated.operatorId,
    driverId: updated.driverId,
    lat: origen?.lat,
    lng: origen?.lng,
  });
  const netEarning = grossFare - Math.round(grossFare * tasa);
  recordCompletedTrip(
    {
      tripId: updated.id,
      origin: updated.pickupAddress ?? updated.origin,
      destination: updated.dropoffAddress ?? updated.destination,
      grossFare,
      netEarning,
      completedAt: new Date().toISOString(),
    },
    driverId,
  );

  const dto = _toDTO(updated as DbBooking);
  _notify(bookingId, dto);
  console.log(`[Intercity] Driver ${driverId} completed booking ${bookingId}`);
  return dto;
}

function _dispatchDriverSearch(bookingId: string, offeredFare: number): void {
  if (INTERCITY_SIMULATE) {
    _scheduleDriverResponse(bookingId, offeredFare);
  } else {
    void startIntercityMatching(bookingId);
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

export async function requestIntercityBooking(
  clientId: string,
  dto: RequestIntercityDTO,
): Promise<IntercityBookingDTO> {
  if (dto.origin === dto.destination) {
    throw new IntercityError('El origen y el destino deben ser diferentes.');
  }

  // El municipio tiene que existir en la tabla: sin esto, un slug mal escrito
  // creaba una reserva que jamás iba a encontrar conductor (el matching busca
  // alrededor de un centroide que no existe) y el cliente se quedaba esperando.
  const [mo, md] = await Promise.all([
    getMunicipality(dto.origin),
    getMunicipality(dto.destination),
  ]);
  if (!mo || !md) {
    throw new IntercityError('El municipio de origen o el de destino no está disponible.');
  }

  // Option B (dual model): las rutas troncales requieren empresa habilitada. En
  // vez de bloquearlas, se despachan EXCLUSIVAMENTE a conductores afiliados a un
  // operador INTERCITY/MIXTO verificado con esa ruta autorizada (ver el filtro en
  // _findIntercityDrivers). Solo si aún no hay ninguna empresa habilitada para el
  // trayecto se informa con claridad, en lugar de buscar en vano.
  if (INTERCITY_DUAL_MODEL && routeRequiresLicensedOperator(dto.origin, dto.destination)) {
    const licensed = await prisma.operatorRoute.count({
      where: {
        // `insensitive`: las rutas declaradas antes de la tabla de municipios
        // se guardaron en MAYÚSCULAS y deben seguir contando.
        originCity: { equals: CITY_TO_PRISMA[dto.origin], mode: 'insensitive' },
        destCity: { equals: CITY_TO_PRISMA[dto.destination], mode: 'insensitive' },
        authorized: true,
        operator: { status: 'ACTIVE', isVerified: true, type: { in: ['INTERCITY', 'MIXED'] } },
      },
    });
    if (licensed === 0) {
      throw new IntercityError(
        'Esta ruta troncal requiere una empresa de transporte habilitada y aún no ' +
          'hay ninguna disponible para este trayecto. Vuelve a intentarlo más tarde.',
      );
    }
  }

  const requestRef = nuevaReferencia('NXI');
  const booking = await prisma.intercityBooking.create({
    data: {
      requestRef,
      userId: clientId,
      origin: CITY_TO_PRISMA[dto.origin],
      destination: CITY_TO_PRISMA[dto.destination],
      departureTime: new Date(dto.departureTime),
      seats: SEATS_TO_PRISMA[dto.seats],
      offeredFare: dto.offeredFare,
      status: 'SEARCHING',
      pickupAddress: dto.pickupAddress ?? null,
      dropoffAddress: dto.dropoffAddress ?? null,
      notes: dto.notes ?? null,
      stops: sanitizeStops(dto.stops),
    },
  });
  _dispatchDriverSearch(booking.id, dto.offeredFare);
  return _toDTO(booking as DbBooking);
}

export async function confirmIntercityBooking(
  clientId: string,
  bookingId: string,
): Promise<IntercityBookingDTO | null> {
  const b = await prisma.intercityBooking.findUnique({ where: { id: bookingId } });
  if (!b || b.userId !== clientId) return null;
  if (b.status !== 'DRIVER_FOUND') return null;

  const updated = await prisma.intercityBooking.update({
    where: { id: bookingId },
    data: { status: 'CONFIRMED', confirmedAt: new Date() },
  });
  const dto = _toDTO(updated as DbBooking);
  _notify(bookingId, dto);
  // El conductor que contraofertó necesita saber que el pasajero confirmó.
  if (updated.driverId) {
    _sendToDriver?.(updated.driverId, { type: 'intercity_update', bookingId, booking: dto });
  }
  return dto;
}

export async function rejectIntercityOffer(clientId: string, bookingId: string): Promise<boolean> {
  const b = await prisma.intercityBooking.findUnique({ where: { id: bookingId } });
  if (!b || b.userId !== clientId) return false;
  if (b.status !== 'DRIVER_FOUND') return false;

  const updated = await prisma.intercityBooking.update({
    where: { id: bookingId },
    data: {
      status: 'SEARCHING',
      driverId: null, driverName: null, driverPhone: null, driverVehicle: null,
      counterFare: null,
    },
  });
  // El conductor cuya contraoferta fue rechazada no vuelve a recibir la reserva,
  // y se le avisa para que no siga esperando la confirmación.
  if (b.driverId) {
    const declined = intercityDeclined.get(bookingId) ?? new Set<string>();
    declined.add(b.driverId);
    intercityDeclined.set(bookingId, declined);
    _sendToDriver?.(b.driverId, { type: 'intercity_cancelled', bookingId });
  }
  const dto = _toDTO(updated as DbBooking);
  _notify(bookingId, dto);
  _dispatchDriverSearch(bookingId, b.offeredFare);
  return true;
}

export async function cancelIntercityBooking(clientId: string, bookingId: string): Promise<boolean> {
  // El conductor apareció (o el pasajero desistió): deja de insistir.
  cancelSearchRetry(`intercity:${bookingId}`);
  const b = await prisma.intercityBooking.findUnique({ where: { id: bookingId } });
  if (!b || b.userId !== clientId) return false;
  if (!['SEARCHING', 'DRIVER_FOUND', 'CONFIRMED'].includes(b.status)) return false;

  const updated = await prisma.intercityBooking.update({ where: { id: bookingId }, data: { status: 'CANCELLED' } });

  // Limpieza del ciclo de oferta: avisar al conductor con la oferta pendiente.
  const state = intercityOffers.get(bookingId);
  if (state) {
    clearTimeout(state.timeout);
    intercityOffers.delete(bookingId);
    _sendToDriver?.(state.currentDriverId, {
      type: 'intercity_cancelled',
      bookingId,
    });
  }
  // Y al conductor YA ASIGNADO (DRIVER_FOUND/CONFIRMED), que no está en el ciclo
  // de ofertas: sin este aviso se quedaba con un viaje fantasma.
  if (b.driverId && b.driverId !== state?.currentDriverId) {
    _sendToDriver?.(b.driverId, { type: 'intercity_cancelled', bookingId });
  }
  intercityDeclined.delete(bookingId);

  _notify(bookingId, _toDTO(updated as DbBooking));
  return true;
}

export async function getActiveIntercityBooking(clientId: string): Promise<IntercityBookingDTO | null> {
  const b = await prisma.intercityBooking.findFirst({
    where: { userId: clientId, status: { in: ['SEARCHING', 'DRIVER_FOUND', 'CONFIRMED', 'IN_PROGRESS'] } },
    orderBy: { createdAt: 'desc' },
  });
  return b ? _withDriverPosition(_toDTO(b as DbBooking), b) : null;
}

export async function getIntercityBookingById(clientId: string, bookingId: string): Promise<IntercityBookingDTO | null> {
  const b = await prisma.intercityBooking.findUnique({ where: { id: bookingId } });
  if (!b || b.userId !== clientId) return null;
  return _withDriverPosition(_toDTO(b as DbBooking), b);
}

/** Viajes terminados (completados o cancelados) del cliente, más reciente primero. */
export async function getIntercityHistory(clientId: string): Promise<IntercityBookingDTO[]> {
  const rows = await prisma.intercityBooking.findMany({
    where: { userId: clientId, status: { in: ['COMPLETED', 'CANCELLED'] } },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return rows.map((b) => _toDTO(b as DbBooking));
}

/**
 * Califica un viaje completado (1-5 estrellas, comentario opcional).
 * Solo el dueño de la reserva puede calificar, una sola vez.
 */
export async function rateIntercityBooking(
  clientId: string,
  bookingId: string,
  rating: number,
  comment?: string,
): Promise<IntercityBookingDTO> {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new IntercityError('La calificación debe ser un entero entre 1 y 5');
  }
  const b = await prisma.intercityBooking.findUnique({ where: { id: bookingId } });
  if (!b || b.userId !== clientId) throw new IntercityError('Reserva no encontrada');
  if (b.status !== 'COMPLETED') throw new IntercityError('Solo puedes calificar viajes completados');
  if (b.rating != null) throw new IntercityError('Este viaje ya fue calificado');

  const updated = await prisma.intercityBooking.update({
    where: { id: bookingId },
    data: { rating, ratingComment: comment?.trim() || null },
  });

  // La estrella se guardaba aquí y NO llegaba a ninguna reputación: ni al
  // conductor —cuya nota salía solo de los viajes urbanos— ni a la empresa
  // bajo la que se prestó el servicio. El pasajero calificaba y el dato moría
  // en su propia fila. Se ESPERAN, como en el viaje urbano: las dos son
  // best-effort por dentro, así que no esperarlas solo abriría la carrera de
  // que la app recargue y lea la nota vieja.
  if (updated.driverId) await recalcularReputacionConductor(updated.driverId);
  if (updated.operatorId) await recalcularReputacionEmpresa(updated.operatorId);

  return _toDTO(updated as DbBooking);
}

export function subscribeIntercityBooking(bookingId: string, cb: BookingCallback): () => void {
  if (!bookingListeners.has(bookingId)) bookingListeners.set(bookingId, new Set());
  bookingListeners.get(bookingId)!.add(cb);
  return () => bookingListeners.get(bookingId)?.delete(cb);
}

export async function getIntercityBookingSnapshot(bookingId: string): Promise<IntercityBookingDTO | null> {
  const b = await prisma.intercityBooking.findUnique({ where: { id: bookingId } });
  return b ? _withDriverPosition(_toDTO(b as DbBooking), b) : null;
}
