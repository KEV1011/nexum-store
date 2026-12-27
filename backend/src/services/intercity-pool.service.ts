import { sanitizeStops, stopsFromDb } from '../lib/trip-stops';
import {
  IntercityCity,
  PooledTripStatus,
  PublishPooledTripDTO,
  BookSeatsDTO,
  PooledTripDTO,
  SeatBookingDTO,
  SeatBookingStatus,
  MapaAsientosDTO,
  PublishUrbanSeatDTO,
  PublishPassengerSeatDTO,
} from '../types';
import {
  getIntercityRoute,
  getMaxFarePerSeat,
  INTERCITY_REMOVE_CAP,
  INTERCITY_DUAL_MODEL,
} from '../config/constants';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import {
  generarCodigoTiquete, normalizarCodigo, motivoParaNoAbordar, codigoLegible,
} from '../lib/tiquete-abordaje';
import {
  esTipoConSillas,
  motivoParaNoReservar,
  plantillaPara,
  saneaConfigSillas,
  sillasLibres,
  type ConfigSillas,
  type TipoConSillas,
} from '../lib/mapa-asientos';
import { amenidadesDeSalida, saneaAmenidades } from '../lib/amenidades';
import {
  saneaPuntosEmbarque,
  puntosGuardados,
  type PuntoEmbarque,
} from '../lib/puntos-embarque';
import { motivoParaNoAplicarCupon, totalDelPasaje } from '../lib/cupon-pasaje';
import {
  admiteDomicilio,
  elegirAbordaje,
  type TipoDeVehiculo,
} from '../lib/recogida-salida';
import { politicasGuardadas, lineasDePolitica } from '../lib/politicas-tiquete';
import { cobroGuardado, lineasDeCobro, resumenDeCobro } from '../lib/cobro-pasaje';
import {
  exigirDocumentoDePasajero, pasajerosGuardados, saneaPasajeros, type PasajeroTiquete,
} from '../lib/pasajeros-tiquete';
import { saneaEstrellas, saneaComentario } from '../lib/reputacion';
import { motivoParaNoCalificar, type EstadoSalida } from '../lib/calificar-salida';
import {
  ahorroDelPasajero,
  motivoParaNoPublicarPuesto,
  precioDelPuesto,
  repartoDeCarrera,
  tarifaDeCarrera,
  topePorPuesto,
} from '../lib/puesto-urbano';
import {
  GRACIA_TOMA_MIN,
  motivoParaNoPublicarComoPasajero,
  motivoParaNoTomar,
  ESTADOS_TOMABLES,
  TIPOS_QUE_PUEDEN_TOMAR,
} from '../lib/puesto-de-pasajero';
import {
  TITULO_PUESTO_PUBLICADO,
  cuerpoDePuestoPublicado,
} from '../lib/aviso-puesto-urbano';
import { precioCategoria, tablaTarifas } from '../lib/tarifa-categoria';
import { medirTrayecto } from './trip-options.service';
import { geocodeAddress } from './geo.service';
import { getMunicipality, plazaDeCoordenadas } from './municipality.service';
import { conCiudad } from '../lib/tarifas-ciudad';
import { recordCompletedTrip } from './earnings.service';
import {
  recalcularReputacionEmpresa,
  recalcularReputacionConductor,
} from './reputacion.service';
import { maskPhone } from './safe-contact.service';
import { marcarEncomiendasDeSalidaEnTransito } from './encomiendas.service';
import { sendPushToClient, sendPushToDriver } from './push.service';
import { recalcularReputacionPasajero } from './client.service';
import { avisoAPasajeroDePuesto, type EventoPuesto } from '../lib/aviso-puesto-pasajero';
import { cuerpoDeNuevaReserva, TITULO_NUEVA_RESERVA } from '../lib/aviso-reserva-puesto';
import { nuevaReferencia } from '../lib/referencia';
import {
  etiquetaDePagoDePuesto,
  metodoDePuesto,
  recogidaDePuesto,
  type RecogidaPuesto,
} from '../lib/reserva-puesto-urbano';

// ─── Ephemeral WS subscription state ──────────────────────────────────────────
type TripCallback = (tripId: string, trip: PooledTripDTO) => void;
const tripListeners = new Map<string, Set<TripCallback>>();

const MAX_SEATS = 7;

export class PooledTripError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PooledTripError';
  }
}

// ─── Enum mappings ─────────────────────────────────────────────────────────────

// La columna guarda el SLUG del municipio (ver model Municipality). Esto era un
// mapa de los siete valores del enum viejo con `?? toUpperCase()` de respaldo,
// que escribía 'PAMPLONA' y 'LOS-PATIOS' en una columna que la migración de
// municipios ya había pasado a minúscula: las salidas publicadas antes de esa
// migración dejaron de aparecer en la búsqueda del pasajero, porque en
// PostgreSQL 'pamplona' <> 'PAMPLONA'. Mismo arreglo que intercity.service.
const CITY_TO_PRISMA = new Proxy({} as Record<string, string>, {
  get: (_t, slug: string) => slug,
});

const CITY_FROM_PRISMA: Record<string, IntercityCity> = {
  PAMPLONA: 'pamplona', CUCUTA: 'cucuta', BUCARAMANGA: 'bucaramanga',
  CHITAGA: 'chitaga', MALAGA: 'malaga', OCANA: 'ocana', BOGOTA: 'bogota',
};

const STATUS_FROM_PRISMA: Record<string, PooledTripStatus> = {
  OPEN: 'open', FULL: 'full', DEPARTED: 'departed', COMPLETED: 'completed', CANCELLED: 'cancelled',
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

type DbPooledTrip = {
  // Los cuatro del conductor son nulos mientras la salida que publicó un
  // pasajero no la haya tomado nadie.
  id: string; tripRef: string;
  driverId: string | null; driverName: string | null; driverPhone: string | null;
  vehicleDescription: string | null;
  createdByUserId?: string | null;
  origin: string; destination: string; departureTime: Date;
  totalSeats: number; farePerSeat: number; maxFarePerSeat: number; allowFleet: boolean;
  status: string; notes: string | null; createdAt: Date;
  stops?: unknown;
  operatorId?: string | null;
  kind?: string | null;
  routeName?: string | null;
  originLabel?: string | null;
  destLabel?: string | null;
  originLat?: number | null;
  originLng?: number | null;
  destLat?: number | null;
  destLng?: number | null;
  soloFareRef?: number | null;
  seatType?: string | null;
  seatRows?: number | null;
  seatConfig?: unknown;
  amenities?: unknown;
  boardingPoints?: unknown;
  doorToDoor?: boolean | null;
  bookings?: DbSeatBooking[];
  seatAssignments?: { seatNumber: number; bookingId: string }[];
};

type DbSeatBooking = {
  id: string; tripId: string; userId: string; passengerName: string; passengerPhone: string;
  seatsBooked: number; pickupAddress: string | null; notes: string | null; status: string; bookedAt: Date;
  rating?: number | null; ratingComment?: string | null;
  boardingPoint?: unknown; fareTotal?: number | null;
  discount?: number | null; promoCode?: string | null;
  passengers?: unknown;
  seats?: { seatNumber: number }[];
  ticketCode?: string | null;
  boardedAt?: Date | null;
  pickupLat?: number | null;
  pickupLng?: number | null;
  paymentMethod?: string | null;
  passengerRating?: number | null;
};

function _toBookingDTO(b: DbSeatBooking): SeatBookingDTO {
  return {
    id: b.id,
    tripId: b.tripId,
    passengerName: b.passengerName,
    // Privacy: the driver sees a masked reference, not the passenger's number.
    passengerPhone: maskPhone(b.passengerPhone) ?? '',
    contactChannel: 'in_app_chat',
    maskedPhone: maskPhone(b.passengerPhone),
    seatsBooked: b.seatsBooked,
    // Ordenadas: en el manifiesto se leen de corrido y «7, 3» obliga a parar.
    seats: (b.seats ?? []).map((x) => x.seatNumber).sort((x, y) => x - y),
    pickupAddress: b.pickupAddress ?? undefined,
    // El punto en el mapa, los dos o ninguno: media coordenada no se navega.
    ...(b.pickupLat != null && b.pickupLng != null && {
      pickupLat: b.pickupLat, pickupLng: b.pickupLng,
    }),
    // Cómo paga, ya redactado: si cada app lo tradujera, una diría «efectivo»
    // donde la otra dice «no indicado».
    ...(b.paymentMethod && { paymentMethod: b.paymentMethod }),
    paymentLabel: etiquetaDePagoDePuesto(b.paymentMethod),
    ...(b.passengerRating != null && { passengerRating: b.passengerRating }),
    notes: b.notes ?? undefined,
    status: (b.status === 'CONFIRMED' ? 'confirmed' : 'cancelled') as SeatBookingStatus,
    bookedAt: b.bookedAt.toISOString(),
    ...(b.rating != null && { rating: b.rating }),
    ...(b.ratingComment && { ratingComment: b.ratingComment }),
    ...(_puntoDe(b.boardingPoint) && { boardingPoint: _puntoDe(b.boardingPoint)! }),
    ...(b.fareTotal != null && { fareTotal: b.fareTotal }),
    ...(b.discount ? { discount: b.discount } : {}),
    ...(b.promoCode && { promoCode: b.promoCode }),
    // Lo que se paga, ya restado. Si lo calculara cada pantalla, una acabaría
    // enseñando el precio sin descuento justo cuando el pasajero va a pagar.
    ...(b.fareTotal != null && {
      amountToPay: Math.max(0, Math.round(b.fareTotal - (b.discount ?? 0))),
    }),
    // La planilla: quién viaja en cada silla. Vacío en las reservas hechas
    // antes de que existiera el campo, y el manifiesto lo dice así en vez de
    // repetir el nombre de la cuenta tantas veces como puestos.
    ...(pasajerosGuardados(b.passengers).length > 0 && {
      passengers: pasajerosGuardados(b.passengers),
    }),
    // El tiquete, ya agrupado para dictarlo. Ausente en las reservas viejas:
    // la app dice entonces que se identifique con su nombre en vez de
    // enseñar un recuadro vacío.
    ...(b.ticketCode && { ticketCode: codigoLegible(b.ticketCode) }),
    ...(b.boardedAt && { boardedAt: b.boardedAt.toISOString() }),
  };
}

/** El punto sellado en la reserva, tolerante con lo que haya guardado. */
function _puntoDe(v: unknown): PuntoEmbarque | null {
  const p = puntosGuardados(Array.isArray(v) ? v : [v]);
  return p[0] ?? null;
}

/**
 * El mapa de sillas de la salida, o `undefined` si no va numerada.
 *
 * Se arma desde la plantilla del tipo de vehículo y se marcan las vendidas.
 * Las libres se CALCULAN de las ocupadas en vez de guardarse: un contador y
 * unas filas acaban discrepando y nadie sabe cuál miente.
 *
 * Si la consulta no trajo `seatAssignments` no se inventa que todo está libre
 * —eso invitaría a comprar una silla ya vendida— y se devuelve `undefined`,
 * que la app entiende como «esta salida no pide silla».
 */
function _mapaDe(t: DbPooledTrip): MapaAsientosDTO | undefined {
  if (!esTipoConSillas(t.seatType) || !t.seatAssignments) return undefined;

  const tipo = t.seatType as TipoConSillas;
  const filas = t.seatRows ?? undefined;
  const config = saneaConfigSillas(t.seatConfig);
  const ocupadas = t.seatAssignments.map((a) => a.seatNumber);
  const tomadas = new Set(ocupadas);
  const plantilla = plantillaPara(tipo, filas, config);

  return {
    tipo,
    etiqueta: plantilla.etiqueta,
    columnas: plantilla.columnas,
    filas: plantilla.filas.map((fila) =>
      fila.map((c) =>
        c.tipo === 'silla'
          ? { tipo: 'silla' as const, numero: c.numero, ocupada: tomadas.has(c.numero) }
          : { tipo: c.tipo },
      ),
    ),
    sillas: plantilla.sillas,
    libres: sillasLibres(tipo, ocupadas, filas, config),
    ocupadas,
  };
}

function _toDTO(t: DbPooledTrip, includeBookings: boolean): PooledTripDTO {
  const route = getIntercityRoute(
    (CITY_FROM_PRISMA[t.origin] ?? t.origin.toLowerCase()) as IntercityCity,
    (CITY_FROM_PRISMA[t.destination] ?? t.destination.toLowerCase()) as IntercityCity,
  );
  const confirmedBookings = (t.bookings ?? []).filter((b) => b.status === 'CONFIRMED');
  const takenSeats = confirmedBookings.reduce((sum, b) => sum + b.seatsBooked, 0);

  const dto: PooledTripDTO = {
    id: t.id,
    tripRef: t.tripRef,
    // Los cuatro del conductor, JUNTOS o ninguno. Sin conductor se omiten en
    // vez de mandarse vacíos: un `driverName: ''` se pinta como un hueco y un
    // `'Conductor'` de respaldo se lee como si ya hubiera uno asignado.
    ...(t.driverId && {
      driverId: t.driverId,
      driverName: t.driverName ?? undefined,
      // Privacy: passengers see a masked reference, not the driver's number.
      driverPhone: maskPhone(t.driverPhone ?? '') ?? '',
      contactChannel: 'in_app_chat' as const,
      maskedPhone: maskPhone(t.driverPhone ?? ''),
      vehicleDescription: t.vehicleDescription ?? undefined,
    }),
    sinConductor: !t.driverId,
    ...(t.createdByUserId && { createdByUserId: t.createdByUserId }),
    origin: (CITY_FROM_PRISMA[t.origin] ?? t.origin.toLowerCase()) as IntercityCity,
    destination: (CITY_FROM_PRISMA[t.destination] ?? t.destination.toLowerCase()) as IntercityCity,
    departureTime: t.departureTime.toISOString(),
    totalSeats: t.totalSeats,
    availableSeats: t.totalSeats - takenSeats,
    farePerSeat: t.farePerSeat,
    maxFarePerSeat: t.maxFarePerSeat,
    allowFleet: t.allowFleet,
    status: (STATUS_FROM_PRISMA[t.status] ?? 'open') as PooledTripStatus,
    notes: t.notes ?? undefined,
    stops: stopsFromDb(t.stops),
    seatMap: _mapaDe(t),
    // El baño sale del PLANO y no de lo que marcaron: dos fuentes acabarían
    // contradiciéndose, y un chip prometiendo baño sobre un plano que no lo
    // dibuja es la queja más cara en una ruta de nueve horas. Sin plano
    // (la salida por cupos del particular) no hay de dónde derivarlo.
    boardingPoints: puntosGuardados(t.boardingPoints),
    // Ya resuelto: la app no tiene que saber que una van recoge en casa y un
    // bus no. Si lo dedujera cada pantalla, una acabaría pidiendo la dirección
    // donde la otra no la pide.
    doorToDoor: admiteDomicilio(t.seatType as TipoDeVehiculo, t.doorToDoor),
    amenities: amenidadesDeSalida(
      t.amenities,
      esTipoConSillas(t.seatType)
        ? Boolean(saneaConfigSillas(t.seatConfig)?.bano)
        : null,
    ),
    distanceKm: route?.distanceKm,
    durationMinutes: route?.durationMinutes,
    createdAt: t.createdAt.toISOString(),
    operatorId: t.operatorId ?? undefined,
    // Va siempre: si la app tuviera que deducir el tipo de que falten las
    // ciudades, un día una salida urbana se colaría en la lista intermunicipal.
    kind: t.kind === 'URBANO' ? 'urbano' : 'intercity',
    ...(t.routeName && { routeName: t.routeName }),
    ...(t.originLabel && { originLabel: t.originLabel }),
    ...(t.destLabel && { destLabel: t.destLabel }),
    // Los cuatro juntos o ninguno: media coordenada no dibuja nada y la app
    // acabaría pintando un extremo en el mar.
    ...(t.originLat != null && t.originLng != null && {
      originLat: t.originLat, originLng: t.originLng,
    }),
    ...(t.destLat != null && t.destLng != null && {
      destLat: t.destLat, destLng: t.destLng,
    }),
    ...(t.soloFareRef != null && {
      soloFareRef: t.soloFareRef,
      // Ya restado aquí y no en cada pantalla: si lo calculara la app, una
      // versión vieja seguiría prometiendo un ahorro que ya no es cierto.
      savingsPerSeat: ahorroDelPasajero(t.soloFareRef, t.farePerSeat),
    }),
  };

  if (includeBookings) {
    dto.bookings = confirmedBookings.map(_toBookingDTO);
  }
  return dto;
}

async function _fetchWithBookings(id: string): Promise<DbPooledTrip | null> {
  return prisma.pooledTrip.findUnique({
    where: { id },
    include: { bookings: { include: { seats: true } }, seatAssignments: true },
  }) as Promise<DbPooledTrip | null>;
}

function _notify(tripId: string, trip: PooledTripDTO): void {
  for (const cb of tripListeners.get(tripId) ?? []) cb(tripId, trip);
}

/**
 * Avisa por push a los PASAJEROS de un viaje por puestos urbano.
 *
 * Solo URBANO a propósito: la salida intermunicipal tiene su propio flujo y
 * cambiarle los avisos sería tocar lo que ya funciona. `excepto` es quien hizo
 * el cambio (el autor que cancela no necesita que le cuenten que canceló).
 * Sin `await` y tragándose el fallo: el cambio de estado ya está escrito.
 */
function _avisarPasajerosDeSalida(
  t: Pick<DbPooledTrip, 'id' | 'kind' | 'driverName' | 'departureTime' | 'bookings'>,
  evento: EventoPuesto,
  excepto?: string,
): void {
  if (t.kind !== 'URBANO') return;
  const aviso = avisoAPasajeroDePuesto(evento, {
    conductor: t.driverName,
    salida: t.departureTime,
  });
  const usuarios = new Set(
    (t.bookings ?? [])
      .filter((b) => b.status === 'CONFIRMED' && b.userId !== excepto)
      .map((b) => b.userId),
  );
  for (const userId of usuarios) {
    void sendPushToClient(userId, {
      ...aviso,
      data: { type: `pooled_urban_${evento}`, tripId: t.id },
    }).catch(() => undefined);
  }
}

// ─── Driver: publish & manage ─────────────────────────────────────────────────

export interface PublishPooledTripOpts {
  /** Empresa que publica la salida — se sella en el registro. */
  operatorId?: string;
  /**
   * true cuando publica una empresa habilitada (verificada): las rutas
   * troncales del modelo dual SÍ están permitidas para ella — ese es
   * exactamente el propósito del modelo.
   */
  licensedOperator?: boolean;
}

export async function publishPooledTrip(
  driverId: string,
  driverName: string,
  driverPhone: string,
  dto: PublishPooledTripDTO,
  opts?: PublishPooledTripOpts,
): Promise<PooledTripDTO> {
  if (dto.origin === dto.destination) throw new PooledTripError('El origen y el destino no pueden ser iguales');
  const route = getIntercityRoute(dto.origin, dto.destination);
  if (!route) throw new PooledTripError(`No hay ruta definida entre ${dto.origin} y ${dto.destination}`);

  // Option B (dual model): trunk routes require a habilitated operator.
  if (INTERCITY_DUAL_MODEL && route.requiresLicensedOperator && !opts?.licensedOperator) {
    throw new PooledTripError(
      'Esta es una ruta troncal que requiere operador de transporte habilitado. ' +
        'Por ahora no está disponible para conductores particulares.',
    );
  }

  // El tope de 7 es del GASTO COMPARTIDO: un particular repartiendo gasolina
  // en su carro. No aplica a una buseta de 19 ni a un bus de 40, que es
  // transporte de pasajeros de una empresa habilitada — y ahí los puestos no
  // los pone el formulario sino el mapa del vehículo, así que no hay número
  // que validar.
  if (
    !esTipoConSillas(dto.seatType) &&
    (!Number.isInteger(dto.totalSeats) || dto.totalSeats < 1 || dto.totalSeats > MAX_SEATS)
  ) {
    throw new PooledTripError(`Los puestos deben estar entre 1 y ${MAX_SEATS}`);
  }
  const departure = new Date(dto.departureTime);
  if (Number.isNaN(departure.getTime()) || departure.getTime() < Date.now()) {
    throw new PooledTripError('La hora de salida debe ser en el futuro');
  }
  if (dto.farePerSeat < 0) throw new PooledTripError('La tarifa por puesto no puede ser negativa');

  // Una buseta o un bus NO son gasto compartido: son transporte público de
  // pasajeros, y eso solo lo puede prestar una empresa habilitada. Dejar que
  // un particular publique una salida de 19 puestos sería ayudarle a operar
  // sin habilitación, que es exactamente lo que el modelo dual existe para
  // impedir.
  if (esTipoConSillas(dto.seatType) && !opts?.licensedOperator) {
    throw new PooledTripError(
      'Las salidas con silla numerada en van, buseta o bus solo las pueden ' +
        'publicar empresas de transporte habilitadas y verificadas.',
    );
  }

  // Cost-share reference value (always computed). Enforcement (Option A) is
  // skipped only when Option C (INTERCITY_REMOVE_CAP) is explicitly enabled.
  //
  // El tope tampoco aplica a una empresa habilitada: su tarifa es comercial y
  // la regula el Ministerio, no el reparto de gasolina entre compañeros de
  // viaje. Aplicárselo dejaría el puesto de Pamplona a Cúcuta en $3.000.
  const maxFare = getMaxFarePerSeat(dto.origin, dto.destination, dto.totalSeats);
  if (!INTERCITY_REMOVE_CAP && !opts?.licensedOperator && dto.farePerSeat > maxFare) {
    throw new PooledTripError(
      `La tarifa por puesto ($${dto.farePerSeat.toLocaleString('es-CO')}) supera el máximo legal de gasto compartido para esta ruta ($${maxFare.toLocaleString('es-CO')}).`,
    );
  }

  // Con vehículo declarado, los puestos los dice el MAPA, no el formulario:
  // si la empresa escribiera 20 en una van de 12, se venderían ocho sillas que
  // no existen y la pelea sería en la terminal.
  const numerada = esTipoConSillas(dto.seatType);
  const configSillas: ConfigSillas | null = numerada
    ? saneaConfigSillas((dto as { seatConfig?: unknown }).seatConfig)
    : null;
  const totalSeats = numerada
    ? plantillaPara(dto.seatType as TipoConSillas, dto.seatRows, configSillas).sillas
    : dto.totalSeats;

  const tripRef = nuevaReferencia('NXP');
  const trip = await prisma.pooledTrip.create({
    data: {
      tripRef,
      driverId,
      driverName,
      driverPhone,
      vehicleDescription: dto.vehicleDescription,
      origin: CITY_TO_PRISMA[dto.origin],
      destination: CITY_TO_PRISMA[dto.destination],
      departureTime: departure,
      totalSeats,
      seatType: numerada ? (dto.seatType as TipoConSillas) : null,
      seatRows: numerada ? (dto.seatRows ?? null) : null,
      seatConfig: configSillas ? (configSillas as unknown as Prisma.InputJsonObject) : Prisma.DbNull,
      // El baño se queda fuera aunque venga marcado: lo pone el plano.
      amenities: saneaAmenidades(dto.amenities),
      // Contra la hora de salida: así un punto a nueve horas se rechaza aquí y
      // no cuando un pasajero esté esperando en esa esquina.
      doorToDoor: dto.doorToDoor ?? null,
      boardingPoints: saneaPuntosEmbarque(
        dto.boardingPoints,
        departure,
      ) as unknown as Prisma.InputJsonValue,
      farePerSeat: dto.farePerSeat,
      maxFarePerSeat: maxFare,
      allowFleet: dto.allowFleet ?? false,
      status: 'OPEN',
      notes: dto.notes ?? null,
      stops: sanitizeStops(dto.stops),
      operatorId: opts?.operatorId ?? null,
    },
    include: { bookings: { include: { seats: true } }, seatAssignments: true },
  });
  return _toDTO(trip as DbPooledTrip, true);
}

// ─── Puesto de taxi urbano ────────────────────────────────────────────────────
//
// El motor es el mismo (publicar, vender puestos, arrancar, cerrar). Lo que
// cambia es de dónde sale el precio máximo y que los extremos son dos puntos
// de la misma ciudad. Las reglas están sueltas en `lib/puesto-urbano.ts`.

export interface CarreraSolaMedida {
  /** Lo que costaría el trayecto en una carrera normal de taxi. */
  tarifaSolo: number;
  distanceKm: number | null;
  durationMinutes: number | null;
  /** Falso ⇒ no se pudo medir y el número sale del piso conocido. */
  medida: boolean;
  origen: { lat: number; lng: number } | null;
  destino: { lat: number; lng: number } | null;
}

/**
 * Cuánto cuesta esa misma carrera llevando a una sola persona.
 *
 * Es el número contra el que se topa el puesto, así que no puede inventarse.
 * Si no se pueden resolver los dos extremos —sin llave de Google, o una
 * dirección que nadie encuentra— se cae a la CARRERA MÍNIMA del decreto, que
 * es el piso real de cualquier carrera y por tanto el tope más estricto. Se
 * dice con `medida: false` para que la app no lo presente como medido.
 */
export async function medirCarreraSola(p: {
  ciudad: string;
  origenTexto: string;
  destinoTexto: string;
  origenLat?: number; origenLng?: number;
  destinoLat?: number; destinoLng?: number;
}): Promise<CarreraSolaMedida> {
  const taxi = conCiudad(p.ciudad, () => tablaTarifas().TAXI);
  const piso: CarreraSolaMedida = {
    tarifaSolo: taxi.minimo,
    distanceKm: null,
    durationMinutes: null,
    medida: false,
    origen: null,
    destino: null,
  };

  const ciudad = await getMunicipality(p.ciudad).catch(() => null);
  const nombreCiudad = ciudad?.name;

  const punto = async (
    lat: number | undefined, lng: number | undefined, texto: string,
  ): Promise<{ lat: number; lng: number } | null> => {
    if (typeof lat === 'number' && typeof lng === 'number') return { lat, lng };
    return geocodeAddress(texto, nombreCiudad).catch(() => null);
  };

  const [origen, destino] = await Promise.all([
    punto(p.origenLat, p.origenLng, p.origenTexto),
    punto(p.destinoLat, p.destinoLng, p.destinoTexto),
  ]);
  if (!origen || !destino) return piso;

  const t = await medirTrayecto(origen.lat, origen.lng, destino.lat, destino.lng)
    .catch(() => null);
  if (!t) return { ...piso, origen, destino };

  // Sin multiplicador por demanda: la tarifa del taxi la fija el decreto y
  // `precioCategoria` ya lo respeta (`admiteSurge: false`).
  const precio = precioCategoria(taxi, t.distanceKm, t.durationMinutes);
  return {
    // El piso manda igual: una ruta cortísima no puede dar un tope por debajo
    // de la carrera mínima, que es lo que el taxista cobraría de todos modos.
    tarifaSolo: Math.max(precio.fare, taxi.minimo),
    distanceKm: t.distanceKm,
    durationMinutes: t.durationMinutes,
    medida: true,
    origen,
    destino,
  };
}

/**
 * Lo que cuesta el puesto en ese trayecto, y con qué se compara.
 *
 * `precioPorPuesto` es EL precio: ya no se propone nada, lo fija la plataforma.
 * Lo demás viaja para poder enseñar el ahorro frente a tomar el taxi solo, que
 * es el argumento del servicio.
 *
 * `sugerido` se conserva y devuelve el precio fijo —no la vieja sugerencia del
 * 1,25×— para que una app ya instalada, que prerrellena ese campo y manda el
 * número de vuelta, muestre la cifra correcta. El servidor ignora el precio
 * que llegue de todos modos, pero una app enseñando $2.500 y cobrando $2.000
 * sería una discrepancia sin motivo.
 */
export async function topeDelPuestoUrbano(p: {
  ciudad: string;
  origenTexto: string;
  destinoTexto: string;
  puestos: number;
}): Promise<CarreraSolaMedida & {
  topePorPuesto: number;
  sugerido: number;
  precioPorPuesto: number;
  tarifaCarrera: number;
}> {
  const carrera = await medirCarreraSola(p);
  const precio = precioDelPuesto(p.puestos);
  return {
    ...carrera,
    topePorPuesto: topePorPuesto(carrera.tarifaSolo, p.puestos),
    sugerido: precio,
    precioPorPuesto: precio,
    tarifaCarrera: tarifaDeCarrera(),
  };
}

/**
 * Publica un viaje urbano por puestos.
 *
 * NO pasa por `publishPooledTrip`: aquélla exige una ruta intermunicipal
 * definida, aplica el tope de gasto compartido de esa ruta y rechaza que el
 * origen sea igual al destino — las tres cosas que aquí no aplican. Lo que sí
 * se conserva es el modelo, así que vender, contar puestos, arrancar y cerrar
 * es exactamente el mismo código.
 */
export async function publicarPuestoUrbano(
  driverId: string,
  driverName: string,
  driverPhone: string,
  dto: PublishUrbanSeatDTO,
  opts?: { operatorId?: string },
): Promise<PooledTripDTO> {
  const ciudad = (dto.city ?? '').trim().toLowerCase();
  const municipio = await getMunicipality(ciudad);
  if (!municipio) throw new PooledTripError('Esa ciudad no está en la lista de municipios');

  const departure = new Date(dto.departureTime);
  if (Number.isNaN(departure.getTime()) || departure.getTime() < Date.now()) {
    throw new PooledTripError('La hora de salida debe ser en el futuro');
  }

  const carrera = await medirCarreraSola({
    ciudad,
    origenTexto: dto.originLabel ?? '',
    destinoTexto: dto.destLabel ?? '',
    ...(dto.originLat != null && { origenLat: dto.originLat }),
    ...(dto.originLng != null && { origenLng: dto.originLng }),
    ...(dto.destLat != null && { destinoLat: dto.destLat }),
    ...(dto.destLng != null && { destinoLng: dto.destLng }),
  });

  const motivo = motivoParaNoPublicarPuesto({
    ciudadOrigen: ciudad,
    ciudadDestino: ciudad,
    origenTexto: dto.originLabel ?? '',
    destinoTexto: dto.destLabel ?? '',
    puestos: dto.totalSeats,
  });
  if (motivo) throw new PooledTripError(motivo);

  // Lo pone la plataforma, igual que en el camino del pasajero: dos taxistas
  // cobrando distinto por el mismo trayecto es lo que este precio fijo viene a
  // quitar.
  const tarifaPorPuesto = precioDelPuesto(dto.totalSeats);
  if (tarifaPorPuesto <= 0) throw new PooledTripError('No pudimos calcular el precio del puesto');

  if (!dto.vehicleDescription?.trim()) {
    throw new PooledTripError('Escribe con qué vehículo vas (marca, color y placa)');
  }

  const origenTexto = dto.originLabel.trim();
  const destinoTexto = dto.destLabel.trim();
  const nombreRuta = dto.routeName?.trim() || `${origenTexto} → ${destinoTexto}`;

  // Prefijo propio: en soporte, «NXU» dice de un vistazo que es un puesto
  // urbano y no una salida intermunicipal.
  const tripRef = nuevaReferencia('NXU');
  const trip = await prisma.pooledTrip.create({
    data: {
      tripRef,
      kind: 'URBANO',
      driverId,
      driverName,
      driverPhone,
      vehicleDescription: dto.vehicleDescription.trim(),
      // Las dos guardan la ciudad: el trayecto es dentro de ella.
      origin: ciudad,
      destination: ciudad,
      routeName: nombreRuta,
      originLabel: origenTexto,
      destLabel: destinoTexto,
      originLat: carrera.origen?.lat ?? null,
      originLng: carrera.origen?.lng ?? null,
      destLat: carrera.destino?.lat ?? null,
      destLng: carrera.destino?.lng ?? null,
      soloFareRef: carrera.tarifaSolo,
      departureTime: departure,
      totalSeats: dto.totalSeats,
      farePerSeat: tarifaPorPuesto,
      // Sellado para auditar: el precio de hoy queda escrito, así que subir la
      // tarifa de plaza mañana no reescribe lo que cobró esta carrera.
      maxFarePerSeat: topePorPuesto(carrera.tarifaSolo, dto.totalSeats),
      allowFleet: false,
      status: 'OPEN',
      notes: dto.notes?.trim() || null,
      operatorId: opts?.operatorId ?? null,
    },
    include: { bookings: { include: { seats: true } }, seatAssignments: true },
  });
  return _toDTO(trip as DbPooledTrip, true);
}

export interface BuscarPuestosUrbanosQuery {
  /** Slug del municipio. Sin él no se busca: un puesto urbano de otra ciudad no le sirve a nadie. */
  ciudad: string;
  /** Solo las que salen dentro de las próximas N horas. */
  horas?: number;
}

/**
 * En qué ciudad está el pasajero, con el MISMO criterio que sella el viaje y
 * el conductor (`plazaDeCoordenadas`). Si aquí se usara otro, la app diría que
 * está en una plaza y el despacho lo contaría en otra.
 */
export async function plazaDelPasajero(
  lat: number, lng: number,
): Promise<{ slug: string; nombre: string } | null> {
  const slug = await plazaDeCoordenadas(lat, lng);
  if (!slug) return null;
  const m = await getMunicipality(slug);
  return { slug, nombre: m?.name ?? slug };
}

/**
 * Los puestos urbanos que puede tomar un pasajero de esa ciudad.
 *
 * Con ventana de horas y no de día: un puesto que sale a las seis de la mañana
 * de mañana no le sirve a quien quiere moverse ahora, y mezclarlo con los de
 * dentro de veinte minutos convierte la lista en ruido.
 */
export async function buscarPuestosUrbanos(
  query: BuscarPuestosUrbanosQuery,
): Promise<PooledTripDTO[]> {
  const ciudad = (query.ciudad ?? '').trim().toLowerCase();
  if (!ciudad) return [];
  const horas = Number.isFinite(query.horas) && (query.horas ?? 0) > 0
    ? Math.min(query.horas!, 48)
    : 12;
  const ahora = new Date();
  const hasta = new Date(ahora.getTime() + horas * 3600_000);

  const trips = await prisma.pooledTrip.findMany({
    where: {
      kind: 'URBANO',
      status: 'OPEN',
      origin: ciudad,
      // La misma gracia que el tablero del conductor: un viaje «para ahora»
      // tiene que seguir visible unos minutos, o el segundo pasajero no
      // alcanza a sumarse al que acaba de publicar el primero.
      departureTime: { gt: new Date(ahora.getTime() - GRACIA_TOMA_MIN * 60_000), lte: hasta },
    },
    include: {
      bookings: { where: { status: 'CONFIRMED' }, include: { seats: true } },
      seatAssignments: true,
    },
    orderBy: { departureTime: 'asc' },
  });

  return trips
    .map((t) => _toDTO(t as DbPooledTrip, false))
    .filter((t) => t.availableSeats > 0);
}

// ── El viaje por puestos que arma el PASAJERO ────────────────────────────────

/**
 * Un pasajero publica un viaje por puestos: «voy de la Terminal a la
 * Universidad a las 6, somos cuatro puestos, $X cada uno».
 *
 * Nace SIN conductor y con la reserva del que publica ya hecha, en la misma
 * transacción. Las dos cosas van juntas a propósito: si la reserva se hiciera
 * después, un fallo de red dejaría un viaje publicado en el que su propio autor
 * no va — y el taxista llegaría a recoger a alguien que no está.
 *
 * El precio se valida con EL MISMO tope que la salida del taxista
 * (`motivoParaNoPublicarPuesto`): la regla protege al que se sube, así que no
 * cambia según quién publique.
 */
export async function publicarPuestoDePasajero(
  userId: string,
  dto: PublishPassengerSeatDTO,
): Promise<PooledTripDTO> {
  const ciudad = (dto.city ?? '').trim().toLowerCase();
  const municipio = await getMunicipality(ciudad);
  if (!municipio) throw new PooledTripError('Esa ciudad no está en la lista de municipios');

  const usuario = await prisma.user.findUnique({ where: { id: userId } });
  if (!usuario) throw new PooledTripError('No encontramos tu cuenta');

  const abiertas = await prisma.pooledTrip.count({
    where: { createdByUserId: userId, status: 'OPEN' },
  });

  const salida = new Date(dto.departureTime);
  const motivoPasajero = motivoParaNoPublicarComoPasajero({
    puestos: dto.totalSeats,
    puestosDelCreador: dto.seatsForMe,
    salida,
    abiertas,
  });
  if (motivoPasajero) throw new PooledTripError(motivoPasajero);

  const carrera = await medirCarreraSola({
    ciudad,
    origenTexto: dto.originLabel ?? '',
    destinoTexto: dto.destLabel ?? '',
    ...(dto.originLat != null && { origenLat: dto.originLat }),
    ...(dto.originLng != null && { origenLng: dto.originLng }),
    ...(dto.destLat != null && { destinoLat: dto.destLat }),
    ...(dto.destLng != null && { destinoLng: dto.destLng }),
  });

  const motivo = motivoParaNoPublicarPuesto({
    ciudadOrigen: ciudad,
    ciudadDestino: ciudad,
    origenTexto: dto.originLabel ?? '',
    destinoTexto: dto.destLabel ?? '',
    puestos: dto.totalSeats,
  });
  if (motivo) throw new PooledTripError(motivo);

  const origenTexto = dto.originLabel.trim();
  const destinoTexto = dto.destLabel.trim();
  const pagoAutor = metodoDePuesto(dto.paymentMethod);
  if ('motivo' in pagoAutor) throw new PooledTripError(pagoAutor.motivo);
  const metodoAutor = pagoAutor.metodo;
  // El precio NO viene del DTO: lo pone la plataforma. Si llegara uno desde la
  // app se descarta, igual que el servidor descarta el precio que manda el
  // cliente al pedir una carrera normal.
  const tarifa = precioDelPuesto(dto.totalSeats);
  if (tarifa <= 0) throw new PooledTripError('No pudimos calcular el precio del puesto');

  // Prefijo propio para distinguirlo en soporte de un NXU (puesto del taxista).
  const tripRef = nuevaReferencia('NXP');

  return prisma.$transaction(async (tx) => {
    const trip = await tx.pooledTrip.create({
      data: {
        tripRef,
        kind: 'URBANO',
        createdByUserId: userId,
        origin: ciudad,
        destination: ciudad,
        routeName: dto.routeName?.trim() || `${origenTexto} → ${destinoTexto}`,
        originLabel: origenTexto,
        destLabel: destinoTexto,
        originLat: carrera.origen?.lat ?? null,
        originLng: carrera.origen?.lng ?? null,
        destLat: carrera.destino?.lat ?? null,
        destLng: carrera.destino?.lng ?? null,
        soloFareRef: carrera.tarifaSolo,
        departureTime: salida,
        totalSeats: dto.totalSeats,
        farePerSeat: tarifa,
        maxFarePerSeat: topePorPuesto(carrera.tarifaSolo, dto.totalSeats),
        allowFleet: false,
        status: 'OPEN',
        notes: dto.notes?.trim() || null,
      },
    });

    await tx.seatBooking.create({
      data: {
        tripId: trip.id,
        userId,
        passengerName: usuario.name ?? 'Pasajero',
        passengerPhone: usuario.phone ?? '',
        seatsBooked: dto.seatsForMe,
        // Quien publica sube en el ORIGEN: es su recogida, y sin ella el
        // taxista vería a todos los que se sumaron menos al que armó el viaje.
        pickupAddress: origenTexto,
        ...(carrera.origen && {
          pickupLat: carrera.origen.lat,
          pickupLng: carrera.origen.lng,
        }),
        ...(metodoAutor && { paymentMethod: metodoAutor }),
        // Sellado igual que cualquier reserva: si el autor sube la tarifa
        // mañana, lo que él aceptó fue esto.
        fareTotal: tarifa * dto.seatsForMe,
        status: 'CONFIRMED',
        ticketCode: await _codigoDeTiqueteLibre(tx),
      },
    });

    const completo = await tx.pooledTrip.findUnique({
      where: { id: trip.id },
      include: {
        bookings: { where: { status: 'CONFIRMED' }, include: { seats: true } },
        seatAssignments: true,
      },
    });
    const publicado = _toDTO(completo as DbPooledTrip, true);
    // El aviso va DESPUÉS de que la transacción cuaje, fuera de ella y sin
    // `await`: avisar de un viaje que luego no se guarda mandaría a un taxista
    // a un trabajo inexistente, y un fallo de Firebase no puede tumbar una
    // publicación que ya está en la base.
    void _avisarTaxistasDeLaPlaza(ciudad, trip.id, {
      origen: origenTexto,
      destino: destinoTexto,
      precioPorPuesto: tarifa,
      puestos: publicado.totalSeats,
      minutosHastaSalida: Math.round((salida.getTime() - Date.now()) / 60_000),
    });
    return publicado;
  });
}

/**
 * Avisa a los taxistas de esa plaza de que hay un viaje por puestos publicado.
 *
 * ESTE ERA EL BUG. Antes no se avisaba a nadie: el viaje aparecía en el tablero
 * y punto, así que funcionaba solo si al taxista se le ocurría abrir «Viajes
 * compartidos». Ver `lib/aviso-puesto-urbano.ts` para por qué se avisa a varios
 * en vez de ofrecer de a uno.
 *
 * A quién: los MISMOS que podrían tomarlo (`TIPOS_QUE_PUEDEN_TOMAR`), en su
 * plaza y con token de push. Si el filtro fuera distinto del de la toma, se
 * avisaría a gente que al tocar «Tomar» recibiría un rechazo — que es peor que
 * no avisar.
 *
 * Best-effort de principio a fin: el viaje ya está publicado y visible en el
 * tablero, así que un fallo aquí quita inmediatez, no el servicio.
 */
async function _avisarTaxistasDeLaPlaza(
  ciudad: string,
  tripId: string,
  aviso: Parameters<typeof cuerpoDePuestoPublicado>[0],
): Promise<void> {
  try {
    const taxistas = await prisma.driver.findMany({
      where: {
        citySlug: ciudad,
        isVerified: true,
        fcmToken: { not: null },
        // El kill-switch documental vale aquí igual que en el despacho: a
        // quien tiene los papeles vencidos no se le ofrece trabajo.
        complianceStatus: { not: 'BLOCKED' },
        acceptsTrips: true,
        vehicles: {
          some: { isActive: true, type: { in: [...TIPOS_QUE_PUEDEN_TOMAR] } },
        },
      },
      select: { id: true },
      // Tope de cordura: con una plaza grande esto no puede convertirse en
      // cientos de envíos por cada publicación. Los más recientes primero, que
      // son los que están trabajando ahora.
      orderBy: { lastSeenAt: 'desc' },
      take: 40,
    });
    const cuerpo = cuerpoDePuestoPublicado(aviso);
    for (const t of taxistas) {
      void sendPushToDriver(t.id, {
        title: TITULO_PUESTO_PUBLICADO,
        body: cuerpo,
        data: { type: 'pooled_urban_new', tripId },
      });
    }
  } catch {
    /* el viaje ya está publicado: sin aviso se pierde inmediatez, no el viaje */
  }
}

/**
 * El tablero del conductor: viajes por puestos que publicaron pasajeros y que
 * todavía no tiene nadie.
 *
 * Filtrado por la plaza del conductor con el MISMO criterio que todo lo demás.
 * Un viaje sin plaza resuelta NO se excluye —la lección del tablero de
 * reservas: un dato que falta no puede quitarle trabajo a nadie—, pero aquí no
 * puede pasar, porque publicar exige un municipio de la lista.
 */
export async function listarPuestosSinConductor(
  ciudad: string,
  horas = 24,
): Promise<PooledTripDTO[]> {
  const slug = (ciudad ?? '').trim().toLowerCase();
  if (!slug) return [];
  const ahora = new Date();
  const hasta = new Date(ahora.getTime() + Math.min(Math.max(horas, 1), 168) * 3600_000);
  // La MISMA gracia que al tomar. Antes era `gt: ahora`, y con eso un viaje
  // pedido «para ahora» desaparecía del tablero al minuto siguiente: el
  // taxista veía el aviso y al abrir la app no había nada. Si las dos
  // condiciones no fueran la misma, el tablero mostraría viajes que al tocar
  // «Tomar» se rechazan, o los escondería cuando todavía se pueden hacer.
  const desde = new Date(ahora.getTime() - GRACIA_TOMA_MIN * 60_000);

  const trips = await prisma.pooledTrip.findMany({
    where: {
      kind: 'URBANO',
      // Lleno y sin taxista también: ver `ESTADOS_TOMABLES`.
      status: { in: [...ESTADOS_TOMABLES] },
      driverId: null,
      origin: slug,
      departureTime: { gt: desde, lte: hasta },
    },
    include: {
      bookings: { where: { status: 'CONFIRMED' }, include: { seats: true } },
      seatAssignments: true,
    },
    orderBy: { departureTime: 'asc' },
  });
  return trips.map((t) => _toDTO(t as DbPooledTrip, true));
}

/**
 * Un conductor toma un viaje que publicó un pasajero.
 *
 * La toma es ATÓMICA (`driverId: null` en el `where` del `updateMany`): dos
 * taxistas tocando «Tomar» a la vez y el pasajero acabaría con dos carros en la
 * puerta, cada uno creyendo que el viaje es suyo. Comprobarlo antes con un
 * `findUnique` no sirve: entre la lectura y la escritura cabe el otro.
 */
export async function tomarPuestoDePasajero(
  driverId: string,
  tripId: string,
): Promise<PooledTripDTO> {
  const conductor = await prisma.driver.findUnique({
    where: { id: driverId },
    include: { vehicles: { where: { isActive: true }, take: 1 } },
  });
  if (!conductor) throw new PooledTripError('No encontramos tu cuenta de conductor');

  const trip = await prisma.pooledTrip.findUnique({ where: { id: tripId } });
  if (!trip || trip.kind !== 'URBANO') throw new PooledTripError('El viaje no existe');

  const motivo = motivoParaNoTomar({
    driverIdActual: trip.driverId,
    estado: trip.status,
    salida: trip.departureTime,
    tipoVehiculo: conductor.vehicles[0]?.type ?? null,
  });
  if (motivo) throw new PooledTripError(motivo);

  const v = conductor.vehicles[0]!;
  const tomada = await prisma.pooledTrip.updateMany({
    where: { id: tripId, driverId: null, status: { in: [...ESTADOS_TOMABLES] } },
    data: {
      driverId,
      driverName: conductor.name,
      driverPhone: conductor.phone,
      vehicleDescription: `${v.brand} ${v.model} ${v.color} · ${v.plate}`,
      // La empresa del conductor queda sellada igual que en cualquier servicio:
      // si mañana se desafilia, este viaje siguió siendo de esa flota.
      operatorId: conductor.operatorId ?? null,
    },
  });
  if (tomada.count === 0) throw new PooledTripError('Otro conductor ya tomó este viaje.');

  const completo = await prisma.pooledTrip.findUnique({
    where: { id: tripId },
    include: {
      bookings: { where: { status: 'CONFIRMED' }, include: { seats: true } },
      seatAssignments: true,
    },
  });
  const dto = _toDTO(completo as DbPooledTrip, true);
  // Quien está mirando el viaje lo ve cambiar, y quien no, se entera por push:
  // antes el pasajero no sabía que un taxista lo había tomado.
  _notify(tripId, dto);
  _avisarPasajerosDeSalida(completo as DbPooledTrip, 'tomado');
  return dto;
}

/**
 * Liquida un viaje urbano por puestos al cerrarlo.
 *
 * POR QUÉ SOLO EL URBANO. La salida intermunicipal de un particular es gasto
 * compartido: no hay servicio que comisionar. El puesto urbano sí es una
 * carrera de taxi vendida por sillas, y sin esto quedaría siendo el único
 * servicio de la plataforma que mueve plata y no deja rastro.
 *
 * El pasajero le paga al conductor en la puerta, así que la comisión queda como
 * DEUDA suya y se ve en su billetera — la misma maquinaria que cualquier
 * carrera en efectivo (ver `lib/saldo-conductor.ts`).
 */
async function _liquidarPuestoUrbano(t: DbPooledTrip): Promise<void> {
  // Sin conductor no hay a quién liquidarle. No debería llegar aquí —cerrar la
  // salida la cierra el conductor que la tomó— pero la comprobación es la que
  // impide que un cambio futuro pague una carrera a nadie.
  if (!t.driverId) return;
  const confirmadas = (t.bookings ?? []).filter((b) => b.status === 'CONFIRMED');
  // Lo que de verdad se cobró: el importe sellado en cada reserva, que ya trae
  // el descuento del cupón. Sin él (reservas viejas) se cae a la tarifa por el
  // número de puestos, que es lo que se le cobró a esa persona.
  const bruto = confirmadas.reduce((suma, b) => {
    const sellado = b.fareTotal != null
      ? Math.max(0, b.fareTotal - (b.discount ?? 0))
      : t.farePerSeat * b.seatsBooked;
    return suma + sellado;
  }, 0);
  if (bruto <= 0) return; // salió vacío: no hay nada que comisionar

  // El reparto de ESTE servicio no pasa por la precedencia flota → ciudad →
  // global: aquí el precio también lo fija la plataforma ($8.000 la carrera),
  // así que una flota con otra tasa rompería el $6.000 / $2.000 que se le
  // prometió al conductor. Donde el precio es nuestro, la comisión también.
  // El motivo largo está en `COMISION_PUESTO_URBANO`.
  const { neto } = repartoDeCarrera(bruto);

  recordCompletedTrip(
    {
      tripId: t.id,
      origin: t.originLabel ?? t.origin,
      destination: t.destLabel ?? t.destination,
      grossFare: Math.round(bruto),
      netEarning: neto,
      completedAt: new Date().toISOString(),
    },
    t.driverId,
    // El puesto se paga en la mano: la comisión queda a deber. Declararlo
    // explícitamente y no dejarlo al valor por defecto deja la intención
    // escrita donde se lee.
    'efectivo',
  );
}

export async function getDriverPooledTrips(driverId: string): Promise<PooledTripDTO[]> {
  const trips = await prisma.pooledTrip.findMany({
    where: { driverId },
    include: { bookings: { include: { seats: true } }, seatAssignments: true },
    orderBy: { createdAt: 'desc' },
  });
  return trips.map((t) => _toDTO(t as DbPooledTrip, true));
}

// ─── Empresa: salidas programadas ─────────────────────────────────────────────

export async function getOperatorPooledTrips(operatorId: string): Promise<PooledTripDTO[]> {
  const trips = await prisma.pooledTrip.findMany({
    // El panel de salidas del portal es el de las intermunicipales. Un puesto
    // urbano lo publica el taxista desde su app, y mezclarlo en esa tabla
    // —con columnas de ciudad origen y destino iguales— se leería como un error.
    where: { operatorId, kind: 'INTERCITY' },
    include: { bookings: { include: { seats: true } }, seatAssignments: true },
    orderBy: { departureTime: 'desc' },
  });
  return trips.map((t) => _toDTO(t as DbPooledTrip, true));
}

/**
 * Numera las sillas de una salida YA PUBLICADA (o corrige el vehículo de una
 * numerada que aún nadie compró).
 *
 * POR QUÉ HACE FALTA. Las salidas publicadas antes de la numeración —y las que
 * se publiquen sin declarar vehículo— se venden por cupos para siempre: la
 * empresa tendría que cancelarlas y volver a crearlas una a una, y cancelar una
 * salida es un aviso a los pasajeros que ya compraron.
 *
 * POR QUÉ SOLO SIN RESERVAS. Con alguien ya comprado no hay forma honesta de
 * numerar: esa persona pagó un cupo, no una silla, y nadie le preguntó cuál
 * quería. Asignarle la primera libre sería inventarle un sitio —quizá el fondo
 * cuando pidió ventana— y además dejaría su silla marcada como vendida sin que
 * ella lo sepa. Se rechaza diciendo el motivo, que es lo único que la empresa
 * puede accionar (cancelar y republicar, o vender el resto por cupos).
 */
export async function numerarPooledTrip(
  operatorId: string,
  tripId: string,
  seatType: string | undefined,
  seatRows: number | undefined,
  opts?: { licensedOperator?: boolean },
): Promise<PooledTripDTO> {
  if (!esTipoConSillas(seatType)) {
    throw new PooledTripError('Elige el vehículo: van, buseta o bus.');
  }
  // Misma regla que al publicar: silla numerada = transporte de pasajeros, y
  // eso solo lo presta una empresa habilitada. Sin esto, numerar sería la
  // puerta de atrás para saltarse la guarda de `publishPooledTrip`.
  if (!opts?.licensedOperator) {
    throw new PooledTripError(
      'Las salidas con silla numerada solo las pueden ofrecer empresas de ' +
        'transporte habilitadas y verificadas.',
    );
  }

  const t = await _fetchWithBookings(tripId);
  if (!t || t.operatorId !== operatorId) {
    throw new PooledTripError('Salida no encontrada.');
  }
  if (t.status !== 'OPEN') {
    throw new PooledTripError('Solo se puede numerar una salida abierta.');
  }
  const vendidas = (t.bookings ?? []).filter((b) => b.status === 'CONFIRMED').length;
  if (vendidas > 0) {
    throw new PooledTripError(
      'Esta salida ya tiene pasajeros que compraron por cupo, así que no se ' +
        'les puede asignar una silla que no eligieron. Publica una salida ' +
        'nueva con el vehículo declarado.',
    );
  }

  const plantilla = plantillaPara(seatType as TipoConSillas, seatRows);
  const updated = await prisma.pooledTrip.update({
    where: { id: tripId },
    // Los puestos los dice el mapa, igual que al publicar: dejar el número
    // viejo vendería sillas que el vehículo no tiene.
    data: {
      seatType: seatType as TipoConSillas,
      seatRows: seatRows ?? null,
      totalSeats: plantilla.sillas,
    },
    include: { bookings: { include: { seats: true } }, seatAssignments: true },
  });
  const dto = _toDTO(updated as DbPooledTrip, true);
  _notify(tripId, dto);
  return dto;
}

/** Cancela una salida publicada por la empresa (solo las suyas). */
export async function cancelPooledTripByOperator(
  operatorId: string,
  tripId: string,
): Promise<PooledTripDTO | null> {
  const t = await _fetchWithBookings(tripId);
  if (!t || t.operatorId !== operatorId) return null;
  if (t.status === 'COMPLETED' || t.status === 'CANCELLED') return null;

  const updated = await prisma.pooledTrip.update({
    where: { id: tripId }, data: { status: 'CANCELLED' }, include: { bookings: { include: { seats: true } }, seatAssignments: true },
  });
  const dto = _toDTO(updated as DbPooledTrip, true);
  _notify(tripId, dto);
  return dto;
}

export async function departPooledTrip(driverId: string, tripId: string): Promise<PooledTripDTO | null> {
  const t = await _fetchWithBookings(tripId);
  if (!t || t.driverId !== driverId) return null;
  if (t.status !== 'OPEN' && t.status !== 'FULL') return null;

  const updated = await prisma.pooledTrip.update({
    where: { id: tripId }, data: { status: 'DEPARTED' }, include: { bookings: { include: { seats: true } }, seatAssignments: true },
  });

  // El bus arranca con las encomiendas en la bodega: sus pedidos pasan a
  // «en tránsito intermunicipal». Se ESPERA a propósito —es una transición de
  // estado, no un aviso—: si se dejara al aire y fallara, el cliente vería su
  // caja «preparando» con el bus ya en carretera.
  await marcarEncomiendasDeSalidaEnTransito(tripId).catch((e) => {
    // Pero tampoco puede impedir que el bus salga: el conductor está esperando
    // y el viaje de los pasajeros no depende de esto.
    console.error('[Pool] No se pudieron poner en tránsito las encomiendas:', e);
  });

  const dto = _toDTO(updated as DbPooledTrip, true);
  _notify(tripId, dto);
  _avisarPasajerosDeSalida(updated as DbPooledTrip, 'iniciado');
  return dto;
}

export async function completePooledTrip(driverId: string, tripId: string): Promise<PooledTripDTO | null> {
  const t = await _fetchWithBookings(tripId);
  if (!t || t.driverId !== driverId) return null;
  if (t.status !== 'DEPARTED') return null;

  const updated = await prisma.pooledTrip.update({
    where: { id: tripId }, data: { status: 'COMPLETED' }, include: { bookings: { include: { seats: true } }, seatAssignments: true },
  });

  // Se ESPERA: es dinero, no un aviso. Y se protege, porque cerrar el viaje
  // tiene que quedar cerrado aunque la liquidación falle — al conductor ya se
  // le bajaron los pasajeros.
  if (updated.kind === 'URBANO') {
    await _liquidarPuestoUrbano(updated as DbPooledTrip).catch((e) => {
      console.error('[Pool] No se pudo liquidar el puesto urbano:', e);
    });
  }

  const dto = _toDTO(updated as DbPooledTrip, true);
  _notify(tripId, dto);
  _avisarPasajerosDeSalida(updated as DbPooledTrip, 'terminado');
  return dto;
}

export async function cancelPooledTrip(driverId: string, tripId: string): Promise<PooledTripDTO | null> {
  const t = await _fetchWithBookings(tripId);
  if (!t || t.driverId !== driverId) return null;
  if (t.status === 'COMPLETED' || t.status === 'CANCELLED') return null;

  const updated = await prisma.pooledTrip.update({
    where: { id: tripId }, data: { status: 'CANCELLED' }, include: { bookings: { include: { seats: true } }, seatAssignments: true },
  });
  const dto = _toDTO(updated as DbPooledTrip, true);
  _notify(tripId, dto);
  _avisarPasajerosDeSalida(updated as DbPooledTrip, 'cancelado');
  return dto;
}

// ─── Client: search & book ────────────────────────────────────────────────────

export interface SearchPooledTripsQuery {
  origin?: IntercityCity;
  destination?: IntercityCity;
  date?: string;
}

/**
 * Le pone a cada salida los datos de la empresa que la publicó: nombre, nota y
 * condiciones del tiquete.
 *
 * En UNA consulta para todas. Es lo que mira el pasajero antes de comprar —con
 * quién viaja y qué pasa con su maleta— y hacer una consulta por salida
 * volvería lenta justo la pantalla de la búsqueda.
 *
 * Las salidas de conductor particular pasan de largo: no hay empresa detrás, y
 * ese hueco es información (es exactamente la diferencia que el pasajero está
 * evaluando).
 */
async function _conDatosDeEmpresa(dtos: PooledTripDTO[]): Promise<PooledTripDTO[]> {
  const ids = [...new Set(dtos.map((d) => d.operatorId).filter((x): x is string => !!x))];
  if (ids.length === 0) return dtos;

  const ops = await prisma.operator.findMany({
    where: { id: { in: ids } },
    select: {
      id: true, legalName: true, tradeName: true,
      rating: true, ratingCount: true, policies: true, paymentInfo: true,
    },
  });
  const porId = new Map(ops.map((o) => [o.id, o]));

  for (const d of dtos) {
    const o = d.operatorId ? porId.get(d.operatorId) : undefined;
    if (!o) continue;
    d.operatorName = o.tradeName ?? o.legalName;
    // Sin calificaciones NO se manda un número: la app dice «Nuevo». Un cero
    // se leería como «pésimo» y un 5,0 de fábrica como «impecable», y las dos
    // lecturas serían falsas.
    if (o.rating != null) d.operatorRating = o.rating;
    if (o.ratingCount > 0) d.operatorRatingCount = o.ratingCount;
    const lineas = lineasDePolitica(politicasGuardadas(o.policies));
    if (lineas.length > 0) d.operatorPolicies = lineas;
    // Cómo se paga. Va SIEMPRE, incluso sin declarar, porque la línea que
    // manda entonces —«acuérdalo con la empresa»— es justo la que hoy falta:
    // la reserva termina sin decir una palabra sobre el dinero.
    const cobro = cobroGuardado(o.paymentInfo);
    d.operatorPayment = lineasDeCobro(cobro);
    const resumen = resumenDeCobro(cobro);
    if (resumen) d.operatorPaymentSummary = resumen;
  }
  return dtos;
}

export async function searchPooledTrips(query: SearchPooledTripsQuery): Promise<PooledTripDTO[]> {
  const now = new Date();
  let target: Date | null = null;
  if (query.date) {
    const d = new Date(query.date);
    if (!Number.isNaN(d.getTime())) target = d;
  }

  const where: Record<string, unknown> = {
    // SOLO intermunicipales. La búsqueda abre sin filtro de ciudad (para que
    // el pasajero vea la oferta antes de elegir), así que sin esto los puestos
    // de taxi urbanos saldrían mezclados en «ver todas las salidas» — y una
    // ruta Terminal→Universidad no es una alternativa para quien va a Cúcuta.
    kind: 'INTERCITY',
    status: 'OPEN',
    departureTime: { gt: now },
    ...(query.origin && { origin: CITY_TO_PRISMA[query.origin] }),
    ...(query.destination && { destination: CITY_TO_PRISMA[query.destination] }),
  };

  const trips = await prisma.pooledTrip.findMany({
    where: where as NonNullable<Parameters<typeof prisma.pooledTrip.findMany>[0]>['where'],
    include: { bookings: { where: { status: 'CONFIRMED' }, include: { seats: true } }, seatAssignments: true },
    orderBy: { departureTime: 'asc' },
  });

  const dtos = await _conDatosDeEmpresa(trips.map((t) => _toDTO(t as DbPooledTrip, false)));

  return dtos
    .filter((t) => {
      if (t.availableSeats <= 0) return false;
      if (target) {
        const d = new Date(t.departureTime);
        return (
          d.getFullYear() === target.getFullYear() &&
          d.getMonth() === target.getMonth() &&
          d.getDate() === target.getDate()
        );
      }
      return true;
    });
}


/**
 * Un código de tiquete que no choque con otro.
 *
 * Con ~887 millones de combinaciones un choque es remotísimo, pero
 * `ticketCode` es único en la base: si ocurriera dentro de la transacción de
 * compra, la reserva del pasajero se caería entera por un problema que no es
 * suyo. Reintentar es barato y lo vuelve imposible de notar.
 *
 * Tras los intentos se devuelve null en vez de lanzar: un tiquete es una
 * comodidad para abordar, y quedarse sin él no justifica tumbar una compra que
 * por lo demás está bien. El conductor siempre puede buscar por nombre en el
 * manifiesto, que es lo que se hacía antes de que esto existiera.
 */
async function _codigoDeTiqueteLibre(
  tx: Prisma.TransactionClient,
  intentos = 5,
): Promise<string | null> {
  for (let i = 0; i < intentos; i++) {
    const codigo = generarCodigoTiquete();
    const usado = await tx.seatBooking.findUnique({
      where: { ticketCode: codigo },
      select: { id: true },
    });
    if (!usado) return codigo;
  }
  console.error('[Tiquete] no se encontró un código libre tras varios intentos');
  return null;
}

/**
 * Dónde va el bus, del último latido del conductor.
 *
 * Solo con la salida EN CURSO: antes de arrancar, la posición del conductor no
 * es la del bus —está en su casa— y pintarla en el mapa como si lo fuera es
 * peor que no pintar nada, porque el pasajero decide cuándo salir de casa
 * mirando eso.
 */
async function _conPosicionDelBus(
  dto: PooledTripDTO,
  t: { driverId: string | null; status: string },
): Promise<PooledTripDTO> {
  if (t.status !== 'DEPARTED' || !t.driverId) return dto;
  const d = await prisma.driver.findUnique({
    where: { id: t.driverId },
    select: { lastLat: true, lastLng: true },
  });
  if (d?.lastLat != null && d.lastLng != null) {
    dto.driverLat = d.lastLat;
    dto.driverLng = d.lastLng;
  }
  return dto;
}

/**
 * El tipo de una salida (`URBANO` | `INTERCITY`), o null si no existe. Lo usa
 * la ruta de reserva para cortar solo el intermunicipal aplazado: el puesto
 * urbano se reserva por la misma ruta.
 */
export async function tipoDeSalida(tripId: string): Promise<string | null> {
  const t = await prisma.pooledTrip.findUnique({ where: { id: tripId }, select: { kind: true } });
  return t?.kind ?? null;
}

export async function getPooledTripById(tripId: string, includeBookings = false): Promise<PooledTripDTO | null> {
  const t = await prisma.pooledTrip.findUnique({
    where: { id: tripId },
    // Las sillas van SIEMPRE, aunque no se pidan las reservas: sin ellas el
    // DTO sale sin mapa y la salida parecería no numerada, con el pasajero
    // comprando un cupo sin poder elegir dónde se sienta.
    include: { bookings: includeBookings, seatAssignments: true },
  });
  if (!t) return null;
  return _conPosicionDelBus(_toDTO(t as DbPooledTrip, includeBookings), t);
}

export async function bookSeats(
  clientId: string,
  passengerName: string,
  passengerPhone: string,
  tripId: string,
  dto: BookSeatsDTO,
): Promise<{ trip: PooledTripDTO; booking: SeatBookingDTO }> {
  return prisma.$transaction(async (tx) => {
    const t = await tx.pooledTrip.findUnique({
      where: { id: tripId },
      include: { bookings: { where: { status: 'CONFIRMED' }, include: { seats: true } }, seatAssignments: true },
    });
    if (!t) throw new PooledTripError('El viaje no existe');
    if (t.status !== 'OPEN') throw new PooledTripError('Este viaje ya no acepta reservas');
    if (t.driverId === clientId) throw new PooledTripError('No puedes reservar tu propio viaje');

    const existing = (t.bookings as DbSeatBooking[]).find((b) => b.userId === clientId);
    if (existing) throw new PooledTripError('Ya tienes una reserva en este viaje');

    const takenSeats = (t.bookings as DbSeatBooking[]).reduce((sum, b) => sum + b.seatsBooked, 0);
    const available = t.totalSeats - takenSeats;

    // ── Salida NUMERADA: manda la lista de sillas ─────────────────────────
    // `seatsBooked` deja de ser el dato de entrada y pasa a derivarse de
    // cuántas sillas eligió. Si se confiara en el número que manda la app, se
    // podría pagar un puesto y ocupar tres.
    const numerada = esTipoConSillas(t.seatType);
    const sillas = numerada ? (dto.seats ?? []) : [];
    if (numerada) {
      const ocupadas = (
        await tx.seatAssignment.findMany({
          where: { tripId },
          select: { seatNumber: true },
        })
      ).map((a) => a.seatNumber);

      const motivo = motivoParaNoReservar({
        tipo: t.seatType as TipoConSillas,
        filas: t.seatRows ?? undefined,
        // La MISMA configuración con la que se dibujó el mapa. Si aquí se
        // validara contra el molde del tipo, el pasajero tocaría la silla 40
        // de su bus de 40 y el servidor le diría que no existe.
        config: saneaConfigSillas((t as { seatConfig?: unknown }).seatConfig),
        pedidas: sillas,
        ocupadas,
      });
      if (motivo) throw new PooledTripError(motivo);
    }

    const requested = numerada ? sillas.length : dto.seatsBooked;

    if (!Number.isInteger(requested) || requested < 1) throw new PooledTripError('Debes reservar al menos un puesto');
    if (requested > available) throw new PooledTripError(`Solo quedan ${available} puesto(s) disponible(s)`);
    if (requested === t.totalSeats && requested > 1 && !t.allowFleet) {
      throw new PooledTripError('Este conductor no permite reservar el vehículo completo');
    }

    // ── Puesto URBANO: punto de recogida y cómo paga ──────────────────────
    // En un taxi por puestos el conductor pasa por cada pasajero: sin el punto
    // en el mapa no puede ni ir ni ordenar las recogidas, así que aquí la
    // recogida es OBLIGATORIA (antes era un texto opcional). Las reglas viven
    // en `lib/reserva-puesto-urbano.ts`; la salida intermunicipal no pasa por
    // aquí y conserva sus puntos de embarque.
    let recogida: RecogidaPuesto | null = null;
    let metodoPago: string | null = null;
    if (t.kind === 'URBANO') {
      const r = recogidaDePuesto({
        direccion: dto.pickupAddress,
        lat: dto.pickupLat,
        lng: dto.pickupLng,
        origenLat: t.originLat,
        origenLng: t.originLng,
        // Margen de ruta: un desvío grande por un puesto no le sale al taxista.
        destinoLat: t.destLat,
        destinoLng: t.destLng,
      });
      if ('motivo' in r) throw new PooledTripError(r.motivo);
      recogida = r.recogida;
      const m = metodoDePuesto(dto.paymentMethod);
      if ('motivo' in m) throw new PooledTripError(m.motivo);
      metodoPago = m.metodo;
    }

    // ── Dónde sube ────────────────────────────────────────────────────────
    // Un punto FIJO o su propia casa: una van intermunicipal hace las dos
    // cosas. El punto se SELLA, no se referencia: si la empresa le cambia la
    // hora mañana, a esta persona le dijeron otra cosa.
    const puntos = puntosGuardados((t as { boardingPoints?: unknown }).boardingPoints);
    const abordaje = elegirAbordaje({
      puntos,
      domicilioAdmitido: admiteDomicilio(
        t.seatType as TipoDeVehiculo,
        (t as { doorToDoor?: boolean | null }).doorToDoor,
      ),
      puntoId: dto.boardingPointId,
      direccion: recogida?.direccion ?? dto.pickupAddress,
    });
    if (abordaje.motivo) throw new PooledTripError(abordaje.motivo);
    const punto = abordaje.punto;

    // ── Cuánto cuesta, y el descuento si trae código ──────────────────────
    // El importe se sella aquí: sin esto, subir la tarifa mañana le cambiaba
    // el precio a quien ya había comprado.
    let descuento = 0;
    let codigo: string | null = null;
    if (dto.promoCode?.trim()) {
      const bruto = totalDelPasaje(t.farePerSeat, requested).total;
      const cupon = await tx.promoCode.findUnique({
        where: { code: dto.promoCode.trim().toUpperCase() },
      });
      if (!cupon || !cupon.active) throw new PooledTripError('Código no válido');
      const motivoCupon = motivoParaNoAplicarCupon(
        {
          code: cupon.code,
          operatorId: cupon.operatorId,
          aplicaAPasajes: cupon.scope === 'INTERCITY' || cupon.scope === 'ALL',
        },
        { operatorId: t.operatorId ?? null },
      );
      if (motivoCupon) throw new PooledTripError(motivoCupon);
      if (cupon.expiresAt && cupon.expiresAt < new Date()) {
        throw new PooledTripError('Este código ya venció');
      }
      if (bruto < cupon.minAmount) {
        throw new PooledTripError(
          `Monto mínimo: $${cupon.minAmount.toLocaleString('es-CO')}`,
        );
      }
      const usos = await tx.promoRedemption.count({
        where: { promoCodeId: cupon.id, userId: clientId },
      });
      if (usos >= cupon.perUserLimit) throw new PooledTripError('Ya usaste este código');
      if (cupon.maxRedemptions != null) {
        const total = await tx.promoRedemption.count({ where: { promoCodeId: cupon.id } });
        if (total >= cupon.maxRedemptions) {
          throw new PooledTripError('Este código alcanzó su límite de usos');
        }
      }

      const crudo = cupon.type === 'PERCENT'
        ? bruto * (Math.min(cupon.value, 100) / 100)
        : cupon.value;
      const topado = cupon.maxDiscount != null ? Math.min(crudo, cupon.maxDiscount) : crudo;
      descuento = totalDelPasaje(t.farePerSeat, requested, topado).descuento;
      codigo = cupon.code;

      // La redención va DENTRO de la transacción de la reserva: si la silla se
      // la lleva otro, el cupón no puede quedar gastado.
      await tx.promoRedemption.create({
        data: {
          promoCodeId: cupon.id, userId: clientId, context: 'pooled',
          amountBefore: bruto, discount: descuento,
        },
      });
    }

    const plata = totalDelPasaje(t.farePerSeat, requested, descuento);

    // ── Quién viaja en cada silla ─────────────────────────────────────────
    // Se valida contra los puestos REALES (`requested`), no contra lo que
    // mandó el cliente: en una salida numerada los puestos los cuentan las
    // sillas elegidas, y validar contra el otro número dejaría pasar una
    // planilla con más o menos gente de la que sube.
    let pasajeros: PasajeroTiquete[] | null = null;
    try {
      pasajeros = saneaPasajeros((dto as { passengers?: unknown }).passengers, requested);
    } catch (e) {
      throw new PooledTripError(e instanceof Error ? e.message : 'Datos de los pasajeros inválidos');
    }
    if (!pasajeros && exigirDocumentoDePasajero()) {
      throw new PooledTripError(
        'Para viajar hace falta el documento de cada pasajero. Actualiza la app para continuar.',
      );
    }

    const booking = await tx.seatBooking.create({
      data: {
        tripId,
        userId: clientId,
        passengerName,
        passengerPhone,
        seatsBooked: requested,
        // La resuelta: quien eligió un punto fijo no lleva dirección, y
        // guardarla igual haría que el conductor viera dos sitios distintos
        // donde recoger a la misma persona.
        pickupAddress: abordaje.direccion,
        ...(recogida && { pickupLat: recogida.lat, pickupLng: recogida.lng }),
        ...(metodoPago && { paymentMethod: metodoPago }),
        notes: dto.notes ?? null,
        status: 'CONFIRMED',
        ...(punto && { boardingPoint: punto as unknown as Prisma.InputJsonObject }),
        fareTotal: plata.total,
        discount: plata.descuento,
        promoCode: codigo,
        ...(pasajeros && { passengers: pasajeros as unknown as Prisma.InputJsonValue }),
        ticketCode: await _codigoDeTiqueteLibre(tx),
      },
    });

    if (numerada) {
      // Aquí es donde de verdad se decide quién se queda la silla. Dos
      // compras simultáneas pasan las dos la validación de arriba —entre
      // mirar y escribir hay milisegundos—, y es el índice único
      // (tripId, seatNumber) el que deja fuera a la segunda. La transacción
      // revierte entera, así que no queda una reserva sin sillas.
      try {
        await tx.seatAssignment.createMany({
          data: sillas.map((n) => ({ tripId, seatNumber: n, bookingId: booking.id })),
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          throw new PooledTripError(
            'Alguien acaba de tomar una de esas sillas. Actualiza y elige otra.',
          );
        }
        throw e;
      }
    }

    const newAvailable = available - requested;
    let updatedTrip = t;
    if (newAvailable <= 0) {
      updatedTrip = await tx.pooledTrip.update({
        where: { id: tripId },
        data: { status: 'FULL' },
        include: { bookings: { where: { status: 'CONFIRMED' }, include: { seats: true } }, seatAssignments: true },
      });
    }

    const allBookings = [
      ...(updatedTrip.bookings as DbSeatBooking[]),
      ...(updatedTrip === t ? [booking] : []) as DbSeatBooking[],
    ];
    const tripWithBooking = { ...updatedTrip, bookings: allBookings } as DbPooledTrip;
    const tripDto = _toDTO(tripWithBooking, false);
    _notify(tripId, tripDto);

    // ── Y AL CONDUCTOR ──────────────────────────────────────────────────
    //
    // `_notify` es para quien está MIRANDO esa salida en pantalla: los
    // pasajeros. Al conductor no le llegaba nada — reportado desde
    // producción como «se aparta una van y no le sale al conductor
    // asignado». La reserva SÍ estaba en su consulta (comprobado con
    // `e2e/reserva-llega-al-conductor-pooled.ts`), pero solo la veía si se
    // le ocurría abrir la pantalla y deslizar. Un pasajero esperando en una
    // esquina a las cinco de la mañana no puede depender de eso.
    //
    // UNO POR RESERVA, Y NO AGRUPADO. En un bus de cuarenta sillas serán
    // varios avisos, y eso se puede volver ruido; pero hoy no llega
    // NINGUNO, y un push de más molesta mientras que cero push deja a
    // alguien tirado. El texto lleva el acumulado («3 de 12»), así que cada
    // aviso sigue sirviendo aunque lleguen seguidos. Si molesta, el sitio
    // de agruparlo es aquí.
    //
    // Fuera de la transacción no se puede —estamos dentro— pero sí sin
    // `await`: un fallo de notificación jamás puede tumbar una compra que
    // ya está escrita.
    if (updatedTrip.driverId) {
      const total = tripDto.totalSeats;
      void sendPushToDriver(updatedTrip.driverId, {
        title: TITULO_NUEVA_RESERVA,
        // El texto vive en `lib/aviso-reserva-puesto` con sus pruebas: el
        // acumulado es lo que impide que el quinto aviso de un bus sea
        // ruido, y eso se rompe sin que falle nada.
        body: cuerpoDeNuevaReserva({
          pasajero: passengerName,
          puestos: booking.seatsBooked,
          vendidos: total - tripDto.availableSeats,
          total,
        }),
        data: { type: 'pooled_booking', tripId },
      }).catch(() => undefined);
    }

    // La reserva vuelve CON sus sillas. `create` no devuelve las relaciones,
    // así que sin esta relectura la confirmación de compra salía con la lista
    // vacía: el pasajero acaba de elegir la 4 y el recibo le diría «1 puesto».
    const conSillas = numerada
      ? ((await tx.seatBooking.findUnique({
          where: { id: booking.id },
          include: { seats: true },
        })) as DbSeatBooking)
      : (booking as DbSeatBooking);

    return { trip: tripDto, booking: _toBookingDTO(conSillas) };
  });
}

export async function cancelSeatBooking(clientId: string, bookingId: string): Promise<PooledTripDTO | null> {
  const b = await prisma.seatBooking.findUnique({ where: { id: bookingId } });
  if (!b || b.userId !== clientId) return null;

  if (b.status === 'CANCELLED') {
    const t = await _fetchWithBookings(b.tripId);
    return t ? _toDTO(t, false) : null;
  }

  const trip = await prisma.pooledTrip.findUnique({ where: { id: b.tripId } });
  if (!trip) return null;
  if (trip.status === 'COMPLETED' || trip.status === 'DEPARTED') {
    throw new PooledTripError('No puedes cancelar una reserva de un viaje que ya salió');
  }

  await prisma.seatBooking.update({ where: { id: bookingId }, data: { status: 'CANCELLED' } });

  // Y las SILLAS vuelven al mapa.
  //
  // La reserva se marca cancelada, no se borra —hay que poder auditar quién
  // reservó y canceló—, pero las asignaciones sí se eliminan: si se quedaran,
  // el cupo se liberaría (se cuenta por reservas CONFIRMED) mientras la silla
  // seguiría pintada como vendida. La salida diría «quedan 3 libres» y no
  // habría forma de comprar ninguna de las tres.
  await prisma.seatAssignment.deleteMany({ where: { bookingId } });

  // Reopen if full trip now has freed seats
  let updatedTrip = trip;
  if (trip.status === 'FULL') {
    const remaining = await prisma.seatBooking.aggregate({
      where: { tripId: b.tripId, status: 'CONFIRMED' },
      _sum: { seatsBooked: true },
    });
    if ((remaining._sum.seatsBooked ?? 0) < trip.totalSeats) {
      updatedTrip = await prisma.pooledTrip.update({ where: { id: b.tripId }, data: { status: 'OPEN' } });
    }
  }

  const t = await prisma.pooledTrip.findUnique({
    where: { id: b.tripId }, include: { bookings: { include: { seats: true } }, seatAssignments: true },
  });
  if (!t) return null;
  const dto = _toDTO({ ...updatedTrip, ...t, bookings: t.bookings } as DbPooledTrip, false);
  _notify(b.tripId, dto);
  return dto;
}

export async function getClientBookings(clientId: string): Promise<Array<PooledTripDTO & { myBooking: SeatBookingDTO }>> {
  const bookings = await prisma.seatBooking.findMany({
    where: { userId: clientId, status: 'CONFIRMED' },
    include: {
      // `seats` en DOS niveles y no es repetición: el de abajo arma el mapa de
      // la salida; ESTE es el de la reserva propia. Sin él, «Mis reservas» le
      // decía «2 puestos» a quien había elegido ventana, que es justo el dato
      // que va a necesitar en la terminal.
      seats: true,
      trip: { include: { bookings: { include: { seats: true } }, seatAssignments: true } },
    },
    orderBy: { bookedAt: 'desc' },
  });

  // La posición de los buses EN CURSO, en UNA consulta. Es la pantalla donde
  // el pasajero mira dónde va el suyo, y hacer una consulta por reserva la
  // volvería lenta justo cuando más se abre.
  // `filter` con predicado de tipo: una salida en curso siempre tiene
  // conductor, pero el compilador no lo sabe desde que la columna es opcional.
  const enCurso = bookings
    .map((b) => b.trip)
    .filter((t) => t.status === 'DEPARTED')
    .map((t) => t.driverId)
    .filter((id): id is string => id != null);
  const posiciones = new Map<string, { lat: number; lng: number }>();
  if (enCurso.length > 0) {
    const conductores = await prisma.driver.findMany({
      where: { id: { in: [...new Set(enCurso)] } },
      select: { id: true, lastLat: true, lastLng: true },
    });
    for (const d of conductores) {
      if (d.lastLat != null && d.lastLng != null) {
        posiciones.set(d.id, { lat: d.lastLat, lng: d.lastLng });
      }
    }
  }

  const conEmpresa = await _conDatosDeEmpresa(
    bookings.map((b) => {
      const dto = _toDTO(b.trip as DbPooledTrip, false);
      const pos = b.trip.status === 'DEPARTED' && b.trip.driverId
        ? posiciones.get(b.trip.driverId)
        : undefined;
      if (pos) {
        dto.driverLat = pos.lat;
        dto.driverLng = pos.lng;
      }
      return dto;
    }),
  );

  // Las condiciones del tiquete se necesitan MÁS aquí que en la búsqueda: al
  // comprar se leen por encima, y se vuelven a buscar cuando hay que cancelar
  // o cuando aparece la maleta de más.
  return conEmpresa.map((dto, i) => ({
    ...dto,
    myBooking: _toBookingDTO(bookings[i] as unknown as DbSeatBooking),
  }));
}

/**
 * Los puestos urbanos que PUBLICÓ este pasajero y siguen activos.
 *
 * Es la respuesta a «publiqué mi viaje y no sé si alguien lo tomó»: por cada
 * uno, el DTO dice si un taxista ya lo tomó (`sinConductor`), cuántos puestos
 * se han sumado (`availableSeats` frente a `totalSeats`) y a qué hora sale.
 * Solo los activos (OPEN/FULL/DEPARTED): los cancelados y completados no se
 * listan —no hay nada que hacer con ellos—, igual que `getClientBookings` solo
 * trae las reservas CONFIRMED.
 */
export async function listarMisPuestosUrbanos(userId: string): Promise<PooledTripDTO[]> {
  const trips = await prisma.pooledTrip.findMany({
    where: {
      createdByUserId: userId,
      kind: 'URBANO',
      status: { in: ['OPEN', 'FULL', 'DEPARTED'] },
    },
    include: { bookings: { include: { seats: true } }, seatAssignments: true },
    orderBy: { departureTime: 'asc' },
  });
  return trips.map((t) => _toDTO(t as DbPooledTrip, true));
}

/**
 * El pasajero cancela un puesto urbano que ÉL publicó.
 *
 * Pertenencia por `createdByUserId`: nadie cancela el de otro (devuelve null,
 * que la ruta traduce a 404). No se puede cancelar uno que ya salió
 * (`DEPARTED`) ni uno terminado: quien se sumó podría ir a bordo. Al cancelar,
 * `_notify` avisa a quien esté MIRANDO la salida —los pasajeros que se sumaron
 * y el taxista que la tomó, si la tomó—, igual que la cancelación del conductor.
 */
export async function cancelarMiPuestoUrbano(
  userId: string,
  tripId: string,
): Promise<PooledTripDTO | null> {
  const t = await _fetchWithBookings(tripId);
  if (!t || t.createdByUserId !== userId) return null;
  if (t.status !== 'OPEN' && t.status !== 'FULL') return null;

  const updated = await prisma.pooledTrip.update({
    where: { id: tripId },
    data: { status: 'CANCELLED' },
    include: { bookings: { include: { seats: true } }, seatAssignments: true },
  });
  const dto = _toDTO(updated as DbPooledTrip, true);
  _notify(tripId, dto);
  _avisarPasajerosDeSalida(updated as DbPooledTrip, 'cancelado', userId);
  return dto;
}

/**
 * Los viajes por puestos URBANOS de este pasajero: los que publicó y en los
 * que reservó, con SU reserva y, si ya hay taxista, dónde va.
 *
 * POR QUÉ EXISTE. El pasajero tenía dos listas a medias: «mis publicados»
 * (solo activos, así que al terminar el viaje DESAPARECÍA sin dejarle
 * calificar) y «mis reservas» del intermunicipal, que la pantalla del puesto
 * urbano ni mostraba — quien se sumaba a un viaje no lo volvía a ver. Ahora
 * es una sola lista, por la reserva (el autor también tiene la suya), y los
 * terminados o cancelados siguen visibles `RECIENTES_HORAS` para poder
 * calificar o enterarse de qué pasó.
 */
const RECIENTES_HORAS = 24;

export interface MiViajeDePuestoDTO extends PooledTripDTO {
  myBooking: SeatBookingDTO;
  /** Si lo publicó él: solo el autor puede cancelar el viaje entero. */
  soyAutor: boolean;
  /** Cuántos pasajeros hay en total, contándolo a él. */
  pasajeros: number;
  /**
   * Su propio id. En el chat de GRUPO del viaje todos los pasajeros escriben
   * con el rol «client», y sin esto la app pintaría como suyos los mensajes
   * de los demás.
   */
  miUsuarioId: string;
}

export async function listarMisViajesDePuesto(
  userId: string,
  tripId?: string,
): Promise<MiViajeDePuestoDTO[]> {
  const desde = new Date(Date.now() - RECIENTES_HORAS * 3600_000);
  const reservas = await prisma.seatBooking.findMany({
    where: {
      userId,
      status: 'CONFIRMED',
      ...(tripId && { tripId }),
      trip: {
        kind: 'URBANO',
        OR: [
          { status: { in: ['OPEN', 'FULL', 'DEPARTED'] } },
          { updatedAt: { gte: desde } },
        ],
      },
    },
    include: {
      seats: true,
      trip: {
        include: {
          bookings: { where: { status: 'CONFIRMED' }, include: { seats: true } },
          seatAssignments: true,
        },
      },
    },
    orderBy: { trip: { departureTime: 'asc' } },
  });

  // La posición del taxi, en UNA consulta: es lo que el pasajero mira
  // mientras espera, y la pantalla la pide cada pocos segundos.
  const conductores = [...new Set(
    reservas
      .filter((r) => ['OPEN', 'FULL', 'DEPARTED'].includes(r.trip.status))
      .map((r) => r.trip.driverId)
      .filter((id): id is string => id != null),
  )];
  const posiciones = new Map<string, { lat: number; lng: number }>();
  if (conductores.length > 0) {
    const filas = await prisma.driver.findMany({
      where: { id: { in: conductores } },
      select: { id: true, lastLat: true, lastLng: true },
    });
    for (const d of filas) {
      if (d.lastLat != null && d.lastLng != null) posiciones.set(d.id, { lat: d.lastLat, lng: d.lastLng });
    }
  }

  return reservas.map((r) => {
    const dto = _toDTO(r.trip as DbPooledTrip, false);
    const pos = r.trip.driverId && ['OPEN', 'FULL', 'DEPARTED'].includes(r.trip.status)
      ? posiciones.get(r.trip.driverId)
      : undefined;
    if (pos) {
      dto.driverLat = pos.lat;
      dto.driverLng = pos.lng;
    }
    return {
      ...dto,
      myBooking: _toBookingDTO(r as unknown as DbSeatBooking),
      soyAutor: r.trip.createdByUserId === userId,
      pasajeros: r.trip.bookings.reduce((n, b) => n + b.seatsBooked, 0),
      miUsuarioId: userId,
    };
  });
}

/**
 * El conductor califica a un pasajero de su viaje por puestos.
 *
 * Mismas guardas que la calificación del viaje urbano (`rateTripPassenger`):
 * solo SU viaje, solo terminado, y corregible. La nota alimenta la reputación
 * del pasajero junto con las de sus carreras normales.
 */
export async function calificarPasajeroDePuesto(
  driverId: string,
  bookingId: string,
  estrellas: unknown,
): Promise<SeatBookingDTO> {
  const stars = saneaEstrellas(estrellas);
  const b = await prisma.seatBooking.findUnique({
    where: { id: bookingId },
    include: { trip: { select: { driverId: true, status: true } }, seats: true },
  });
  if (!b || b.trip.driverId !== driverId) throw new PooledTripError('Esa reserva no es de tu viaje.');
  if (b.trip.status !== 'COMPLETED') {
    throw new PooledTripError('Solo puedes calificar a los pasajeros de un viaje que ya terminó.');
  }
  if (b.status !== 'CONFIRMED') throw new PooledTripError('Ese pasajero canceló su puesto.');
  const actualizada = await prisma.seatBooking.update({
    where: { id: bookingId },
    data: { passengerRating: stars },
    include: { seats: true },
  });
  await recalcularReputacionPasajero(b.userId);
  return _toBookingDTO(actualizada as unknown as DbSeatBooking);
}

/**
 * Cuánto descontaría un código en esta salida, sin canjearlo.
 *
 * Existe para que el pasajero vea el precio con descuento ANTES de dar a
 * comprar. La validación de verdad vuelve a correr dentro de la transacción de
 * la reserva —entre mirar y comprar el cupón puede agotarse—, así que esto es
 * una previsualización y no una promesa.
 */
export async function cotizarCuponDePasaje(
  clientId: string,
  tripId: string,
  code: string,
  puestos: number,
): Promise<{ code: string; discount: number; amountToPay: number }> {
  const t = await prisma.pooledTrip.findUnique({
    where: { id: tripId },
    select: { farePerSeat: true, operatorId: true },
  });
  if (!t) throw new PooledTripError('Esa salida ya no existe');

  const cupon = await prisma.promoCode.findUnique({
    where: { code: code.trim().toUpperCase() },
  });
  if (!cupon || !cupon.active) throw new PooledTripError('Código no válido');

  const motivo = motivoParaNoAplicarCupon(
    {
      code: cupon.code,
      operatorId: cupon.operatorId,
      aplicaAPasajes: cupon.scope === 'INTERCITY' || cupon.scope === 'ALL',
    },
    { operatorId: t.operatorId ?? null },
  );
  if (motivo) throw new PooledTripError(motivo);
  if (cupon.expiresAt && cupon.expiresAt < new Date()) {
    throw new PooledTripError('Este código ya venció');
  }

  const bruto = totalDelPasaje(t.farePerSeat, puestos).total;
  if (bruto < cupon.minAmount) {
    throw new PooledTripError(`Monto mínimo: $${cupon.minAmount.toLocaleString('es-CO')}`);
  }
  const usos = await prisma.promoRedemption.count({
    where: { promoCodeId: cupon.id, userId: clientId },
  });
  if (usos >= cupon.perUserLimit) throw new PooledTripError('Ya usaste este código');

  const crudo = cupon.type === 'PERCENT'
    ? bruto * (Math.min(cupon.value, 100) / 100)
    : cupon.value;
  const topado = cupon.maxDiscount != null ? Math.min(crudo, cupon.maxDiscount) : crudo;
  const plata = totalDelPasaje(t.farePerSeat, puestos, topado);
  return { code: cupon.code, discount: plata.descuento, amountToPay: plata.paga };
}

/**
 * Califica la salida en la que viajó: estrellas para la EMPRESA.
 *
 * La nota se guarda en la reserva —como en `Trip` y en `Order`— y el promedio
 * de la empresa se recalcula de ahí. Es corregible: si alguien se equivoca de
 * estrella, cambiarla es mejor que dejar una nota falsa para siempre, y
 * `rateIntercityBooking` es el único sitio del código que no lo permite.
 *
 * También mueve la nota del conductor, porque una salida de bus es un servicio
 * suyo: antes de esto, sus estrellas solo salían de los viajes urbanos.
 */
export async function rateSeatBooking(
  clientId: string,
  bookingId: string,
  estrellas: unknown,
  comentario?: unknown,
): Promise<SeatBookingDTO> {
  const rating = saneaEstrellas(estrellas);
  const ratingComment = saneaComentario(comentario);

  const b = await prisma.seatBooking.findUnique({
    where: { id: bookingId },
    include: { trip: true, seats: true },
  });
  if (!b || b.userId !== clientId) throw new PooledTripError('Reserva no encontrada');

  const motivo = motivoParaNoCalificar({
    estadoSalida: (STATUS_FROM_PRISMA[b.trip.status] ?? 'open') as EstadoSalida,
    reservaCancelada: b.status !== 'CONFIRMED',
    salidaEn: b.trip.departureTime,
    duracionMin: getIntercityRoute(
      (CITY_FROM_PRISMA[b.trip.origin] ?? b.trip.origin.toLowerCase()) as IntercityCity,
      (CITY_FROM_PRISMA[b.trip.destination] ?? b.trip.destination.toLowerCase()) as IntercityCity,
    )?.durationMinutes,
    ahora: new Date(),
  });
  if (motivo) throw new PooledTripError(motivo);

  const actualizada = await prisma.seatBooking.update({
    where: { id: bookingId },
    data: { rating, ratingComment },
    include: { seats: true },
  });

  // Los promedios se ESPERAN, como en el viaje urbano. La tentación era
  // lanzarlos sin `await` «para no bloquear», pero la protección ya está
  // dentro: las dos funciones son best-effort y se tragan su propio fallo. Sin
  // esperarlas se abre una carrera —la app recarga y lee la nota vieja— a
  // cambio de nada. Lo cazó el E2E: la empresa seguía sin nota justo después
  // de calificarla.
  if (b.trip.operatorId) await recalcularReputacionEmpresa(b.trip.operatorId);
  // Sin conductor no hay a quién promediar: pasa en una salida que se calificó
  // antes de que nadie la tomara (que no debería poder calificarse, pero la
  // reputación no es el sitio donde comprobar eso).
  if (b.trip.driverId) await recalcularReputacionConductor(b.trip.driverId);

  return _toBookingDTO(actualizada as unknown as DbSeatBooking);
}

// ─── Realtime ─────────────────────────────────────────────────────────────────

export function subscribePooledTrip(tripId: string, cb: TripCallback): () => void {
  if (!tripListeners.has(tripId)) tripListeners.set(tripId, new Set());
  tripListeners.get(tripId)!.add(cb);
  return () => tripListeners.get(tripId)?.delete(cb);
}

export async function getPooledTripSnapshot(tripId: string): Promise<PooledTripDTO | null> {
  const t = await _fetchWithBookings(tripId);
  return t ? _toDTO(t, false) : null;
}

// ─── El tiquete en la puerta del bus ─────────────────────────────────────────

export interface AbordajeDTO {
  ok: boolean;
  /** Por qué no, si no. */
  motivo?: string;
  /** Para el caso «ya se usó»: cuándo fue. Es lo que zanja la discusión. */
  abordoEn?: string;
  /** Quién es, para que el conductor lo confirme en voz alta. */
  pasajero?: string;
  puestos?: number;
  /** Cuánto cobrarle, ya con su descuento. */
  aCobrar?: number;
  /** Dónde lo recoge, si no es en la terminal. */
  recogeEn?: string | null;
}

/**
 * El conductor valida un tiquete y marca a la persona como abordada.
 *
 * MARCAR ES PARTE DE VALIDAR, no un segundo paso. Si fueran dos llamadas, el
 * conductor podría validar y olvidarse de marcar —va con el motor andando y
 * gente detrás—, y entonces el mismo tiquete serviría dos veces. Eso es
 * exactamente lo que esto viene a impedir.
 *
 * El marcado es ATÓMICO (`boardedAt: null` en el `where`): dos validaciones
 * simultáneas del mismo código —el conductor y el ayudante en la otra puerta—
 * no pueden dar las dos «adelante».
 */
export async function abordarConTiquete(
  driverId: string,
  salidaId: string,
  codigoCrudo: string,
): Promise<AbordajeDTO> {
  const salida = await prisma.pooledTrip.findUnique({
    where: { id: salidaId },
    select: { id: true, driverId: true },
  });
  // Solo el conductor de esa salida valida sus tiquetes. Sin esto, cualquier
  // conductor podría quemar el tiquete de un pasajero de otro viaje.
  if (!salida || salida.driverId !== driverId) {
    return { ok: false, motivo: 'Esa salida no es tuya.' };
  }

  const codigo = normalizarCodigo(codigoCrudo);
  if (!codigo) return { ok: false, motivo: 'Escribe el código del tiquete.' };

  const reserva = await prisma.seatBooking.findUnique({
    where: { ticketCode: codigo },
    select: {
      id: true, tripId: true, status: true, boardedAt: true,
      seatsBooked: true, passengerName: true, pickupAddress: true,
      fareTotal: true, discount: true, ticketCode: true,
    },
  });

  const veredicto = motivoParaNoAbordar(
    reserva && {
      codigo: reserva.ticketCode,
      pooledTripId: reserva.tripId,
      estado: reserva.status,
      abordoEn: reserva.boardedAt,
      puestos: reserva.seatsBooked,
    },
    salidaId,
  );
  if (veredicto.motivo) {
    return {
      ok: false,
      motivo: veredicto.motivo,
      ...(veredicto.abordoEn ? { abordoEn: veredicto.abordoEn.toISOString() } : {}),
    };
  }

  const marca = await prisma.seatBooking.updateMany({
    where: { id: reserva!.id, boardedAt: null },
    data: { boardedAt: new Date() },
  });
  if (marca.count === 0) {
    // Se lo llevó otra validación entre la lectura y la escritura.
    return { ok: false, motivo: 'Ese tiquete acaba de usarse para abordar.' };
  }

  return {
    ok: true,
    pasajero: reserva!.passengerName,
    puestos: reserva!.seatsBooked,
    aCobrar: Math.max(0, Math.round((reserva!.fareTotal ?? 0) - (reserva!.discount ?? 0))),
    recogeEn: reserva!.pickupAddress,
  };
}
