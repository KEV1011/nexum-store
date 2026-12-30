import { conductorTerminandoOtroViaje } from './viaje-en-cola.service';
import { createHash } from 'crypto';
import { DriverStatus, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { esDespachable } from '../lib/estado-pedido';
import { seDespacha } from '../lib/modo-pedido';
import { stopsFromDb } from '../lib/trip-stops';
import { TripRequestDTO } from '../types';
import { sendPushToDriver, sendPushToClient } from '../services/push.service';
import { despertarConductoresCercanos } from './conductores-dormidos.service';
import { avisarEstadoMandado, getErrandOfferInfo } from './errand.service';
import { getOrderOfferInfo } from './order-offer.service';
import { evaluateGeoJump } from './fraud.service';
import { liberarConductorSiNoTieneMas } from '../lib/liberar-conductor';
import { mismoSitio, puntoValido } from '../lib/ubicacion-comercio';
import { onDriverHeartbeat } from './safety-alerts.service';
import { pilotSkipVerification } from './kyc.service';
import { docKillSwitchEnforced } from './document-expiry.service';
import { tarifaDe } from '../lib/tarifa-categoria';
import { metodoPorValor } from '../lib/metodos-pago';
import { totalPasajero } from '../lib/descuento-viaje';
import { avisoSinConductor } from '../lib/avisos-viaje';
import { plazaDeCoordenadas, nombreMunicipioSync } from './municipality.service';
import { registrarOferta } from './ofertas.service';
import { conCiudad } from '../lib/tarifas-ciudad';

// ─────────────────────────────────────────────────────────────────────────────
// Geospatial matching service (PostGIS).
//
// Replaces the old dispatch *simulator*. Responsibilities:
//   • Persist each driver's live position into the PostGIS `geo` column.
//   • Find the nearest available drivers to a trip origin (ST_DWithin/ST_Distance).
//   • Run a one-driver-at-a-time offer cycle with timeout + fallback to the next
//     nearest driver (idempotent: a SEARCHING trip is never offered to two
//     drivers simultaneously).
//
// Prisma has no native PostGIS type, so all geo reads/writes use parameterised
// raw SQL (tagged templates ⇒ no string interpolation ⇒ injection-safe).
// ─────────────────────────────────────────────────────────────────────────────

// ─── Phase 1: driver position writes ─────────────────────────────────────────

/**
 * Persist a driver's latest GPS fix.
 *
 * Writes the PostGIS `geo` point (note: ST_MakePoint takes lng,lat) alongside
 * the plain lastLat/lastLng/lastSeenAt columns used for presence/debugging.
 * Safe to call on every location_update, whether or not the driver is on a trip.
 */
export async function updateDriverGeo(
  driverId: string,
  lat: number,
  lng: number,
  /** Cuándo tomó el teléfono la lectura (ms). Las apps viejas no lo mandan. */
  tomadoEn: number | null = null,
): Promise<DriverStatus | null> {
  // Antifraude: lee la posición previa y evalúa el salto (velocidad imposible)
  // antes de sobrescribirla — marca GPS falso sin bloquear jamás el fix.
  const prev = await prisma.driver.findUnique({
    where: { id: driverId },
    select: { lastLat: true, lastLng: true, lastSeenAt: true, status: true },
  });
  if (prev) evaluateGeoJump(driverId, prev, lat, lng, tomadoEn);
  if (prev?.status === 'ON_TRIP') void _curarEnViajeSinServicio(driverId);

  // La plaza sale de la lista de municipios YA cacheada en memoria: no cuesta
  // una consulta y viaja en el mismo UPDATE que el fix. Sirve para que el panel
  // por ciudad pueda decir cuántos conductores hay AHÍ.
  const citySlug = await plazaDeCoordenadas(lat, lng);

  await prisma.$executeRaw`
    UPDATE "drivers"
    SET "geo" = ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography,
        "lastLat" = ${lat},
        "lastLng" = ${lng},
        "citySlug" = ${citySlug},
        "lastSeenAt" = now()
    WHERE "id" = ${driverId}`;

  // Seguridad operativa (geocerca de destino, detención, desvío): pasivo y
  // best-effort — jamás afecta el fix ni el servicio.
  void onDriverHeartbeat(driverId, lat, lng);

  // El estado que tenía ANTES de este latido. Lo usa el socket para curar al
  // conductor que late estando marcado fuera de línea (ver ws.handler).
  return prev?.status ?? null;
}

/**
 * Cada cuánto, como mucho, se comprueba si un conductor «en viaje» lleva algo.
 * El latido llega cada pocos segundos y la comprobación son tres conteos: no
 * hace falta repetirlos en cada uno para curar un estado que lleva horas mal.
 */
const CURA_CADA_MS = 60_000;
const _ultimaCura = new Map<string, number>();

/**
 * EL CONDUCTOR «EN VIAJE» QUE NO LLEVA NADA.
 *
 * ON_TRIP saca al conductor del despacho (solo le llegan encadenados), y lo
 * devuelven a ONLINE los caminos que CIERRAN un servicio. Cuando un cierre no
 * pasa por ahí —un pedido cancelado por el admin o servido desde el portal, un
 * mensaje de socket que se perdió—, queda ON_TRIP sin nada abierto. El barrido
 * de colgados no lo ve, porque solo rescata a quien NO late; y este sí late,
 * con la app abierta en el inicio, «en línea» a la vista. Resultado: el negocio
 * marca el pedido listo y no le sale a nadie, sin un solo error.
 *
 * Se mira en el latido porque es la prueba de que está ahí. Si de verdad lleva
 * un servicio, `liberarConductorSiNoTieneMas` no toca nada.
 */
async function _curarEnViajeSinServicio(driverId: string): Promise<void> {
  const ahora = Date.now();
  if (ahora - (_ultimaCura.get(driverId) ?? 0) < CURA_CADA_MS) return;
  _ultimaCura.set(driverId, ahora);
  if (await liberarConductorSiNoTieneMas(driverId)) {
    console.warn(
      `[Rescate] El conductor ${driverId} estaba marcado en viaje sin ningún servicio ` +
      'abierto; vuelve al despacho.',
    );
  }
}

// ─── Phase 2: geospatial nearest-driver matching ──────────────────────────────

const OFFER_TIMEOUT_MS = 15_000;

/**
 * Lo que el servidor espera DE MÁS antes de pasar la oferta al siguiente.
 *
 * La app enseña una cuenta atrás de 15 s que arranca cuando le LLEGA la oferta,
 * y el servidor contaba sus 15 s desde que la MANDÓ. Con la red de un teléfono
 * en la calle, quien aceptaba en los últimos segundos llegaba tarde por
 * décimas: el servidor ya había pasado el turno, contestaba «ya no está
 * disponible» y la app —que no esperaba respuesta— entraba igual al viaje. Un
 * servicio fantasma: el conductor camino de la recogida de algo que no era
 * suyo, y el cliente todavía «buscando».
 */
const OFFER_GRACE_MS = Number(process.env['OFFER_GRACE_MS'] ?? 4_000);
const OFFER_ESPERA_MS = OFFER_TIMEOUT_MS + OFFER_GRACE_MS;
const SEARCH_RADIUS_M = 5_000;   // 5 km initial radius
const MAX_CANDIDATES = 5;         // try up to 5 drivers before giving up
const GEO_FRESHNESS_S = 120;      // ignore drivers last seen > 2 min ago

/**
 * A qué distancia de su destino un conductor ocupado vuelve a ser despachable.
 *
 * 1,5 km: en ciudad son unos tres o cuatro minutos. Lo justo para que el nuevo
 * pasajero no espere de más y para que el conductor no reciba ofertas al
 * principio de una carrera larga. Ajustable por si en la práctica conviene
 * apretarlo o soltarlo, que es de esas cosas que solo se afinan viendo datos.
 */
const CHAIN_NEAR_DEST_M = Number(process.env['CHAIN_NEAR_DEST_M'] ?? 1_500);

// ─── Pedidos apilados ────────────────────────────────────────────────────────
//
// En un pueblo como Pamplona los locales quedan a dos cuadras uno de otro: un
// repartidor que va con un pedido puede pasar por otro que ya está listo, o
// llevarse dos del mismo local. Ver `_sqlPedidoApilado` para las reglas.

/**
 * Cuántos ENCARGOS (pedidos de un comercio + compras/mandados) puede llevar
 * abiertos a la vez un repartidor. Se cuentan juntos: para quien reparte son
 * lo mismo — una bolsa que recoger en un local y entregar —, y hoy la mayoría
 * de los locales venden como compra por mandado.
 */
export const PEDIDOS_SIMULTANEOS_MAX = Math.max(
  1, Math.floor(Number(process.env['PEDIDOS_SIMULTANEOS_MAX'] ?? 3)) || 3,
);
/** A cuánto del local nuevo tiene que estar el repartidor que ya lleva uno. */
export const PEDIDO_APILADO_RADIO_M = Number(process.env['PEDIDO_APILADO_RADIO_M'] ?? 2_000);
/**
 * Cuánto «más lejos» cuenta un repartidor ocupado frente a uno libre. Con
 * 1 km, uno libre a 1,4 km le gana a uno ocupado a 600 m: el pedido nuevo no
 * tiene por qué esperar a que el otro termine su ronda. Salvo que el ocupado
 * esté en ESE MISMO local (o yendo a él): ahí no se le penaliza, porque
 * llevarse los dos de una vez es justo lo que se busca.
 */
const PEDIDO_APILADO_PENALIZACION_M = Number(process.env['PEDIDO_APILADO_PENALIZACION_M'] ?? 1_000);
/** Radio para considerar que el local nuevo es el mismo donde ya recoge. */
const MISMO_LOCAL_M = 150;

// ─── Reintento de búsqueda ───────────────────────────────────────────────────
//
// Pedidos, mandados e intermunicipales buscaban conductor UNA sola vez: si en
// ese instante no había nadie conectado a menos de 5 km, el servicio quedaba
// esperando para siempre y nadie se enteraba (solo quedaba un console.log).
// Aunque un repartidor se conectara medio minuto después, nunca se le ofrecía.
//
// Un restaurante tarda ~20 min en cocinar, así que con un pedido hay tiempo de
// sobra para insistir.
//
// CADA 15 SEGUNDOS, no cada 30 (reporte del dueño, 28 de diciembre): con un solo
// repartidor conectado, a los 19 s de la oferta le seguían 30 s de silencio. El
// repartidor tocaba el aviso, no veía nada y creía que se había buscado una vez.
const RETRY_DELAY_MS = Number(process.env['SEARCH_RETRY_MS'] ?? 15_000);
const MAX_SEARCH_RETRIES = 40; // 40 × 15 s = 10 minutos insistiendo

// El viaje urbano insiste menos: el pasajero está parado en la calle y prefiere
// enterarse de que no hay carro para buscarse la vida. Pero un minuto, que es
// lo que se buscaba, no alcanza para que un conductor con el teléfono en el
// bolsillo oiga el aviso, abra la app y se conecte: cuando llegaba, el viaje ya
// estaba cancelado.
const TRIP_MAX_RETRIES = 12; // 12 × 15 s = 3 minutos buscando

interface ReintentoPendiente {
  timer: NodeJS.Timeout;
  /** Busca ya, SIN gastar intento: alguien acaba de volver a la app. */
  yaMismo: () => void;
}
const searchRetries = new Map<string, ReintentoPendiente>();

/**
 * Reintenta la búsqueda más tarde. Devuelve false cuando ya se agotaron los
 * intentos, para que quien llama avise a las partes en vez de callar.
 *
 * [run] recibe el número de intento con el que debe buscar. [rapido] usa la
 * ventana corta del viaje urbano en vez de la de pedidos y mandados.
 */
export function scheduleSearchRetry(
  key: string,
  attempt: number,
  run: (attempt: number) => void,
  rapido = false,
): boolean {
  const tope = rapido ? TRIP_MAX_RETRIES : MAX_SEARCH_RETRIES;
  if (attempt >= tope) return false;
  cancelSearchRetry(key);
  const timer = setTimeout(() => {
    searchRetries.delete(key);
    run(attempt + 1);
  }, RETRY_DELAY_MS);
  // No debe impedir que el proceso termine (tests, apagado del servidor).
  timer.unref?.();
  searchRetries.set(key, {
    timer,
    yaMismo: () => { cancelSearchRetry(key); run(attempt); },
  });
  return true;
}

/** Corta la insistencia: alguien aceptó, o el servicio se canceló. */
export function cancelSearchRetry(key: string): void {
  const r = searchRetries.get(key);
  if (r) {
    clearTimeout(r.timer);
    searchRetries.delete(key);
  }
}

// ─── Quien acaba de soltar un servicio no lo recibe de vuelta ─────────────────
//
// Al soltar, el conductor vuelve a EN LÍNEA y es, casi siempre, el más cercano
// a la recogida: sin esto la primera oferta de la búsqueda nueva le llegaría a
// él mismo, que acaba de decir que no puede. Diez minutos y se olvida.
const SOLTADO_MS = 10 * 60_000;
const _soltadoPor = new Map<string, { driverId: string; hasta: number }>();

export function marcarSoltadoPor(kind: 'trip' | 'errand' | 'order', id: string, driverId: string): void {
  _soltadoPor.set(`${kind}:${id}`, { driverId, hasta: Date.now() + SOLTADO_MS });
  if (_soltadoPor.size > 500) {
    const ahora = Date.now();
    for (const [k, v] of _soltadoPor) if (v.hasta < ahora) _soltadoPor.delete(k);
  }
}

// ─── Quien tocó «Rechazar» tampoco ────────────────────────────────────────────
//
// Buscando cada 15 segundos, al único repartidor conectado le volvería a sonar
// a cada rato el mismo pedido que acaba de rechazar. Se le deja tranquilo unos
// minutos. SOLO si lo rechazó: a quien se le pasó el tiempo (iba manejando, no
// lo oyó) sí se le insiste, que es para lo que se busca.
const RECHAZADO_MS = 3 * 60_000;
const _rechazadoPor = new Map<string, Map<string, number>>();

function _anotarRechazo(kind: 'trip' | 'errand' | 'order', id: string, driverId: string): void {
  const key = `${kind}:${id}`;
  let m = _rechazadoPor.get(key);
  if (!m) { m = new Map(); _rechazadoPor.set(key, m); }
  m.set(driverId, Date.now() + RECHAZADO_MS);
  if (_rechazadoPor.size > 500) {
    const ahora = Date.now();
    for (const [k, v] of _rechazadoPor) {
      for (const [d, hasta] of v) if (hasta < ahora) v.delete(d);
      if (v.size === 0) _rechazadoPor.delete(k);
    }
  }
}

function _sinQuienLoSolto(
  kind: 'trip' | 'errand' | 'order',
  id: string,
  todos: NearbyDriver[],
): NearbyDriver[] {
  const rechazos = _rechazadoPor.get(`${kind}:${id}`);
  const candidatos = rechazos
    ? todos.filter((c) => (rechazos.get(c.driverId) ?? 0) < Date.now())
    : todos;
  const s = _soltadoPor.get(`${kind}:${id}`);
  if (!s) return candidatos;
  if (s.hasta < Date.now()) { _soltadoPor.delete(`${kind}:${id}`); return candidatos; }
  return candidatos.filter((c) => c.driverId !== s.driverId);
}

// ─── A quién se le ofreció qué, hace poco ────────────────────────────────────
//
// Sirve para una sola cosa: aceptar una oferta que ya NO está viva en memoria.
// Pasa cuando el conductor toca «Aceptar» justo después de que venció su turno
// y no había nadie más en la lista: el servicio sigue libre, él es el único que
// lo quiere, y rechazarlo lo dejaba otros treinta segundos sin nadie.
//
// Solo vale para quien de verdad recibió ESA oferta hace poco: sin esto,
// cualquiera con un id podría tomar un servicio saltándose el tipo de vehículo,
// sus preferencias y los bloqueos, que se miraron al armar la lista.
const OFERTA_TARDIA_MS = 90_000;
const _ofrecidoA = new Map<string, Map<string, number>>();

type ClaseServicio = 'trip' | 'errand' | 'order';

function _anotarOferta(kind: ClaseServicio, id: string, driverId: string): void {
  const key = `${kind}:${id}`;
  let m = _ofrecidoA.get(key);
  if (!m) { m = new Map(); _ofrecidoA.set(key, m); }
  m.set(driverId, Date.now());
  registrarOferta(kind, id, driverId);
  // Poda barata: no hace falta un temporizador para un mapa tan pequeño.
  if (_ofrecidoA.size > 500) {
    const corte = Date.now() - OFERTA_TARDIA_MS;
    for (const [k, v] of _ofrecidoA) {
      for (const [d, t] of v) if (t < corte) v.delete(d);
      if (v.size === 0) _ofrecidoA.delete(k);
    }
  }
}

function _olvidarOfertas(kind: ClaseServicio, id: string): void {
  _ofrecidoA.delete(`${kind}:${id}`);
}

/**
 * ¿Puede este conductor aceptar un servicio cuya oferta ya venció?
 *
 * Sí, si se cumplen las tres: nadie más tiene la oferta viva en este momento,
 * a él se le ofreció hace poco, y sigue libre (EN LÍNEA). Que el servicio siga
 * sin dueño lo decide después la escritura atómica en la base, no esto.
 */
export async function aceptacionTardia(
  kind: ClaseServicio,
  id: string,
  driverId: string,
): Promise<boolean> {
  const viva =
    kind === 'trip' ? activeOffers.has(id)
    : kind === 'errand' ? activeErrandOffers.has(id)
    : activeOrderOffers.has(id);
  if (viva) return false;
  const cuando = _ofrecidoA.get(`${kind}:${id}`)?.get(driverId);
  if (cuando == null || Date.now() - cuando > OFERTA_TARDIA_MS) return false;
  const d = await prisma.driver.findUnique({ where: { id: driverId }, select: { status: true } });
  // Ocupado solo vale si sigue pudiendo llevarse uno más: un encargo apilado
  // (ver `_sqlPedidoApilado`). Un viaje encadenado tardío NO: entre la oferta y
  // este momento ya pudo aceptar otro, y serían dos pasajeros a la vez.
  if (d?.status !== 'ONLINE' && !(kind !== 'trip' && await puedeApilarPedido(driverId))) {
    return false;
  }
  // Se la lleva él: la insistencia programada ya no hace falta.
  cancelSearchRetry(`${kind}:${id}`);
  return true;
}

/**
 * ¿Hay una búsqueda VIVA en memoria para este servicio? Es decir: alguien
 * tiene la oferta delante ahora mismo, o hay un reintento programado.
 *
 * La usa el barrido de rescate. Sin esta pregunta, el barrido reanudaba —o
 * cerraba— búsquedas que estaban funcionando: arrancaba un segundo ciclo
 * encima del primero (la misma oferta dos veces al mismo conductor, con dos
 * relojes pisándose) o cortaba los reintentos de un pedido solo porque se
 * había CREADO hacía más de media hora, que es lo normal en un restaurante.
 */
export function busquedaEnCurso(kind: ClaseServicio, id: string): boolean {
  const viva =
    kind === 'trip' ? activeOffers.has(id)
    : kind === 'errand' ? activeErrandOffers.has(id)
    : activeOrderOffers.has(id);
  return viva || searchRetries.has(`${kind}:${id}`);
}

/** Lo mismo para las claves que no son de este archivo (intermunicipal). */
export function reintentoPendiente(key: string): boolean {
  return searchRetries.has(key);
}

type NearbyDriver = {
  driverId: string;
  distanceMeters: number;
  /**
   * ¿Se le ofrece estando todavía en un viaje? La app lo presenta distinto —una
   * tarjeta pequeña sobre el viaje en curso, no una pantalla completa— porque
   * quien la va a mirar está conduciendo.
   */
  encadenado: boolean;
};

interface OfferState {
  tripId: string;
  candidates: NearbyDriver[];
  candidateIndex: number;
  currentDriverId: string;
  timeout: NodeJS.Timeout;
  // Origen y número de intento: hacen falta al agotar la lista de candidatos
  // para volver a buscar en vez de rendirse (ver _retryOrSurrenderTrip).
  originLat: number;
  originLng: number;
  attempt: number;
}

// tripId → active offer state (at most one offer per trip at a time)
const activeOffers = new Map<string, OfferState>();

// Injected by ws.handler.ts at startup — keeps this service free of WS internals.
let _sendToDriver: ((driverId: string, msg: Record<string, unknown>) => void) | null = null;
let _notifyTripUpdate: ((tripId: string) => Promise<void>) | null = null;
// Inyectado desde ws.handler para avisar al pasajero cuando no hay conductores.
// Evita un import circular con client.service (que ya importa este módulo).
let _onNoDrivers: ((tripId: string) => void) | null = null;

export function registerSendToDriver(
  fn: (driverId: string, msg: Record<string, unknown>) => void,
): void {
  _sendToDriver = fn;
}

export function registerNotifyTripUpdate(fn: (tripId: string) => Promise<void>): void {
  _notifyTripUpdate = fn;
}

export function registerOnNoDrivers(fn: (tripId: string) => void): void {
  _onNoDrivers = fn;
}

// ─── Geo query ────────────────────────────────────────────────────────────────

/** Tipo de solicitud a despachar: decide qué preferencia del conductor aplica. */
type ServiceKind = 'trip' | 'errand' | 'order';

/**
 * Tipos de vehículo válidos para un servicio pedido.
 *
 * Sale de la MISMA tabla que cotiza las categorías (`lib/tarifa-categoria.ts`).
 * Antes era un mapa aparte y TAXI y PARTICULAR compartían lista, así que un
 * viaje pedido como taxi se le ofrecía también a un particular. Mientras la app
 * no tenía botón de taxi eso no se notaba; en cuanto el pasajero elige "Taxi ·
 * tarifa autorizada", darle un particular es incumplir lo que se le ofreció —
 * y encima la pantalla decía "0 taxis cerca" mientras el despacho mandaba el
 * viaje a otra cosa, porque cada uno miraba una lista distinta.
 *
 * Envíos y mandados siguen aceptando cualquier vehículo: ahí no hay categoría
 * que prometer.
 */
function vehicleTypesForService(serviceType: string | null | undefined): string[] | null {
  const tarifa = tarifaDe(serviceType);
  return tarifa ? [...tarifa.tiposVehiculo] : null;
}

/**
 * Condición SQL que hace despachable a un conductor que TODAVÍA va en un viaje.
 *
 * Suelta porque la usan DOS consultas: la que elige a quién ofrecerle el
 * servicio y `disponibilidadPorTipoVehiculo`, que cuenta los vehículos cerca
 * para cotizarle al cliente. Esa segunda dice de sí misma que aplica
 * «EXACTAMENTE los mismos filtros que el despacho», y con razón: si contara de
 * otra forma, el cliente leería «no hay vehículos disponibles» mientras el
 * despacho sí tiene a quién ofrecérselo.
 */
function _sqlEncadenado(): Prisma.Sql {
  // ── Viajes encadenados ──────────────────────────────────────────────────────
  //
  // Un conductor que va llegando a dejar a su pasajero está, para efectos
  // prácticos, disponible dentro de tres minutos. Excluirlo por estar ON_TRIP
  // es lo que hacía que un servicio saliera a la vuelta de la esquina y él no
  // lo viera nunca — y es exactamente lo que Uber y DiDi resuelven encadenando.
  //
  // Se le ofrece SOLO si se cumple todo esto:
  //
  //   · lo tiene activado (`acceptsChained`, se puede apagar);
  //   · su viaje actual ya va EN CURSO — con el pasajero a bordo. Si todavía va
  //     de camino a recogerlo, encadenar sería empezar la casa por el tejado;
  //   · está a menos de `CHAIN_NEAR_DEST_M` del destino de ese viaje. Sin esto
  //     se le ofrecerían servicios al empezar una carrera de media hora y el
  //     nuevo pasajero esperaría todo ese rato;
  //   · y NO tiene ya otro servicio aceptado esperando. Uno en cola, no una
  //     pila: encadenar dos es prometer lo que no se puede cumplir.
  //
  // El `NOT EXISTS` cubre los tres tipos, porque el despacho está unificado y
  // el siguiente servicio bien puede ser un pedido detrás de un viaje.
  return Prisma.sql`(
    d."status" = 'ON_TRIP'
    AND d."acceptsChained" = true
    AND EXISTS (
      SELECT 1 FROM "trips" t
      WHERE t."driverId" = d."id"
        AND t."status" = 'IN_PROGRESS'
        AND t."destLat" IS NOT NULL AND t."destLng" IS NOT NULL
        AND ST_DWithin(
              d."geo",
              ST_SetSRID(ST_MakePoint(t."destLng", t."destLat"), 4326)::geography,
              ${CHAIN_NEAR_DEST_M}
            )
    )
    AND NOT EXISTS (
      SELECT 1 FROM "trips" t2
      WHERE t2."driverId" = d."id"
        -- SCHEDULED entra en la lista de lo que NO cuenta: es una reserva que
        -- apartó para mañana, no un servicio en curso. Sin esto, un taxista con
        -- la semana cuadrada no volvería a encadenar un solo viaje.
        AND t2."status" NOT IN ('IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'SCHEDULED')
    )
    AND NOT EXISTS (
      SELECT 1 FROM "orders" o
      WHERE o."driverId" = d."id" AND o."status" NOT IN ('DELIVERED', 'CANCELLED')
    )
    AND NOT EXISTS (
      SELECT 1 FROM "errands" e
      WHERE e."driverId" = d."id" AND e."status" NOT IN ('DELIVERED', 'CANCELLED')
    )
  )`;
}

/**
 * El repartidor que YA lleva encargos y puede llevarse otro.
 *
 * Para pedidos de comercio Y compras/mandados (quien llama decide: no se usa
 * en viajes). Un local tarda 20 o 30 minutos en preparar; mientras tanto el
 * repartidor deja hecho el pedido en otro, o recoge uno que ya está listo.
 *
 *   · lo tiene activado (`acceptsChained`, el mismo interruptor «Enlazar
 *     servicios» de los viajes encadenados: quien no quiere encadenar tampoco
 *     quiere apilar);
 *   · lo que tiene abierto son SOLO encargos (pedidos y mandados). Con un
 *     pasajero a bordo no se desvía a un local;
 *   · lleva al menos uno y menos de `PEDIDOS_SIMULTANEOS_MAX`, contando
 *     pedidos y mandados juntos. Más de tres y el último llega frío;
 *   · y está a menos de `PEDIDO_APILADO_RADIO_M` del local nuevo — cerca de
 *     verdad, no solo dentro del radio de búsqueda de 5 km.
 *
 * Sin punto (`lat` nulo) no mira la distancia: lo usa la aceptación tardía,
 * que solo pregunta si sigue pudiendo llevarse uno más.
 */
function _sqlPedidoApilado(lat: number | null, lng: number | null): Prisma.Sql {
  const cerca = lat == null || lng == null
    ? Prisma.empty
    : Prisma.sql`AND ST_DWithin(
        d."geo",
        ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography,
        ${PEDIDO_APILADO_RADIO_M}
      )`;
  return Prisma.sql`(
    d."status" = 'ON_TRIP'
    AND d."acceptsChained" = true
    AND NOT EXISTS (
      SELECT 1 FROM "trips" t
      WHERE t."driverId" = d."id"
        AND t."status" NOT IN ('COMPLETED', 'CANCELLED', 'SCHEDULED')
    )
    AND ${_sqlEncargosAbiertos()} BETWEEN 1 AND ${PEDIDOS_SIMULTANEOS_MAX - 1}
    ${cerca}
  )`;
}

/** Pedidos de comercio + mandados abiertos del repartidor `d`. */
function _sqlEncargosAbiertos(): Prisma.Sql {
  return Prisma.sql`(
    (SELECT count(*) FROM "orders" o
      WHERE o."driverId" = d."id" AND o."status" NOT IN ('DELIVERED', 'CANCELLED'))
    + (SELECT count(*) FROM "errands" e
      WHERE e."driverId" = d."id" AND e."status" NOT IN ('DELIVERED', 'CANCELLED'))
  )`;
}

/**
 * ¿Le cabe un encargo más? Lo mira quien ACEPTA un mandado: el despacho ya
 * solo se lo ofrece a quien puede llevarlo, pero entre la oferta y el toque
 * pudo aceptar otro, y pasarse del tope es como el último llega frío.
 */
export async function cabeOtroEncargo(driverId: string): Promise<boolean> {
  const r = await prisma.$queryRaw<Array<{ n: bigint | number }>>`
    SELECT ${_sqlEncargosAbiertos()} AS n FROM "drivers" d WHERE d."id" = ${driverId}`;
  return Number(r[0]?.n ?? 0) < PEDIDOS_SIMULTANEOS_MAX;
}

/** ¿Este repartidor ocupado puede llevarse un encargo más? (sin mirar distancia) */
export async function puedeApilarPedido(driverId: string): Promise<boolean> {
  const r = await prisma.$queryRaw<Array<{ ok: boolean }>>`
    SELECT ${_sqlPedidoApilado(null, null)} AS ok FROM "drivers" d WHERE d."id" = ${driverId}`;
  return r[0]?.ok === true;
}

/**
 * ¿Ya recoge (o va a recoger) un pedido en el local de este punto? Es lo que
 * le quita la penalización al repartidor ocupado: dos pedidos del mismo local
 * en una sola vuelta.
 */
function _sqlMismoLocal(lat: number, lng: number): Prisma.Sql {
  return Prisma.sql`(EXISTS (
    SELECT 1 FROM "orders" o JOIN "businesses" b ON b."id" = o."businessId"
    WHERE o."driverId" = d."id"
      AND o."status" IN ('DRIVER_TO_PICKUP', 'AT_PICKUP')
      AND b."lat" IS NOT NULL AND b."lng" IS NOT NULL
      AND ST_DWithin(
            ST_SetSRID(ST_MakePoint(b."lng", b."lat"), 4326)::geography,
            ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography,
            ${MISMO_LOCAL_M}
          )
  ) OR EXISTS (
    SELECT 1 FROM "errands" e
    WHERE e."driverId" = d."id"
      AND e."status" IN ('ACCEPTED', 'SHOPPING')
      AND e."pickupLat" IS NOT NULL AND e."pickupLng" IS NOT NULL
      AND ST_DWithin(
            ST_SetSRID(ST_MakePoint(e."pickupLng", e."pickupLat"), 4326)::geography,
            ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography,
            ${MISMO_LOCAL_M}
          )
  ))`;
}

/**
 * Disponibilidad por tipo de vehículo alrededor de un punto.
 *
 * La usa el selector de categorías del pasajero: para poder decir "Taxi · 3 min"
 * hace falta saber cuántos taxis hay cerca y a qué distancia está el más
 * próximo. Va en UNA consulta que agrupa por tipo en vez de una por categoría:
 * esta pantalla se abre en cada solicitud y se refresca sola.
 *
 * Aplica EXACTAMENTE los mismos filtros que el despacho (en línea, verificado,
 * documentos vigentes, acepta viajes, GPS fresco, radio). Si contara con otros,
 * la app prometería un taxi que el matching luego no le ofrecería a nadie.
 */
/**
 * Conductores que esta persona bloqueó, o que la bloquearon a ella.
 *
 * Vive en una función porque lo usan las DOS consultas del despacho: la que
 * ofrece el servicio y la que cuenta vehículos para cotizar. Si solo lo
 * aplicara una, el selector diría «1 taxi cerca» y el despacho no tendría a
 * quién ofrecérselo — el mismo desajuste que ya pasó con los encadenados.
 *
 * En las dos direcciones: cualquiera de los dos que haya bloqueado basta para
 * no volver a emparejarlos. Sin `userId` no filtra nada, en vez de excluir a
 * todo el mundo.
 */
function _sqlBloqueos(userId: string | null): Prisma.Sql {
  if (userId == null || userId === '') return Prisma.empty;
  return Prisma.sql`AND NOT EXISTS (
    SELECT 1 FROM "user_blocks" b
    WHERE (b."blockerKind" = 'client' AND b."blockerId" = ${userId}
           AND b."blockedKind" = 'driver' AND b."blockedId" = d."id")
       OR (b."blockerKind" = 'driver' AND b."blockerId" = d."id"
           AND b."blockedKind" = 'client' AND b."blockedId" = ${userId})
  )`;
}

export async function disponibilidadPorTipoVehiculo(
  originLat: number,
  originLng: number,
  radiusMeters: number = SEARCH_RADIUS_M,
  freshnessSeconds: number = GEO_FRESHNESS_S,
  userId: string | null = null,
): Promise<Map<string, { cuantos: number; distanciaMinM: number }>> {
  const verifiedFilter = pilotSkipVerification()
    ? Prisma.empty
    : Prisma.sql`AND d."isVerified" = true`;
  const complianceFilter = docKillSwitchEnforced()
    ? Prisma.sql`AND d."complianceStatus"::text <> 'BLOCKED'`
    : Prisma.empty;

  const rows = await prisma.$queryRaw<Array<{ tipo: string; cuantos: bigint; min_m: number }>>`
    SELECT v."type"::text AS tipo,
           COUNT(DISTINCT d."id") AS cuantos,
           MIN(ST_Distance(
             d."geo",
             ST_SetSRID(ST_MakePoint(${originLng}, ${originLat}), 4326)::geography
           )) AS min_m
    FROM "drivers" d
    JOIN "vehicles" v ON v."driverId" = d."id" AND v."isActive" = true
    WHERE d."geo" IS NOT NULL
      AND (d."status" = 'ONLINE' OR ${_sqlEncadenado()})
      AND d."acceptsTrips" = true
      ${verifiedFilter}
      ${complianceFilter}
      ${_sqlBloqueos(userId)}
      AND d."lastSeenAt" >= now() - ${freshnessSeconds} * INTERVAL '1 second'
      AND ST_DWithin(
            d."geo",
            ST_SetSRID(ST_MakePoint(${originLng}, ${originLat}), 4326)::geography,
            ${radiusMeters}
          )
    GROUP BY v."type"`;

  const mapa = new Map<string, { cuantos: number; distanciaMinM: number }>();
  for (const r of rows) {
    mapa.set(r.tipo, { cuantos: Number(r.cuantos), distanciaMinM: Number(r.min_m) });
  }
  return mapa;
}

/**
 * Exportada para que la prueba E2E pueda comprobar las reglas del encadenado
 * una a una. Dentro del servidor sigue usándose solo desde los ciclos de oferta.
 */
export async function findNearestAvailableDrivers(
  originLat: number,
  originLng: number,
  radiusMeters: number,
  maxResults: number,
  freshnessSeconds: number,
  serviceKind: ServiceKind,
  vehicleTypes: string[] | null = null,
  userId: string | null = null,
): Promise<NearbyDriver[]> {
  // All parameters come from internal constants or trusted DB data — no user strings.
  // freshnessSeconds * INTERVAL '1 second' uses PostgreSQL's integer×interval operator.
  // Preferencias de servicio: cada tipo solo se ofrece a conductores que lo
  // aceptan (accepts*); el patrón (kind != X OR col) evita SQL dinámico.
  // Filtro de vehículo: si se pide carro/moto, solo conductores con ese tipo de
  // vehículo activo (EXISTS sobre vehicles). vehicleTypes viene de un mapa fijo.
  const vehicleFilter =
    vehicleTypes && vehicleTypes.length > 0
      ? Prisma.sql`AND EXISTS (
          SELECT 1 FROM "vehicles" v
          WHERE v."driverId" = d."id" AND v."isActive" = true
            AND v."type"::text IN (${Prisma.join(vehicleTypes)})
        )`
      : Prisma.empty;

  // Piloto: se puede despachar a conductores aún no verificados (default off →
  // en producción se exige d."isVerified" = true como siempre).
  const verifiedFilter = pilotSkipVerification()
    ? Prisma.empty
    : Prisma.sql`AND d."isVerified" = true`;

  // Kill-switch documental: con DOC_KILL_SWITCH_ENFORCE=true, un conductor con
  // documentos obligatorios vencidos (BLOCKED) se cae del matching.
  const complianceFilter = docKillSwitchEnforced()
    ? Prisma.sql`AND d."complianceStatus"::text <> 'BLOCKED'`
    : Prisma.empty;

  // Bloqueos entre personas: es lo que convierte el botón «Bloquear» en algo
  // real. Sin este filtro sería una fila en una tabla que nadie lee y el
  // despacho volvería a emparejarlos a la primera. Ver `_sqlBloqueos`.
  const bloqueos = _sqlBloqueos(userId);

  const encadenado = _sqlEncadenado();
  // Encargos apilados: pedidos de comercio y compras/mandados, nunca viajes.
  const apilado = serviceKind === 'order' || serviceKind === 'errand'
    ? _sqlPedidoApilado(originLat, originLng)
    : Prisma.sql`false`;
  const penalizacion = serviceKind === 'order' || serviceKind === 'errand'
    ? Prisma.sql`CASE WHEN d."status" = 'ON_TRIP' AND NOT ${_sqlMismoLocal(originLat, originLng)}
                      THEN ${PEDIDO_APILADO_PENALIZACION_M} ELSE 0 END`
    : Prisma.sql`0`;

  const rows = await prisma.$queryRaw<
    Array<{ driver_id: string; distance_m: number; en_viaje: boolean }>
  >`
    SELECT d."id" AS driver_id,
           d."status" = 'ON_TRIP' AS en_viaje,
           ST_Distance(
             d."geo",
             ST_SetSRID(ST_MakePoint(${originLng}, ${originLat}), 4326)::geography
           ) AS distance_m
    FROM "drivers" d
    WHERE d."geo" IS NOT NULL
      AND (d."status" = 'ONLINE' OR ${encadenado} OR ${apilado})
      ${verifiedFilter}
      ${complianceFilter}
      AND (${serviceKind} != 'trip' OR d."acceptsTrips" = true)
      AND (${serviceKind} != 'errand' OR d."acceptsErrands" = true)
      AND (${serviceKind} != 'order' OR d."acceptsOrders" = true)
      ${vehicleFilter}
      ${bloqueos}
      AND d."lastSeenAt" >= now() - ${freshnessSeconds} * INTERVAL '1 second'
      AND ST_DWithin(
            d."geo",
            ST_SetSRID(ST_MakePoint(${originLng}, ${originLat}), 4326)::geography,
            ${radiusMeters}
          )
    -- Postgres no deja usar el alias dentro de una expresión del ORDER BY:
    -- se repite la distancia.
    ORDER BY ST_Distance(
               d."geo",
               ST_SetSRID(ST_MakePoint(${originLng}, ${originLat}), 4326)::geography
             ) + ${penalizacion} ASC
    LIMIT ${maxResults}`;
  return rows.map((r) => ({
    driverId: r.driver_id,
    distanceMeters: Number(r.distance_m),
    encadenado: r.en_viaje === true,
  }));
}

/**
 * Posiciones anónimas de conductores ONLINE y frescos alrededor del cliente,
 * para pintar los vehículos cercanos en el mapa del home (solo coordenadas,
 * sin identidad del conductor).
 */
/**
 * Identificador OPACO y rotatorio de un conductor para el mapa del cliente.
 *
 * La app necesita reconocer al mismo vehículo entre dos refrescos para
 * deslizarlo de una posición a la siguiente (si no, los carros saltan cada 15
 * segundos) y para calcular hacia dónde mira. Mandar el id real diría quién es
 * cada punto; este hash no dice nada por sí solo y además CAMBIA cada día, así
 * que no se puede seguir a un vehículo concreto de una jornada a otra.
 */
function _idOpaco(driverId: string): string {
  const dia = Math.floor(Date.now() / 86_400_000);
  return createHash('sha256').update(`${driverId}:${dia}`).digest('hex').slice(0, 12);
}

export async function getNearbyDriverPositions(
  lat: number,
  lng: number,
): Promise<Array<{ id: string; lat: number; lng: number; vehicleType: string }>> {
  const rows = await prisma.$queryRaw<
    Array<{ id: string; lat: number; lng: number; vehicleType: string | null }>
  >`
    SELECT d."id"                  AS id,
           ST_Y(d."geo"::geometry) AS lat,
           ST_X(d."geo"::geometry) AS lng,
           v."type"::text          AS "vehicleType"
    FROM "drivers" d
    LEFT JOIN LATERAL (
      SELECT "type" FROM "vehicles"
      WHERE "driverId" = d."id" AND "isActive" = true
      LIMIT 1
    ) v ON true
    WHERE d."geo" IS NOT NULL
      AND d."status" = 'ONLINE'
      ${pilotSkipVerification() ? Prisma.empty : Prisma.sql`AND d."isVerified" = true`}
      AND d."lastSeenAt" >= now() - ${GEO_FRESHNESS_S} * INTERVAL '1 second'
      AND ST_DWithin(
            d."geo",
            ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography,
            ${SEARCH_RADIUS_M}
          )
    LIMIT 25`;
  return rows.map((r) => ({
    id: _idOpaco(r.id),
    lat: Number(r.lat),
    lng: Number(r.lng),
    vehicleType: r.vehicleType ?? 'PARTICULAR',
  }));
}

// ─── TripRequestDTO builder ───────────────────────────────────────────────────

/**
 * La oferta tal y como la ve el conductor.
 *
 * Exportada porque las RESERVAS la necesitan igual: cuando llega la hora de una
 * reserva apartada no hay ciclo de oferta —el conductor ya se comprometió—,
 * pero su app construye el viaje activo a partir de exactamente esta forma. Si
 * se armara otra parecida, las dos se separarían en cuanto se tocara una.
 */
export async function buildTripRequestDTO(tripId: string): Promise<TripRequestDTO | null> {
  const trip = await prisma.trip.findUnique({
    where: { id: tripId },
    include: { passenger: true },
  });
  if (!trip || !trip.passenger) return null;
  return {
    id: trip.id,
    passenger: {
      id: trip.passenger.id,
      name: trip.passenger.name ?? 'Pasajero',
      // La nota REAL del pasajero, la que le pusieron sus conductores
      // anteriores. Null mientras nadie lo haya calificado: aquí había un 5,0
      // escrito a mano, así que el conductor veía la misma nota perfecta de
      // todo el mundo en la pantalla con la que decide si acepta la carrera.
      rating: trip.passenger.rating,
      verified: trip.passenger.kycStatus === 'VERIFIED',
    },
    origin: { lat: trip.originLat, lng: trip.originLng, address: trip.originAddress },
    destination: { lat: trip.destLat, lng: trip.destLng, address: trip.destAddress },
    distanceKm: trip.distanceKm ?? 0,
    estimatedMinutes: trip.etaMinutes ?? 0,
    estimatedFare: trip.estimatedFare,
    // Tipo de servicio: el conductor lo necesita para saber si es un ENVÍO
    // (requiere foto de recogida/entrega) vs un viaje de pasajero.
    serviceType: trip.serviceType,
    // Si esa tarifa la fija el decreto. La app lo deducía de que el servicio
    // fuera TAXI, y eso es cierto solo si el decreto está cargado.
    tarifaRegulada: conCiudad(trip.citySlug, () => tarifaDe(trip.serviceType)?.regulada ?? false),
    // Cómo le van a pagar. Va en la OFERTA, no después: quien acepta esperando
    // efectivo y se encuentra con una transferencia no puede dar cambio ni
    // cuadrar su caja, y a esas alturas ya no puede rechazarla.
    paymentMethod: trip.paymentMethod ?? undefined,
    // El aviso lo redacta el servidor, no la app. Así, al añadir un método de
    // pago, el conductor que no haya actualizado ve el texto correcto en vez
    // de un hueco en blanco donde debería decir cómo le pagan.
    paymentNote: metodoPorValor(trip.paymentMethod)?.avisoAlConductor ?? undefined,
    // El cupón del pasajero. Su tarifa NO baja —el descuento lo pone la
    // plataforma— pero en efectivo recibe en la mano menos, y tiene que
    // saberlo antes de aceptar, no al cuadrar la caja.
    promoDiscount: trip.promoDiscount ?? undefined,
    cobraAlPasajero:
      totalPasajero(trip.estimatedFare, trip.promoDiscount) ?? undefined,
    // Por dónde pasa. En la OFERTA, por el mismo motivo que el método de pago:
    // tres desvíos cambian el viaje que se está aceptando, y una vez aceptado
    // ya no se puede rechazar.
    stops: stopsFromDb(trip.stops),
    // El AVISO de que hace falta el código, nunca el código.
    requiresBoardingPin: !!trip.boardingPin,
    ...(trip.passengerNote ? { passengerNote: trip.passengerNote } : {}),
  };
}

// ─── Offer cycle ──────────────────────────────────────────────────────────────

/**
 * Entry point — called from requestClientTrip after the Trip row is created.
 * Fire-and-forget from the caller's perspective.
 */
export async function startMatchingCycle(
  tripId: string,
  originLat: number,
  originLng: number,
  attempt = 0,
): Promise<void> {
  // Filtra por tipo de vehículo pedido (carro vs moto) para no ofrecer "al azar".
  const trip = await prisma.trip.findUnique({
    where: { id: tripId },
    select: { serviceType: true, passengerId: true },
  });
  const vehicleTypes = vehicleTypesForService(trip?.serviceType);
  const candidates = _sinQuienLoSolto('trip', tripId, await findNearestAvailableDrivers(
    originLat,
    originLng,
    SEARCH_RADIUS_M,
    MAX_CANDIDATES,
    GEO_FRESHNESS_S,
    'trip',
    vehicleTypes,
    trip?.passengerId ?? null,
  ));
  if (candidates.length === 0) {
    console.log(
      `[Matching] Sin conductores a ${SEARCH_RADIUS_M} m del viaje ${tripId} ` +
      `(intento ${attempt + 1}/${TRIP_MAX_RETRIES})`,
    );
    // Nadie en línea: se despierta a quien cerró la app cerca. En cada intento;
    // la ráfaga la frena el propio aviso.
    void despertarConductoresCercanos('trip', originLat, originLng, tripId, vehicleTypes);
    _retryOrSurrenderTrip(tripId, originLat, originLng, attempt);
    return;
  }
  await _offerToCandidate(tripId, candidates, 0, originLat, originLng, attempt);
}

/**
 * Insiste un rato con el viaje y, agotado el minuto, avisa al pasajero.
 *
 * La ventana es corta a propósito (ver TRIP_MAX_RETRIES): quien está esperando
 * en la calle necesita saber pronto si tiene que buscar otra cosa. Pero
 * rendirse al primer intento —lo que se hacía— le decía "no hay conductores"
 * con carros a cuatro cuadras que simplemente no habían reportado su posición
 * en ese segundo.
 */
function _retryOrSurrenderTrip(
  tripId: string,
  originLat: number,
  originLng: number,
  attempt: number,
): void {
  const sigue = scheduleSearchRetry(
    `trip:${tripId}`,
    attempt,
    (n) => { void startMatchingCycle(tripId, originLat, originLng, n); },
    true, // ventana corta
  );
  if (!sigue) void _notifyTripNoDriver(tripId);
}

async function _offerToCandidate(
  tripId: string,
  candidates: NearbyDriver[],
  index: number,
  originLat: number,
  originLng: number,
  attempt: number,
): Promise<void> {
  if (index >= candidates.length) {
    // Todos declinaron o dejaron pasar el tiempo. No es lo mismo que "no hay
    // nadie": puede haber otro conductor conectándose ahora, así que se vuelve
    // a barrer dentro de la ventana corta antes de darle la mala noticia al
    // pasajero.
    console.log(
      `[Matching] Los ${candidates.length} candidatos del viaje ${tripId} no tomaron la oferta`,
    );
    _retryOrSurrenderTrip(tripId, originLat, originLng, attempt);
    return;
  }

  const candidate = candidates[index]!;

  // Guard: trip must still be SEARCHING (may have been cancelled in the meantime)
  const current = await prisma.trip.findUnique({
    where: { id: tripId },
    select: { status: true },
  });
  if (!current || current.status !== 'SEARCHING') return;

  const dto = await buildTripRequestDTO(tripId);
  if (!dto) return;

  const timeout = setTimeout(() => {
    void onDriverDeclineOrTimeout(tripId);
  }, OFFER_ESPERA_MS);

  activeOffers.set(tripId, {
    tripId,
    candidates,
    candidateIndex: index,
    currentDriverId: candidate.driverId,
    timeout,
    originLat,
    originLng,
    attempt,
  });

  _anotarOferta('trip', tripId, candidate.driverId);
  _sendToDriver?.(candidate.driverId, {
    type: 'trip_request',
    trip: dto,
    // Va todavía en un viaje: la app lo enseña como "siguiente viaje".
    chained: candidate.encadenado,
  });
  // Push FCM en paralelo al WS: despierta la app si está en background.
  void sendPushToDriver(candidate.driverId, {
    title: 'Nueva solicitud de viaje',
    body: `${dto.distanceKm.toFixed(1)} km · tarifa estimada $${Math.round(dto.estimatedFare)}`,
    data: { type: 'trip_request', tripId },
  });
  console.log(
    `[Matching] Offered trip ${tripId} to driver ${candidate.driverId} ` +
      `(${Math.round(candidate.distanceMeters)}m away, candidate ${index + 1}/${candidates.length})`,
  );
}

/**
 * Called when the current offer driver declines or the 15-second window expires.
 * Advances to the next candidate.  If `driverId` is provided, the state is only
 * advanced when it matches the currently-pending driver (prevents stale timeouts
 * from advancing after an accept has already cleared the offer).
 */
export async function onDriverDeclineOrTimeout(
  tripId: string,
  driverId?: string,
): Promise<void> {
  const state = activeOffers.get(tripId);
  if (!state) return;
  if (driverId && state.currentDriverId !== driverId) return;
  clearTimeout(state.timeout);
  activeOffers.delete(tripId);
  // Con [driverId] lo rechazó él; sin él, se le pasó el tiempo.
  if (driverId) _anotarRechazo('trip', tripId, driverId);
  await _offerToCandidate(
    tripId, state.candidates, state.candidateIndex + 1,
    state.originLat, state.originLng, state.attempt,
  );
}

/**
 * Called when the offered driver sends `accept { tripId }`.
 *
 * Transactionally verifies the trip is still SEARCHING and flips it to ACCEPTED.
 * Returns `true` on success, `false` if the offer is stale (wrong driver, already
 * accepted by someone else, or cancelled).
 */
export async function onDriverAccept(tripId: string, driverId: string): Promise<boolean> {
  const state = activeOffers.get(tripId);
  if (state && state.currentDriverId === driverId) {
    clearTimeout(state.timeout);
    activeOffers.delete(tripId);
  } else if (!(await aceptacionTardia('trip', tripId, driverId))) {
    // Otro tiene la oferta delante, o a este nunca se le ofreció.
    return false;
  }
  // Alguien lo tomó: se corta la insistencia. Sin esto, el temporizador seguía
  // vivo y volvía a barrer un viaje que ya tiene conductor.
  cancelSearchRetry(`trip:${tripId}`);

  // Despacho de pool abierto: el viaje queda SELLADO con la empresa del conductor
  // (operatorId) si está afiliado, para trazabilidad legal y liquidación. Los
  // conductores independientes dejan operatorId en null.
  const driverInfo = await prisma.driver.findUnique({
    where: { id: driverId },
    select: { operatorId: true },
  });

  const updated = await prisma.$transaction(async (tx) => {
    const current = await tx.trip.findUnique({
      where: { id: tripId },
      select: { status: true },
    });
    if (!current || current.status !== 'SEARCHING') return null;
    return tx.trip.update({
      where: { id: tripId },
      data: {
        status: 'ACCEPTED',
        driverId,
        acceptedAt: new Date(),
        ...(driverInfo?.operatorId ? { operatorId: driverInfo.operatorId } : {}),
      },
    });
  });

  if (!updated) return false;
  _olvidarOfertas('trip', tripId);

  await prisma.driver.update({
    where: { id: driverId },
    data: { status: DriverStatus.ON_TRIP },
  });

  if (_notifyTripUpdate) await _notifyTripUpdate(tripId);

  if (updated.passengerId) {
    // Encadenado: todavía lleva a otro pasajero. Decirle «va en camino» con
    // la voz y el carro yendo hacia otro lado se lee como que no viene.
    const enCola = await conductorTerminandoOtroViaje(updated);
    void sendPushToClient(updated.passengerId, {
      title: 'Conductor asignado',
      body: enCola
        ? 'Tu conductor está terminando un viaje cerca y luego va por ti.'
        : 'Tu conductor está en camino. Abre la app para seguirlo en el mapa.',
      data: { type: 'trip_accepted', tripId },
      // En un envío quien va en camino es por el paquete: no hay frase para
      // eso, así que suena el aviso de siempre. Encadenado, tampoco.
      ...(updated.serviceType === 'ENVIOS' || enCola
        ? {}
        : { voz: 'conductor_en_camino' as const }),
    });
  }

  console.log(`[Matching] Driver ${driverId} accepted trip ${tripId}`);
  return true;
}

// ─── Errand offer cycle (mandados) ─────────────────────────────────────────────
//
// Misma mecánica que los viajes: el mandado se ofrece a un conductor cercano a
// la vez, con timeout de 15s y fallback al siguiente candidato. Reutiliza la
// búsqueda geoespacial (findNearestAvailableDrivers) y el canal _sendToDriver ya
// registrado por ws.handler. La escritura en BD y la notificación al cliente las
// hace errand.service tras la aceptación; aquí solo gestionamos la oferta.

interface ErrandOfferState {
  errandId: string;
  candidates: NearbyDriver[];
  candidateIndex: number;
  currentDriverId: string;
  timeout: NodeJS.Timeout;
  // Contexto para seguir insistiendo si todos los cercanos dejan pasar la
  // oferta: sin esto, agotar los candidatos volvía a ser un callejón sin salida.
  retry?: { pickupLat: number; pickupLng: number; attempt: number };
}

const activeErrandOffers = new Map<string, ErrandOfferState>();

/**
 * Punto de entrada — se llama desde la ruta /client/errands/request tras crear
 * el mandado. Fire-and-forget. [pickupLat]/[pickupLng] anclan la búsqueda de
 * conductores cercanos (el cliente envía su ubicación; si no, centro de Pamplona).
 */
export async function startErrandMatchingCycle(
  errandId: string,
  pickupLat: number,
  pickupLng: number,
  attempt = 0,
): Promise<void> {
  // Pudo aceptarse o cancelarse entre reintentos.
  const estado = await getErrandOfferInfo(errandId);
  if (!estado || estado.status !== 'searching') {
    cancelSearchRetry(`errand:${errandId}`);
    return;
  }

  const duenoMandado = await prisma.errand.findUnique({
    where: { id: errandId },
    select: { userId: true, dropoffLat: true, dropoffLng: true },
  });
  const buscarCercaDe = async (lat: number, lng: number) => _sinQuienLoSolto('errand', errandId,
    await findNearestAvailableDrivers(
      lat,
      lng,
      SEARCH_RADIUS_M,
      MAX_CANDIDATES,
      GEO_FRESHNESS_S,
      'errand',
      null,
      duenoMandado?.userId ?? null,
    ));
  let candidates = await buscarCercaDe(pickupLat, pickupLng);
  // SEGUNDO SITIO: la puerta del cliente. El punto de recogida de una compra
  // lo puso un geocodificador a partir de la dirección del local y puede
  // estar a kilómetros de donde de verdad queda; el de entrega lo eligió una
  // persona que está ahí. Si cerca de la recogida no hay nadie, quien esté
  // cerca del cliente puede ir: lee la dirección del local en la oferta.
  if (candidates.length === 0) {
    const entrega = { lat: duenoMandado?.dropoffLat ?? NaN, lng: duenoMandado?.dropoffLng ?? NaN };
    if (puntoValido(entrega) && !mismoSitio(entrega, { lat: pickupLat, lng: pickupLng })) {
      candidates = await buscarCercaDe(entrega.lat, entrega.lng);
      if (candidates.length > 0) {
        console.log(
          `[Matching] Mandado ${errandId}: nadie cerca de la recogida; se ofrece a quien está ` +
            'cerca de la entrega',
        );
      }
    }
  }
  if (candidates.length === 0) {
    console.log(
      `[Matching] No drivers available within ${SEARCH_RADIUS_M}m for errand ${errandId} ` +
        `(intento ${attempt + 1}/${MAX_SEARCH_RETRIES})`,
    );
    // La ráfaga la frena el propio aviso (uno cada pocos minutos por conductor).
    void despertarConductoresCercanos('errand', pickupLat, pickupLng, errandId);
    _retryOrSurrenderErrand(errandId, pickupLat, pickupLng, attempt);
    return;
  }
  await _offerErrandToCandidate(errandId, candidates, 0, { pickupLat, pickupLng, attempt });
}

/**
 * Cierra la búsqueda de un servicio sin ofrecérselo a nadie más: avisa a las
 * partes por el mismo camino que cuando se agotan los reintentos.
 *
 * Lo usa la recuperación del arranque con los servicios que llevan demasiado
 * tiempo colgados. Reanudarles el ciclo sería peor que no hacer nada: mandarle
 * un conductor a alguien que pidió el viaje hace tres horas y ya se fue.
 */
export function rendirBusqueda(kind: 'trip' | 'errand' | 'order', id: string): void {
  cancelSearchRetry(`${kind}:${id}`);
  switch (kind) {
    case 'trip': void _notifyTripNoDriver(id); break;
    case 'errand': void _notifyErrandNoDriver(id); break;
    case 'order': void _notifyOrderNoDriver(id); break;
  }
}

/** Insiste con el mandado y, agotados los intentos, se lo dice al cliente. */
function _retryOrSurrenderErrand(
  errandId: string,
  pickupLat: number,
  pickupLng: number,
  attempt: number,
): void {
  const sigue = scheduleSearchRetry(`errand:${errandId}`, attempt, (n) => {
    void startErrandMatchingCycle(errandId, pickupLat, pickupLng, n);
  });
  if (!sigue) void _notifyErrandNoDriver(errandId);
}

/**
 * Se acabaron los candidatos para un viaje urbano.
 *
 * Además del aviso por WebSocket que ya existía —que solo ve quien tiene la app
 * abierta—, va un push: el pasajero pidió un taxi, bloqueó el teléfono y se
 * quedó esperando en la calle. Sin esto se entera cuando vuelve a abrir la app
 * y encuentra el viaje cancelado sin explicación, y lo primero que piensa es
 * que le cobraron.
 */
async function _notifyTripNoDriver(tripId: string): Promise<void> {
  _onNoDrivers?.(tripId);
  const t = await prisma.trip.findUnique({
    where: { id: tripId },
    select: { passengerId: true, driverId: true },
  });
  // Si alguien aceptó entre medias, no hay nada que lamentar.
  if (!t || t.driverId != null || !t.passengerId) return;
  const aviso = avisoSinConductor();
  void sendPushToClient(t.passengerId, {
    title: aviso.title,
    body: aviso.body,
    data: { type: aviso.type, tripId },
  });
}

async function _notifyErrandNoDriver(errandId: string): Promise<void> {
  const e = await prisma.errand.findUnique({
    where: { id: errandId },
    select: { userId: true, driverId: true, requestRef: true },
  });
  if (!e || e.driverId != null || !e.userId) return;

  // Una sola vez: ver `IntercityBooking.noDriverNotifiedAt` en el esquema. El
  // mandado sigue abierto (el cliente decide si cancela o espera), así que el
  // barrido lo vuelve a ver cada cinco minutos.
  const marca = await prisma.errand.updateMany({
    where: { id: errandId, noDriverNotifiedAt: null },
    data: { noDriverNotifiedAt: new Date() },
  });
  if (marca.count === 0) return;

  console.log(`[Matching] Sin conductor para el mandado ${errandId} tras agotar los reintentos`);
  // Al que tiene la pantalla abierta también: el push lo ve quien la cerró.
  void avisarEstadoMandado(errandId);
  void sendPushToClient(e.userId, {
    title: 'No encontramos quien haga tu mandado',
    body: `Nadie disponible por ahora para ${e.requestRef}. Puedes cancelarlo o intentar más tarde.`,
    data: { type: 'errand_no_driver', errandId },
  });
}

async function _offerErrandToCandidate(
  errandId: string,
  candidates: NearbyDriver[],
  index: number,
  retry?: { pickupLat: number; pickupLng: number; attempt: number },
): Promise<void> {
  if (index >= candidates.length) {
    console.log(`[Matching] All ${candidates.length} candidates exhausted for errand ${errandId}`);
    // Puede que en 30 s haya otro conductor conectado.
    if (retry) _retryOrSurrenderErrand(errandId, retry.pickupLat, retry.pickupLng, retry.attempt);
    return;
  }

  const candidate = candidates[index]!;

  // El mandado debe seguir en búsqueda (pudo cancelarse o aceptarse entretanto).
  const info = await getErrandOfferInfo(errandId);
  if (!info || info.status !== 'searching') return;

  const timeout = setTimeout(() => {
    void onErrandDeclineOrTimeout(errandId);
  }, OFFER_ESPERA_MS);

  activeErrandOffers.set(errandId, {
    errandId,
    candidates,
    candidateIndex: index,
    currentDriverId: candidate.driverId,
    timeout,
    retry,
  });

  _anotarOferta('errand', errandId, candidate.driverId);
  _sendToDriver?.(candidate.driverId, {
    type: 'errand_request',
    errand: info.dto,
    chained: candidate.encadenado,
  });
  // Push FCM en paralelo al WS: despierta la app si está en background.
  void sendPushToDriver(candidate.driverId, {
    title: 'Nuevo mandado disponible',
    body: info.dto.description,
    data: { type: 'errand_request', errandId },
  });
  console.log(
    `[Matching] Offered errand ${errandId} to driver ${candidate.driverId} ` +
      `(${Math.round(candidate.distanceMeters)}m away, candidate ${index + 1}/${candidates.length})`,
  );
}

/**
 * Avanza al siguiente candidato cuando el conductor actual rechaza o expira la
 * ventana de 15s. Si se pasa [driverId], solo avanza cuando coincide con el
 * conductor pendiente (evita que un timeout viejo avance tras una aceptación).
 */
export async function onErrandDeclineOrTimeout(
  errandId: string,
  driverId?: string,
): Promise<void> {
  const state = activeErrandOffers.get(errandId);
  if (!state) return;
  if (driverId && state.currentDriverId !== driverId) return;
  clearTimeout(state.timeout);
  activeErrandOffers.delete(errandId);
  // Con [driverId] lo rechazó él; sin él, se le pasó el tiempo.
  if (driverId) _anotarRechazo('errand', errandId, driverId);
  await _offerErrandToCandidate(errandId, state.candidates, state.candidateIndex + 1, state.retry);
}

/**
 * Cierra el ciclo de oferta cuando el conductor ofertado acepta el mandado.
 * Devuelve true solo si ese conductor era el que tenía la oferta activa (evita
 * que una aceptación tardía/duplicada gane tras un timeout). La escritura en BD
 * y la notificación al cliente las realiza errand.service.
 */
export function onErrandAccept(errandId: string, driverId: string): boolean {
  const state = activeErrandOffers.get(errandId);
  if (!state || state.currentDriverId !== driverId) return false;
  clearTimeout(state.timeout);
  activeErrandOffers.delete(errandId);
  cancelSearchRetry(`errand:${errandId}`);
  _olvidarOfertas('errand', errandId);
  return true;
}

// ─── Order offer cycle (pedidos a negocios) ─────────────────────────────────────
//
// Mismo patrón que viajes y mandados: oferta secuencial a repartidores cercanos
// con timeout de 15s y fallback al siguiente. Antes los pedidos se "entregaban"
// con una simulación server-side (MOCK_DRIVERS): ahora se despachan a
// repartidores reales en línea. La escritura en BD (acceptClientOrder) y la
// notificación al cliente las hace client.service tras la aceptación.

interface OrderOfferState {
  orderId: string;
  candidates: NearbyDriver[];
  candidateIndex: number;
  currentDriverId: string;
  timeout: NodeJS.Timeout;
  /** Intento de búsqueda en curso, para no reiniciar la cuenta al declinar. */
  attempt: number;
}

const activeOrderOffers = new Map<string, OrderOfferState>();

/**
 * ¿Hay un repartidor mirando la oferta de este pedido AHORA MISMO?
 *
 * «Listo para recoger» vuelve a buscar —es cuando de verdad hace falta
 * alguien—, pero si la búsqueda del «aceptar» todavía está ofreciéndolo, otro
 * ciclo encima le mandaba la MISMA oferta al mismo repartidor dos veces y
 * dejaba dos temporizadores pisándose el turno.
 */
export function hayOfertaDePedidoActiva(orderId: string): boolean {
  return activeOrderOffers.has(orderId);
}

/**
 * Punto de entrada — se llama desde POST /client/orders tras crear el pedido.
 * Fire-and-forget. El matching se ancla a las coordenadas del negocio (donde
 * el repartidor debe recoger); sin coords, al centro de Pamplona.
 */
export async function startOrderMatchingCycle(orderId: string, attempt = 0): Promise<void> {
  const info = await getOrderOfferInfo(orderId);
  if (!info) return;
  // El pedido pudo cancelarse o conseguir repartidor entre reintento y
  // reintento: no hay nada que buscar.
  // Los estados desde los que se despacha viven en lib/estado-pedido.ts: la
  // última milla entra en juego desde AT_DESTINATION_HUB, y con la comparación
  // escrita aquí a mano la oferta no salía nunca.
  if (!esDespachable(info.status) || info.hasDriver) {
    cancelSearchRetry(`order:${orderId}`);
    return;
  }

  // ── Y QUE EL PEDIDO SE REPARTA ────────────────────────────────────────
  //
  // Un pedido EN MESA o PARA LLEVAR no tiene repartidor NUNCA, así que se
  // queda en PREPARING sin conductor para siempre — que es exactamente la
  // forma de un pedido «atascado». El barrido de rescate los veía así y los
  // mandaba al despacho en cada pasada: el comensal pedía desde su mesa y la
  // oferta le llegaba a un repartidor, que iba al local a recoger un plato
  // ya servido. Pasó en producción, con foto de entrega y firma.
  //
  // La guarda va AQUÍ y no solo en quien llama, porque hay cuatro sitios que
  // arrancan este ciclo y cualquiera nuevo volvería a caer.
  if (!seDespacha(info.mode)) {
    cancelSearchRetry(`order:${orderId}`);
    return;
  }

  const duenoPedido = await prisma.order.findUnique({
    where: { id: orderId },
    select: { userId: true },
  });
  const candidates = _sinQuienLoSolto('order', orderId, await findNearestAvailableDrivers(
    info.lat,
    info.lng,
    SEARCH_RADIUS_M,
    MAX_CANDIDATES,
    GEO_FRESHNESS_S,
    'order',
    null,
    duenoPedido?.userId ?? null,
  ));
  if (candidates.length === 0) {
    console.log(
      `[Matching] No drivers available within ${SEARCH_RADIUS_M}m for order ${orderId} ` +
        `(intento ${attempt + 1}/${MAX_SEARCH_RETRIES})`,
    );
    void despertarConductoresCercanos('order', info.lat, info.lng, orderId);
    _retryOrSurrenderOrder(orderId, attempt);
    return;
  }
  await _offerOrderToCandidate(orderId, candidates, 0, attempt);
}

/**
 * Insiste, y cuando ya no queda nada por intentar lo dice. Callarse es lo que
 * dejaba al restaurante con la comida hecha y sin repartidor, sin saberlo.
 */
function _retryOrSurrenderOrder(orderId: string, attempt: number): void {
  const sigue = scheduleSearchRetry(`order:${orderId}`, attempt, (n) => {
    void startOrderMatchingCycle(orderId, n);
  });
  if (!sigue) void _notifyOrderNoDriver(orderId);
}

/** Avisa al cliente y al negocio que no apareció repartidor. */
async function _notifyOrderNoDriver(orderId: string): Promise<void> {
  const o = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      userId: true, orderRef: true, status: true, driverId: true, businessId: true,
      destCitySlug: true,
    },
  });
  if (!o || o.driverId != null) return;

  // Una sola vez: ver `IntercityBooking.noDriverNotifiedAt` en el esquema. El
  // pedido NO se cierra (el negocio decide), así que el barrido lo reencuentra
  // cada cinco minutos y sin la marca le repetía el aviso al cliente Y al
  // negocio — una campana en la cocina cada cinco minutos.
  const marca = await prisma.order.updateMany({
    where: { id: orderId, noDriverNotifiedAt: null },
    data: { noDriverNotifiedAt: new Date() },
  });
  if (marca.count === 0) return;

  console.log(`[Matching] Sin repartidor para el pedido ${orderId} tras agotar los reintentos`);

  // LA CAJA YA ESTÁ EN LA CIUDAD DE DESTINO: el aviso es OTRO.
  //
  // Con la caja esperando en la taquilla, el texto de un domicilio urbano
  // —«el negocio puede entregarlo o cancelarlo»— es falso dos veces: el
  // comercio está a seis horas de ahí y no tiene nada en la mano, y tocarle
  // la campana de pedido sin repartidor le suena en la cocina por una caja
  // que despachó ayer. Lo que el cliente necesita saber es que su paquete SÍ
  // llegó y que puede recogerlo él.
  if (o.status === 'AT_DESTINATION_HUB') {
    const ciudad = nombreMunicipioSync(o.destCitySlug);
    if (o.userId) {
      void sendPushToClient(o.userId, {
        title: 'Tu paquete te espera en la taquilla',
        body:
          `No encontramos repartidor para llevarte el pedido ${o.orderRef} a la puerta. `
          + `Está en la taquilla${ciudad ? ` de ${ciudad}` : ''} y puedes recogerlo, `
          + 'o seguimos buscando.',
        data: { type: 'order_no_driver_hub', orderId },
      });
    }
    return;
  }

  if (o.userId) {
    void sendPushToClient(o.userId, {
      title: 'Seguimos buscando repartidor',
      body: `No hemos encontrado un repartidor para tu pedido ${o.orderRef}. El negocio puede entregarlo o cancelarlo.`,
      data: { type: 'order_no_driver', orderId },
    });
  }
  // El negocio es quien tiene la comida en la mano: es el que debe decidir.
  _notifyBusinessNoDriver?.(o.businessId, orderId, o.orderRef);
}

let _notifyBusinessNoDriver:
  | ((businessId: string, orderId: string, orderRef: string) => void)
  | null = null;

/** Inyectada por ws.handler (los servicios no importan sockets). */
export function registerNotifyBusinessNoDriver(
  fn: (businessId: string, orderId: string, orderRef: string) => void,
): void {
  _notifyBusinessNoDriver = fn;
}

async function _offerOrderToCandidate(
  orderId: string,
  candidates: NearbyDriver[],
  index: number,
  attempt = 0,
): Promise<void> {
  if (index >= candidates.length) {
    console.log(`[Matching] All ${candidates.length} candidates exhausted for order ${orderId}`);
    // Ninguno de los cercanos contestó: puede que en 30 s haya otro conectado.
    _retryOrSurrenderOrder(orderId, attempt);
    return;
  }

  const candidate = candidates[index]!;

  // El pedido debe seguir disponible (pudo aceptarse o cancelarse entretanto).
  // MISMA lista que la entrada del ciclo: esta era una cuarta copia de la
  // comparación, y con ella la oferta de última milla se calculaba, encontraba
  // candidato y se descartaba aquí en silencio, sin un solo registro.
  const info = await getOrderOfferInfo(orderId);
  if (!info || !esDespachable(info.status) || info.hasDriver) return;

  const timeout = setTimeout(() => {
    void onOrderDeclineOrTimeout(orderId);
  }, OFFER_ESPERA_MS);

  activeOrderOffers.set(orderId, {
    orderId,
    candidates,
    candidateIndex: index,
    currentDriverId: candidate.driverId,
    timeout,
    attempt,
  });

  _anotarOferta('order', orderId, candidate.driverId);
  _sendToDriver?.(candidate.driverId, {
    type: 'order_request',
    order: info.dto,
    chained: candidate.encadenado,
  });
  void sendPushToDriver(candidate.driverId, {
    title: 'Nuevo pedido para entregar',
    body: `${info.dto.businessName} → ${info.dto.deliveryAddress}`,
    data: { type: 'order_request', orderId },
  });
  console.log(
    `[Matching] Offered order ${orderId} to driver ${candidate.driverId} ` +
      `(${Math.round(candidate.distanceMeters)}m away, candidate ${index + 1}/${candidates.length})`,
  );
}

/** Avanza al siguiente repartidor cuando el actual rechaza o expira la ventana. */
export async function onOrderDeclineOrTimeout(
  orderId: string,
  driverId?: string,
): Promise<void> {
  const state = activeOrderOffers.get(orderId);
  if (!state) return;
  if (driverId && state.currentDriverId !== driverId) return;
  clearTimeout(state.timeout);
  activeOrderOffers.delete(orderId);
  // Con [driverId] lo rechazó él; sin él, se le pasó el tiempo.
  if (driverId) _anotarRechazo('order', orderId, driverId);
  await _offerOrderToCandidate(orderId, state.candidates, state.candidateIndex + 1, state.attempt);
}

/**
 * Cierra el ciclo cuando el repartidor ofertado acepta el pedido. Devuelve true
 * solo si ese conductor tenía la oferta activa (evita aceptaciones tardías).
 */
export function onOrderAccept(orderId: string, driverId: string): boolean {
  const state = activeOrderOffers.get(orderId);
  if (!state || state.currentDriverId !== driverId) return false;
  clearTimeout(state.timeout);
  activeOrderOffers.delete(orderId);
  cancelSearchRetry(`order:${orderId}`);
  _olvidarOfertas('order', orderId);
  return true;
}

// ─── Reenviar la oferta pendiente al volver ─────────────────────────────────────
//
// Reporte: «llega la solicitud, la toco y no me lleva a verla». La oferta viaja
// por el socket; si la app estaba cerrada o el socket se había caído, el aviso
// push llegaba pero la oferta no, y al abrir la app el inicio estaba vacío
// mientras el servidor seguía esperando a ESE conductor hasta agotar su turno.
//
// Cuando el conductor se (re)identifica —o la app vuelve al primer plano y lo
// pide— se le reenvía la oferta que tiene delante, con la ventana COMPLETA:
// los segundos se le fueron abriendo la app, no decidiendo.

function _reiniciarTurno(
  state: { timeout: NodeJS.Timeout },
  alVencer: () => void,
): void {
  clearTimeout(state.timeout);
  state.timeout = setTimeout(alVencer, OFFER_ESPERA_MS);
}

/** Cuántas ofertas se le reenviaron (para el registro y las pruebas). */
export async function reenviarOfertasVigentes(driverId: string): Promise<number> {
  let n = 0;
  for (const state of activeOffers.values()) {
    if (state.currentDriverId !== driverId) continue;
    const dto = await buildTripRequestDTO(state.tripId);
    if (!dto) continue;
    _reiniciarTurno(state, () => { void onDriverDeclineOrTimeout(state.tripId); });
    _sendToDriver?.(driverId, {
      type: 'trip_request',
      trip: dto,
      chained: state.candidates[state.candidateIndex]?.encadenado ?? false,
    });
    n++;
  }
  for (const state of activeErrandOffers.values()) {
    if (state.currentDriverId !== driverId) continue;
    const info = await getErrandOfferInfo(state.errandId);
    if (!info || info.status !== 'searching') continue;
    _reiniciarTurno(state, () => { void onErrandDeclineOrTimeout(state.errandId); });
    _sendToDriver?.(driverId, {
      type: 'errand_request',
      errand: info.dto,
      chained: state.candidates[state.candidateIndex]?.encadenado ?? false,
    });
    n++;
  }
  for (const state of activeOrderOffers.values()) {
    if (state.currentDriverId !== driverId) continue;
    const info = await getOrderOfferInfo(state.orderId);
    if (!info || !esDespachable(info.status) || info.hasDriver) continue;
    _reiniciarTurno(state, () => { void onOrderDeclineOrTimeout(state.orderId); });
    _sendToDriver?.(driverId, {
      type: 'order_request',
      order: info.dto,
      chained: state.candidates[state.candidateIndex]?.encadenado ?? false,
    });
    n++;
  }
  if (n > 0) console.log(`[Matching] Reenviada(s) ${n} oferta(s) pendiente(s) al conductor ${driverId}`);
  return n;
}

// ─── Volvió un conductor: se busca YA ───────────────────────────────────────────
//
// Reporte: «en la zona de notificaciones le sale la solicitud, pero al entrar no
// está». El aviso del teléfono dura para siempre y la oferta dura 19 segundos:
// quien lo tocaba al medio minuto no tenía ninguna oferta viva que reenviarle, y
// el inicio se quedaba vacío hasta el siguiente intento. Si hay servicios
// esperando el próximo intento, no tiene sentido hacerlo esperar: se buscan ya,
// con las reglas de siempre (cercanía, tipo de vehículo, preferencias).

/** Un mismo servicio no se adelanta más de una vez en este rato. */
const ADELANTO_CADA_MS = 2_000;
const _adelantado = new Map<string, number>();

/**
 * Adelanta las búsquedas que están esperando su próximo intento. Devuelve
 * cuántas, o null si la posición del conductor es vieja: todavía no saldría
 * como candidato, y hay que esperar su primer latido.
 */
export async function adelantarBusquedas(driverId: string): Promise<number | null> {
  if (searchRetries.size === 0) return 0;
  const d = await prisma.driver.findUnique({
    where: { id: driverId },
    select: { status: true, lastSeenAt: true },
  });
  if (!d || d.status === 'OFFLINE') return null;
  if (!d.lastSeenAt || Date.now() - d.lastSeenAt.getTime() > GEO_FRESHNESS_S * 1000) return null;
  const ahora = Date.now();
  let n = 0;
  for (const [key, r] of [...searchRetries]) {
    if (ahora - (_adelantado.get(key) ?? 0) < ADELANTO_CADA_MS) continue;
    _adelantado.set(key, ahora);
    r.yaMismo();
    n++;
  }
  if (_adelantado.size > 500) {
    for (const [k, t] of _adelantado) if (ahora - t > ADELANTO_CADA_MS) _adelantado.delete(k);
  }
  if (n > 0) console.log(`[Matching] ${driverId} volvió: ${n} búsqueda(s) adelantada(s)`);
  return n;
}
