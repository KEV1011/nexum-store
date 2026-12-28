import { entregaVigente, registerCambioEntregaSendToDriver } from '../services/cambio-entrega.service';
import { cierreLoDejaDormido } from '../lib/conductor-dormido';
import { marcarDormido, olvidarDormido } from '../services/conductores-dormidos.service';
import { WebSocketServer, WebSocket } from 'ws';
import { motivoParaNoConectar } from '../services/driver-online-guard';
import { IncomingMessage } from 'http';
import { prisma } from '../lib/prisma';
import {
  CuotaSocket,
  MS_PARA_AUTENTICARSE,
  nuevaCuota,
  registrarMensaje,
} from './ws-throttle';
import { verifyToken } from '../services/auth.service';
import { verifyOperatorToken } from '../middleware/operator-auth.middleware';
import { registerNotifyFleetsNewFreight } from '../services/freight.service';
import { getTripService } from '../services/trip.service';
import {
  verifyClientToken,
  subscribeClientOrder,
  getClientOrderSnapshot,
  updateClientTripLocation,
  driverUpdateTripStatus,
  subscribeClientTrip,
  getClientTripSnapshot,
  getClientTripRaw,
  onNewClientOrderForBusiness,
  notifyClientTripUpdateById,
  registerClientSendToDriver,
  handleNoDriversFound,
  acceptClientOrder,
  updateOrderStatusByDriver,
  registerAvisoWhatsapp,
  DriverOrderStatus,
} from '../services/client.service';
import { avisarViajePorWhatsapp } from '../services/whatsapp-pedido.service';
import {
  getClientErrandRaw,
  acceptClientErrand,
  updateErrandStatus,
  subscribeClientErrand,
  getClientErrandSnapshot,
  registerErrandSendToDriver,
} from '../services/errand.service';
import { registerComplianceSendToDriver } from '../services/document-expiry.service';
import { registerSafetyCheckToClient } from '../services/safety-alerts.service';
import { registerReservaSendToDriver } from '../services/reservas.service';
import { registerAvisoDeGiro } from '../services/giro-aliado.service';
import { CustodyPinError } from '../lib/custody-pin';
import {
  subscribeIntercityBooking,
  getIntercityBookingSnapshot,
  registerIntercitySendToDriver,
  driverAcceptIntercity,
  driverRejectIntercity,
  driverStartIntercity,
  driverIntercityStage,
  driverCompleteIntercity,
} from '../services/intercity.service';
import {
  subscribePooledTrip,
  getPooledTripSnapshot,
} from '../services/intercity-pool.service';
import {
  placeBid,
  withdrawBid,
  acceptBid,
  cancelRide,
  updateRideStatus,
  updateRideDriverLocation,
  addChatMessage,
  getRideById,
  getRideForDriver,
  subscribeRide,
  subscribeChat,
  onNewRideRequest,
  getOpenRides,
  RideNegotiationError,
} from '../services/ride-negotiation.service';
import {
  getDriverProfile,
  isDriverVerified,
} from '../services/driver-profile.service';
import { getBusinessService } from '../services/business.service';
import {
  updateDriverGeo,
  registerSendToDriver,
  registerNotifyBusinessNoDriver,
  registerNotifyTripUpdate,
  registerOnNoDrivers,
  onDriverAccept,
  onDriverDeclineOrTimeout,
  onErrandAccept,
  onErrandDeclineOrTimeout,
  onOrderAccept,
  aceptacionTardia,
  onOrderDeclineOrTimeout,
  cabeOtroEncargo,
  PEDIDOS_SIMULTANEOS_MAX,
  reenviarOfertasVigentes,
  adelantarBusquedas,
} from '../services/matching.service';
import {
  WsMessage,
  WorkMode,
  ErrandStatus,
  RideNegotiationStatus,
  ChatRole,
} from '../types';
import {
  postTripChat,
  subscribeTripChat,
  getTripChat,
  TripChatError,
  registerAvisoDeChat,
} from '../services/trip-chat.service';
import { initBus, publishDelivery, BusTarget } from '../lib/bus';
import { liberarConductorOcioso, liberarConductorSiNoTieneMas } from '../lib/liberar-conductor';
import { recibeAviso, type RolPortal } from '../lib/permisos-portal';
import { registerCerrarSesionPersonal, resolverAccesoPortal } from '../services/personal.service';

// ─── State ────────────────────────────────────────────────────────────────────

let driverSocket: WebSocket | null = null;
let driverWorkMode: WorkMode = 'pasajero';
let driverActiveTripId: string | null = null;
// Mandado activo POR conductor (antes era un singleton global: con dos
// mandaderos simultáneos, el segundo recibía "Already handling an errand").
const driverActiveErrandIdMap = new Map<string, string>(); // driverId → errandId

// TODAS las conexiones vivas de cada cliente, no una sola. La app del pasajero
// abre dos (una para los pedidos y otra para viajes, mandados y chat) y puede
// estar además en la web: con una sola por cliente, cada conexión nueva
// cerraba la anterior, la cerrada reconectaba y cerraba a la otra, y las dos se
// tumbaban entre sí cada par de segundos mientras hubiera un pedido abierto.
const clientSockets = new Map<string, Set<WebSocket>>();
/** Más que esto por cliente es un cliente roto reconectando en bucle. */
const MAX_CONEXIONES_POR_CLIENTE = 6;

/** Las conexiones abiertas de un cliente (vacío si no tiene ninguna). */
function conexionesDeCliente(clientId: string): WebSocket[] {
  const set = clientSockets.get(clientId);
  if (!set) return [];
  return [...set].filter((w) => w.readyState === WebSocket.OPEN);
}

/** Entrega a todas las conexiones LOCALES del cliente, sin pasar por el bus. */
function entregarACliente(clientId: string, payload: Record<string, unknown>): void {
  for (const w of conexionesDeCliente(clientId)) sendTo(w, payload);
}
const clientSubscriptions = new Map<WebSocket, Array<() => void>>();
const clientTripSubs = new Map<WebSocket, Map<string, () => void>>();
const clientErrandSubs = new Map<WebSocket, Map<string, () => void>>();
const clientIntercitySubs = new Map<WebSocket, Map<string, () => void>>();
// Shared pooled rides — both drivers and clients may subscribe to a trip.
const pooledSubs = new Map<WebSocket, Map<string, () => void>>();

/**
 * Las pantallas abiertas de cada negocio. Antes era UNA por negocio y cada
 * conexión nueva cerraba la anterior: con el equipo, la tablet de la cocina
 * habría echado al dueño y el celular del mesero a la cocina. Ahora conviven,
 * cada una con su rol (`recibeAviso` decide qué le llega a cuál), y solo se
 * reemplaza la de la MISMA persona (la misma pestaña que se reconecta).
 */
interface PantallaNegocio {
  ws: WebSocket;
  rol: RolPortal;
  /** 'dueno' o el id de la persona del equipo. */
  quien: string;
}
const businessSockets = new Map<string, Set<PantallaNegocio>>();

function _pantallasDe(businessId: string, tipo: 'pedido' | 'sin_repartidor' | 'giro'): WebSocket[] {
  const out: WebSocket[] = [];
  for (const p of businessSockets.get(businessId) ?? []) {
    if (recibeAviso(p.rol, tipo)) out.push(p.ws);
  }
  return out;
}
const businessSubscriptions = new Map<WebSocket, Array<() => void>>();

// Per-driver active trip (supports multi-driver matching; driverActiveTripId is the
// legacy singleton fallback kept for backward compatibility with errand dispatch).
const driverActiveTripIdMap = new Map<string, string>(); // driverId → tripId

// ─── Ride negotiation (multi-driver pool + bids + chat) ─────────────────────────

interface DriverConn {
  ws: WebSocket;
  driverId: string;
  workMode: WorkMode;
}
// driverId → live connection. Supports many concurrent drivers (Feature C).
const driverConnections = new Map<string, DriverConn>();
const driverIdByWs = new Map<WebSocket, string>();
// Drivers currently opted into the live ride pool, with their unsub fn.
const ridePoolUnsub = new Map<WebSocket, () => void>();
// Ride-specific subscriptions per socket (client + matched driver).
const rideSubs = new Map<WebSocket, Map<string, () => void>>();
const chatSubs = new Map<WebSocket, Map<string, () => void>>();
// Chat persistente del viaje normal (pasajero ↔ conductor), keyed por tripId.
const tripChatSubs = new Map<WebSocket, Map<string, () => void>>();
// Identify a client socket by its clientId for direct relays.
const clientIdByWs = new Map<WebSocket, string>();

// ─── Helpers ──────────────────────────────────────────────────────────────────

function sendTo(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}

function sendDriver(payload: Record<string, unknown>): void {
  if (driverSocket) sendTo(driverSocket, payload);
}

// ─── Driver handlers ──────────────────────────────────────────────────────────

function handleDriverAuth(ws: WebSocket, token: string, workMode: WorkMode): void {
  try {
    const payload = verifyToken(token);
    driverSocket = ws;
    driverWorkMode = workMode;
    driverIdByWs.set(ws, payload.driverId);
    marcarIdentificado(ws);
    // Register in driverConnections so matching can reach this driver via sendToDriverById.
    driverConnections.set(payload.driverId, { ws, driverId: payload.driverId, workMode });

    // Ponerse EN LÍNEA pasa por la misma guarda que `PUT /driver/status`.
    // Este es el punto donde la transición ocurre de verdad —la app no llama a
    // esa ruta— así que si la comprobación no está aquí, no está en ninguna
    // parte: la app puede tener el perfil en caché o no ser la nuestra.
    // Volvió: ya no está dormido.
    olvidarDormido(payload.driverId);
    void (async () => {
      const motivo = await motivoParaNoConectar(payload.driverId);
      if (motivo) {
        // No se marca ONLINE. Se avisa con el mismo código que la ruta REST
        // para que la app reaccione igual (abrir Verificación).
        sendTo(ws, { type: 'driver_blocked', ...motivo });
        return;
      }
      // OFFLINE→ONLINE condicional: reconectar a mitad de viaje no pisa ON_TRIP.
      await getTripService().noteDriverConnected(payload.driverId);
      // Si tenía una oferta delante (le llegó el push con la app cerrada),
      // se le vuelve a mandar: si no, abría la app y no veía nada.
      await _alVolverElConductor(payload.driverId);
    })();

    sendTo(ws, { type: 'auth_ok', driverId: payload.driverId, workMode });

    // Viajes y mandados se despachan por el motor de matching geoespacial real
    // (matching.service.ts): se ofrecen a conductores cercanos en línea cuando
    // un cliente los solicita. Ya no hay simulación de pedidos en el servidor.
  } catch {
    sendTo(ws, { type: 'auth_error', message: 'Invalid or expired token' });
    ws.close();
  }
}

/** Volvieron a la app y aún no mandan una posición fresca: ver abajo. */
const _esperandoPosicion = new Set<string>();

/**
 * El conductor volvió a la app (se reconectó, o tocó el aviso de una solicitud).
 *
 * Primero se le reenvía la oferta que tenga delante. Si su turno ya pasó —el
 * aviso se queda en el teléfono y la oferta dura segundos—, se buscan YA los
 * servicios que esperaban el siguiente intento. Sin posición fresca no saldría
 * como candidato, así que en ese caso se hace con su primer latido.
 */
async function _alVolverElConductor(driverId: string): Promise<void> {
  try {
    if (await reenviarOfertasVigentes(driverId) > 0) return;
    if (await adelantarBusquedas(driverId) === null) _esperandoPosicion.add(driverId);
  } catch (e) {
    console.warn('[WS] al volver el conductor:', (e as Error).message);
  }
}

function handleDriverModeChange(ws: WebSocket, mode: WorkMode): void {
  // El modo es solo informativo: el matching real ofrece TODOS los tipos de
  // servicio (viaje, mandado, envío, pedido) a cualquier conductor en línea y
  // cercano. El conductor decide en cada oferta. (Antes esto alimentaba un
  // simulador de mandados falsos, ya eliminado.)
  driverWorkMode = mode;
  const driverId = driverIdByWs.get(ws);
  if (driverId) {
    const conn = driverConnections.get(driverId);
    if (conn) conn.workMode = mode;
  }
  sendDriver({ type: 'auth_ok', workMode: mode });
}

async function handleAccept(ws: WebSocket, tripId: string): Promise<void> {
  const driverId = driverIdByWs.get(ws);
  if (!driverId) {
    sendTo(ws, { type: 'error', message: 'Driver not authenticated' });
    return;
  }

  const clientTrip = await getClientTripRaw(tripId);
  if (!clientTrip) {
    sendTo(ws, { type: 'error', message: `Trip ${tripId} not found` });
    return;
  }

  const accepted = await onDriverAccept(tripId, driverId);
  if (!accepted) {
    avisarOfertaPerdida(ws, 'trip', tripId);
    return;
  }

  // Build trip_accepted response with real driver info.
  let driverName: string | undefined;
  let driverPhone: string | undefined;
  let driverVehicle: string | undefined;
  try {
    const profile = await getDriverProfile(driverId);
    driverName = profile.fullName;
    driverPhone = profile.phone;
    driverVehicle = profile.vehicleDescription;
  } catch { /* no profile yet; proceed without */ }

  const snapshot = await getClientTripSnapshot(tripId);
  if (snapshot) {
    const dto = { ...snapshot, driverName, driverPhone, driverVehicle };
    sendTo(ws, { type: 'trip_accepted', trip: dto });
    driverActiveTripId = tripId;
    if (driverId) driverActiveTripIdMap.set(driverId, tripId);
    // Passenger is notified via the notifyClientTripUpdateById callback registered
    // in setupWebSocket (triggered inside onDriverAccept → _notifyTripUpdate).
  }
}

async function handleReject(ws: WebSocket, tripId: string): Promise<void> {
  const driverId = driverIdByWs.get(ws);

  const clientTrip = await getClientTripRaw(tripId);
  if (!clientTrip) {
    sendTo(ws, { type: 'error', message: `Trip ${tripId} not found` });
    return;
  }

  await onDriverDeclineOrTimeout(tripId, driverId);
  sendTo(ws, { type: 'trip_rejected', tripId });
}

/** A quien acaba de aceptar: a dónde se lleva ahora (su oferta pudo quedar vieja). */
async function enviarEntregaVigente(ws: WebSocket, tipo: 'order' | 'errand', id: string): Promise<void> {
  try {
    const e = await entregaVigente(tipo, id);
    if (e) sendTo(ws, { type: 'entrega_cambiada', ...e });
  } catch { /* la oferta ya trae una dirección: esto solo la refresca */ }
}

async function handleAcceptErrand(ws: WebSocket, errandId: string): Promise<void> {
  const driverId = driverIdByWs.get(ws);
  if (!driverId) {
    sendTo(ws, { type: 'error', message: 'Driver not authenticated' });
    return;
  }
  // Varios encargos a la vez SÍ (un local tarda 20 o 30 minutos y mientras
  // tanto se deja otro pedido hecho), pero con tope: se cuenta en la BASE,
  // pedidos y mandados juntos — el mapa en memoria de antes solo admitía uno y
  // se quedaba puesto si el cliente cancelaba.
  if (!(await cabeOtroEncargo(driverId))) {
    avisarOfertaPerdida(
      ws, 'errand', errandId,
      `Ya llevas ${PEDIDOS_SIMULTANEOS_MAX} encargos. Entrega uno antes de aceptar otro.`,
    );
    return;
  }

  // Solo el conductor con la oferta activa puede aceptar (cierra el ciclo de
  // oferta del matching), o el que la tuvo hace un momento si nadie más la
  // tiene delante: ver `aceptacionTardia`.
  if (!onErrandAccept(errandId, driverId) &&
      !(await aceptacionTardia('errand', errandId, driverId))) {
    avisarOfertaPerdida(ws, 'errand', errandId);
    return;
  }

  // Identidad real del conductor que acepta (antes estaba hardcodeada).
  let driverName = 'Conductor';
  let driverPhone = '';
  try {
    const profile = await getDriverProfile(driverId);
    driverName = profile.fullName;
    driverPhone = profile.phone;
  } catch { /* sin perfil aún; se usan valores por defecto */ }

  const clientErrand = await getClientErrandRaw(errandId);
  const updated = await acceptClientErrand(errandId, driverName, driverPhone, driverId);
  if (!updated) {
    avisarOfertaPerdida(ws, 'errand', errandId);
    return;
  }

  driverActiveErrandIdMap.set(driverId, errandId);
  sendTo(ws, { type: 'errand_update', errandId, errand: updated });
  void enviarEntregaVigente(ws, 'errand', errandId);
  // El cliente suscrito recibe la actualización vía _notify; este envío directo
  // es un respaldo por si la suscripción aún no estaba activa.
  if (clientErrand) {
    entregarACliente(clientErrand.clientId, { type: 'errand_update', errandId, errand: updated });
  }
}

async function handleRejectErrand(ws: WebSocket, errandId: string): Promise<void> {
  const driverId = driverIdByWs.get(ws);
  // Avanza la oferta al siguiente conductor cercano.
  await onErrandDeclineOrTimeout(errandId, driverId);
  sendTo(ws, { type: 'errand_rejected', errandId });
}

async function handleErrandStatus(
  ws: WebSocket,
  errandId: string,
  status: string,
  actualCost: number | null,
  pin?: string,
): Promise<void> {
  const validStatuses: ErrandStatus[] = ['shopping', 'on_the_way', 'delivered', 'cancelled'];
  if (!validStatuses.includes(status as ErrandStatus)) {
    sendTo(ws, { type: 'error', message: `Invalid errand status: ${status}` });
    return;
  }

  const terminal = status === 'delivered' || status === 'cancelled';

  const clientErrand = await getClientErrandRaw(errandId);
  if (!clientErrand) {
    sendTo(ws, { type: 'error', message: `Errand ${errandId} not found` });
    return;
  }

  // Solo el mandadero ASIGNADO puede reportar el estado (y liquidar) el mandado.
  const senderId = driverIdByWs.get(ws);
  if (clientErrand.driverId && clientErrand.driverId !== senderId) {
    sendTo(ws, { type: 'error', message: 'Ese mandado no está asignado a ti' });
    return;
  }

  let updated;
  try {
    updated = await updateErrandStatus(
      errandId,
      status as ErrandStatus,
      actualCost ?? undefined,
      pin,
    );
  } catch (err) {
    // PIN de custodia ausente o incorrecto: el mandado NO avanza.
    if (err instanceof CustodyPinError) {
      sendTo(ws, { type: 'custody_pin_error', errandId, status, message: err.message });
      return;
    }
    throw err;
  }
  if (updated) {
    sendTo(ws, { type: 'errand_update', errandId, errand: updated });
    entregarACliente(clientErrand.clientId, { type: 'errand_update', errandId, errand: updated });

    if (terminal) {
      if (senderId) driverActiveErrandIdMap.delete(senderId);
      // Libera al conductor SOLO si no lleva otro encargo: con varios a la vez,
      // ponerlo «libre» al entregar uno lo dejaría recibiendo de todo con
      // bolsas en la mano.
      if (senderId) void liberarConductorSiNoTieneMas(senderId);
    }
  }
}

// ─── Client handlers ──────────────────────────────────────────────────────────

function handleClientAuth(ws: WebSocket, token: string): void {
  try {
    const payload = verifyClientToken(token);
    // Se SUMA a las suyas en vez de reemplazar (ver `clientSockets`). Solo se
    // cierra la más vieja si se pasa del tope.
    const set = clientSockets.get(payload.clientId) ?? new Set<WebSocket>();
    for (const w of set) if (w.readyState !== WebSocket.OPEN) set.delete(w);
    set.add(ws);
    while (set.size > MAX_CONEXIONES_POR_CLIENTE) {
      const vieja = set.values().next().value as WebSocket;
      set.delete(vieja);
      if (vieja !== ws && vieja.readyState === WebSocket.OPEN) vieja.close();
    }
    clientSockets.set(payload.clientId, set);
    clientIdByWs.set(ws, payload.clientId);
    marcarIdentificado(ws);
    sendTo(ws, { type: 'client_auth_ok', clientId: payload.clientId });
    console.log(`[WS] Client ${payload.clientId} authenticated`);
  } catch {
    sendTo(ws, { type: 'client_auth_error', message: 'Invalid or expired client token' });
    ws.close();
  }
}

/**
 * ¿Este socket participa en el servicio al que se quiere suscribir?
 *
 * Antes las cuatro suscripciones (`subscribe_trip`, `_order`, `_errand`,
 * `_intercity`) no comprobaban NADA: cualquier socket —incluso uno sin
 * autenticar— podía pedir un id y recibir el DTO completo del servicio ajeno
 * (direcciones, nombre y teléfono del conductor, estado en vivo). Ahora solo
 * pasan el cliente dueño y el conductor asignado.
 */
async function _puedeSuscribirse(
  ws: WebSocket,
  tipo: 'trip' | 'order' | 'errand' | 'intercity',
  id: string,
): Promise<boolean> {
  const clientId = clientIdByWs.get(ws);
  const driverId = driverIdByWs.get(ws);
  if (!clientId && !driverId) return false;

  const dueños = await (async (): Promise<{ clientId: string | null; driverId: string | null } | null> => {
    switch (tipo) {
      case 'trip': {
        const t = await prisma.trip.findUnique({
          where: { id }, select: { passengerId: true, driverId: true },
        });
        return t ? { clientId: t.passengerId, driverId: t.driverId } : null;
      }
      case 'order': {
        const o = await prisma.order.findUnique({
          where: { id }, select: { userId: true, driverId: true },
        });
        return o ? { clientId: o.userId, driverId: o.driverId } : null;
      }
      case 'errand': {
        const e = await prisma.errand.findUnique({
          where: { id }, select: { userId: true, driverId: true },
        });
        return e ? { clientId: e.userId, driverId: e.driverId } : null;
      }
      case 'intercity': {
        const b = await prisma.intercityBooking.findUnique({
          where: { id }, select: { userId: true, driverId: true },
        });
        return b ? { clientId: b.userId, driverId: b.driverId } : null;
      }
    }
  })();

  if (!dueños) return false;
  if (clientId && dueños.clientId === clientId) return true;
  // El conductor puede seguir el servicio que le asignaron; mientras nadie lo
  // haya tomado, cualquier conductor autenticado puede seguirlo (le acaban de
  // ofrecer ese id por WS y necesita el detalle para decidir).
  if (driverId && (dueños.driverId === driverId || dueños.driverId === null)) return true;
  return false;
}

function handleSubscribeOrder(ws: WebSocket, orderId: string): void {
  const snapshot = getClientOrderSnapshot(orderId);
  if (snapshot) sendTo(ws, { type: 'order_update', orderId, ...snapshot });

  const unsubscribe = subscribeClientOrder(orderId, (_id, summary) => {
    sendTo(ws, { type: 'order_update', orderId, ...summary });
  });
  const existing = clientSubscriptions.get(ws) ?? [];
  clientSubscriptions.set(ws, [...existing, unsubscribe]);
}

async function handleSubscribeTrip(ws: WebSocket, tripId: string): Promise<void> {
  // Faltaba el `await`: se enviaba la promesa, que al serializar quedaba en
  // `trip: {}` — el snapshot inicial de la suscripción llegaba vacío.
  const snapshot = await getClientTripSnapshot(tripId);
  if (snapshot) sendTo(ws, { type: 'trip_update', tripId, trip: snapshot });

  const unsubscribe = subscribeClientTrip(tripId, (_id, trip) => {
    sendTo(ws, { type: 'trip_update', tripId, trip });
  });
  const map = clientTripSubs.get(ws) ?? new Map<string, () => void>();
  map.set(tripId, unsubscribe);
  clientTripSubs.set(ws, map);
}

async function handleSubscribeErrand(ws: WebSocket, errandId: string): Promise<void> {
  const snapshot = await getClientErrandSnapshot(errandId);
  if (snapshot) sendTo(ws, { type: 'errand_update', errandId, errand: snapshot });

  const unsubscribe = subscribeClientErrand(errandId, (_id, errand) => {
    sendTo(ws, { type: 'errand_update', errandId, errand });
  });
  const map = clientErrandSubs.get(ws) ?? new Map<string, () => void>();
  map.set(errandId, unsubscribe);
  clientErrandSubs.set(ws, map);
}

async function handleSubscribeIntercity(ws: WebSocket, bookingId: string): Promise<void> {
  const snapshot = await getIntercityBookingSnapshot(bookingId);
  if (snapshot) sendTo(ws, { type: 'intercity_update', bookingId, booking: snapshot });

  const unsubscribe = subscribeIntercityBooking(bookingId, (_id, booking) => {
    sendTo(ws, { type: 'intercity_update', bookingId, booking });
  });
  const map = clientIntercitySubs.get(ws) ?? new Map<string, () => void>();
  map.set(bookingId, unsubscribe);
  clientIntercitySubs.set(ws, map);
}

async function handleSubscribePooled(ws: WebSocket, tripId: string): Promise<void> {
  const snapshot = await getPooledTripSnapshot(tripId);
  if (snapshot) sendTo(ws, { type: 'pooled_update', tripId, trip: snapshot });

  const unsubscribe = subscribePooledTrip(tripId, (_id, trip) => {
    sendTo(ws, { type: 'pooled_update', tripId, trip });
  });
  const map = pooledSubs.get(ws) ?? new Map<string, () => void>();
  map.set(tripId, unsubscribe);
  pooledSubs.set(ws, map);
}

async function handleBusinessAuth(ws: WebSocket, token: string): Promise<void> {
  try {
    const acceso = await resolverAccesoPortal(token);
    if (!acceso) throw new Error('sin acceso');
    // El mismo chequeo de siempre (negocio desactivado = fuera).
    const business = await getBusinessService().getBusinessByToken(token);
    const quien = acceso.staff?.id ?? 'dueno';
    const pantallas = businessSockets.get(business.id) ?? new Set<PantallaNegocio>();
    for (const p of [...pantallas]) {
      if (p.quien === quien && p.ws !== ws) {
        pantallas.delete(p);
        if (p.ws.readyState === WebSocket.OPEN) p.ws.close();
      }
    }
    pantallas.add({ ws, rol: acceso.rol, quien });
    businessSockets.set(business.id, pantallas);
    marcarIdentificado(ws);
    sendTo(ws, {
      type: 'business_auth_ok', businessId: business.id, businessName: business.name, rol: acceso.rol,
    });

    // Este bus trae AHORA dos cosas: el pedido recién entrado y cada cambio
    // de estado del que antes el negocio no se enteraba (por eso la cocina
    // marcaba listo y el portal no se movía). Se distinguen por el estado:
    // `pending` solo lo tiene un pedido que acaba de entrar y que nadie ha
    // tocado, y es el único que debe hacer sonar la campana — en un cambio
    // de estado sonaría cada pocos minutos y a los dos días estaría quitada.
    //
    // Los pedidos de MESA entran ya aceptados y por eso no llevan `pending`:
    // su aviso sale por `new_order` desde la ruta de la mesa, no de aquí.
    const unsubscribe = onNewClientOrderForBusiness(business.id, (order) => {
      const esNuevo = order.status === 'pending';
      sendTo(ws, { type: esNuevo ? 'new_order' : 'order_update', order });
    });
    const existing = businessSubscriptions.get(ws) ?? [];
    businessSubscriptions.set(ws, [...existing, unsubscribe]);
  } catch {
    sendTo(ws, { type: 'business_auth_error', message: 'Invalid or expired business token' });
    ws.close();
  }
}

async function handleLocationUpdate(
  ws: WebSocket,
  lat: number,
  lng: number,
  tripId: string | null,
  tomadoEn: number | null = null,
): Promise<void> {
  // Persist the driver's position into PostGIS first — this powers nearest-driver
  // matching and must happen on every fix, even while the driver is idle/ONLINE
  // (no active trip).
  const driverId = driverIdByWs.get(ws);
  if (driverId) {
    _ultimaPosicion.set(driverId, { enServicio: tripId !== null, cuando: Date.now() });
    const antes = await updateDriverGeo(driverId, lat, lng, tomadoEn);
    if (antes === 'OFFLINE') void _curarFueraDeLineaConLatido(ws, driverId);
    _vigilarLatidoSinServicio(ws, driverId, antes, tripId);
    if (_esperandoPosicion.delete(driverId)) void adelantarBusquedas(driverId).catch(() => {});
  }

  // Relay the live position to the passenger of the active trip, if any.
  // Prefer the per-driver map (multi-driver matching), fall back to singleton.
  const perDriverTripId = driverId ? driverActiveTripIdMap.get(driverId) : undefined;
  const effectiveTripId = tripId ?? perDriverTripId ?? driverActiveTripId;
  if (!effectiveTripId) return;

  const clientId = await updateClientTripLocation(effectiveTripId, lat, lng);
  if (!clientId) return;

  entregarACliente(clientId, { type: 'driver_location', tripId: effectiveTripId, lat, lng });
}

/**
 * EL CONDUCTOR «EN VIAJE» QUE LATE DESDE SU PANTALLA DE INICIO.
 *
 * Con un servicio en pantalla, la app manda cada posición con el id de ese
 * servicio; el latido SIN id solo sale desde el inicio, cuando no hay nada
 * activo. Así que un conductor marcado ON_TRIP que late sin id durante un
 * rato seguido no está atendiendo nada: lo que tiene abierto en la base es un
 * servicio huérfano (la app se cerró a mitad, una prueba a medias), y por él
 * el despacho lo ignoraba para siempre. Ver `liberarConductorOcioso`.
 *
 * «Un rato seguido»: `OCIOSO_EN_VIAJE_S` de latidos sin hueco de más de 30 s.
 * El margen cubre los segundos entre aceptar una oferta y que se abra la
 * pantalla del servicio, que es cuando la app empieza a mandar el id.
 */
const OCIOSO_EN_VIAJE_MS = Number(process.env['OCIOSO_EN_VIAJE_S'] ?? 60) * 1000;
const _ociosoEnViaje = new Map<string, { desde: number; ultimo: number }>();
function _vigilarLatidoSinServicio(
  ws: WebSocket,
  driverId: string,
  antes: string | null,
  tripId: string | null,
): void {
  if (antes !== 'ON_TRIP' || tripId !== null) { _ociosoEnViaje.delete(driverId); return; }
  if (driverConnections.get(driverId)?.ws !== ws) return;
  const ahora = Date.now();
  const v = _ociosoEnViaje.get(driverId);
  if (!v || ahora - v.ultimo > 30_000) {
    _ociosoEnViaje.set(driverId, { desde: ahora, ultimo: ahora });
    return;
  }
  v.ultimo = ahora;
  if (ahora - v.desde < OCIOSO_EN_VIAJE_MS) return;
  _ociosoEnViaje.delete(driverId);
  void liberarConductorOcioso(driverId).then((r) => {
    if (!r.liberado) return;
    console.warn(
      `[Despacho] Conductor ${driverId} devuelto al despacho: estaba «en viaje» y latía sin ` +
        `servicio en pantalla. Servicios sin cerrar: ${r.huerfanos.join(', ') || 'ninguno'}`,
    );
  });
}

/**
 * EL CONDUCTOR QUE LATE Y ESTÁ MARCADO FUERA DE LÍNEA.
 *
 * La app solo manda su posición mientras el conductor está conectado: al
 * desconectarse apaga el GPS y cierra el socket. Así que un latido que llega
 * por el socket VIGENTE de alguien marcado `OFFLINE` es una contradicción, y
 * la que está mal es la marca: se quedó así por un cierre tardío, un reinicio
 * del servidor a destiempo o cualquier camino que no pasó por aquí.
 *
 * Se cura con la MISMA guarda que al conectarse (`motivoParaNoConectar`): a
 * quien tiene los documentos vencidos o la identidad sin aprobar no se le
 * pone en línea por latir. Como mucho una comprobación cada medio minuto.
 */
const _ultimaCuraFueraDeLinea = new Map<string, number>();
async function _curarFueraDeLineaConLatido(ws: WebSocket, driverId: string): Promise<void> {
  if (driverConnections.get(driverId)?.ws !== ws) return;
  const ahora = Date.now();
  if (ahora - (_ultimaCuraFueraDeLinea.get(driverId) ?? 0) < 30_000) return;
  _ultimaCuraFueraDeLinea.set(driverId, ahora);
  try {
    if (await motivoParaNoConectar(driverId)) return;
    await getTripService().noteDriverConnected(driverId);
    console.warn(
      `[Presencia] El conductor ${driverId} reportaba posición estando marcado fuera de línea; ` +
      'vuelve al despacho.',
    );
  } catch { /* se reintenta en el siguiente latido */ }
}

/**
 * La oferta que el conductor quiso aceptar ya no es suya.
 *
 * Tres mensajes, por compatibilidad:
 *  · `offer_gone` — lo entiende la app nueva, que ESPERA esta respuesta antes
 *    de entrar al viaje;
 *  · `error` — lo que se mandaba hasta ahora;
 *  · el `*_cancelled` del servicio, un momento después — las apps anteriores
 *    entran al viaje al tocar «Aceptar» sin esperar a nadie, y este es el
 *    único aviso que su pantalla de pedido sí escucha para salir de un
 *    servicio que no tienen. Va con retraso porque esa pantalla tarda un
 *    instante en montarse y un aviso que llega antes se pierde.
 */
function avisarOfertaPerdida(
  ws: WebSocket,
  kind: 'trip' | 'errand' | 'order',
  id: string,
  message = 'Esa solicitud ya no está disponible: la tomó otro conductor o se canceló.',
): void {
  sendTo(ws, { type: 'offer_gone', kind, id, message });
  sendTo(ws, { type: 'error', message });
  const tarde =
    kind === 'trip' ? { type: 'trip_cancelled', tripId: id }
    : kind === 'errand' ? { type: 'errand_cancelled', errandId: id }
    : { type: 'order_cancelled', orderId: id };
  const t = setTimeout(() => sendTo(ws, tarde), 1_500);
  t.unref?.();
}

// ─── Ride negotiation handlers (multi-driver + bids + chat) ─────────────────────

function sendToClient(clientId: string, payload: Record<string, unknown>): void {
  entregarACliente(clientId, payload);
  // Fan-out a otras instancias (no-op sin Redis).
  publishDelivery({ kind: 'client', id: clientId }, payload);
}

// ─── Qué pantalla tiene delante el conductor ──────────────────────────────────
//
// La app etiqueta cada posición con el servicio SOLO mientras tiene su pantalla
// abierta; desde el inicio la manda sin id. Con eso se arreglan dos cosas en las
// apps ya instaladas, sin esperar a que actualicen.
const _ultimaPosicion = new Map<string, { enServicio: boolean; cuando: number }>();

/**
 * LA SOLICITUD QUE NO ENSEÑABA NADIE (reporte del 28 de diciembre).
 *
 * Al repartidor que ya lleva un encargo, el siguiente le llega marcado
 * `chained` y lo pinta la pantalla del servicio. Pero si salió al inicio con la
 * flecha —lo normal mientras el local cocina—, esa pantalla ya no existe y el
 * inicio lo descartaba creyendo que lo enseñaba la otra: sonaba el aviso y no
 * salía nada. En el inicio es una oferta como cualquiera, así que va sin marca.
 */
function _paraSuPantalla(driverId: string, msg: Record<string, unknown>): Record<string, unknown> {
  if (msg['chained'] !== true) return msg;
  if (msg['type'] !== 'errand_request' && msg['type'] !== 'order_request') return msg;
  const p = _ultimaPosicion.get(driverId);
  return p && !p.enServicio ? { ...msg, chained: false } : msg;
}

/** Hasta cuándo un `ping` vale por una posición: lo que tarda un local en cocinar. */
const QUIETO_MAX_MS = 45 * 60_000;

/**
 * El repartidor QUIETO en el local. Con la pantalla del servicio abierta la app
 * solo manda posición si se mueve diez metros, así que esperando la comida
 * dejaba de «latir» y a los dos minutos salía del despacho: justo cuando puede
 * llevarse otro. Su `ping` dice que la app sigue viva, y que no haya posición
 * nueva dice que no se ha movido: la que tenemos sigue siendo buena.
 */
function _latidoDeQuieto(driverId: string): void {
  const p = _ultimaPosicion.get(driverId);
  if (!p?.enServicio) return;
  const callado = Date.now() - p.cuando;
  if (callado < 15_000 || callado > QUIETO_MAX_MS) return;
  prisma.driver.updateMany({
    where: { id: driverId, status: 'ON_TRIP' },
    data: { lastSeenAt: new Date() },
  }).catch(() => {});
}

function sendToDriverById(driverId: string, payload: Record<string, unknown>): void {
  const conn = driverConnections.get(driverId);
  if (conn) sendTo(conn.ws, payload);
  publishDelivery({ kind: 'driver', id: driverId }, payload);
}

// Entrega a un socket LOCAL sin re-publicar; la usa el bus al recibir un mensaje
// originado en otra instancia.
function deliverLocally(target: BusTarget, payload: Record<string, unknown>): void {
  if (target.kind === 'client') {
    entregarACliente(target.id, payload);
  } else if (target.kind === 'driver') {
    const conn = driverConnections.get(target.id);
    if (conn) sendTo(conn.ws, payload);
  } else {
    for (const ws of _pantallasDe(target.id, 'pedido')) sendTo(ws, payload);
  }
}

/** Relay a ride update to the client (full view) and matched driver (own view). */
function relayRideUpdate(rideId: string): void {
  const clientView = getRideById(rideId);
  if (!clientView) return;
  sendToClient(clientView.clientId, { type: 'ride_update', ride: clientView });
  if (clientView.matchedDriverId) {
    const driverView = getRideForDriver(rideId, clientView.matchedDriverId);
    sendToDriverById(clientView.matchedDriverId, { type: 'ride_update', ride: driverView });
  }
}

/** Driver opts into the live ride pool to receive new requests (Feature C). */
async function handleDriverRegister(ws: WebSocket): Promise<void> {
  const driverId = driverIdByWs.get(ws);
  if (!driverId) { sendTo(ws, { type: 'error', message: 'Driver not authenticated' }); return; }

  // Block unverified drivers from receiving rides (Feature D gate).
  if (!await isDriverVerified(driverId)) {
    sendTo(ws, {
      type: 'error',
      message: 'Tu cuenta no está verificada. Sube y aprueba tus documentos para recibir viajes.',
      code: 'driver_unverified',
    });
    return;
  }

  driverConnections.set(driverId, { ws, driverId, workMode: driverWorkMode });

  // Subscribe to new ride requests; fan-out filtered by online presence.
  const unsub = onNewRideRequest((ride) => {
    sendTo(ws, { type: 'ride_request_new', ride: { ...ride, bids: [] } });
  });
  ridePoolUnsub.get(ws)?.();
  ridePoolUnsub.set(ws, unsub);

  // Immediately surface currently-open rides.
  for (const ride of getOpenRides()) {
    sendTo(ws, { type: 'ride_request_new', ride: { ...ride, bids: [] } });
  }
  sendTo(ws, { type: 'driver_register_ok', driverId });
}

async function handleRideBid(ws: WebSocket, rideId: string, fare: number, etaMinutes: number): Promise<void> {
  const driverId = driverIdByWs.get(ws);
  if (!driverId) { sendTo(ws, { type: 'error', message: 'Driver not authenticated' }); return; }
  let profile;
  try {
    profile = await getDriverProfile(driverId);
  } catch {
    sendTo(ws, { type: 'error', message: 'Driver profile not found' });
    return;
  }
  try {
    const bid = placeBid(
      driverId,
      profile.fullName,
      profile.phone,
      profile.rating,
      profile.totalTrips,
      profile.vehicleDescription,
      rideId,
      { fare, etaMinutes },
    );
    sendTo(ws, { type: 'ride_bid_ack', rideId, bid });
    // Push fresh bid list to the client.
    const clientView = getRideById(rideId);
    if (clientView) sendToClient(clientView.clientId, { type: 'ride_update', ride: clientView });
  } catch (err) {
    sendTo(ws, {
      type: 'error',
      message: err instanceof RideNegotiationError ? err.message : 'No se pudo enviar la oferta',
    });
  }
}

function handleRideWithdraw(ws: WebSocket, rideId: string): void {
  const driverId = driverIdByWs.get(ws);
  if (!driverId) return;
  const updated = withdrawBid(driverId, rideId);
  if (updated) sendToClient(updated.clientId, { type: 'ride_update', ride: updated });
}

function handleRideAcceptBid(ws: WebSocket, rideId: string, bidId: string): void {
  const clientId = clientIdByWs.get(ws);
  if (!clientId) { sendTo(ws, { type: 'error', message: 'Client not authenticated' }); return; }
  try {
    const ride = acceptBid(clientId, rideId, bidId);
    relayRideUpdate(rideId);
    // Tell losing drivers their bid was rejected.
    for (const bid of ride.bids) {
      if (bid.status === 'rejected') {
        sendToDriverById(bid.driverId, { type: 'ride_update', ride: { ...ride, bids: [bid] } });
      }
    }
  } catch (err) {
    sendTo(ws, {
      type: 'error',
      message: err instanceof RideNegotiationError ? err.message : 'No se pudo aceptar la oferta',
    });
  }
}

function handleRideStatus(ws: WebSocket, rideId: string, status: RideNegotiationStatus): void {
  const driverId = driverIdByWs.get(ws);
  if (!driverId) return;
  const updated = updateRideStatus(driverId, rideId, status);
  if (updated) relayRideUpdate(rideId);
}

function handleRideCancel(ws: WebSocket, rideId: string): void {
  const clientId = clientIdByWs.get(ws) ?? null;
  const driverId = driverIdByWs.get(ws) ?? null;
  const updated = cancelRide(clientId, driverId, rideId);
  if (updated) relayRideUpdate(rideId);
}

function handleRideLocation(ws: WebSocket, rideId: string, lat: number, lng: number): void {
  const driverId = driverIdByWs.get(ws);
  if (!driverId) return;
  const clientId = updateRideDriverLocation(driverId, rideId, lat, lng);
  if (clientId) sendToClient(clientId, { type: 'ride_location', rideId, lat, lng });
}

function handleSubscribeRide(ws: WebSocket, rideId: string): void {
  // Send current snapshot tailored to role.
  const driverId = driverIdByWs.get(ws);
  const snapshot = driverId ? getRideForDriver(rideId, driverId) : getRideById(rideId);
  if (snapshot) sendTo(ws, { type: 'ride_update', ride: snapshot });

  const unsub = subscribeRide(rideId, () => {
    const view = driverId ? getRideForDriver(rideId, driverId) : getRideById(rideId);
    if (view) sendTo(ws, { type: 'ride_update', ride: view });
  });
  const map = rideSubs.get(ws) ?? new Map<string, () => void>();
  map.get(rideId)?.();
  map.set(rideId, unsub);
  rideSubs.set(ws, map);
}

function handleSubscribeChat(ws: WebSocket, rideId: string): void {
  const unsub = subscribeChat(rideId, (msg) => {
    sendTo(ws, { type: 'chat_message', message: msg });
  });
  const map = chatSubs.get(ws) ?? new Map<string, () => void>();
  map.get(rideId)?.();
  map.set(rideId, unsub);
  chatSubs.set(ws, map);
}

function handleChatSend(ws: WebSocket, rideId: string, text: string): void {
  const clientId = clientIdByWs.get(ws);
  const driverId = driverIdByWs.get(ws);
  const role: ChatRole | null = clientId ? 'client' : driverId ? 'driver' : null;
  const fromId = clientId ?? driverId;
  if (!role || !fromId) { sendTo(ws, { type: 'error', message: 'Not authenticated' }); return; }
  try {
    addChatMessage(rideId, role, fromId, text);
    // Listeners (subscribe_chat) fan the message out to both parties.
  } catch (err) {
    sendTo(ws, {
      type: 'error',
      message: err instanceof RideNegotiationError ? err.message : 'No se pudo enviar el mensaje',
    });
  }
}

// ─── Chat del viaje normal (persistente, pasajero ↔ conductor) ─────────────────

async function handleSubscribeTripChat(ws: WebSocket, tripId: string): Promise<void> {
  const clientId = clientIdByWs.get(ws);
  const driverId = driverIdByWs.get(ws);
  const requesterId = clientId ?? driverId;
  if (!requesterId) { sendTo(ws, { type: 'error', message: 'Not authenticated' }); return; }
  // Autoriza y envía el historial de una vez; luego escucha en vivo.
  try {
    const history = await getTripChat(tripId, requesterId);
    sendTo(ws, { type: 'trip_chat_history', tripId, messages: history });
  } catch (err) {
    sendTo(ws, {
      type: 'error',
      message: err instanceof TripChatError ? err.message : 'No se pudo abrir el chat',
    });
    return;
  }
  const unsub = subscribeTripChat(tripId, (msg) => {
    sendTo(ws, { type: 'trip_chat_message', message: msg });
  });
  const map = tripChatSubs.get(ws) ?? new Map<string, () => void>();
  map.get(tripId)?.();
  map.set(tripId, unsub);
  tripChatSubs.set(ws, map);
}

async function handleTripChatSend(ws: WebSocket, tripId: string, text: string): Promise<void> {
  const clientId = clientIdByWs.get(ws);
  const driverId = driverIdByWs.get(ws);
  const role: ChatRole | null = clientId ? 'client' : driverId ? 'driver' : null;
  const fromId = clientId ?? driverId;
  if (!role || !fromId) { sendTo(ws, { type: 'error', message: 'Not authenticated' }); return; }
  try {
    await postTripChat(tripId, role, fromId, text);
    // subscribeTripChat reparte a ambas partes.
  } catch (err) {
    sendTo(ws, {
      type: 'error',
      message: err instanceof TripChatError ? err.message : 'No se pudo enviar el mensaje',
    });
  }
}

// ─── Message dispatcher ───────────────────────────────────────────────────────

/** Cuota de mensajes por socket (se descarta sola al cerrarse la conexión). */
const cuotas = new WeakMap<WebSocket, CuotaSocket>();

/** Relojes de "identifícate o te cierro" por socket. */
const relojesAuth = new WeakMap<WebSocket, NodeJS.Timeout>();

/**
 * Sockets que se identificaron DE VERDAD.
 *
 * El reloj no puede cancelarse por ver un mensaje de tipo `auth`: entonces
 * bastaría mandar un token basura para quedarse conectado indefinidamente, que
 * es justo lo que el reloj existe para impedir. Cada handler apunta aquí solo
 * cuando la autenticación tuvo éxito.
 */
const socketsIdentificados = new WeakSet<WebSocket>();

/** Marca el socket como identificado y para su reloj. Llamar SOLO tras validar. */
function marcarIdentificado(ws: WebSocket): void {
  socketsIdentificados.add(ws);
  cancelarRelojAuth(ws);
}

function cancelarRelojAuth(ws: WebSocket): void {
  const t = relojesAuth.get(ws);
  if (t) { clearTimeout(t); relojesAuth.delete(ws); }
}

function onMessage(ws: WebSocket, raw: string): void {
  let msg: WsMessage;
  try {
    msg = JSON.parse(raw) as WsMessage;
  } catch {
    sendTo(ws, { type: 'error', message: 'Invalid JSON' });
    return;
  }

  // Cuota por socket antes de tocar la base: cada mensaje de aquí abajo abre
  // una consulta, así que el freno tiene que estar delante, no dentro.
  let cuota = cuotas.get(ws);
  if (!cuota) { cuota = nuevaCuota(); cuotas.set(ws, cuota); }
  const veredicto = registrarMensaje(cuota, String(msg['type'] ?? ''));
  if (!veredicto.permitido) {
    sendTo(ws, { type: 'error', message: veredicto.motivo });
    if (veredicto.cortar) ws.close(1008, 'rate limit');
    return;
  }

  switch (msg['type']) {

    // ── Driver auth ──────────────────────────────────────────────────────────
    case 'auth': {
      const token = msg['token'];
      if (typeof token !== 'string' || !token) {
        sendTo(ws, { type: 'auth_error', message: 'token field is required' });
        return;
      }
      const mode = (msg['workMode'] as WorkMode | undefined) ?? 'pasajero';
      handleDriverAuth(ws, token, mode);
      break;
    }

    // ── Driver work mode change ──────────────────────────────────────────────
    case 'driver_mode': {
      if (!driverIdByWs.has(ws)) { sendTo(ws, { type: 'error', message: 'Not authenticated' }); return; }
      const mode = msg['workMode'];
      if (typeof mode !== 'string') { sendTo(ws, { type: 'error', message: 'workMode required' }); return; }
      handleDriverModeChange(ws, mode as WorkMode);
      break;
    }

    // ── Trip accept / reject ─────────────────────────────────────────────────
    case 'accept': {
      if (!driverIdByWs.has(ws)) { sendTo(ws, { type: 'error', message: 'Not authenticated as driver' }); return; }
      const tripId = msg['tripId'];
      if (typeof tripId !== 'string') { sendTo(ws, { type: 'error', message: 'tripId required' }); return; }
      void handleAccept(ws, tripId);
      break;
    }
    case 'reject': {
      if (!driverIdByWs.has(ws)) { sendTo(ws, { type: 'error', message: 'Not authenticated as driver' }); return; }
      const tripId = msg['tripId'];
      if (typeof tripId !== 'string') { sendTo(ws, { type: 'error', message: 'tripId required' }); return; }
      void handleReject(ws, tripId);
      break;
    }

    // ── Trip status (driver → server → client) ───────────────────────────────
    case 'trip_status': {
      // Cualquier conductor autenticado (multi-conductor), no solo el socket
      // singleton legado: con 2+ conductores conectados el gate anterior
      // rechazaba los estados de todos menos el último en autenticarse.
      if (!driverIdByWs.has(ws)) { sendTo(ws, { type: 'error', message: 'Not authenticated' }); return; }
      const tripId = msg['tripId'];
      const status = msg['status'];
      if (typeof tripId !== 'string' || typeof status !== 'string') {
        sendTo(ws, { type: 'error', message: 'tripId and status required' }); return;
      }
      const senderDriverId = driverIdByWs.get(ws)!;
      void (async () => {
        // La comprobación de propiedad, la liquidación y el aviso al pasajero
        // viven en `driverUpdateTripStatus`, compartida con la ruta HTTP. Antes
        // estaban escritas aquí, y una guarda de seguridad que solo existe en
        // un camino deja de existir en cuanto se abre otro.
        try {
          const { trip, settlement } = await driverUpdateTripStatus(
            senderDriverId,
            tripId,
            status as import('../types').ClientTripStatus,
            typeof msg['pin'] === 'string' ? (msg['pin'] as string) : undefined,
          );
          // `driverUpdateTripStatus` ya avisó a quien esté SUSCRITO al viaje.
          // Esto cubre al pasajero que tiene el socket abierto pero no llegó a
          // suscribirse (p. ej. acaba de reconectar): se le manda directo.
          const raw = await getClientTripRaw(tripId);
          if (raw) entregarACliente(raw.clientId, { type: 'trip_update', tripId, trip });
          // Al completar, el ack lleva la liquidación real del backend para que
          // la app del conductor muestre tarifa/neto/comisión verdaderos.
          sendTo(ws, settlement
            ? { type: 'trip_status_ack', tripId, status, settlement }
            : { type: 'trip_status_ack', tripId, status });
        } catch (err) {
          sendTo(ws, {
            type: 'error',
            message: err instanceof Error ? err.message : 'No se pudo actualizar el viaje',
          });
        }
      })();
      break;
    }

    // ── Errand accept / reject ───────────────────────────────────────────────
    case 'accept_errand': {
      if (!driverIdByWs.has(ws)) { sendTo(ws, { type: 'error', message: 'Not authenticated' }); return; }
      const errandId = msg['errandId'];
      if (typeof errandId !== 'string') { sendTo(ws, { type: 'error', message: 'errandId required' }); return; }
      void handleAcceptErrand(ws, errandId);
      break;
    }
    case 'reject_errand': {
      if (!driverIdByWs.has(ws)) { sendTo(ws, { type: 'error', message: 'Not authenticated' }); return; }
      const errandId = msg['errandId'];
      if (typeof errandId !== 'string') { sendTo(ws, { type: 'error', message: 'errandId required' }); return; }
      void handleRejectErrand(ws, errandId);
      break;
    }

    // ── Pedidos: aceptación/rechazo/estado del repartidor ────────────────────
    case 'accept_order': {
      const driverId = driverIdByWs.get(ws);
      if (!driverId) { sendTo(ws, { type: 'error', message: 'Not authenticated as driver' }); return; }
      const orderId = msg['orderId'];
      if (typeof orderId !== 'string') { sendTo(ws, { type: 'error', message: 'orderId required' }); return; }
      void (async () => {
        // Solo el repartidor con la oferta activa puede aceptar, o el que la
        // tuvo hace un momento si nadie más la tiene delante.
        if (!onOrderAccept(orderId, driverId) &&
            !(await aceptacionTardia('order', orderId, driverId))) {
          avisarOfertaPerdida(ws, 'order', orderId);
          return;
        }
        let driverName = 'Repartidor';
        let driverPhone = '';
        try {
          const profile = await getDriverProfile(driverId);
          driverName = profile.fullName;
          driverPhone = profile.phone;
        } catch { /* sin perfil aún; valores por defecto */ }

        const updated = await acceptClientOrder(orderId, driverName, driverPhone, driverId);
        if (updated) {
          sendTo(ws, { type: 'order_accept_ok', orderId, order: updated });
          void enviarEntregaVigente(ws, 'order', orderId);
        } else {
          avisarOfertaPerdida(ws, 'order', orderId);
        }
      })();
      break;
    }
    case 'reject_order': {
      const driverId = driverIdByWs.get(ws);
      if (!driverId) { sendTo(ws, { type: 'error', message: 'Not authenticated' }); return; }
      const orderId = msg['orderId'];
      if (typeof orderId !== 'string') break;
      void onOrderDeclineOrTimeout(orderId, driverId);
      sendTo(ws, { type: 'order_rejected', orderId });
      break;
    }
    case 'order_status': {
      const driverId = driverIdByWs.get(ws);
      if (!driverId) { sendTo(ws, { type: 'error', message: 'Not authenticated' }); return; }
      const orderId = msg['orderId'];
      const status = msg['status'];
      const pin = typeof msg['pin'] === 'string' ? (msg['pin'] as string) : undefined;
      const valid = ['at_pickup', 'in_transit', 'delivered'];
      if (typeof orderId !== 'string' || typeof status !== 'string' || !valid.includes(status)) {
        sendTo(ws, { type: 'error', message: 'orderId y status (at_pickup|in_transit|delivered) requeridos' });
        return;
      }
      void (async () => {
        try {
          const updated = await updateOrderStatusByDriver(
            orderId, driverId, status as DriverOrderStatus, pin,
          );
          if (updated) {
            sendTo(ws, { type: 'order_status_ack', orderId, status });
          } else {
            sendTo(ws, { type: 'error', message: `Pedido ${orderId} no encontrado o no es tuyo` });
          }
        } catch (err) {
          // PIN de custodia ausente o incorrecto: mensaje accionable en español
          // en un tipo propio, para que la app lo muestre en el diálogo del PIN.
          if (err instanceof CustodyPinError) {
            sendTo(ws, { type: 'custody_pin_error', orderId, status, message: err.message });
            return;
          }
          sendTo(ws, { type: 'error', message: 'No se pudo actualizar el pedido' });
        }
      })();
      break;
    }

    // ── Errand status update ─────────────────────────────────────────────────
    case 'errand_status': {
      if (!driverIdByWs.has(ws)) { sendTo(ws, { type: 'error', message: 'Not authenticated' }); return; }
      const errandId = msg['errandId'];
      const status = msg['status'];
      if (typeof errandId !== 'string' || typeof status !== 'string') {
        sendTo(ws, { type: 'error', message: 'errandId and status required' });
        return;
      }
      const actualCost = typeof msg['actualCost'] === 'number' ? msg['actualCost'] : null;
      const errandPin = typeof msg['pin'] === 'string' ? (msg['pin'] as string) : undefined;
      void handleErrandStatus(ws, errandId, status, actualCost, errandPin);
      break;
    }

    // ── Client auth ──────────────────────────────────────────────────────────
    case 'client_auth': {
      const token = msg['token'];
      if (typeof token !== 'string' || !token) {
        sendTo(ws, { type: 'client_auth_error', message: 'token field is required' });
        return;
      }
      handleClientAuth(ws, token);
      break;
    }

    // ── Subscriptions ────────────────────────────────────────────────────────
    case 'subscribe_order': {
      const orderId = msg['orderId'];
      if (typeof orderId !== 'string') { sendTo(ws, { type: 'error', message: 'orderId required' }); return; }
      void (async () => {
        if (!(await _puedeSuscribirse(ws, 'order', orderId))) {
          sendTo(ws, { type: 'error', message: 'Ese pedido no es tuyo' });
          return;
        }
        handleSubscribeOrder(ws, orderId);
      })();
      break;
    }
    case 'unsubscribe_order':
      break;

    case 'subscribe_trip': {
      const tripId = msg['tripId'];
      if (typeof tripId !== 'string') { sendTo(ws, { type: 'error', message: 'tripId required' }); return; }
      void (async () => {
        if (!(await _puedeSuscribirse(ws, 'trip', tripId))) {
          sendTo(ws, { type: 'error', message: 'Ese viaje no es tuyo' });
          return;
        }
        await handleSubscribeTrip(ws, tripId);
      })();
      break;
    }
    case 'unsubscribe_trip': {
      const tripId = msg['tripId'];
      if (typeof tripId !== 'string') break;
      const map = clientTripSubs.get(ws);
      if (map) { map.get(tripId)?.(); map.delete(tripId); }
      break;
    }

    case 'subscribe_errand': {
      const errandId = msg['errandId'];
      if (typeof errandId !== 'string') { sendTo(ws, { type: 'error', message: 'errandId required' }); return; }
      void (async () => {
        if (!(await _puedeSuscribirse(ws, 'errand', errandId))) {
          sendTo(ws, { type: 'error', message: 'Ese mandado no es tuyo' });
          return;
        }
        await handleSubscribeErrand(ws, errandId);
      })();
      break;
    }
    case 'unsubscribe_errand': {
      const errandId = msg['errandId'];
      if (typeof errandId !== 'string') break;
      const map = clientErrandSubs.get(ws);
      if (map) { map.get(errandId)?.(); map.delete(errandId); }
      break;
    }

    case 'subscribe_intercity': {
      const bookingId = msg['bookingId'];
      if (typeof bookingId !== 'string') { sendTo(ws, { type: 'error', message: 'bookingId required' }); return; }
      void (async () => {
        if (!(await _puedeSuscribirse(ws, 'intercity', bookingId))) {
          sendTo(ws, { type: 'error', message: 'Esa reserva no es tuya' });
          return;
        }
        await handleSubscribeIntercity(ws, bookingId);
      })();
      break;
    }
    case 'unsubscribe_intercity': {
      const bookingId = msg['bookingId'];
      if (typeof bookingId !== 'string') break;
      const map = clientIntercitySubs.get(ws);
      if (map) { map.get(bookingId)?.(); map.delete(bookingId); }
      break;
    }

    // ── Intercity: aceptación/rechazo del conductor (matching real) ──────────
    case 'intercity_accept': {
      const driverId = driverIdByWs.get(ws);
      if (!driverId) { sendTo(ws, { type: 'error', message: 'Not authenticated as driver' }); return; }
      const bookingId = msg['bookingId'];
      if (typeof bookingId !== 'string') { sendTo(ws, { type: 'error', message: 'bookingId required' }); return; }
      const counterFare = typeof msg['counterFare'] === 'number' ? msg['counterFare'] : undefined;
      void (async () => {
        const booking = await driverAcceptIntercity(driverId, bookingId, counterFare);
        if (booking) {
          sendTo(ws, { type: 'intercity_accept_ok', bookingId, booking });
        } else {
          sendTo(ws, { type: 'error', message: 'La reserva ya no está disponible' });
        }
      })();
      break;
    }
    case 'intercity_reject': {
      const driverId = driverIdByWs.get(ws);
      if (!driverId) { sendTo(ws, { type: 'error', message: 'Not authenticated as driver' }); return; }
      const bookingId = msg['bookingId'];
      if (typeof bookingId !== 'string') break;
      void driverRejectIntercity(driverId, bookingId);
      break;
    }
    // ── Intercity: inicio y fin del viaje por el conductor asignado ──────────
    // Etapas intermedias: son las que le faltaban al pasajero para saber qué
    // está pasando entre "confirmado" y "en viaje".
    case 'intercity_stage': {
      const driverId = driverIdByWs.get(ws);
      if (!driverId) { sendTo(ws, { type: 'error', message: 'Not authenticated as driver' }); return; }
      const bookingId = msg['bookingId'];
      const stage = msg['stage'];
      if (typeof bookingId !== 'string' || (stage !== 'en_route' && stage !== 'arrived')) {
        sendTo(ws, { type: 'error', message: 'bookingId y stage (en_route|arrived) requeridos' });
        return;
      }
      void (async () => {
        const booking = await driverIntercityStage(driverId, bookingId, stage);
        if (booking) {
          sendTo(ws, { type: 'intercity_stage_ok', bookingId, stage, booking });
        } else {
          sendTo(ws, { type: 'error', message: 'No se pudo actualizar el viaje' });
        }
      })();
      return;
    }

    case 'intercity_start': {
      const driverId = driverIdByWs.get(ws);
      if (!driverId) { sendTo(ws, { type: 'error', message: 'Not authenticated as driver' }); return; }
      const bookingId = msg['bookingId'];
      if (typeof bookingId !== 'string') { sendTo(ws, { type: 'error', message: 'bookingId required' }); return; }
      void (async () => {
        const booking = await driverStartIntercity(driverId, bookingId);
        if (booking) {
          sendTo(ws, { type: 'intercity_start_ok', bookingId, booking });
        } else {
          sendTo(ws, { type: 'error', message: 'No se pudo iniciar el viaje (¿ya iniciado o cancelado?)' });
        }
      })();
      break;
    }
    case 'intercity_complete': {
      const driverId = driverIdByWs.get(ws);
      if (!driverId) { sendTo(ws, { type: 'error', message: 'Not authenticated as driver' }); return; }
      const bookingId = msg['bookingId'];
      if (typeof bookingId !== 'string') { sendTo(ws, { type: 'error', message: 'bookingId required' }); return; }
      void (async () => {
        const booking = await driverCompleteIntercity(driverId, bookingId);
        if (booking) {
          sendTo(ws, { type: 'intercity_complete_ok', bookingId, booking });
        } else {
          sendTo(ws, { type: 'error', message: 'No se pudo finalizar el viaje (¿aún no confirmado o ya cerrado?)' });
        }
      })();
      break;
    }

    case 'subscribe_pooled': {
      const tripId = msg['tripId'];
      if (typeof tripId !== 'string') { sendTo(ws, { type: 'error', message: 'tripId required' }); return; }
      void handleSubscribePooled(ws, tripId);
      break;
    }
    case 'unsubscribe_pooled': {
      const tripId = msg['tripId'];
      if (typeof tripId !== 'string') break;
      const map = pooledSubs.get(ws);
      if (map) { map.get(tripId)?.(); map.delete(tripId); }
      break;
    }

    // ── Location ─────────────────────────────────────────────────────────────
    case 'location_update': {
      // Any authenticated driver may report location (multi-driver presence for
      // matching), not just the legacy singleton driverSocket.
      if (!driverIdByWs.has(ws)) { sendTo(ws, { type: 'error', message: 'Not authenticated as driver' }); return; }
      const lat = msg['lat'];
      const lng = msg['lng'];
      const tripId = msg['tripId'];
      // `ts` = cuándo tomó el teléfono la lectura. Es lo que permite medir la
      // velocidad entre LECTURAS y no entre mensajes; sin él se cae al reloj
      // del servidor, como hacían las versiones anteriores.
      const ts = msg['ts'];
      if (typeof lat !== 'number' || typeof lng !== 'number') {
        sendTo(ws, { type: 'error', message: 'lat and lng required as numbers' });
        return;
      }
      void handleLocationUpdate(
        ws,
        lat,
        lng,
        typeof tripId === 'string' ? tripId : null,
        typeof ts === 'number' ? ts : null,
      );
      break;
    }

    // ── Portal de flota: auth para avisos de fletes en vivo ──────────────────
    case 'operator_auth': {
      const token = msg['token'];
      if (typeof token !== 'string' || !token) {
        sendTo(ws, { type: 'operator_auth_error', message: 'token field is required' });
        return;
      }
      const payload = verifyOperatorToken(token);
      if (!payload) {
        sendTo(ws, { type: 'operator_auth_error', message: 'Sesión inválida o expirada' });
        return;
      }
      let set = operatorSockets.get(payload.operatorId);
      if (!set) {
        set = new Set();
        operatorSockets.set(payload.operatorId, set);
        marcarIdentificado(ws);
      }
      set.add(ws);
      ws.on('close', () => {
        const cur = operatorSockets.get(payload.operatorId);
        cur?.delete(ws);
        if (cur && cur.size === 0) operatorSockets.delete(payload.operatorId);
      });
      sendTo(ws, { type: 'operator_auth_ok', operatorId: payload.operatorId });
      break;
    }

    // ── Business ─────────────────────────────────────────────────────────────
    case 'business_auth': {
      const token = msg['token'];
      if (typeof token !== 'string' || !token) {
        sendTo(ws, { type: 'business_auth_error', message: 'token field is required' });
        return;
      }
      void handleBusinessAuth(ws, token);
      break;
    }

    // ── Ride negotiation: driver pool ────────────────────────────────────────
    case 'driver_register': {
      void handleDriverRegister(ws);
      break;
    }
    case 'ride_bid': {
      const rideId = msg['rideId'];
      const fare = msg['fare'];
      const eta = msg['etaMinutes'];
      if (typeof rideId !== 'string' || typeof fare !== 'number') {
        sendTo(ws, { type: 'error', message: 'rideId and fare required' }); return;
      }
      void handleRideBid(ws, rideId, fare, typeof eta === 'number' ? eta : 0);
      break;
    }
    case 'ride_bid_withdraw': {
      const rideId = msg['rideId'];
      if (typeof rideId !== 'string') break;
      handleRideWithdraw(ws, rideId);
      break;
    }
    case 'ride_accept_bid': {
      const rideId = msg['rideId'];
      const bidId = msg['bidId'];
      if (typeof rideId !== 'string' || typeof bidId !== 'string') {
        sendTo(ws, { type: 'error', message: 'rideId and bidId required' }); return;
      }
      handleRideAcceptBid(ws, rideId, bidId);
      break;
    }
    case 'ride_status': {
      const rideId = msg['rideId'];
      const status = msg['status'];
      if (typeof rideId !== 'string' || typeof status !== 'string') {
        sendTo(ws, { type: 'error', message: 'rideId and status required' }); return;
      }
      handleRideStatus(ws, rideId, status as RideNegotiationStatus);
      break;
    }
    case 'ride_cancel': {
      const rideId = msg['rideId'];
      if (typeof rideId !== 'string') break;
      handleRideCancel(ws, rideId);
      break;
    }
    case 'ride_location': {
      const rideId = msg['rideId'];
      const lat = msg['lat'];
      const lng = msg['lng'];
      if (typeof rideId !== 'string' || typeof lat !== 'number' || typeof lng !== 'number') break;
      handleRideLocation(ws, rideId, lat, lng);
      break;
    }
    case 'subscribe_ride': {
      const rideId = msg['rideId'];
      if (typeof rideId !== 'string') { sendTo(ws, { type: 'error', message: 'rideId required' }); return; }
      handleSubscribeRide(ws, rideId);
      break;
    }
    case 'unsubscribe_ride': {
      const rideId = msg['rideId'];
      if (typeof rideId !== 'string') break;
      const map = rideSubs.get(ws);
      if (map) { map.get(rideId)?.(); map.delete(rideId); }
      break;
    }

    // ── Chat ─────────────────────────────────────────────────────────────────
    case 'subscribe_chat': {
      const rideId = msg['rideId'];
      if (typeof rideId !== 'string') { sendTo(ws, { type: 'error', message: 'rideId required' }); return; }
      handleSubscribeChat(ws, rideId);
      break;
    }
    case 'unsubscribe_chat': {
      const rideId = msg['rideId'];
      if (typeof rideId !== 'string') break;
      const map = chatSubs.get(ws);
      if (map) { map.get(rideId)?.(); map.delete(rideId); }
      break;
    }
    case 'chat_send': {
      const rideId = msg['rideId'];
      const text = msg['text'];
      if (typeof rideId !== 'string' || typeof text !== 'string') {
        sendTo(ws, { type: 'error', message: 'rideId and text required' }); return;
      }
      handleChatSend(ws, rideId, text);
      break;
    }

    // ── Chat del viaje normal (persistente) ──────────────────────────────────
    case 'subscribe_trip_chat': {
      const tripId = msg['tripId'];
      if (typeof tripId !== 'string') { sendTo(ws, { type: 'error', message: 'tripId required' }); return; }
      void handleSubscribeTripChat(ws, tripId);
      break;
    }
    case 'unsubscribe_trip_chat': {
      const tripId = msg['tripId'];
      if (typeof tripId !== 'string') break;
      const map = tripChatSubs.get(ws);
      if (map) { map.get(tripId)?.(); map.delete(tripId); }
      break;
    }
    case 'trip_chat_send': {
      const tripId = msg['tripId'];
      const text = msg['text'];
      if (typeof tripId !== 'string' || typeof text !== 'string') {
        sendTo(ws, { type: 'error', message: 'tripId and text required' }); return;
      }
      void handleTripChatSend(ws, tripId, text);
      break;
    }

    case 'ping': {
      sendTo(ws, { type: 'pong' });
      const quien = driverIdByWs.get(ws);
      if (quien && driverConnections.get(quien)?.ws === ws) _latidoDeQuieto(quien);
      break;
    }

    // La app volvió al primer plano (p. ej. tocando el push de una oferta)
    // con el socket aún vivo: se le reenvía la oferta que tenga delante.
    case 'offer_resync': {
      const driverId = driverIdByWs.get(ws);
      if (driverId && driverConnections.get(driverId)?.ws === ws) {
        void _alVolverElConductor(driverId);
      }
      break;
    }

    default:
      sendTo(ws, { type: 'error', message: `Unknown message type: ${String(msg['type'])}` });
  }
}

// ─── Cleanup on close ─────────────────────────────────────────────────────────

function onClose(ws: WebSocket, code?: number): void {
  // Pooled-ride subscriptions may live on a driver or client socket.
  const pooledMap = pooledSubs.get(ws);
  if (pooledMap) { for (const fn of pooledMap.values()) fn(); pooledSubs.delete(ws); }

  // Ride + chat subscriptions may live on either side.
  const rideMap = rideSubs.get(ws);
  if (rideMap) { for (const fn of rideMap.values()) fn(); rideSubs.delete(ws); }
  const chatMap = chatSubs.get(ws);
  if (chatMap) { for (const fn of chatMap.values()) fn(); chatSubs.delete(ws); }
  const tripChatMap = tripChatSubs.get(ws);
  if (tripChatMap) { for (const fn of tripChatMap.values()) fn(); tripChatSubs.delete(ws); }

  // Leave the live ride pool.
  ridePoolUnsub.get(ws)?.();
  ridePoolUnsub.delete(ws);
  const driverId = driverIdByWs.get(ws);
  // ¿Este socket era la conexión VIGENTE del conductor, o una vieja?
  //
  // Un teléfono que cambia de red (wifi ↔ datos, un túnel) abre un socket
  // nuevo sin que el viejo se cierre: el viejo queda medio muerto y lo acaba
  // cerrando el latido del servidor un minuto después. Ese cierre tardío
  // llegaba aquí y marcaba al conductor FUERA DE LÍNEA —y le borraba el viaje
  // activo— estando conectado por el socket nuevo, con la app diciendo «En
  // línea» y el GPS al día. Nada lo devolvía: quedaba invisible para el
  // despacho hasta que se desconectara y volviera a conectar a mano. Es el
  // «hay solicitudes que no le llegan a nadie» con conductores en la calle.
  const eraLaVigente = driverId != null && driverConnections.get(driverId)?.ws === ws;
  if (driverId && eraLaVigente) {
    driverConnections.delete(driverId);
    _ociosoEnViaje.delete(driverId);
    driverActiveTripIdMap.delete(driverId);
    driverActiveErrandIdMap.delete(driverId);
  }
  // El dueño se lee ANTES de olvidarlo: sin él no se sabe de qué cliente
  // sacar esta conexión, y quedaría en su lista para siempre.
  const cidCerrado = clientIdByWs.get(ws);
  driverIdByWs.delete(ws);
  clientIdByWs.delete(ws);

  // Presencia: el conductor desconectado pasa a OFFLINE solo si estaba ONLINE
  // (no pisa ON_TRIP: un corte breve no tumba el viaje activo). Antes se leía
  // driverIdByWs DESPUÉS de borrarlo, así que nunca se marcaba offline.
  if (driverId && eraLaVigente) void getTripService().noteDriverDisconnected(driverId);
  // ¿Cerró la app sin desconectarse? Entonces se le puede DESPERTAR cuando un
  // servicio cerca no encuentre a nadie en línea (ver lib/conductor-dormido).
  // Quien tocó «Desconectarse» cierra con trama (1000/1005) y no se despierta.
  if (driverId && eraLaVigente) {
    if (cierreLoDejaDormido(code)) marcarDormido(driverId);
    else olvidarDormido(driverId);
  }

  if (ws === driverSocket) {
    driverSocket = null;
    driverActiveTripId = null;
    driverWorkMode = 'pasajero';
    console.log('[WS] Driver disconnected');
    return;
  }

  // Cancel all order subs
  const orderUnsubs = clientSubscriptions.get(ws) ?? [];
  for (const fn of orderUnsubs) fn();
  clientSubscriptions.delete(ws);

  // Cancel trip subs
  const tripMap = clientTripSubs.get(ws);
  if (tripMap) { for (const fn of tripMap.values()) fn(); clientTripSubs.delete(ws); }

  // Cancel errand subs
  const errandMap = clientErrandSubs.get(ws);
  if (errandMap) { for (const fn of errandMap.values()) fn(); clientErrandSubs.delete(ws); }

  // Cancel intercity subs
  const intercityMap = clientIntercitySubs.get(ws);
  if (intercityMap) { for (const fn of intercityMap.values()) fn(); clientIntercitySubs.delete(ws); }

  // Remove from clientSockets
  if (cidCerrado) {
    const set = clientSockets.get(cidCerrado);
    set?.delete(ws);
    if (set && set.size === 0) clientSockets.delete(cidCerrado);
  }

  // Business cleanup
  const bizUnsubs = businessSubscriptions.get(ws);
  if (bizUnsubs) { for (const fn of bizUnsubs) fn(); businessSubscriptions.delete(ws); }
  for (const [bid, pantallas] of businessSockets.entries()) {
    for (const p of pantallas) if (p.ws === ws) pantallas.delete(p);
    if (pantallas.size === 0) businessSockets.delete(bid);
  }
}

// ─── Setup ────────────────────────────────────────────────────────────────────

// Sockets de portales de flota autenticados (operator_auth) para avisos en vivo.
const operatorSockets = new Map<string, Set<WebSocket>>();

export function setupWebSocket(wss: WebSocketServer): void {
  // Wire up matching callbacks so the service can reach driver sockets and
  // notify passengers, without importing WebSocket internals directly.
  registerSendToDriver((driverId, msg) => sendToDriverById(driverId, _paraSuPantalla(driverId, msg)));
  // Mensaje nuevo en el chat de un servicio: a quien no tiene el chat abierto
  // se le entrega por su socket (sube su contador de no leídos) y el servicio
  // le manda además la notificación. Devuelve si ya lo estaba viendo.
  registerAvisoDeChat((destino, tripId, message) => {
    // Cualquier socket suyo con el chat abierto cuenta: la app del pasajero
    // puede tener más de una conexión y la vigente no tiene por qué ser la
    // del chat.
    for (const [ws, subs] of tripChatSubs) {
      if (!subs.has(tripId) || ws.readyState !== WebSocket.OPEN) continue;
      const quien = destino.rol === 'client' ? clientIdByWs.get(ws) : driverIdByWs.get(ws);
      if (quien === destino.id) return true;
    }
    const payload = { type: 'trip_chat_message', message };
    if (destino.rol === 'client') sendToClient(destino.id, payload);
    else sendToDriverById(destino.id, payload);
    return false;
  });
  registerNotifyTripUpdate(notifyClientTripUpdateById);
  // Los avisos del viaje también van al chat de WhatsApp, para quien pidió por
  // ahí y no tiene la app. Se inyecta aquí por el mismo motivo que los de
  // socket: evitar el ciclo de imports.
  registerAvisoWhatsapp((tripId, titulo, cuerpo) => {
    void avisarViajePorWhatsapp(tripId, titulo, cuerpo);
  });
  registerOnNoDrivers((tripId) => void handleNoDriversFound(tripId));
  registerClientSendToDriver((driverId, msg) => sendToDriverById(driverId, msg));
  registerCambioEntregaSendToDriver((driverId, msg) => sendToDriverById(driverId, msg));
  registerErrandSendToDriver((driverId, msg) => sendToDriverById(driverId, msg));
  registerNotifyFleetsNewFreight((operatorIds, freight) => {
    for (const id of operatorIds) {
      for (const sock of operatorSockets.get(id) ?? []) {
        sendTo(sock, { type: 'freight_new', freight });
      }
    }
  });
  // Sin repartidor tras insistir: el negocio tiene la comida hecha y es quien
  // debe decidir si la lleva él o cancela. Callarse era lo que lo dejaba
  // esperando indefinidamente.
  registerNotifyBusinessNoDriver((businessId, orderId, orderRef) => {
    for (const sock of _pantallasDe(businessId, 'sin_repartidor')) {
      sendTo(sock, { type: 'order_no_driver', orderId, orderRef });
    }
  });
  registerIntercitySendToDriver((driverId, msg) => sendToDriverById(driverId, msg));
  // Kill-switch documental: aviso en vivo al conductor bloqueado/reactivado.
  registerComplianceSendToDriver((driverId, msg) => sendToDriverById(driverId, msg));
  // «¿Todo bien?» al pasajero tras una detención o un desvío. Si tiene la app
  // abierta le sale al instante; si no, le llega el push.
  registerSafetyCheckToClient((clientId, tripId, kind) => {
    entregarACliente(clientId, { type: 'safety_check', tripId, kind });
  });
  // Reservas: «tu reserva empieza ahora» y «se te liberó por no aparecer».
  registerReservaSendToDriver((driverId, msg) => sendToDriverById(driverId, msg));
  // Giro a un aliado: «ya te pagamos», con la referencia de la transferencia.
  // Es la mitad que vuelve aceptable que la plataforma recaude su plata: un
  // giro silencioso obliga al dueño a revisar su banco a ciegas.
  // Revocar a alguien del equipo le cierra el portal abierto, no solo el
  // siguiente: la tablet de la cocina se queda conectada horas.
  registerCerrarSesionPersonal((businessId, staffId) => {
    const pantallas = businessSockets.get(businessId);
    if (!pantallas) return;
    for (const p of [...pantallas]) {
      if (p.quien !== staffId) continue;
      pantallas.delete(p);
      sendTo(p.ws, { type: 'business_auth_error', message: 'Tu acceso a este negocio fue retirado.' });
      if (p.ws.readyState === WebSocket.OPEN) p.ws.close();
    }
  });
  registerAvisoDeGiro((destino, msg) => {
    if (destino.tipo === 'negocio') {
      // Solo el dueño: es su plata, no la del equipo.
      for (const sock of _pantallasDe(destino.id, 'giro')) sendTo(sock, msg);
      return;
    }
    if (destino.tipo === 'empresa') {
      for (const sock of operatorSockets.get(destino.id) ?? []) sendTo(sock, msg);
    }
  });

  // Bus de entrega entre instancias. Con REDIS_URL propaga las entregas por id
  // (sendToClient / sendToDriverById) a las demás instancias; sin él, entrega
  // local — comportamiento de instancia única, idéntico al actual.
  void initBus(deliverLocally);

  // ── Latido del socket ──────────────────────────────────────────────────────
  //
  // POR QUÉ. Reportado desde el portal del negocio: «hay una interrupción
  // cuando dice offline o online». Medido: NINGUNO de los dos lados mandaba un
  // ping. El servidor sabía CONTESTAR a `{type:'ping'}` con un `pong`, pero
  // nadie se lo mandaba nunca, y él tampoco mandaba el suyo.
  //
  // Un WebSocket en silencio lo cierra cualquier intermediario —el proxy de
  // Render, un router doméstico, la operadora móvil— al minuto o así de no ver
  // tráfico. El portal reconectaba a los cinco segundos y volvía a caer: de ahí
  // el «Offline / En vivo» parpadeando. Y en cada hueco se pierde el aviso de
  // un pedido nuevo, que es justo para lo que existe el socket: el pedido
  // aparece luego al refrescar, pero la campana no suena y el dueño no se
  // entera.
  //
  // Esto es el ping del PROTOCOLO (`ws.ping()`), no un mensaje de aplicación:
  // lo responde la librería del otro lado sin que la app tenga que hacer nada,
  // así que arregla de golpe el portal, las dos apps y el portal de empresas,
  // sin tocar ni una línea de cliente ni esperar a que nadie actualice.
  //
  // 30 s porque el corte típico está en 60: la mitad deja margen para que un
  // latido se pierda sin que la conexión muera.
  const INTERVALO_LATIDO_MS = 30_000;
  const vivos = new WeakSet<WebSocket>();

  const latido = setInterval(() => {
    for (const ws of wss.clients) {
      // No contestó al ping anterior: el socket está muerto aunque el sistema
      // operativo todavía no lo sepa. Dejarlo abierto es peor que cerrarlo —
      // los avisos se le mandarían a un cliente que no los recibe y nadie se
      // enteraría, que es el fallo silencioso que esto viene a quitar.
      if (!vivos.has(ws)) {
        ws.terminate();
        continue;
      }
      vivos.delete(ws);
      try { ws.ping(); } catch { /* se cerró entre medias */ }
    }
  }, INTERVALO_LATIDO_MS);
  // Que el latido no sea lo que impide al proceso terminar.
  latido.unref?.();
  wss.on('close', () => clearInterval(latido));

  wss.on('connection', (ws: WebSocket, _req: IncomingMessage) => {
    console.log('[WS] New connection');
    // Nace vivo: si no, el primer barrido lo cerraría antes de darle tiempo a
    // contestar su primer ping.
    vivos.add(ws);
    ws.on('pong', () => vivos.add(ws));
    // Un socket que no se identifica no sirve para nada. Sin este reloj, abrir
    // conexiones mudas es gratis: no cuestan una consulta, no dejan rastro y
    // se acumulan hasta agotar los descriptores del proceso.
    relojesAuth.set(
      ws,
      setTimeout(() => {
        if (socketsIdentificados.has(ws)) { relojesAuth.delete(ws); return; }
        if (ws.readyState === ws.OPEN) {
          sendTo(ws, { type: 'error', message: 'Conexión sin identificar' });
          ws.close(1008, 'auth timeout');
        }
        relojesAuth.delete(ws);
      }, MS_PARA_AUTENTICARSE),
    );
    ws.on('message', (data) => onMessage(ws, data.toString()));
    ws.on('close', (code: number) => { cancelarRelojAuth(ws); onClose(ws, code); });
    ws.on('error', (err) => {
      console.error('[WS] Error:', err.message);
      cancelarRelojAuth(ws);
      onClose(ws);
    });
  });
}
