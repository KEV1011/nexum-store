import { minimoDeZona } from '../lib/tarifa-domicilio-distancia';
import jwt from 'jsonwebtoken';
import { carreraDeSector } from '../lib/sector-taxi';
import {
  cotizarDomicilio, domicilioPorDistancia, salidaDelComercio, ubicarDireccion, referenciaDelComercio,
} from './domicilio-distancia.service';
import { MOTIVO_MARCAR_UBICACION } from '../lib/tarifa-domicilio-distancia';
import { direccionLegible } from './direccion-legible.service';
import { JWT_SECRET, JWT_EXPIRES_IN } from '../config/constants';
import {
  ClientDTO,
  ClientJwtPayload,
  ClientProfileDTO,
  ClientPlaceOrderDTO,
  ClientOrderSummaryDTO,
  ClientTripDTO,
  ClientTripStatus,
  RequestClientTripDTO,
  TransportServiceType,
} from '../types';
import { TripStatus, OrderStatus, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { CANCELABLES_POR_ADMIN, cancelacionDTO, cancelacionDeViajeDTO, estadoDeCancelacion, pedidoACancelar } from '../lib/cancelacion-cliente';
import { domicilioDeTienda } from '../lib/tarifa-domicilio';
import { nuevaReferencia } from '../lib/referencia';
import { liberarConductorSiNoTieneMas } from '../lib/liberar-conductor';
import { tasaComision } from './comision.service';
import {
  startMatchingCycle, startOrderMatchingCycle, cancelSearchRetry, hayOfertaDePedidoActiva,
} from './matching.service';
import { getSurgeMultiplier } from './surge.service';
import { maskPhone } from './safe-contact.service';
import { requestOtp, validateOtp } from './otp.service';
import { normalizeColombianPhone } from './auth.service';
import { calcFare, liquidarViaje } from '../lib/fare';
import { categoriaDeServicio } from '../lib/tarifa-categoria';
import { precioServidor, medirConParadas } from './trip-options.service';
import { sanitizeStops, stopsFromDb } from '../lib/trip-stops';
import {
  saneaRemitente, saneaDeclaracion, exigirRemitente, etiquetaDeCategoria,
} from '../lib/remitente';
import { generateCustodyPins, assertCustodyPin, generatePin } from '../lib/custody-pin';
import {
  comprobarCodigoAbordaje,
  llevaCodigoAbordaje,
  sanearNotaConductor,
} from '../lib/codigo-abordaje';
import { exigirMayoriaDeEdad } from '../lib/alcohol';
import { resolverLineasDePedido } from './order-lines.service';
import { descontarInventario, devolverPedido, enlazarConPedido } from './inventario.service';
import { exigirPuntoRecogida, exigirPuntoDestino } from '../lib/trip-coords';
import { guardaNoTerminal } from '../lib/estado-terminal';
import {
  ETA_MAXIMO_MIN,
  ETA_MINIMO_MIN,
  saneaEtaDeclarada,
  textoEtaDeclarada,
} from '../lib/eta-declarada';
import { recordCompletedTrip } from './earnings.service';
import {
  fichaFromDriver, fichaPorConductor, fichasPorConductores,
  type DriverCardFields,
} from '../lib/driver-card';
import { sendPushToClient, sendPushToDriver } from './push.service';
import { ciudadQueOpera, nombreMunicipioSync, plazaDeCoordenadas } from './municipality.service';
import { conCiudad } from '../lib/tarifas-ciudad';
import { celularDeContacto, telefonoUtil } from '../lib/telefono-contacto';
import {
  destinoPara, esEnvioAOtraCiudad, type DestinoEnvio,
} from '../lib/destinos-envio';
import { desgloseEnvio, motivoParaNoLlevarAPuerta } from '../lib/ultima-milla';
import { estimaLlegada } from '../lib/corte-bodega';
import {
  nombreEstadoPedido,
  esDespachable,
  ESTADOS_DESPACHABLES,
} from '../lib/estado-pedido';
import type { Franja } from '../lib/horario-tienda';
import { promoDeTienda } from '../lib/vitrina';
import { saneaEstrellas, saneaComentario, promedioReputacion } from '../lib/reputacion';
import { recalcularReputacionConductor } from './reputacion.service';
import { metodoPorValor, saneaMetodoPago } from '../lib/metodos-pago';
import { registrarEventoPedido } from './pedido-eventos.service';
import {
  lineaDeTiempoPedido, type EstadoPedidoBD,
} from '../lib/linea-tiempo-pedido';
import { saneaElogios } from '../lib/elogios';
import { planificar } from '../lib/viaje-programado';
import { descuentoSellable, totalPasajero } from '../lib/descuento-viaje';
import {
  canjearEnDomicilio, devolverCupon, ligarCupon, redeemPromo, soltarCanje, PromoError,
} from './promo.service';
import { seDespacha } from '../lib/modo-pedido';
import {
  avisoDeEstado, avisoCancelacionAlConductor,
  type EstadoViaje, type DatosDelViaje,
} from '../lib/avisos-viaje';

// ─── WS listener Maps (ephemeral per session) ────────────────────────────────

type OrderCallback = (orderId: string, summary: ClientOrderSummaryDTO) => void;
const orderListeners = new Map<string, Set<OrderCallback>>();

type BusinessNewOrderCallback = (order: ClientOrderSummaryDTO) => void;
const businessOrderListeners = new Map<string, Set<BusinessNewOrderCallback>>();

/**
 * Avisa de un cambio de pedido a quien lo esté mirando: el cliente y EL
 * NEGOCIO.
 *
 * POR QUÉ EXISTE. Este aviso estaba escrito a mano en seis sitios y los seis
 * avisaban solo a `orderListeners` —la pantalla del comensal—, así que el
 * negocio se enteraba de los pedidos NUEVOS y nunca de los cambios. En la
 * práctica eso significaba que la cocina marcaba un plato listo y el portal
 * no se movía, y al revés; cada pantalla se enteraba cuando le tocaba su
 * siguiente consulta, que es lo que se ve como «no se actualiza solo».
 *
 * Con una sola función el próximo estado nuevo no puede olvidarse de un bus:
 * o avisa a los dos, o no avisa a ninguno.
 */
function emitirCambioDePedido(
  orderId: string,
  businessId: string,
  summary: ClientOrderSummaryDTO,
): void {
  for (const cb of orderListeners.get(orderId) ?? []) cb(orderId, summary);
  for (const cb of businessOrderListeners.get(businessId) ?? []) cb(summary);
}

/** Lo mismo, leyendo el pedido de la base: para quien no lo tiene a mano. */
export async function avisarCambioDePedido(orderId: string): Promise<void> {
  const o = await prisma.order.findUnique({
    where: { id: orderId },
    include: { lines: true, business: { select: { name: true } } },
  });
  if (!o) return;
  emitirCambioDePedido(orderId, o.businessId, _toSummary(o, o.business?.name ?? 'Negocio', o.lines));
}

// Estimación de trayecto (min) que se suma al tiempo de preparación para el ETA
// total que ve el cliente. Configurable por negocio en una fase posterior.
const DELIVERY_TRAVEL_MIN = 15;

// Un pedido nace PENDING y espera que el restaurante lo acepte. Si no responde a
// tiempo se cancela solo y se avisa al cliente (evita pedidos zombis). El timer
// se limpia al aceptar/rechazar. En memoria: un redeploy lo reinicia (aceptable).
const ORDER_ACCEPT_TIMEOUT_MS = 8 * 60 * 1000;
const pendingOrderTimers = new Map<string, NodeJS.Timeout>();

export function clearOrderAcceptTimer(orderId: string): void {
  const t = pendingOrderTimers.get(orderId);
  if (t) {
    clearTimeout(t);
    pendingOrderTimers.delete(orderId);
  }
}

type TripCallback = (tripId: string, trip: ClientTripDTO) => void;
const tripListeners = new Map<string, Set<TripCallback>>();

// Inyectado por ws.handler al arrancar — este servicio no conoce sockets. Permite
// avisar al conductor (p. ej. trip_cancelled) desde flujos REST del cliente.
let _sendToDriver: ((driverId: string, msg: Record<string, unknown>) => void) | null = null;
export function registerClientSendToDriver(
  fn: (driverId: string, msg: Record<string, unknown>) => void,
): void {
  _sendToDriver = fn;
}
/** Mensaje al conductor por su socket, para quien no puede importar el WS. */
export function avisarConductor(driverId: string, msg: Record<string, unknown>): void {
  _sendToDriver?.(driverId, msg);
}

// ─── OTP ──────────────────────────────────────────────────────────────────────

export async function sendClientOtp(phone: string): Promise<void> {
  await requestOtp(normalizeColombianPhone(phone));
}

export async function verifyClientOtp(
  phone: string,
  otp: string,
): Promise<{ token: string; client: ClientDTO }> {
  // Mismo E.164 en emisión y validación del OTP + búsqueda de usuario, para no
  // crear cuentas duplicadas si el teléfono llega en formatos distintos.
  const normalized = normalizeColombianPhone(phone);
  await validateOtp(normalized, otp);

  let user = await prisma.user.findUnique({ where: { phone: normalized } });
  if (!user) {
    // El nombre se deja en NULL, NO en un literal. Escribir un relleno en
    // la columna destruye la única información que importa aquí: si el
    // pasajero ya dijo cómo se llama o todavía no. Y el nombre acaba en la
    // pantalla con la que el conductor decide si acepta la carrera y en la que
    // lee a quién va a recoger — un taxista que llega y no puede llamar a
    // nadie por su nombre es el caso que esto evita.
    user = await prisma.user.create({ data: { phone: normalized } });
  }

  const client: ClientDTO = {
    id: user.id,
    phone: user.phone,
    name: user.name ?? 'Pasajero',
    ...(user.name ? {} : { needsName: true }),
  };
  const payload: ClientJwtPayload = { clientId: user.id, phone: user.phone, role: 'client' };
  const token = jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
  return { token, client };
}

export function verifyClientToken(token: string): ClientJwtPayload {
  const decoded = jwt.verify(token, JWT_SECRET) as ClientJwtPayload;
  if (decoded.role !== 'client') throw new Error('Not a client token');
  return decoded;
}

export async function getClientNameByPhone(phone: string): Promise<string | null> {
  const user = await prisma.user.findUnique({ where: { phone }, select: { name: true } });
  return user?.name ?? null;
}

export async function getClientById(clientId: string): Promise<ClientDTO | null> {
  const user = await prisma.user.findUnique({ where: { id: clientId } });
  if (!user) return null;
  return {
    id: user.id,
    phone: user.phone,
    name: user.name ?? 'Pasajero',
    ...(user.name ? {} : { needsName: true }),
  };
}

// ─── Perfil del cliente ───────────────────────────────────────────────────────

export async function getClientProfile(clientId: string): Promise<ClientProfileDTO> {
  const user = await prisma.user.findUnique({ where: { id: clientId } });
  if (!user) throw new Error('Usuario no encontrado');
  return {
    id: user.id,
    phone: user.phone,
    ...(user.contactPhone ? { contactPhone: user.contactPhone } : {}),
    // Entró con Google o Apple y no ha dejado dónde llamarlo.
    ...(telefonoUtil(user.contactPhone) || telefonoUtil(user.phone) ? {} : { needsPhone: true }),
    name: user.name ?? 'Pasajero',
    ...(user.name ? {} : { needsName: true }),
    email: user.email ?? undefined,
    avatarUrl: user.avatarUrl ?? undefined,
    memberSince: user.createdAt.toISOString(),
  };
}

export async function updateClientProfile(
  clientId: string,
  patch: { name?: string; email?: string; avatarUrl?: string; contactPhone?: string },
): Promise<ClientProfileDTO> {
  const name = patch.name?.trim();
  const email = patch.email?.trim();
  // Esta ruta pasó a ser también el registro del pasajero (la app pregunta el
  // nombre justo después del OTP), así que la longitud mínima se comprueba
  // aquí y no solo en la app: una inicial suelta en la pantalla del conductor
  // no sirve para llamar a nadie.
  if (name !== undefined && name.length > 0 && name.length < 2) {
    throw new Error('Escribe tu nombre completo.');
  }
  let contactPhone: string | undefined;
  if (patch.contactPhone !== undefined) {
    const cel = celularDeContacto(patch.contactPhone);
    if (!cel) throw new Error('Escribe un celular colombiano de 10 dígitos.');
    contactPhone = cel;
  }
  try {
    await prisma.user.update({
      where: { id: clientId },
      data: {
        ...(contactPhone !== undefined && { contactPhone }),
        ...(name !== undefined && name.length > 0 && { name }),
        ...(email !== undefined && { email: email.length > 0 ? email : null }),
        ...(patch.avatarUrl !== undefined && { avatarUrl: patch.avatarUrl }),
      },
    });
  } catch (err) {
    // P2002 = índice único violado (el email pertenece a otra cuenta)
    if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'P2002') {
      throw new Error('Ese correo ya está registrado en otra cuenta.');
    }
    throw err;
  }
  return getClientProfile(clientId);
}

// ─── Businesses (delegated to business.service) ────────────────────────────

export { getAllBusinessesPublic as getClientBusinesses } from './business.service';
export { getBusinessPublicById as getClientBusinessById } from './business.service';

// ─── Orders ───────────────────────────────────────────────────────────────────

/**
 * Lo que cuesta MOVER el pedido, y cuándo llega.
 *
 * Existe como función aparte porque la pantalla del cliente y la caja tienen
 * que dar el MISMO número. Es la lección de la promoción de la tienda: cuando
 * el banner y el cobro calculaban por su cuenta, la pantalla prometía un
 * descuento que la caja no aplicaba. Aquí es peor todavía —el flete puede ser
 * más caro que el domicilio—, así que `placeClientOrder` y el cotizador de la
 * app llaman a esta misma función y nadie recalcula nada.
 *
 * No incluye el subtotal ni la promoción a propósito: esos salen del catálogo
 * y ya los resuelve `resolverLineasDePedido`. Aquí solo vive el envío.
 */
export interface CotizacionEnvio {
  /** Cruza de ciudad Y el comercio despacha allá. */
  intercity: boolean;
  /** Plaza de la dirección de entrega. Null si no se pudo resolver. */
  destCity: string | null;
  /** Plaza del comercio. Null si aún no ha fijado su punto en el mapa. */
  originCity: string | null;
  /** Flete intermunicipal, 0 en un pedido local. */
  intercityFee: number;
  /** Domicilio urbano. Cero cuando cruza de ciudad y se recoge en taquilla. */
  deliveryFee: number;
  /** Lo que se suma al subtotal por mover la caja. */
  envioTotal: number;
  /** Si va a ir hasta la puerta en destino (ya resuelto, no lo que se pidió). */
  lastMile: boolean;
  /** Por qué no se puede llevar a la puerta. Null = sí se puede ofrecer. */
  ultimaMillaMotivo: string | null;
  /** Instante prometido, solo en envíos a otra ciudad. */
  promisedAt: Date | null;
  etaMinutes: number;
  /**
   * Por qué este pedido NO se puede entregar ahí, en español y diciendo a
   * dónde sí. Null = adelante.
   */
  rechazo: string | null;
  /** «Domicilio 4,2 km · incluye recargo nocturno». Null con tarifa fija. */
  domicilioDetalle?: string | null;
  /** Distancia medida por las calles, para el desglose. */
  domicilioKm?: number | null;
  /**
   * Domicilio con tarifa de estudiante UP (con carnet). Null si no aplica a
   * esta entrega: la app solo ofrece la casilla cuando hay algo que ahorrar.
   */
  deliveryFeeEstudiante?: number | null;
  /** El domicilio de esta cotización ya es el de estudiante. */
  tarifaEstudiante?: boolean;
}

interface ComercioParaCotizar {
  /** Para medir desde el local. Sin él, el domicilio es el fijo de antes. */
  id?: string;
  name: string;
  citySlug?: string | null;
  deliveryFee: number;
  etaMinutes: number;
  shipsTo?: DestinoEnvio[];
  hours?: unknown;
}

export async function cotizarEnvio(
  biz: ComercioParaCotizar,
  entrega: { lat?: number | null; lng?: number | null; lastMile?: boolean; estudiante?: boolean },
): Promise<CotizacionEnvio> {
  // La plaza de la entrega sale del MISMO resolutor que la del comercio y la
  // de los viajes. Sin coordenadas no hay plaza, y entonces el pedido es
  // local: **un dato que falta no puede convertirlo en intermunicipal y
  // cobrarle un flete de más al cliente.**
  const destCity = await plazaDeCoordenadas(
    entrega.lat ?? undefined,
    entrega.lng ?? undefined,
  );
  const originCity = biz.citySlug ?? null;
  const cruzaDeCiudad = esEnvioAOtraCiudad(originCity, destCity);
  const destino = cruzaDeCiudad ? destinoPara(biz.shipsTo ?? [], destCity) : null;

  if (cruzaDeCiudad && !destino) {
    // Se dice A DÓNDE sí despacha, no solo que no puede. Un «no disponible» a
    // secas deja al cliente sin saber si el problema es su dirección, la
    // tienda, o que se equivocó de ciudad.
    const declarados = (biz.shipsTo ?? []).map((d) => d.city);
    return {
      intercity: false, destCity, originCity,
      intercityFee: 0, deliveryFee: 0, envioTotal: 0,
      lastMile: false, ultimaMillaMotivo: 'no-despacha-ahi',
      promisedAt: null, etaMinutes: biz.etaMinutes,
      rechazo: declarados.length === 0
        ? `${biz.name} solo entrega dentro de su ciudad.`
        : `${biz.name} no despacha a esa ciudad. Despacha a: ${declarados.join(', ')}.`,
    };
  }

  // ¿Se la llevamos hasta la puerta en destino? Solo si lo pidió Y hay
  // coordenadas: el despacho de última milla es PostGIS sobre un radio, y sin
  // punto no hay a dónde mandar a nadie.
  const ultimaMillaMotivo = motivoParaNoLlevarAPuerta({
    intercity: !!destino,
    deliveryLat: entrega.lat,
    deliveryLng: entrega.lng,
  });
  const lastMile = !!destino && entrega.lastMile === true && ultimaMillaMotivo === null;

  // ── Domicilio por distancia (opción C, dic 2026) ────────────────────────────
  // Solo en el pedido LOCAL: en uno a otra ciudad el domicilio es la última
  // milla en destino, que sigue con su regla. Sin el punto de entrega no hay
  // distancia que medir, y se pide marcarlo en vez de adivinar un tramo:
  // cobrar el más bajo pierde plata y el más alto espanta al cliente.
  let domicilio = domicilioDeTienda(biz.deliveryFee);
  let domicilioDetalle: string | null = null;
  let domicilioKm: number | null = null;
  let deliveryFeeEstudiante: number | null = null;
  let tarifaEstudiante = false;
  if (!destino && biz.id && domicilioPorDistancia()) {
    const punto = typeof entrega.lat === 'number' && typeof entrega.lng === 'number'
      ? { lat: entrega.lat, lng: entrega.lng }
      : null;
    if (!punto) {
      return {
        intercity: false, destCity, originCity,
        intercityFee: 0, deliveryFee: 0, envioTotal: 0,
        lastMile: false, ultimaMillaMotivo, promisedAt: null, etaMinutes: biz.etaMinutes,
        rechazo: MOTIVO_MARCAR_UBICACION,
      };
    }
    const precio = await cotizarDomicilio(await salidaDelComercio(biz.id, punto), punto, undefined, entrega.estudiante === true);
    domicilio = precio.total;
    domicilioDetalle = precio.detalle;
    domicilioKm = precio.distanciaKm;
    deliveryFeeEstudiante = precio.totalEstudiante;
    tarifaEstudiante = precio.tarifaEstudiante;
  }

  const envio = desgloseEnvio({
    // El domicilio lo fija ZIPA (ver `lib/tarifa-domicilio-distancia`): la
    // pantalla y la caja pasan las dos por aquí, así que no pueden decir
    // cifras distintas.
    deliveryFee: domicilio,
    intercityFee: destino?.fee ?? null,
    intercity: !!destino,
    lastMile,
  });

  // La promesa, como instante concreto. Con hora de corte declarada, un pedido
  // hecho después de que salió el bus se promete para el despacho siguiente.
  const promisedAt = destino
    ? estimaLlegada(
        new Date(),
        destino.cutoff ?? null,
        destino.etaHours,
        (biz.hours ?? []) as Franja[],
      )
    : null;

  return {
    intercity: !!destino,
    destCity,
    originCity,
    intercityFee: envio.flete,
    deliveryFee: envio.domicilio,
    envioTotal: envio.total,
    lastMile,
    ultimaMillaMotivo,
    // Un envío a otra ciudad no llega en 30 minutos.
    etaMinutes: destino ? destino.etaHours * 60 : biz.etaMinutes,
    promisedAt,
    rechazo: null,
    domicilioDetalle,
    domicilioKm,
    deliveryFeeEstudiante,
    tarifaEstudiante,
  };
}

export async function placeClientOrder(
  clientId: string,
  _clientPhone: string,
  dto: ClientPlaceOrderDTO,
): Promise<ClientOrderWithPinDTO> {
  const { getBusinessPublicById } = await import('./business.service');
  const biz = await getBusinessPublicById(dto.businessId);
  // El negocio debe estar recibiendo pedidos. `isOpen` sale de la MISMA
  // función que pinta la vitrina (`tiendaRecibiendo`: interruptor + horario +
  // pausa), así que no puede pasar que la pantalla diga «cerrado» y el pedido
  // entre igual. Se devuelve el motivo concreto —«Abre mañana a las 08:00»—
  // en vez de un «no puede ser» que no dice si volver en una hora o mañana.
  if (!biz.isOpen) {
    throw new Error(
      biz.cerradoMotivo
        ? `${biz.name} no está recibiendo pedidos: ${biz.cerradoMotivo.toLowerCase()}.`
        : 'El negocio no está recibiendo pedidos en este momento.',
    );
  }
  // Una ficha que publicamos nosotros desde una foto de su carta NO puede
  // recibir un pedido normal: no hay nadie al otro lado del portal para
  // aceptarlo, así que se quedaría en PENDING hasta caducar y el cliente
  // esperando una comida que nadie empezó. Su camino es el mandado de compra
  // (`comprarEnComercio`), y el mensaje lo dice en vez de dejarlo atascado.
  {
    const { motivoParaNoPedirDirecto, ComercioSinPortalError } =
      await import('../lib/comercio-no-reclamado');
    const sinReclamar = await prisma.business.findUnique({
      where: { id: dto.businessId },
      select: { name: true, claimed: true, unpaidSince: true },
    });
    const motivo = sinReclamar
      ? motivoParaNoPedirDirecto(sinReclamar)
      : null;
    if (motivo) throw new ComercioSinPortalError(motivo);
  }
  // ── ¿Este pedido cruza de ciudad, y cuánto cuesta moverlo? ─────────────────
  //
  // La MISMA función que cotiza la pantalla del cliente. Antes esto era una
  // copia aquí dentro y el precio del envío solo existía en la caja: la app
  // enseñaba el domicilio urbano y el servidor cobraba el flete. Un solo
  // cálculo, en un solo sitio.
  // Sin punto de entrega (app vieja, dirección guardada a mano): se intenta
  // ubicar lo escrito cerca del comercio antes de pedir que lo marque.
  if (
    domicilioPorDistancia() &&
    !(Number.isFinite(dto.deliveryLat) && Number.isFinite(dto.deliveryLng))
  ) {
    const p = await ubicarDireccion(dto.deliveryAddress, await referenciaDelComercio(dto.businessId));
    if (p) dto = { ...dto, deliveryLat: p.lat, deliveryLng: p.lng };
  }
  const envio = await cotizarEnvio(biz, {
    lat: dto.deliveryLat,
    lng: dto.deliveryLng,
    lastMile: dto.lastMile,
    estudiante: dto.estudianteUP === true,
  });
  if (envio.rechazo) throw new Error(envio.rechazo);

  const originCitySlug = envio.originCity;
  const destCitySlug = envio.destCity;
  const ultimaMilla = envio.lastMile;
  const promisedAt = envio.promisedAt;

  const orderRef = nuevaReferencia('NX');

  // ── Validación contra la BD ────────────────────────────────────────────────
  // El precio y la disponibilidad los decide SIEMPRE el servidor, nunca el
  // cliente. Vive en `order-lines.service` porque el pedido desde el QR de una
  // mesa pasa por la MISMA función: dos copias dejarían dos sitios donde
  // validar el precio, y al segundo se le olvidaría.
  const { subtotal, lines, aDescontar, hasAlcohol } = await resolverLineasDePedido(
    dto.businessId,
    dto.items,
  );
  exigirMayoriaDeEdad(hasAlcohol, dto.mayorDeEdad);


  // La promoción de la tienda se resuelve AQUÍ, con la misma función que pinta
  // el banner: si fueran dos cuentas, la pantalla prometería «$6.000 OFF» y la
  // caja cobraría completo. El resultado se SELLA en el pedido — cambiar la
  // promoción mañana no puede reescribir lo que se cobró hoy.
  const promo = promoDeTienda(subtotal, biz.promoMinAmount, biz.promoDiscount);
  const descuentoPromo = promo?.descuento ?? 0;

  const direccionEntrega = await direccionLegible(
    dto.deliveryAddress,
    Number.isFinite(dto.deliveryLat) ? dto.deliveryLat : null,
    Number.isFinite(dto.deliveryLng) ? dto.deliveryLng : null,
  );

  // El cupón se canjea ANTES de crear: si no sirve, el pedido no sale y el
  // cliente lee por qué. Crearlo sin el descuento que vio sería cobrarle más
  // de lo que aceptó.
  const sinCupon = subtotal - descuentoPromo + envio.envioTotal;
  const cupon = dto.promoCode?.trim()
    ? await canjearEnDomicilio(clientId, dto.promoCode, { total: sinCupon, domicilio: envio.deliveryFee })
    : null;

  const crear = () => prisma.order.create({
    data: {
      orderRef,
      userId: clientId,
      businessId: dto.businessId,
      deliveryAddress: direccionEntrega,
      deliveryLat: Number.isFinite(dto.deliveryLat) ? dto.deliveryLat : null,
      deliveryLng: Number.isFinite(dto.deliveryLng) ? dto.deliveryLng : null,
      // El pedido nace PENDING: espera que el restaurante lo acepte y fije el
      // tiempo de preparación. El despacho al repartidor ya NO es inmediato — se
      // dispara cuando el negocio acepta (así el conductor no espera en la puerta).
      status: 'PENDING',
      // Las dos plazas y la decisión, SELLADAS: si mañana el dueño corrige su
      // ubicación, este pedido no puede cambiar de ciudad ni de precio.
      originCitySlug,
      destCitySlug,
      isIntercity: envio.intercity,
      intercityFee: envio.intercityFee || null,
      lastMile: ultimaMilla,
      // Se SANEA contra el catálogo compartido y se SELLA: lo que mande el
      // teléfono no puede acabar en un campo del que depende si el
      // repartidor cobra en la puerta. Un valor no reconocido cae a null,
      // que se lee como efectivo.
      paymentMethod: saneaMetodoPago(dto.paymentMethod),
      // Solo si de verdad se cobró como estudiante (cerca y sin sector).
      studentRate: envio.tarifaEstudiante === true,
      hasAlcohol,
      ...(hasAlcohol && dto.mayorDeEdad === true ? { ageDeclaredAt: new Date() } : {}),
      promisedAt,
      subtotal,
      promoDiscount: descuentoPromo > 0 ? descuentoPromo : null,
      // Cero cuando cruza de ciudad y el cliente recoge en taquilla: ahí no hay
      // repartidor urbano a quien pagarle.
      deliveryFee: envio.deliveryFee,
      // El descuento se resta del subtotal, NUNCA del domicilio: ese es el pago
      // del repartidor y no lo financia una promoción del restaurante. El flete
      // intermunicipal se SUMA aparte por la misma razón invertida: es plata de
      // la transportadora, no del repartidor, y mezclarlos descuadraría las dos
      // liquidaciones.
      // El cupón baja lo que paga el cliente, no lo que gana el repartidor:
      // `deliveryFee` queda completo y ZIPA pone la diferencia.
      total: sinCupon - (cupon?.descuento ?? 0),
      couponCode: cupon?.code ?? null,
      couponDiscount: cupon?.descuento ?? 0,
      // Un envío a otra ciudad no llega en 30 minutos. La promesa que se enseña
      // es la que declaró el comercio para ESE destino.
      etaMinutes: envio.etaMinutes,
      // Cadena de custodia: el negocio guarda el PIN de recogida y el cliente
      // el de entrega. El repartidor los pide de viva voz en cada paso.
      ...generateCustodyPins(),
      lines: {
        create: lines,
      },
    },
    include: { lines: true },
  });

  let order: Awaited<ReturnType<typeof crear>>;
  let salidas: Awaited<ReturnType<typeof descontarInventario>>;
  try {
    // Descuento de inventario a prueba de concurrencia, antes de crear el pedido.
    salidas = await descontarInventario(aDescontar, { kind: 'VENTA_APP' });
    order = await crear();
  } catch (err) {
    if (cupon) await soltarCanje(cupon.redemptionId);
    throw err;
  }
  if (cupon) await ligarCupon(cupon.redemptionId, order.id);

  await enlazarConPedido(salidas, order.id);

  // El primer hecho de la bitácora. Podría derivarse de `createdAt`, y así se
  // hace con los pedidos anteriores; registrarlo igual evita que el primer
  // paso sea el único que se lee de otro sitio, que es como empiezan las dos
  // fuentes que acaban discrepando.
  await registrarEventoPedido(order.id, order.status, { actor: 'cliente' });

  const summary = _toSummary(order, biz.name, order.lines);
  // Aviso al portal del negocio (WS new_order) para que acepte y ponga el prep.
  // Se le manda el resumen SIN el PIN de entrega: ese es del cliente y el
  // negocio no tiene por qué conocerlo.
  for (const cb of businessOrderListeners.get(dto.businessId) ?? []) cb(summary);

  // Salvaguarda: si el restaurante no responde, el pedido se auto-cancela.
  const timer = setTimeout(() => {
    void autoCancelUnacceptedOrder(order.id);
  }, ORDER_ACCEPT_TIMEOUT_MS);
  // Evita retener el proceso solo por este timer (entorno de test/CLI).
  if (typeof timer.unref === 'function') timer.unref();
  pendingOrderTimers.set(order.id, timer);

  // El PIN de entrega viaja en la respuesta de creación, igual que en viajes y
  // envíos. Antes solo se obtenía consultando el pedido después: la app tenía
  // que ir a buscarlo por su cuenta y, si ese sondeo fallaba o cambiaba, el
  // cliente se quedaba sin el número que el repartidor le va a pedir en la
  // puerta. Esa asimetría entre servicios ya provocó el fallo una vez.
  return { ...summary, deliveryPin: order.deliveryPin ?? undefined };
}

/**
 * Auto-cancela un pedido que el restaurante nunca aceptó (sigue PENDING). Avisa
 * al cliente por WS y push. No-op si ya avanzó de estado.
 */
/**
 * Devuelve al inventario lo que el pedido había descontado. Solo afecta a los
 * productos con `stock` no nulo (los que llevan control); los del restaurante
 * quedan intactos. Idempotencia: se llama una vez por cancelación, siempre
 * junto al cambio de estado a CANCELLED.
 */
export async function restoreOrderStock(orderId: string): Promise<void> {
  await devolverPedido(orderId);
  // Lo mismo con el cupón: el pedido se cayó sin costo y puede volver a usarlo.
  await devolverCupon(orderId);
}

async function autoCancelUnacceptedOrder(orderId: string): Promise<void> {
  clearOrderAcceptTimer(orderId);
  const existing = await prisma.order.findUnique({ where: { id: orderId } });
  if (!existing || existing.status !== 'PENDING') return;
  await restoreOrderStock(orderId);

  const updated = await prisma.order.update({
    where: { id: orderId },
    data: { status: 'CANCELLED' },
    include: { lines: true, business: { select: { name: true } } },
  });
  await registrarEventoPedido(orderId, 'CANCELLED', {
    actor: 'sistema',
    note: 'El negocio no lo confirmó a tiempo',
  });

  if (updated.userId) {
    void sendPushToClient(updated.userId, {
      title: 'Pedido no confirmado',
      body: `${updated.business?.name ?? 'El negocio'} no confirmó tu pedido a tiempo. No se te cobró.`,
      data: { type: 'order_cancelled', orderId },
    });
  }

  const summary = _toSummary(updated, updated.business?.name ?? 'Negocio', updated.lines);
  emitirCambioDePedido(orderId, updated.businessId, summary);
}

/**
 * El restaurante ACEPTA el pedido y fija el tiempo de preparación (min). Pasa a
 * PREPARING, calcula el ETA total (prep + trayecto) y DISPARA el despacho al
 * repartidor. Devuelve null si el pedido ya no está PENDING o no es del negocio.
 */
export async function acceptOrderByBusiness(
  businessId: string,
  orderId: string,
  prepMinutes: number,
): Promise<ClientOrderSummaryDTO | null> {
  const existing = await prisma.order.findUnique({ where: { id: orderId } });
  if (!existing || existing.businessId !== businessId || existing.status !== 'PENDING') {
    return null;
  }
  clearOrderAcceptTimer(orderId);

  const prep = Math.max(1, Math.min(180, Math.round(prepMinutes)));
  const updated = await prisma.order.update({
    where: { id: orderId },
    data: {
      status: 'PREPARING',
      prepMinutes: prep,
      acceptedAt: new Date(),
      // Lo que no se reparte no tiene trayecto: en la mesa el plato sale de
      // la cocina al salón, y para llevar el cliente ya está en el
      // mostrador. Sumarle los minutos del repartidor prometería una espera
      // que no existe — y en un «para llevar» es al revés de lo que importa:
      // el cliente está esperando de pie.
      etaMinutes: seDespacha(existing.mode) ? prep + DELIVERY_TRAVEL_MIN : prep,
    },
    include: { lines: true, business: { select: { name: true, menuCode: true } } },
  });
  await registrarEventoPedido(orderId, 'PREPARING', {
    actor: 'negocio',
    note: `Listo en ~${prep} min`,
  });

  if (updated.userId) {
    void sendPushToClient(updated.userId, {
      title: 'Pedido confirmado',
      body: `${updated.business?.name ?? 'El negocio'} está preparando tu pedido (~${prep} min).`,
      data: { type: 'order_preparing', orderId },
    });
  }
  // El comensal que pidió en la mesa desde la app: el mismo aviso, con las
  // palabras del salón y el código de la carta para abrir su pedido.
  if (updated.dinerUserId && !seDespacha(updated.mode)) {
    void sendPushToClient(updated.dinerUserId, {
      title: 'Pedido en la cocina',
      body: `${updated.business?.name ?? 'El local'} está preparando tu pedido (~${prep} min).`,
      data: { type: 'mesa_preparing', orderId, codigo: updated.business?.menuCode ?? '' },
    });
  }

  const summary = _toSummary(updated, updated.business?.name ?? 'Negocio', updated.lines);
  emitirCambioDePedido(orderId, updated.businessId, summary);

  // Un pedido a OTRA ciudad no se le ofrece a un repartidor urbano: mandaría
  // una moto de Cúcuta a llevar la caja a Bucaramanga. Su transporte lo resuelve
  // una empresa intermunicipal desde el tablero de encomiendas, y el pedido
  // espera en PREPARING hasta que alguien lo suba a un despacho.
  //
  // Un pedido EN MESA o PARA LLEVAR tampoco: el comensal está en el local y
  // o se lo lleva el mesero a su mesa, o se lo lleva él mismo. Sin esta
  // guarda se le ofrecería la carrera a una moto para recoger algo que ya
  // está —o va a estar— en la mano de quien lo pidió, y el local pagaría un
  // domicilio que nadie prestó.
  //
  // La condición sale de `MODOS`, que es un `Record<OrderMode, …>`: añadir un
  // modo nuevo sin decidir si se reparte NO COMPILA. Antes era
  // `mode !== 'DINE_IN'` —o sea, una lista de lo que NO se despacha— y eso se
  // queda viejo en silencio con cada modo que se añade.
  if (!updated.isIntercity && seDespacha(updated.mode)) {
    // Ahora sí buscamos repartidor (antes esperaba en la puerta del negocio).
    void startOrderMatchingCycle(orderId);
  }
  return summary;
}

/** El restaurante RECHAZA el pedido (no lo puede preparar). Avisa al cliente. */
export async function rejectOrderByBusiness(
  businessId: string,
  orderId: string,
): Promise<ClientOrderSummaryDTO | null> {
  // Ya no hay pedido que despachar: deja de buscar repartidor.
  cancelSearchRetry(`order:${orderId}`);
  const existing = await prisma.order.findUnique({ where: { id: orderId } });
  if (!existing || existing.businessId !== businessId) return null;
  // Solo se puede rechazar antes de que un repartidor esté asignado.
  if (!['PENDING', 'PREPARING'].includes(existing.status) || existing.driverId) return null;
  clearOrderAcceptTimer(orderId);
  await restoreOrderStock(orderId);

  const updated = await prisma.order.update({
    where: { id: orderId },
    data: { status: 'CANCELLED' },
    include: { lines: true, business: { select: { name: true } } },
  });
  await registrarEventoPedido(orderId, 'CANCELLED', { actor: 'negocio' });

  if (updated.userId) {
    void sendPushToClient(updated.userId, {
      title: 'Pedido rechazado',
      body: `${updated.business?.name ?? 'El negocio'} no pudo tomar tu pedido. No se te cobró.`,
      data: { type: 'order_cancelled', orderId },
    });
  }

  const summary = _toSummary(updated, updated.business?.name ?? 'Negocio', updated.lines);
  emitirCambioDePedido(orderId, updated.businessId, summary);
  return summary;
}

/**
 * El restaurante marca el pedido LISTO para recoger. Es un timestamp paralelo a
 * los estados de entrega (el conductor puede ir en camino mientras se cocina),
 * por eso no cambia el enum `status`. Avisa al cliente y al repartidor asignado.
 */
export async function markOrderReadyByBusiness(
  businessId: string,
  orderId: string,
): Promise<ClientOrderSummaryDTO | null> {
  const existing = await prisma.order.findUnique({ where: { id: orderId } });
  if (!existing || existing.businessId !== businessId) return null;
  // Solo tiene sentido cuando está en preparación o el repartidor ya va/está.
  const okStates = ['PREPARING', 'DRIVER_TO_PICKUP', 'AT_PICKUP'];
  if (!okStates.includes(existing.status) || existing.readyAt) return null;

  const updated = await prisma.order.update({
    where: { id: orderId },
    data: {
      readyAt: new Date(),
      // Sin repartidor todavía: «listo» abre una búsqueda NUEVA, así que el
      // aviso de «no encontramos repartidor» tiene que poder salir otra vez.
      // La marca es de una sola vez, y si se quedaba puesta de la primera
      // búsqueda, la segunda se rendía en silencio: ni el cliente ni la
      // cocina se enteraban de que el pedido seguía en el mostrador.
      ...(existing.driverId == null ? { noDriverNotifiedAt: null } : {}),
    },
    include: { lines: true, business: { select: { name: true, menuCode: true } } },
  });

  if (updated.driverId) {
    _sendToDriver?.(updated.driverId, { type: 'order_ready', orderId });
  } else if (seDespacha(updated.mode)) {
    // ── SIN REPARTIDOR Y EL PLATO YA ESTÁ HECHO: SE VUELVE A BUSCAR ──────
    //
    // La búsqueda arranca al ACEPTAR, insiste diez minutos y se rinde. Pero
    // el negocio acepta cuando RECIBE el pedido, no cuando lo termina: si a
    // esa hora no había nadie conectado a cinco kilómetros, la búsqueda se
    // agotó, y veinte minutos después —con el plato ya listo y repartidores
    // de sobra conectados— no volvía a buscar nadie. El pedido se quedaba en
    // el mostrador enfriándose sin que nada fallara a la vista.
    //
    // «Listo para recoger» es justo el momento correcto para insistir: es
    // cuando de verdad hace falta alguien que lo lleve. Arranca un ciclo
    // nuevo, con sus reintentos, en vez de un único intento — que fallaría
    // por lo mismo que falló el primero.
    //
    // No hace falta comprobar el estado: el ciclo lo valida por su cuenta,
    // igual que el modo (un pedido en mesa o para llevar sale solo).
    //
    // Si un repartidor está viendo la oferta en este momento, se deja: un
    // segundo ciclo le mandaría la misma oferta otra vez.
    if (!hayOfertaDePedidoActiva(orderId)) {
      cancelSearchRetry(`order:${orderId}`);
      void startOrderMatchingCycle(orderId);
    }
  }
  if (updated.userId) {
    void sendPushToClient(updated.userId, {
      title: 'Pedido listo',
      body: `Tu pedido en ${updated.business?.name ?? 'el negocio'} está listo y saldrá pronto.`,
      data: { type: 'order_ready', orderId },
    });
  }
  // En la mesa «saldrá pronto» sería mentira: no sale a ningún lado, se lo
  // llevan a la mesa (o se recoge en el mostrador si es para llevar).
  if (updated.dinerUserId && !seDespacha(updated.mode)) {
    void sendPushToClient(updated.dinerUserId, {
      title: 'Pedido listo',
      body: updated.mode === 'TAKEAWAY'
        ? `Tu pedido en ${updated.business?.name ?? 'el local'} está listo: recógelo en el mostrador.`
        : `Tu pedido en ${updated.business?.name ?? 'el local'} está listo: ya te lo llevan a la mesa.`,
      data: { type: 'mesa_ready', orderId, codigo: updated.business?.menuCode ?? '' },
    });
  }

  const summary = _toSummary(updated, updated.business?.name ?? 'Negocio', updated.lines);
  emitirCambioDePedido(orderId, updated.businessId, summary);
  return summary;
}

/**
 * Pedido visto por SU cliente: incluye el PIN que debe dar al repartidor para
 * recibirlo. `_toSummary` nunca lo añade (seguro por defecto: el repartidor
 * recibe el mismo DTO por WS y jamás debe ver PIN alguno); el PIN de recogida
 * pertenece al negocio y viaja solo en el portal de negocios.
 */
export type ClientOrderWithPinDTO = ClientOrderSummaryDTO & { deliveryPin?: string };

export async function getClientOrders(clientId: string): Promise<ClientOrderWithPinDTO[]> {
  const orders = await prisma.order.findMany({
    where: { userId: clientId },
    include: {
      lines: true,
      business: { select: { id: true, name: true, lat: true, lng: true, citySlug: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  const fichas = await fichasPorConductores(orders.map((o) => o.driverId));
  return Promise.all(
    orders.map((o) =>
      _withOrderGeo(
        {
          ..._toSummary(
            o, o.business?.name ?? 'Negocio', o.lines,
            o.driverId ? fichas.get(o.driverId) ?? {} : {},
          ),
          deliveryPin: o.deliveryPin ?? undefined,
        },
        o,
        o.business,
      ),
    ),
  );
}

export async function getClientOrderById(
  clientId: string,
  orderId: string,
): Promise<ClientOrderWithPinDTO | null> {
  const o = await prisma.order.findFirst({
    where: { id: orderId, userId: clientId },
    include: {
      lines: true,
      business: { select: { id: true, name: true, lat: true, lng: true, citySlug: true } },
      // La bitácora va SOLO en el detalle. En el listado son veinte pedidos
      // por sus eventos, y ahí no se pinta ninguna línea de tiempo: sería
      // peso que nadie mira.
      events: { orderBy: { at: 'asc' }, select: { status: true, at: true } },
    },
  });
  if (!o) return null;
  return _withOrderGeo(
    {
      ..._toSummary(
        o, o.business?.name ?? 'Negocio', o.lines,
        await fichaPorConductor(o.driverId),
      ),
      deliveryPin: o.deliveryPin ?? undefined,
    },
    o,
    o.business,
  );
}

/**
 * Pedidos de la app vistos por SU negocio: incluyen el PIN de RECOGIDA, que el
 * dueño dicta al repartidor al entregarle el pedido. Nunca el de entrega —ese
 * es del cliente— ni ninguno de los dos al repartidor.
 */
export type BusinessOrderWithPinDTO = ClientOrderSummaryDTO & {
  pickupPin?: string;
  /** Primer nombre de quien pidió, para el tiquete. Nunca el teléfono. */
  cliente?: string;
};

/** Cuántos días de pedidos ya cerrados ve el portal. Lo anterior, en «Ventas». */
export const DIAS_DE_TERMINADOS = 30;
const _CERRADOS: OrderStatus[] = ['DELIVERED', 'CANCELLED'];

export async function getClientOrdersForBusiness(
  businessId: string,
): Promise<BusinessOrderWithPinDTO[]> {
  const orders = await prisma.order.findMany({
    // Lo que sigue abierto va SIEMPRE, sea del día que sea. Lo cerrado, solo
    // el último mes: antes se mandaba la historia entera en cada consulta.
    where: {
      businessId,
      // Lo que cobró la caja en el mostrador no es un pedido por atender: vive
      // en «Vender en el local».
      counterSale: false,
      OR: [
        { status: { notIn: _CERRADOS } },
        { createdAt: { gte: new Date(Date.now() - DIAS_DE_TERMINADOS * 86_400_000) } },
      ],
    },
    include: { lines: true, business: { select: { name: true } }, user: { select: { name: true } } },
    orderBy: { createdAt: 'desc' },
  });
  return orders.map((o) => ({
    ..._toSummary(o, o.business?.name ?? 'Negocio', o.lines),
    // El PIN de recogida solo sirve mientras el repartidor no se lo ha llevado.
    pickupPin: _CERRADOS.includes(o.status) ? undefined : (o.pickupPin ?? undefined),
    cliente: o.user?.name?.trim().split(/\s+/)[0] || o.customerName || undefined,
  }));
}

/**
 * Avisa al portal del negocio de un pedido (nuevo o que acaba de cambiar).
 *
 * Existe para que el pedido en mesa (`mesa.service`) llegue a la cocina por el
 * MISMO canal y con el MISMO DTO que un domicilio: el portal ya lo pinta, lo
 * suena y lo cuenta, y duplicar ese camino significaría que un cambio en la
 * tarjeta de la cocina se aplicara a un tipo de pedido y no al otro.
 */
export async function avisarNegocioDePedidoNuevo(
  orderId: string,
): Promise<ClientOrderSummaryDTO | null> {
  const o = await prisma.order.findUnique({
    where: { id: orderId },
    include: { lines: true, business: { select: { name: true } } },
  });
  if (!o) return null;
  const summary = _toSummary(o, o.business?.name ?? 'Negocio', o.lines);
  // Por la misma puerta que los cambios de estado: dos formas de avisar
  // acaban divergiendo en cuanto alguien toca una.
  emitirCambioDePedido(orderId, o.businessId, summary);
  return summary;
}

export function onNewClientOrderForBusiness(businessId: string, cb: BusinessNewOrderCallback): () => void {
  if (!businessOrderListeners.has(businessId)) businessOrderListeners.set(businessId, new Set());
  businessOrderListeners.get(businessId)!.add(cb);
  return () => businessOrderListeners.get(businessId)?.delete(cb);
}

// ─── WS subscriptions ─────────────────────────────────────────────────────────

export function subscribeClientOrder(orderId: string, cb: OrderCallback): () => void {
  if (!orderListeners.has(orderId)) orderListeners.set(orderId, new Set());
  orderListeners.get(orderId)!.add(cb);
  return () => orderListeners.get(orderId)?.delete(cb);
}

export async function getClientOrderSnapshot(orderId: string): Promise<ClientOrderSummaryDTO | null> {
  const o = await prisma.order.findUnique({
    where: { id: orderId },
    include: { lines: true, business: { select: { name: true } } },
  });
  if (!o) return null;
  return _toSummary(
    o, o.business?.name ?? 'Negocio', o.lines,
    await fichaPorConductor(o.driverId),
  );
}

// ─── Despacho real de pedidos (repartidores) ─────────────────────────────────
// Reemplaza la antigua simulación server-side (MOCK_DRIVERS + timeouts): el
// ciclo de oferta vive en matching.service (startOrderMatchingCycle) y aquí
// están las escrituras que ejecuta el ws.handler cuando el repartidor actúa.

/**
 * Acepta un pedido para un repartidor: sella driverId + identidad + la empresa
 * del conductor (operatorId, para la liquidación del portal) y pasa el pedido a
 * DRIVER_TO_PICKUP. Devuelve null si ya no está disponible (otro repartidor lo
 * tomó o el pedido se canceló).
 */
export async function acceptClientOrder(
  orderId: string,
  driverName: string,
  driverPhone: string,
  driverId: string,
): Promise<ClientOrderSummaryDTO | null> {
  const existing = await prisma.order.findUnique({ where: { id: orderId } });
  // Dos puntos de partida legítimos, y solo dos:
  //  · PREPARING — pedido urbano normal, el restaurante ya lo aceptó.
  //  · AT_DESTINATION_HUB — encomienda que llegó a la otra ciudad y espera a
  //    quien la lleve hasta la puerta. Sin este caso la última milla estaría
  //    muerta: la oferta saldría y todo «aceptar» devolvería null.
  if (!existing || !esDespachable(existing.status) || existing.driverId) return null;

  const d = await prisma.driver.findUnique({
    where: { id: driverId },
    select: { operatorId: true },
  });

  // Toma ATÓMICA: el pedido tiene que seguir en PREPARING y SIN repartidor. Dos
  // que aceptan a la vez pasaban los dos el `if` de arriba y el segundo pisaba
  // la asignación del primero: dos repartidores camino del mismo restaurante y
  // solo uno con el pedido de verdad.
  const tomado = await prisma.order.updateMany({
    where: { id: orderId, status: { in: ESTADOS_DESPACHABLES }, driverId: null },
    data: {
      status: 'DRIVER_TO_PICKUP',
      driverId,
      driverName,
      driverPhone,
      ...(d?.operatorId ? { operatorId: d.operatorId } : {}),
    },
  });
  if (tomado.count === 0) return null; // otro llegó antes
  await registrarEventoPedido(orderId, 'DRIVER_TO_PICKUP', { actor: 'conductor' });

  const updated = await prisma.order.findUnique({
    where: { id: orderId },
    include: { lines: true, business: { select: { name: true } } },
  });
  if (!updated) return null;

  // El repartidor queda ocupado para el matching mientras entrega.
  await prisma.driver
    .update({ where: { id: driverId }, data: { status: 'ON_TRIP' } })
    .catch(() => { /* noop */ });

  // Push FCM en paralelo al WS: el cliente se entera aunque tenga la app cerrada.
  if (updated.userId) {
    void sendPushToClient(updated.userId, {
      title: 'Repartidor asignado',
      body: `${driverName} recogerá tu pedido en ${updated.business?.name ?? 'el negocio'}.`,
      data: { type: 'order_accepted', orderId },
    });
  }

  const summary = _toSummary(updated, updated.business?.name ?? 'Negocio', updated.lines);
  emitirCambioDePedido(orderId, updated.businessId, summary);
  return summary;
}

/**
 * Cancela GRATIS un pedido del cliente, si está a tiempo
 * (`lib/cancelacion-cliente`). Si había repartidor asignado, se le avisa por WS
 * (`order_cancelled`) y se libera (ONLINE). Fuera de tiempo se cancela
 * aceptando el cobro: `cancelarConCobro` en no-recibido.service.
 *
 * Devuelve el MOTIVO si no se pudo, o null si quedó cancelado. `porAdmin` se
 * salta el reloj: es quien desatasca un pedido desde el panel.
 */
export async function cancelClientOrder(
  clientId: string,
  orderId: string,
  opts: { porAdmin?: boolean } = {},
): Promise<string | null> {
  const order = await prisma.order.findFirst({ where: { id: orderId, userId: clientId } });
  if (!order) return 'Ese pedido no existe.';
  const c = estadoDeCancelacion(pedidoACancelar(order));
  const pasa = opts.porAdmin ? CANCELABLES_POR_ADMIN.order.includes(order.status) : c.modo === 'gratis';
  if (!pasa) return c.modo === 'gratis' ? 'Ese pedido ya no se puede cancelar.' : c.motivo;

  // Solo si sigue como se leyó: si el local lo aceptó o el repartidor lo
  // recogió en este instante, manda lo que ya pasó.
  const res = await prisma.order.updateMany({
    where: { id: orderId, status: order.status, driverId: order.driverId },
    data: { status: 'CANCELLED' },
  });
  if (res.count === 0) return 'Tu pedido acaba de cambiar de estado. Míralo otra vez antes de cancelar.';
  // Ya no hay pedido que despachar: deja de buscar repartidor. Va DESPUÉS de
  // cancelar de verdad; antes, un intento rechazado dejaba el pedido vivo y
  // sin nadie buscándole repartidor.
  cancelSearchRetry(`order:${orderId}`);
  clearOrderAcceptTimer(orderId);
  await restoreOrderStock(orderId);
  await registrarEventoPedido(orderId, 'CANCELLED', { actor: opts.porAdmin ? 'zipa' : 'cliente' });

  if (order.driverId) {
    _sendToDriver?.(order.driverId, { type: 'order_cancelled', orderId });
    await liberarConductorSiNoTieneMas(order.driverId);
  }
  await avisarCambioDePedido(orderId);
  return null;
}

/**
 * El cliente califica un pedido entregado, y esa nota llega al negocio.
 *
 * Hasta ahora la app tenía la hoja de estrellas y `rateOrder` solo la guardaba
 * en memoria: se puntuaba, se veía bonito y la nota moría al cerrar la app. El
 * negocio nunca se enteraba y `Business.rating` se quedaba en el 5,0 de
 * fábrica que nadie le había dado.
 *
 * Reglas:
 * - Solo el dueño del pedido, y solo si está ENTREGADO (calificar algo que aún
 *   no llegó no es una opinión sobre nada).
 * - **Se puede corregir** mientras no pase de una vez: si el cliente se
 *   equivoca de estrella, obligarlo a vivir con ella no mejora el dato.
 * - El promedio del negocio se RECALCULA de las filas, nunca se suma encima.
 */
export async function rateClientOrder(
  clientId: string,
  orderId: string,
  estrellas: unknown,
  comentario: unknown,
): Promise<{ rating: number; ratingComment: string | null }> {
  const stars = saneaEstrellas(estrellas);
  const comment = saneaComentario(comentario);

  const order = await prisma.order.findFirst({
    where: { id: orderId, userId: clientId },
    select: { id: true },
  });
  if (!order) throw new Error('El pedido no existe.');
  return _guardarCalificacionDePedido(orderId, stars, comment);
}

/**
 * Guarda la nota y recalcula la del negocio. **No comprueba de quién es el
 * pedido**: eso lo hace quien llama, porque hay dos formas legítimas de
 * demostrarlo y son distintas.
 *
 * Un domicilio se prueba con la cuenta del cliente. Un pedido en mesa no tiene
 * cuenta —ese es el punto de la función— y se prueba con el id del pedido, que
 * es un cuid: veinticinco caracteres aleatorios que solo tiene quien lo pidió.
 *
 * Existe para que el camino de la nota sea UNO. Si el pedido en mesa hubiera
 * copiado estas líneas, el día que cambie la reputación —como ya pasó al
 * quitar el 5,0 de fábrica— se arreglaría en un sitio y no en el otro.
 */
export async function _guardarCalificacionDePedido(
  orderId: string,
  stars: number,
  comment: string | null,
): Promise<{ rating: number; ratingComment: string | null }> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, status: true, businessId: true },
  });
  if (!order) throw new Error('El pedido no existe.');
  if (order.status !== 'DELIVERED') {
    throw new Error('Solo puedes calificar un pedido que ya te entregaron.');
  }

  await prisma.order.update({
    where: { id: orderId },
    data: { rating: stars, ratingComment: comment },
  });

  await recalcularReputacionNegocio(order.businessId);
  return { rating: stars, ratingComment: comment };
}

/**
 * El pasajero califica su viaje, y esa nota llega al conductor.
 *
 * Mismo defecto que tenían los negocios, y por las mismas razones: la app ya
 * tenía las estrellas, pero `rateRequest` solo tocaba el estado en memoria y no
 * existía ninguna ruta que recibiera la nota. `Driver.rating` se quedaba en el
 * 5,0 de fábrica que nadie le había dado — y esa es la cifra que mira alguien
 * antes de subirse al carro de un desconocido.
 *
 * Reglas idénticas a las del pedido: solo el dueño del viaje, solo si está
 * COMPLETADO, corregible, y el promedio se RECALCULA de las filas.
 */
export async function rateClientTrip(
  clientId: string,
  tripId: string,
  estrellas: unknown,
  comentario: unknown,
  elogios?: unknown,
): Promise<{ rating: number; ratingComment: string | null; ratingTags: string[] | null }> {
  const stars = saneaEstrellas(estrellas);
  const comment = saneaComentario(comentario);
  // Catálogo cerrado y tope de tres: ver `lib/elogios`. Lo que mande el
  // teléfono y no exista se descarta — un elogio inventado en el perfil de
  // alguien es tan grave como una verificación falsa.
  const tags = saneaElogios(elogios);

  const trip = await prisma.trip.findFirst({
    where: { id: tripId, passengerId: clientId },
    select: { id: true, status: true, driverId: true },
  });
  if (!trip) throw new Error('El viaje no existe.');
  if (trip.status !== 'COMPLETED') {
    throw new Error('Solo puedes calificar un viaje que ya terminó.');
  }

  await prisma.trip.update({
    where: { id: tripId },
    data: { rating: stars, ratingComment: comment, ratingTags: tags ?? Prisma.DbNull },
  });

  // Un viaje sin conductor asignado no puede calificar a nadie; la nota igual
  // queda guardada en el viaje, que es información de la operación.
  if (trip.driverId) await recalcularReputacionConductor(trip.driverId);
  return { rating: stars, ratingComment: comment, ratingTags: tags };
}

/**
 * La nota del conductor.
 *
 * Se mudó a `reputacion.service` cuando dejó de ser «el promedio de sus
 * viajes urbanos»: un conductor presta también intermunicipales y salidas de
 * bus, y esas estrellas se estaban guardando sin llegar a su nota. Se
 * re-exporta desde aquí porque media docena de sitios ya la llamaban por este
 * nombre.
 */
export { recalcularReputacionConductor };

/**
 * Vuelve a calcular la nota del negocio a partir de sus pedidos calificados.
 *
 * Best-effort a propósito: si esto falla, la calificación del cliente YA quedó
 * guardada en su pedido y el promedio se corrige en la siguiente. Perder la
 * nota por un fallo al promediar sería tirar el dato bueno por el derivado.
 */
export async function recalcularReputacionNegocio(businessId: string): Promise<void> {
  try {
    // Las compras cuentan igual que los pedidos: la mayoría de los locales
    // venden así, y sin ellas no podían tener ni una estrella.
    const [pedidos, compras] = await Promise.all([
      prisma.order.findMany({ where: { businessId, rating: { not: null } }, select: { rating: true } }),
      prisma.errand.findMany({ where: { businessId, rating: { not: null } }, select: { rating: true } }),
    ]);
    const { rating, ratingCount } = promedioReputacion(
      [...pedidos, ...compras].map((f) => f.rating as number),
    );
    await prisma.business.update({
      where: { id: businessId },
      data: { rating, ratingCount },
    });
  } catch (err) {
    console.error('[reputacion] no se pudo recalcular la nota del negocio:', err);
  }
}

/**
 * Cancela un pedido por decisión del ADMINISTRADOR, sin las restricciones del
 * cliente (que no puede cancelar más allá de AT_PICKUP).
 *
 * El admin que desatasca a un repartidor desaparecido necesita cerrar también
 * los pedidos que lleva IN_TRANSIT: si no, el cliente se queda viendo "en
 * camino" indefinidamente y el negocio creyendo que el pedido va de salida.
 *
 * **No se devuelve el stock cuando el pedido ya salió del local.** La mercancía
 * salió de verdad; reponerla en el inventario haría que el negocio vendiera algo
 * que ya no tiene. Solo se restituye en los estados previos a la recogida, que
 * es lo que hace el camino del cliente.
 */
export async function cancelOrderByAdmin(orderId: string): Promise<boolean> {
  cancelSearchRetry(`order:${orderId}`);
  clearOrderAcceptTimer(orderId);

  const previo = await prisma.order.findUnique({ where: { id: orderId }, select: { status: true, driverId: true } });
  if (!previo) return false;
  const antesDeSalir = ['PENDING', 'CONFIRMED', 'PREPARING', 'DRIVER_TO_PICKUP', 'AT_PICKUP'] as const;

  // La cancelación PRIMERO, con su guard de estado, y solo después se repone el
  // stock. Al revés —que es como estaba— si el pedido pasaba a entregado entre
  // la lectura y el update, el `updateMany` devolvía 0 y la cancelación no se
  // aplicaba, pero las existencias ya se habían devuelto: el negocio quedaba
  // vendiendo mercancía que sí había salido.
  const res = await prisma.order.updateMany({
    where: { id: orderId, status: { in: [...antesDeSalir, 'IN_TRANSIT' as const] } },
    data: { status: 'CANCELLED' },
  });
  if (res.count === 0) return false;
  await registrarEventoPedido(orderId, 'CANCELLED', { actor: 'zipa' });

  if ((antesDeSalir as readonly string[]).includes(previo.status)) await restoreOrderStock(orderId);

  const updated = await prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { lines: true, business: { select: { name: true } } },
  });
  if (previo.driverId) _sendToDriver?.(previo.driverId, { type: 'order_cancelled', orderId });

  const summary = _toSummary(updated, updated.business?.name ?? 'Negocio', updated.lines);
  emitirCambioDePedido(orderId, updated.businessId, summary);
  return true;
}

/** Estados que el repartidor puede reportar sobre un pedido. */
export type DriverOrderStatus = 'at_pickup' | 'in_transit' | 'delivered';

/**
 * Avanza el estado de un pedido reportado por SU repartidor. Al entregar,
 * liquida el domicilio (deliveryFee, menos comisión) en la billetera del
 * conductor y lo libera (ONLINE) para nuevos servicios.
 */
export async function updateOrderStatusByDriver(
  orderId: string,
  driverId: string,
  status: DriverOrderStatus,
  pin?: string,
): Promise<ClientOrderSummaryDTO | null> {
  const existing = await prisma.order.findUnique({ where: { id: orderId } });
  if (!existing || existing.driverId !== driverId) return null;

  // Cadena de custodia: recoger exige el PIN del negocio y entregar el del
  // cliente. Lanza CustodyPinError (mensaje en español) si falta o no coincide.
  if (status === 'in_transit') {
    // Última milla: el repartidor recoge en la taquilla de destino, y allí NO
    // hay nadie con el PIN de recogida — ese lo guarda el comercio de origen,
    // que está en otra ciudad. Exigirlo dejaría la función muerta al nacer: el
    // repartidor no podría arrancar nunca. La custodia en ese punto ya quedó
    // probada con el acta firmada del remito; el PIN de entrega en la puerta,
    // que es el que protege al cliente, se sigue pidiendo igual.
    // Se mira `hubAt` y NO el estado: para cuando el repartidor dice «recogí»,
    // `acceptClientOrder` ya movió el pedido a DRIVER_TO_PICKUP, así que la
    // condición sobre el estado nunca se cumplía y el PIN se seguía pidiendo.
    // `hubAt` es una marca durable: este pedido pasó por una taquilla.
    if (existing.hubAt == null) {
      assertCustodyPin(existing.pickupPin, pin, 'recogida');
    }
  } else if (status === 'delivered') {
    assertCustodyPin(existing.deliveryPin, pin, 'entrega');
  }

  const map = {
    at_pickup: 'AT_PICKUP',
    in_transit: 'IN_TRANSIT',
    delivered: 'DELIVERED',
  } as const;

  // Transición ATÓMICA con guarda de estado, igual que el viaje urbano: sin
  // ella un segundo "entregado" volvía a llamar a `recordCompletedTrip`, que
  // incrementa el acumulado del día, y el repartidor cobraba dos veces el mismo
  // domicilio. Se comprobaba el dueño (`driverId`) pero no si el pedido ya
  // estaba cerrado.
  const avance = await prisma.order.updateMany({
    where: {
      id: orderId,
      driverId,
      status: guardaNoTerminal('order') as { notIn: OrderStatus[] },
    },
    data: {
      status: map[status],
      ...(status === 'in_transit'
        ? { pickedUpAt: new Date(), pickupPinAt: new Date() }
        : {}),
      ...(status === 'delivered'
        ? { deliveredAt: new Date(), deliveryPinAt: new Date() }
        : {}),
    },
  });

  const updated = await prisma.order.findUnique({
    where: { id: orderId },
    include: { lines: true, business: { select: { name: true } } },
  });
  if (!updated) return null;

  // Perdió la carrera o el pedido ya estaba cerrado: se devuelve el estado real
  // sin liquidar de nuevo ni volver a avisar.
  if (avance.count === 0) {
    return _toSummary(updated, updated.business?.name ?? 'Negocio', updated.lines);
  }
  // Después de la guarda: registrar antes dejaría en el historial pasos que
  // el `updateMany` rechazó, y la bitácora dejaría de ser un registro de
  // hechos para pasar a ser uno de intenciones.
  await registrarEventoPedido(orderId, map[status], { actor: 'conductor' });

  if (status === 'delivered') {
    const liq = await liquidacionDePedido(updated);
    recordCompletedTrip(
      {
        tripId: orderId,
        origin: updated.business?.name ?? 'Negocio',
        destination: updated.deliveryAddress,
        grossFare: liq.finalFare,
        netEarning: liq.netEarning,
        completedAt: new Date().toISOString(),
      },
      driverId,
      updated.paymentMethod,
      updated.couponDiscount,
    );
    await liberarConductorSiNoTieneMas(driverId);
  }

  if (updated.userId && status === 'in_transit') {
    void sendPushToClient(updated.userId, {
      title: 'Tu pedido va en camino',
      body: `${updated.business?.name ?? 'El negocio'} despachó tu pedido.`,
      data: { type: 'order_in_transit', orderId },
      voz: 'pedido_en_camino',
    });
  } else if (updated.userId && status === 'delivered') {
    void sendPushToClient(updated.userId, {
      title: 'Pedido entregado',
      body: 'Tu pedido fue entregado. ¡Gracias por comprar con ZIPA!',
      data: { type: 'order_delivered', orderId },
    });
  }

  const summary = _toSummary(updated, updated.business?.name ?? 'Negocio', updated.lines);
  emitirCambioDePedido(orderId, updated.businessId, summary);
  return summary;
}

/**
 * «Entrego en X minutos» en un PEDIDO, lo que el repartidor le promete al
 * cliente. El botón vivía solo para mandados, pero la app del conductor lo
 * enseña también en los pedidos (su oferta lleva el detalle de la compra), y
 * al tocarlo mandaba el id del pedido a la ruta de mandados: «Este mandado ya
 * no está activo o no es tuyo», con el pedido perfectamente vivo.
 *
 * Reescribe `Order.etaMinutes`, que es justo lo que el cliente lee como
 * «Llega en ~X min»: desde que el repartidor lo dice, su tiempo manda sobre
 * el de la cocina. Pertenencia y estado van en la MISMA escritura.
 */
export async function declararEtaDePedido(
  driverId: string,
  orderId: string,
  minutos: unknown,
): Promise<{ ok: true; minutos: number } | { ok: false; motivo: string }> {
  const eta = saneaEtaDeclarada(minutos);
  if (eta === null) {
    return {
      ok: false,
      motivo: `Di un tiempo entre ${ETA_MINIMO_MIN} y ${ETA_MAXIMO_MIN} minutos.`,
    };
  }
  const avance = await prisma.order.updateMany({
    where: {
      id: orderId,
      driverId,
      status: guardaNoTerminal('order') as { notIn: OrderStatus[] },
    },
    data: { etaMinutes: eta },
  });
  if (avance.count === 0) {
    return { ok: false, motivo: 'Este pedido ya no está activo o no es tuyo.' };
  }
  await avisarCambioDePedido(orderId);
  const o = await prisma.order.findUnique({
    where: { id: orderId },
    select: { userId: true, driverName: true },
  });
  if (o?.userId) {
    void sendPushToClient(o.userId, {
      title: 'Tu pedido va en camino',
      body: `${o.driverName ?? 'Tu repartidor'} lo entrega ${textoEtaDeclarada(eta)}.`,
      data: { type: 'order_eta', orderId },
      voz: 'pedido_en_camino',
    });
  }
  return { ok: true, minutos: eta };
}

// ─── Client Trips ─────────────────────────────────────────────────────────────

/**
 * Método de pago admitido, o null.
 *
 * El catálogo vive en `lib/metodos-pago` porque el mismo dato lo consumen la
 * app del pasajero (para ofrecer), esta capa (para validar y sellar) y la app
 * del conductor (para saber cómo cobra).
 */
const _saneaMetodoPago = saneaMetodoPago;

export async function requestClientTrip(clientId: string, dto: RequestClientTripDTO): Promise<ClientTripWithPinDTO> {
  const requestRef = nuevaReferencia('NXM');
  // 'transporte' es el nombre que usa la app cliente para el servicio de carro
  // particular/taxi — se acepta como alias para no romper el contrato REST.
  const normalized = dto.serviceType.toLowerCase() === 'transporte' ? 'particular' : dto.serviceType;
  const serviceType = normalized.toUpperCase() as 'TAXI' | 'MOTO' | 'PARTICULAR' | 'ENVIOS';
  // Las coordenadas NO se inventan. Antes, si la app no las mandaba (que es lo
  // que pasa siempre que el autocompletado no tiene llave de Google y la
  // persona escribe la dirección a mano), aquí se ponía el obelisco de
  // Pamplona como origen y un punto a 800 m en diagonal como destino. El daño
  // no era solo que el mapa dibujara un trayecto falso: `startMatchingCycle`
  // busca conductores alrededor del origen, así que un pasajero de otra ciudad
  // se emparejaba contra el centro de Pamplona y no aparecía nadie — sin que
  // ni él ni nosotros supiéramos por qué. Sin punto real no hay viaje que
  // despachar, y decirlo es mejor que fingir uno.
  const { lat: originLat, lng: originLng } = exigirPuntoRecogida(
    dto.originLat,
    dto.originLng,
  );
  const { lat: destLat, lng: destLng } = exigirPuntoDestino(
    dto.destLat,
    dto.destLng,
  );

  // EL PRECIO LO CALCULA EL SERVIDOR, SIEMPRE.
  //
  // Hasta aquí llegaban `estimatedFare`, `distanceKm` y `etaMinutes` desde el
  // teléfono y se guardaban tal cual. Eso significaba dos cosas: que una
  // petición modificada podía pedir una carrera de $1 —el conductor la habría
  // visto y aceptado— y que el precio dependía de la fórmula que tuviera
  // instalada esa app, no de la tarifa vigente. Ahora se recalcula aquí con la
  // misma tabla que cotizó las opciones, y los números del cliente se
  // descartan. Para un TAXI eso además garantiza que se cobre el decreto.
  // Se validan ANTES de medir y de crear: una parada sin nombre o siete
  // paradas tienen que fallar con un mensaje claro, no a medio camino.
  const paradas = sanitizeStops(dto.stops);
  const paradasCoord = (dto.stops ?? []).map((p) => ({ lat: p.lat, lng: p.lng }));

  // Quién entrega el paquete y qué declara que va dentro. SOLO en envíos: en
  // una carrera de pasajeros no hay remitente, y guardar una declaración de
  // contenido ahí dejaría un registro diciendo algo que no pasó. Lo que llegue
  // en un viaje de pasajeros se IGNORA en silencio en vez de rechazarse: no es
  // culpa de quien pide el taxi que su app mande un campo de más.
  const esEnvioConCarga = serviceType === 'ENVIOS';
  const remitente = esEnvioConCarga ? saneaRemitente(dto.remitente) : null;
  const declaracion = esEnvioConCarga ? saneaDeclaracion(dto.declaracion) : null;
  if (esEnvioConCarga && exigirRemitente() && (!remitente || !declaracion)) {
    throw new Error(
      'Para enviar un paquete hay que decir quién lo entrega, con documento, y qué va dentro.',
    );
  }

  const categoria = categoriaDeServicio(serviceType);
  let estimatedFare: number | undefined;
  let distanceKm: number | undefined;
  let etaMinutes: number | undefined;
  let surgeMultiplier = 1;

  if (categoria) {
    const p = await precioServidor(
      categoria, originLat, originLng, destLat, destLng, paradasCoord,
    );
    estimatedFare = p.fare;
    distanceKm = p.distanceKm;
    etaMinutes = p.durationMinutes;
    surgeMultiplier = p.surge;
  } else {
    // ENVIOS: no es una categoría de pasajero, pero el trayecto tampoco se le
    // cree al teléfono — se mide y se cobra con la fórmula genérica.
    const t = await medirConParadas(
      originLat, originLng, destLat, destLng, paradasCoord,
    );
    const { multiplier } = await getSurgeMultiplier(originLat, originLng);
    surgeMultiplier = multiplier;
    distanceKm = t.distanceKm;
    etaMinutes = t.durationMinutes;
    estimatedFare = Math.round(
      calcFare(t.distanceKm, t.durationMinutes).grossFare * multiplier,
    );
    // Recoger o entregar en una loma (DOMICILIO_SECTORES) cuesta lo mismo que
    // un domicilio allá: un envío es un domicilio de un paquete.
    if (serviceType === 'ENVIOS') {
      const minimo = conCiudad(await ciudadQueOpera(originLat, originLng), () =>
        minimoDeZona([{ lat: originLat, lng: originLng }, { lat: destLat, lng: destLng }]));
      estimatedFare = Math.max(estimatedFare, minimo);
    }
  }

  // La plaza se sella al crear: el panel filtra por ella y contarla después,
  // sobre coordenadas, daría un número distinto cada vez que se corrija un
  // centroide.
  const citySlug = await plazaDeCoordenadas(originLat, originLng);

  // ── Cupón ───────────────────────────────────────────────────────────────
  //
  // Llega el CÓDIGO, nunca el monto: si el teléfono dijera cuánto descontar,
  // sería el mismo agujero que ya se cerró con la tarifa —una petición
  // modificada pidiendo un descuento de $19.000 sobre una carrera de
  // $20.000—. El descuento lo calcula el canje contra la tarifa que acaba de
  // medir el servidor.
  //
  // Un canje fallido NO tumba el viaje. Puede fallar por una carrera con otro
  // dispositivo o porque el cupón llegó a su límite entre la cotización y el
  // "Pedir", y dejar a alguien sin taxi en la calle por un descuento de
  // $5.000 es un mal cambio. El viaje sale sin descuento y la respuesta dice
  // por qué, para que la app lo diga en vez de cobrar de más en silencio.
  // ── ¿Es para más tarde? ─────────────────────────────────────────────────
  //
  // Se valida ANTES de crear: una hora imposible tiene que fallar con un
  // mensaje claro, no dejar un viaje colgado que nunca sale a buscar.
  let programado: { para: Date; buscarDesde: Date } | null = null;
  if (dto.scheduledFor) {
    programado = planificar(new Date(dto.scheduledFor));
  }

  let promoCode: string | null = null;
  let promoDiscount: number | null = null;
  let promoError: string | null = null;
  let canjeId: string | null = null;
  const codigo = (dto.promoCode ?? '').trim();
  if (codigo && estimatedFare != null && estimatedFare > 0) {
    try {
      const canje = await redeemPromo(clientId, codigo, estimatedFare, 'trip');
      promoCode = canje.code;
      canjeId = canje.redemptionId;
      promoDiscount = descuentoSellable(canje.discount);
      if (promoDiscount === null) promoCode = null;
    } catch (err) {
      promoError = err instanceof PromoError
        ? err.message
        : 'No se pudo aplicar el cupón';
    }
  }

  // «Mi ubicación actual» no es una dirección: con coordenadas se busca la
  // calle real, que es lo que leen el conductor, la reserva y el historial.
  const [direccionOrigen, direccionDestino] = await Promise.all([
    direccionLegible(dto.originAddress, originLat, originLng),
    direccionLegible(dto.destinationAddress, destLat, destLng),
  ]);

  const trip = await prisma.trip.create({
    data: {
      requestRef,
      passengerId: clientId,
      serviceType,
      status: programado ? 'SCHEDULED' : 'SEARCHING',
      scheduledFor: programado?.para ?? null,
      searchFrom: programado?.buscarDesde ?? null,
      citySlug,
      // Solo los ENVÍOS llevan PIN: es mercancía que cambia de manos y hay que
      // poder probar que llegó a quien debía. Un pasajero no necesita PIN para
      // bajarse del carro.
      deliveryPin: serviceType === 'ENVIOS' ? generatePin() : null,
      // Y el pasajero lleva el suyo para subirse al carro correcto. Nunca le
      // llega al conductor: él solo sabe que hace falta.
      boardingPin: llevaCodigoAbordaje(serviceType) ? generatePin() : null,
      passengerNote: sanearNotaConductor(dto.passengerNote),
      originAddress: direccionOrigen,
      originLat,
      originLng,
      destAddress: direccionDestino,
      destLat,
      destLng,
      ...(paradas !== undefined ? { stops: paradas } : {}),
      estimatedFare,
      surgeMultiplier,
      distanceKm,
      etaMinutes,
      paymentMethod: _saneaMetodoPago(dto.paymentMethod),
      promoCode,
      promoDiscount,
      recipientName: dto.recipientName,
      recipientPhone: dto.recipientPhone,
      packageDescription: dto.packageDescription,
      // Quién entrega y qué declaró, SOLO en envíos (ver arriba). `declaredAt`
      // lo sella el servidor: una constancia con la hora que elige quien
      // declara no es una constancia.
      senderName: remitente?.nombre ?? null,
      senderDocType: remitente?.tipoDoc ?? null,
      senderDocNumber: remitente?.documento ?? null,
      senderPhone: remitente?.telefono ?? null,
      cargoCategory: declaracion?.categoria ?? null,
      declaredValue: declaracion?.valorDeclarado ?? null,
      cargoTermsVersion: declaracion?.versionLista ?? null,
      declaredAt: declaracion ? new Date() : null,
    },
  });

  // Ligado al viaje: si se cancela o nadie lo toma, el cupón vuelve.
  if (canjeId) await ligarCupon(canjeId, trip.id).catch(() => undefined);

  // Kick off geo-matching asynchronously — does not block the REST response.
  // Un viaje programado NO sale a buscar todavía: lo hará el barrido, con
  // antelación, para que a la hora acordada el carro esté en la puerta.
  if (!programado) {
    void startMatchingCycle(trip.id, trip.originLat, trip.originLng);
  } else {
    // Pero SÍ se avisa de que está en el tablero. Sin esto la reserva se creaba
    // bien y nadie se enteraba nunca: el único sitio donde aparecía era una
    // tarjeta cuyo contador se lee al abrir el home, así que el conductor con
    // la app abierta seguía viendo «Sin reservas» toda la noche.
    //
    // Importación diferida para no crear un ciclo: `reservas.service` ya
    // importa de aquí. Es el mismo recurso que usa `getBusinessPublicById`
    // unas líneas arriba.
    void import('./reservas.service')
      .then((m) => m.notificarNuevaReserva(trip.id))
      .catch(() => { /* best-effort: la reserva ya existe y el tablero la tiene */ });
  }

  // El PIN va SOLO en esta respuesta (y en las vistas propias del cliente):
  // es quien recibe el paquete el que debe conocerlo.
  const dtoFinal = _conPin(_toTripDTO(trip, clientId), trip);
  return promoError ? { ...dtoFinal, promoError } : dtoFinal;
}

// (acceptClientTrip + _startTripSimulation eliminados: eran restos del flujo
// demo. La aceptación real es transaccional en matching.service.onDriverAccept.)

export async function updateClientTripLocation(tripId: string, _lat: number, _lng: number): Promise<string | null> {
  const trip = await prisma.trip.findUnique({ where: { id: tripId }, select: { passengerId: true } });
  if (!trip) return null;
  // Location updates are ephemeral; we don't persist per-update lat/lng to trips table
  return trip.passengerId;
}

export async function updateClientTripStatus(
  tripId: string,
  status: ClientTripStatus,
  pin?: string,
): Promise<ClientTripDTO | null> {
  const prismaStatus = status.toUpperCase() as 'SEARCHING' | 'ACCEPTED' | 'ARRIVING' | 'ARRIVED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

  // Al COMPLETAR se liquida el viaje real: se calcula la tarifa, se persisten
  // finalFare/netEarning/commission, se registra la ganancia del conductor (que
  // alimenta wallet + dashboard) y se libera al conductor (ONLINE). Sin esto, un
  // viaje real completado dejaba saldo en cero.
  if (status === 'completed') {
    const trip = await prisma.trip.findUnique({
      where: { id: tripId },
      select: {
        distanceKm: true, etaMinutes: true, driverId: true, originAddress: true,
        destAddress: true, finalFare: true, serviceType: true, deliveryPin: true,
        surgeMultiplier: true, operatorId: true, originLat: true, originLng: true,
        destLat: true, destLng: true, estimatedFare: true,
        // Decide si la liquidación le deja saldo a favor o una deuda: en
        // efectivo cobró él y nos debe la comisión.
        paymentMethod: true,
      },
    });
    // Envío = mercancía que cambia de manos. Sin el PIN de quien recibe no se
    // cierra: es lo único que prueba que el paquete llegó a su destinatario y
    // no al bolsillo del repartidor. Lanza si no coincide.
    if (trip?.serviceType === 'ENVIOS') {
      assertCustodyPin(trip.deliveryPin, pin, 'entrega');
    }
    const distanceKm = trip?.distanceKm ?? 0;
    const minutes = trip?.etaMinutes ?? Math.max(1, Math.round(distanceKm * 3));
    // Se cobra con la MISMA tabla con la que se cotizó, incluido el
    // multiplicador que se le mostró al pasajero. Antes aquí estaba la fórmula
    // genérica: un taxi se cotizaba por decreto y se cobraba por otra cosa.
    // La comisión ya no es una constante: la flota puede tener la suya
    // negociada y la ciudad la de su plaza. Se resuelve AQUÍ, al liquidar, y lo
    // que se guarde abajo es la foto de este momento — renegociar mañana no
    // puede cambiar lo que se pagó hoy.
    const tasa = await tasaComision({
      operatorId: trip?.operatorId,
      driverId: trip?.driverId,
      lat: trip?.originLat,
      lng: trip?.originLng,
    });
    const ciudad = await ciudadQueOpera(trip?.originLat, trip?.originLng);
    const { grossFare, commission, netEarning } = conCiudad(ciudad, () => liquidarViaje(
      trip?.serviceType,
      distanceKm,
      minutes,
      trip?.surgeMultiplier ?? 1,
      tasa,
      new Date(),
      // La casilla del sector, si una punta cae en uno: la misma que se cotizó.
      carreraDeSector(
        { lat: trip?.originLat ?? undefined, lng: trip?.originLng ?? undefined },
        { lat: trip?.destLat ?? undefined, lng: trip?.destLng ?? undefined },
      )?.precio ?? null,
      // Nunca más de lo que el pasajero vio al pedir.
      trip?.estimatedFare ?? null,
    ));

    // Cierre ATÓMICO. La guarda va en el `where`, no en un `if` previo: entre
    // leer el estado y escribirlo hay una ventana por la que pasan las dos
    // peticiones, y como `recordCompletedTrip` INCREMENTA el acumulado del día
    // (no puede ser idempotente), un segundo "completado" le paga al conductor
    // el viaje dos veces. Un segundo mensaje es de lo más fácil que hay: un
    // doble toque, una reconexión del WebSocket que reenvía, un reintento tras
    // un `ack` perdido. Y al revés: sin esto, un "completado" que llega tarde
    // revive un viaje que el pasajero ya canceló, y encima lo cobra.
    const cierre = await prisma.trip.updateMany({
      where: { id: tripId, status: guardaNoTerminal('trip') as { notIn: TripStatus[] } },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        // Si ya se selló una tarifa final, se respeta; si no, la calculada.
        finalFare: trip?.finalFare ?? grossFare,
        netEarning,
        commission,
      },
    });

    const updated = await prisma.trip.findUnique({ where: { id: tripId } });
    if (!updated) return null;

    // Otro llegó antes (o el viaje ya estaba cerrado): se devuelve el estado
    // real SIN volver a liquidar ni volver a tocar al conductor.
    if (cierre.count === 0) {
      return _toTripDTO(updated, updated.passengerId ?? '');
    }

    if (trip?.driverId) {
      recordCompletedTrip(
        {
          tripId,
          origin: trip.originAddress,
          destination: trip.destAddress,
          grossFare: updated.finalFare ?? grossFare,
          netEarning,
          completedAt: new Date().toISOString(),
        },
        trip.driverId,
        // El método sellado en el viaje decide si esto le deja saldo a favor
        // o una deuda: en efectivo ya cobró él.
        trip.paymentMethod,
        updated.promoDiscount,
      );
      // Libre para nuevos viajes — salvo que ya tenga el siguiente aceptado.
      await liberarConductorSiNoTieneMas(trip.driverId);
    }

    const dto = _toTripDTO(updated, updated.passengerId ?? '');
    _notifyTripListeners(tripId, updated.passengerId ?? '', dto);
    _avisarPasajero(updated.passengerId, 'completed', {
      esEnvio: updated.serviceType === 'ENVIOS',
      finalFare: updated.finalFare,
      destino: updated.destAddress,
    }, tripId);
    return dto;
  }

  // Iniciar el viaje exige el código de abordaje del pasajero (ver
  // `lib/codigo-abordaje`). Se comprueba ANTES de escribir nada: un código
  // equivocado no puede dejar el viaje a medio cambiar.
  if (status === 'in_progress') {
    const actual = await prisma.trip.findUnique({
      where: { id: tripId },
      select: { serviceType: true, boardingPin: true, status: true },
    });
    // Repetir «en curso» sobre un viaje que ya lo está (reintento, doble
    // toque) no vuelve a pedir el código: el pasajero ya subió.
    if (actual && actual.status !== 'IN_PROGRESS' && llevaCodigoAbordaje(actual.serviceType)) {
      comprobarCodigoAbordaje(tripId, actual.boardingPin, pin);
    }
  }

  // Mismo motivo que arriba, sin dinero de por medio pero igual de confuso: un
  // `arriving` que llega tarde no debe resucitar un viaje ya cancelado y
  // ponerle al pasajero "tu conductor está llegando" a un viaje que él anuló.
  const avance = await prisma.trip.updateMany({
    where: { id: tripId, status: guardaNoTerminal('trip') as { notIn: TripStatus[] } },
    data: { status: prismaStatus },
  });
  // La HORA de cada hito, solo la primera vez (`null` en el where): un
  // reintento no puede correr la salida diez minutos. Sin `startedAt` no hay
  // forma de decir a qué hora llega el viaje, que es lo que ve quien lo sigue.
  if (avance.count > 0 && (status === 'in_progress' || status === 'arrived')) {
    const campo = status === 'in_progress' ? 'startedAt' : 'arrivedAt';
    await prisma.trip.updateMany({
      where: { id: tripId, [campo]: null },
      data: { [campo]: new Date() },
    });
  }
  const updated = await prisma.trip.findUnique({ where: { id: tripId } });
  if (!updated) return null;
  const dto = _toTripDTO(updated, updated.passengerId ?? '');
  // Si no cambió nada, tampoco se avisa: sería repetir el último estado.
  // El push cuelga de la MISMA guarda, y por el mismo motivo: un `arrived` que
  // llega dos veces sonaría dos veces con el carro esperando una sola.
  if (avance.count > 0) {
    _notifyTripListeners(tripId, updated.passengerId ?? '', dto);
    _avisarPasajero(updated.passengerId, status, {
      esEnvio: updated.serviceType === 'ENVIOS',
      destino: updated.destAddress,
      codigoAbordaje: updated.boardingPin,
    }, tripId);
  }
  return dto;
}

/**
 * Push al pasajero por un cambio de estado de su viaje.
 *
 * `avisoDeEstado` decide si ese estado merece notificación; los que no, salen
 * en silencio. Best-effort y sin `await`: un fallo de Firebase no puede frenar
 * la transición del viaje, que es lo que de verdad importa.
 */
function _avisarPasajero(
  passengerId: string | null,
  estado: ClientTripStatus,
  datos: DatosDelViaje,
  tripId: string,
): void {
  if (!passengerId) return;
  const aviso = avisoDeEstado(estado as EstadoViaje, datos);
  if (!aviso) return;
  void sendPushToClient(passengerId, {
    title: aviso.title,
    body: aviso.body,
    data: { type: aviso.type, tripId },
    voz: aviso.voz,
  });
  // Y por WhatsApp, si el viaje se pidió por ahí. Quien pide desde el chat no
  // tiene la app instalada: sin esto pediría el taxi y no volvería a saber
  // nada. Usa el MISMO `avisoDeEstado`, así que los dos canales dicen lo mismo
  // y callan en los mismos estados.
  _avisarPorWhatsapp?.(tripId, aviso.title, aviso.body);
}

/**
 * Aviso por WhatsApp de un cambio de estado del viaje.
 *
 * Se INYECTA en vez de importarse: `whatsapp-pedido.service` necesita crear
 * viajes desde aquí, y un import en los dos sentidos sería un ciclo. Mismo
 * patrón que los avisos por socket.
 */
let _avisarPorWhatsapp: ((tripId: string, titulo: string, cuerpo: string) => void) | null = null;

export function registerAvisoWhatsapp(
  fn: (tripId: string, titulo: string, cuerpo: string) => void,
): void {
  _avisarPorWhatsapp = fn;
}

/** Lo que se le liquida al repartidor por un servicio: bruto, comisión y neto. */
export interface LiquidacionServicio {
  finalFare: number;
  commission: number;
  netEarning: number;
}

/**
 * La liquidación de un pedido: el domicilio, menos la comisión. Es la MISMA
 * función que paga al repartidor y la que le devuelve el resumen al entregar:
 * si fueran dos cálculos, el resumen podría enseñar una cifra y la billetera
 * acreditar otra.
 */
export async function liquidacionDePedido(o: {
  deliveryFee: number;
  operatorId: string | null;
  driverId: string | null;
  deliveryLat: number | null;
  deliveryLng: number | null;
}): Promise<LiquidacionServicio> {
  const tasa = await tasaComision({
    operatorId: o.operatorId,
    driverId: o.driverId,
    lat: o.deliveryLat,
    lng: o.deliveryLng,
  });
  const commission = Math.round(o.deliveryFee * tasa);
  return { finalFare: o.deliveryFee, commission, netEarning: o.deliveryFee - commission };
}

/**
 * Cancela sin cobrar. Quien decide si ya se cobra es `cancelarViajeConCobro`;
 * por aquí entran el panel, WhatsApp y las apps que no enseñan el valor.
 */
export async function cancelClientTrip(clientId: string, tripId: string): Promise<boolean> {
  const trip = await prisma.trip.findFirst({ where: { id: tripId, passengerId: clientId } });
  if (!trip) return false;
  const cancellable = ['SCHEDULED', 'SEARCHING', 'ACCEPTED', 'ARRIVING', 'ARRIVED'];
  if (!cancellable.includes(trip.status)) return false;
  const updated = await prisma.trip.update({
    where: { id: tripId },
    data: { status: 'CANCELLED', cancelReason: 'CANCELLED_BY_PASSENGER' },
  });
  await trasCancelarViaje(updated);
  return true;
}

/** Lo que sigue a un viaje que el pasajero canceló, con o sin cobro. */
export async function trasCancelarViaje(trip: PrismaTrip & { passengerId: string | null }, conCobro = false): Promise<void> {
  const tripId = trip.id;
  cancelSearchRetry(`trip:${tripId}`);
  await devolverCupon(tripId);

  // Si ya había conductor asignado, se le avisa y se libera (ONLINE) para que no
  // quede con un viaje colgado en ON_TRIP.
  if (trip.driverId) {
    _sendToDriver?.(trip.driverId, { type: 'trip_cancelled', tripId });
    // Y push, no solo WebSocket: el conductor va CONDUCIENDO hacia la recogida
    // con el teléfono en el soporte y la pantalla apagada. Sin esto sigue el
    // camino hasta llegar y encontrarse con que no hay nadie — gasolina y
    // tiempo suyos. Los mandados y los pedidos ya avisaban así; el viaje no.
    const aviso = avisoCancelacionAlConductor(trip.originAddress);
    void sendPushToDriver(trip.driverId, {
      title: aviso.title,
      body: conCobro ? `${aviso.body} ZIPA revisa lo que te corresponde por ir.` : aviso.body,
      data: { type: aviso.type, tripId },
      voz: aviso.voz,
    });
    await liberarConductorSiNoTieneMas(trip.driverId);
  }

  const clientId = trip.passengerId ?? '';
  _notifyTripListeners(tripId, clientId, _toTripDTO(trip, clientId));
}

/**
 * El matching agotó candidatos sin conseguir conductor. Se cierra el viaje
 * (CANCELLED, motivo NO_DRIVERS_AVAILABLE) y se avisa al pasajero por WS para
 * que deje de "Buscando conductor…" en lugar de colgarse indefinidamente.
 */
export async function handleNoDriversFound(tripId: string): Promise<void> {
  const trip = await prisma.trip.findUnique({ where: { id: tripId }, select: { status: true, passengerId: true } });
  if (!trip || trip.status !== 'SEARCHING') return;
  const updated = await prisma.trip.update({
    where: { id: tripId },
    data: { status: 'CANCELLED', cancelReason: 'NO_DRIVERS_AVAILABLE' },
  });
  await devolverCupon(tripId);
  const dto = _toTripDTO(updated, updated.passengerId ?? '');
  _notifyTripListeners(tripId, updated.passengerId ?? '', dto);
}

export async function getActiveClientTrip(clientId: string): Promise<ClientTripWithPinDTO | null> {
  // SCHEDULED entra: para el pasajero un viaje reservado para mañana está
  // muy vivo, y si no saliera aquí no lo vería al reabrir la app ni podría
  // cancelarlo desde el seguimiento.
  const active = ['SCHEDULED', 'SEARCHING', 'ACCEPTED', 'ARRIVING', 'ARRIVED', 'IN_PROGRESS'];
  const trip = await prisma.trip.findFirst({
    where: { passengerId: clientId, status: { in: active as never[] } },
    orderBy: { createdAt: 'desc' },
    // Con la ficha del conductor. Sin esto, al abrir la app en frío el viaje
    // salía sin conductor aunque lo tuviera: el WS sí la manda, pero esta es la
    // consulta que contesta al arrancar. Se nota sobre todo en una reserva
    // apartada —el pasajero abre la app justamente para comprobar que tiene
    // taxi— y se notaba ya en cualquier viaje aceptado tras cerrar la app.
    include: {
      driver: { include: { vehicles: { where: { isActive: true }, take: 1 } } },
    },
  });
  if (!trip) return null;
  // Vista propia del cliente: aquí sí va el PIN (así lo recupera si reinstala
  // la app o pierde el estado local con un envío en curso).
  return _conViajeEnCola(
    _conPin(
      _toTripDTO(trip, clientId, {
        driver: trip.driver,
        vehicle: trip.driver?.vehicles[0],
      }),
      trip,
    ),
    trip,
  );
}

/**
 * Saca a buscar conductor los viajes programados a los que ya les toca.
 *
 * Corre cada minuto. Es un BARRIDO y no un temporizador por viaje a propósito:
 * un `setTimeout` puesto al reservar se pierde en el siguiente despliegue —y
 * Render redespliega en cada push—, así que el viaje de mañana a las 8 se
 * habría quedado esperando para siempre. Al consultar la base, un reinicio no
 * pierde nada y el barrido recoge también lo atrasado.
 *
 * El precio se RECALCULA aquí, no se usa el de cuando se reservó: la tarifa de
 * un taxi la fija el decreto municipal y puede no ser la misma mañana, y el
 * multiplicador por demanda de anoche no tiene por qué aplicarse hoy. Lo que
 * se enseñó al reservar era una estimación, y así se dice en la app.
 */
export async function despacharProgramados(): Promise<number> {
  const pendientes = await prisma.trip.findMany({
    // `driverId: null`: las que un conductor ya apartó NO salen a buscar a
    // nadie — ya tienen a quien las atienda, y sacarlas aquí le daría al
    // pasajero un segundo conductor. Esas las activa `activarReservas` en
    // `reservas.service`, que avisa al que se comprometió.
    where: { status: 'SCHEDULED', driverId: null, searchFrom: { lte: new Date() } },
    select: {
      id: true, serviceType: true, originLat: true, originLng: true,
      destLat: true, destLng: true,
      distanceKm: true, etaMinutes: true, estimatedFare: true,
    },
  });

  let despachados = 0;
  for (const t of pendientes) {
    // Toma ATÓMICA con guarda en el `where`: si dos instancias del servidor
    // corren el barrido a la vez —y en Render puede haberlas— solo una se lo
    // lleva. Sin esto el mismo viaje saldría a buscar dos veces y el pasajero
    // recibiría dos conductores.
    const tomado = await prisma.trip.updateMany({
      where: { id: t.id, status: 'SCHEDULED' },
      data: { status: 'SEARCHING' },
    });
    if (tomado.count === 0) continue;

    // Reprecio con la tarifa y la demanda de AHORA. El trayecto no se vuelve a
    // medir: las direcciones no cambiaron y una llamada a Routes por cada
    // viaje programado no aporta nada.
    try {
      const km = t.distanceKm ?? 0;
      const min = t.etaMinutes ?? 0;
      if (km > 0) {
        const { multiplier } = await getSurgeMultiplier(t.originLat, t.originLng);
        const ciudad = await ciudadQueOpera(t.originLat, t.originLng);
        const { grossFare } = conCiudad(ciudad, () => liquidarViaje(
          t.serviceType, km, min, multiplier, undefined, new Date(),
          carreraDeSector(
            { lat: t.originLat ?? undefined, lng: t.originLng ?? undefined },
            { lat: t.destLat ?? undefined, lng: t.destLng ?? undefined },
          )?.precio ?? null,
          // El precio de la reserva es lo que el pasajero aceptó: puede bajar,
          // no subir.
          t.estimatedFare ?? null,
        ));
        await prisma.trip.update({
          where: { id: t.id },
          data: { estimatedFare: grossFare, surgeMultiplier: multiplier },
        });
      }
    } catch {
      // Si el reprecio falla se sigue con el estimado de la reserva: dejar al
      // pasajero sin carro por no poder recalcular sería mucho peor.
    }

    void startMatchingCycle(t.id, t.originLat, t.originLng);
    void sendPushToClient(await _pasajeroDe(t.id), {
      title: 'Buscando tu conductor',
      body: 'Tu viaje reservado ya está buscando conductor.',
      data: { type: 'trip_searching', tripId: t.id },
    });
    despachados++;
  }
  return despachados;
}

async function _pasajeroDe(tripId: string): Promise<string> {
  const t = await prisma.trip.findUnique({
    where: { id: tripId }, select: { passengerId: true },
  });
  return t?.passengerId ?? '';
}

/** Viajes finalizados (completados o cancelados) del cliente, más reciente primero. */
export async function getClientTripHistory(clientId: string, limit = 50): Promise<ClientTripDTO[]> {
  const trips = await prisma.trip.findMany({
    where: { passengerId: clientId, status: { in: ['COMPLETED', 'CANCELLED'] } },
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: {
      driver: {
        include: { vehicles: { where: { isActive: true }, take: 1 } },
      },
    },
  });
  return trips.map((trip) =>
    _toTripDTO(trip, clientId, {
      driver: trip.driver,
      vehicle: trip.driver?.vehicles[0],
    }),
  );
}

export async function getClientTripRaw(
  tripId: string,
): Promise<{ clientId: string; driverId: string | null } | undefined> {
  const trip = await prisma.trip.findUnique({
    where: { id: tripId },
    select: { passengerId: true, driverId: true },
  });
  if (!trip?.passengerId) return undefined;
  return { clientId: trip.passengerId, driverId: trip.driverId };
}

/**
 * Liquidación persistida de un viaje completado. La usa el ws.handler para
 * devolverla en `trip_status_ack` y que la app del conductor muestre los
 * montos reales del backend (no la estimación local).
 */
export async function getTripSettlement(
  tripId: string,
): Promise<{ finalFare: number; netEarning: number; commission: number } | null> {
  const t = await prisma.trip.findUnique({
    where: { id: tripId },
    select: { finalFare: true, netEarning: true, commission: true },
  });
  if (!t || t.finalFare == null) return null;
  return { finalFare: t.finalFare, netEarning: t.netEarning ?? 0, commission: t.commission ?? 0 };
}

/** El viaje no existe, o no es de quien intenta moverlo. */
export class TripDriverError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'TripDriverError';
  }
}

/**
 * Cambio de estado de un viaje HECHO POR SU CONDUCTOR, con la comprobación de
 * propiedad incluida.
 *
 * Existe para que haya UNA sola versión de esta operación. Antes vivía suelta
 * dentro del manejador de `trip_status` del WebSocket, y eso tenía dos
 * consecuencias. La de seguridad: la comprobación de "este viaje es tuyo" solo
 * existía en ese camino, así que cualquier camino nuevo nacía sin ella. Y la
 * grave: cerrar un viaje —que liquida la tarifa, le paga al conductor y lo
 * libera para el siguiente— dependía de que un mensaje de socket llegara. El
 * emisor de la app descarta en silencio lo que se manda con el socket caído, y
 * la app daba el viaje por terminado igual: el conductor veía su resumen, el
 * pasajero se quedaba "en trayecto" para siempre, no se liquidaba nada y el
 * conductor seguía ON_TRIP, es decir, fuera del despacho.
 *
 * Con esto la app puede cerrarlo por HTTP, que sí tiene respuesta y se puede
 * reintentar. El socket sigue valiendo para lo que sirve: avisar en vivo.
 */
/**
 * El conductor califica a su pasajero al terminar el viaje.
 *
 * La hoja existía en la app —521 líneas, con confeti— y **no mandaba nada a
 * ninguna parte**: el conductor puntuaba y la nota se perdía. Mientras tanto,
 * la oferta le enseñaba «5,0» de todo el mundo, que era una constante escrita
 * en el código.
 *
 * `Trip.passengerRating` ya existía en la base sin que nadie lo escribiera.
 */
export async function rateTripPassenger(
  driverId: string,
  tripId: string,
  estrellas: unknown,
): Promise<{ rating: number }> {
  const stars = saneaEstrellas(estrellas);

  const trip = await prisma.trip.findFirst({
    where: { id: tripId, driverId },
    select: { id: true, status: true, passengerId: true },
  });
  if (!trip) throw new Error('El viaje no existe.');
  if (trip.status !== 'COMPLETED') {
    throw new Error('Solo puedes calificar un viaje que ya terminó.');
  }

  await prisma.trip.update({
    where: { id: tripId },
    data: { passengerRating: stars },
  });

  if (trip.passengerId) await recalcularReputacionPasajero(trip.passengerId);
  return { rating: stars };
}

/** Recalcula la nota del pasajero de sus viajes calificados. Best-effort. */
export async function recalcularReputacionPasajero(userId: string): Promise<void> {
  try {
    const filas = await prisma.trip.findMany({
      where: { passengerId: userId, passengerRating: { not: null } },
      select: { passengerRating: true },
    });
    // También las notas de los viajes por PUESTOS: el taxista que lo recogió
    // en un viaje compartido lo califica igual que en una carrera sola, y si
    // esas notas no entraran aquí, el pasajero que solo comparte taxi tendría
    // siempre «Nuevo» por mucho que viaje.
    const puestos = await prisma.seatBooking.findMany({
      where: { userId, passengerRating: { not: null } },
      select: { passengerRating: true },
    });
    const { rating, ratingCount } = promedioReputacion([
      ...filas.map((f) => f.passengerRating as number),
      ...puestos.map((f) => f.passengerRating as number),
    ]);
    await prisma.user.update({ where: { id: userId }, data: { rating, ratingCount } });
  } catch (err) {
    console.error('[reputacion] no se pudo recalcular la nota del pasajero:', err);
  }
}

export async function driverUpdateTripStatus(
  driverId: string,
  tripId: string,
  status: ClientTripStatus,
  pin?: string,
): Promise<{
  trip: ClientTripDTO;
  settlement: { finalFare: number; netEarning: number; commission: number } | null;
}> {
  const raw = await getClientTripRaw(tripId);
  if (!raw) throw new TripDriverError('Ese viaje no existe', 404);
  // Un viaje sin conductor asignado todavía no es de nadie; uno asignado solo
  // lo mueve el suyo.
  if (raw.driverId && raw.driverId !== driverId) {
    throw new TripDriverError('Ese viaje no está asignado a ti', 403);
  }

  // Avisar al pasajero NO se hace aquí: `updateClientTripStatus` ya llama a
  // `_notifyTripListeners` con el DTO que acaba de construir, y lo hace solo si
  // el estado cambió de verdad. Añadir un aviso propio parecía cubrir el camino
  // HTTP y en realidad duplicaba el mensaje, gastaba una consulta más pesada
  // (la que incluye conductor y vehículo) y —lo peor— avisaba también cuando no
  // había cambiado nada, que es justo lo que ese `if (avance.count > 0)` evita
  // a propósito para no repetirle al pasajero el estado en el que ya estaba.
  const trip = await updateClientTripStatus(tripId, status, pin);
  if (!trip) throw new TripDriverError('Ese viaje no existe', 404);

  return {
    trip,
    settlement: status === 'completed' ? await getTripSettlement(tripId) : null,
  };
}

export function subscribeClientTrip(tripId: string, cb: TripCallback): () => void {
  if (!tripListeners.has(tripId)) tripListeners.set(tripId, new Set());
  tripListeners.get(tripId)!.add(cb);
  return () => tripListeners.get(tripId)?.delete(cb);
}

/**
 * Snapshot del viaje. Por defecto SIN el PIN: este mismo objeto se emite por WS
 * a los suscriptores y se le devuelve al conductor en `trip_accepted`.
 *
 * `incluirPin` solo lo activa la ruta REST del cliente, que ya comprobó que el
 * viaje es suyo.
 */
export async function getClientTripSnapshot(
  tripId: string,
  incluirPin = false,
): Promise<ClientTripWithPinDTO | null> {
  // Incluye la identidad del conductor asignado para que el fallback por
  // polling REST pinte lo mismo que el WS (nombre, vehículo y su TIPO real).
  const trip = await prisma.trip.findUnique({
    where: { id: tripId },
    include: {
      driver: { include: { vehicles: { where: { isActive: true }, take: 1 } } },
    },
  });
  if (!trip) return null;
  const dto = await _conViajeEnCola(
    _toTripDTO(trip, trip.passengerId ?? '', {
      driver: trip.driver,
      vehicle: trip.driver?.vehicles[0],
    }),
    trip,
  );
  return incluirPin ? _conPin(dto, trip) : dto;
}

/** Marca el viaje encadenado (ver `viaje-en-cola.service`). */
async function _conViajeEnCola<T extends ClientTripDTO>(
  dto: T,
  trip: { id: string; status: string; driverId: string | null },
): Promise<T> {
  const { conductorTerminandoOtroViaje } = await import('./viaje-en-cola.service');
  return (await conductorTerminandoOtroViaje(trip))
    ? { ...dto, driverFinishingOtherTrip: true }
    : dto;
}

function _notifyTripListeners(tripId: string, _passengerId: string, dto: ClientTripDTO): void {
  for (const cb of tripListeners.get(tripId) ?? []) cb(tripId, dto);
}

/**
 * Fetch the trip from DB (joining driver + active vehicle) and fire all
 * registered trip listeners.  Called by the matching service after a driver
 * accepts so that WS-subscribed passengers receive a `trip_update` with real
 * driver info.
 */
export async function notifyClientTripUpdateById(tripId: string): Promise<void> {
  const trip = await prisma.trip.findUnique({
    where: { id: tripId },
    include: {
      driver: {
        include: { vehicles: { where: { isActive: true }, take: 1 } },
      },
    },
  });
  if (!trip || !trip.passengerId) return;
  const dto = await _conViajeEnCola(
    _toTripDTO(trip, trip.passengerId, {
      driver: trip.driver,
      vehicle: trip.driver?.vehicles[0],
    }),
    trip,
  );
  _notifyTripListeners(tripId, trip.passengerId, dto);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

type PrismaOrder = {
  hasAlcohol?: boolean;
  id: string; orderRef: string; businessId: string; status: string; subtotal: number;
  promoDiscount?: number | null;
  couponCode?: string | null; couponDiscount?: number | null; driverId?: string | null;
  deliveryFee: number; intercityFee?: number | null;
  total: number; etaMinutes: number | null; deliveryAddress: string;
  pickupPhotoUrl: string | null; deliveryPhotoUrl: string | null;
  signatureUrl?: string | null; signedByName?: string | null; signedAt?: Date | null;
  createdAt: Date; pickedUpAt: Date | null; deliveredAt: Date | null;
  driverName: string | null; driverPhone: string | null; customerName: string | null;
  prepMinutes: number | null; acceptedAt: Date | null; readyAt: Date | null;
  deliveryLat?: number | null; deliveryLng?: number | null;
  // Opcionales porque no todas las consultas los piden en su `select`: donde
  // no vengan, el DTO simplemente no los lleva.
  promisedAt?: Date | null; lastMile?: boolean | null;
  noDriverNotifiedAt?: Date | null;
  mode?: 'DELIVERY' | 'DINE_IN' | 'TAKEAWAY'; tableLabel?: string | null;
  paymentMethod?: string | null;
  isIntercity?: boolean | null; destCitySlug?: string | null;
  /** La bitácora, cuando la consulta la trae. Sin ella no se pinta línea. */
  events?: Array<{ status: string; at: Date }>;
};

type PrismaOrderLine = {
  productName: string; quantity: number; unitPrice: number; subtotal: number;
  optionsSummary?: string | null;
  notes?: string | null;
};

function _toSummary(
  o: PrismaOrder,
  businessName: string,
  lines: PrismaOrderLine[],
  ficha: DriverCardFields = {},
): ClientOrderSummaryDTO {
  return {
    id: o.id,
    orderRef: o.orderRef,
    businessId: o.businessId,
    businessName,
    status: nombreEstadoPedido(o.status),
    // Cómo se sirve. La cocina necesita ver «Mesa 5» donde en un domicilio ve
    // una dirección, y es el mismo DTO para las dos cosas.
    mode: o.mode,
    tableLabel: o.tableLabel ?? undefined,
    subtotal: o.subtotal,
    // El descuento que SÍ se aplicó a este pedido. Sin él, el cliente ve un
    // total menor que la suma de sus productos y no sabe por qué.
    promoDiscount: o.promoDiscount ?? undefined,
    deliveryFee: o.deliveryFee,
    // El flete de la encomienda, aparte del domicilio: es lo que le faltaba
    // al recibo del cliente para cuadrar con el total que se cobró.
    intercityFee: o.intercityFee ?? undefined,
    couponCode: o.couponCode ?? undefined,
    couponDiscount: o.couponDiscount || undefined,
    // En la mesa y para llevar no hay cliente con cuenta que cancele aquí.
    ...(seDespacha(o.mode) ? { cancelacion: cancelacionDTO(pedidoACancelar(o)) } : {}),
    total: o.total,
    llevaLicor: o.hasAlcohol || undefined,
    etaMinutes: o.etaMinutes ?? 30,
    promisedAt: o.promisedAt?.toISOString(),
    lastMile: o.lastMile || undefined,
    // Se agotó la búsqueda. La marca ya existía para no repetir el aviso; aquí
    // además es lo que le permite a la pantalla ofrecer la recogida en taquilla
    // en vez de dejar al cliente mirando un «buscando repartidor» eterno.
    sinRepartidor: o.noDriverNotifiedAt != null ? true : undefined,
    // El pago, resuelto AQUÍ y no en cada pantalla. Tres superficies leen
    // este DTO —la app del cliente, el portal del negocio y la oferta del
    // repartidor— y si cada una tradujera el identificador por su cuenta,
    // añadir un método dejaría dos de ellas con un hueco en blanco.
    ...(() => {
      const m = metodoPorValor(o.paymentMethod);
      if (!m) return {};
      return {
        paymentMethod: m.valor,
        paymentLabel: m.etiqueta,
        // Lo que de verdad necesita saber quien entrega: si tiene que cobrar
        // en la puerta o si ya está pagado.
        paymentNote: m.avisoAlConductor ?? 'Te paga en efectivo',
        cobraElRepartidor: m.quienCobra === 'conductor',
      };
    })(),
    // La línea de tiempo, solo cuando la consulta trajo la bitácora: un
    // `timeline` vacío en un DTO que no la pidió haría creer a la app que el
    // pedido no tiene historial, y pintaría una línea en blanco.
    ...(o.events
      ? {
          timeline: lineaDeTiempoPedido(
            {
              status: o.status as EstadoPedidoBD,
              // `dineIn` significa, para la línea de tiempo, «no hay
              // repartidor»: ni en la mesa ni para llevar. Con
              // `=== 'DINE_IN'` el pedido para llevar habría mostrado los
              // pasos del domicilio y prometido un repartidor inexistente,
              // que es el defecto que ya se corrigió con la encomienda.
              dineIn: !seDespacha(o.mode),
              intercity: o.isIntercity === true,
              lastMile: o.lastMile === true,
              ciudadDestino: nombreMunicipioSync(o.destCitySlug),
              createdAt: o.createdAt,
            },
            o.events.map((e) => ({ status: e.status as EstadoPedidoBD, at: e.at })),
          ),
        }
      : {}),
    items: lines.map((l) => ({
      productName: l.productName,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      subtotal: l.subtotal,
      optionsSummary: l.optionsSummary ?? undefined,
      // La nota va en el mismo DTO que ve la cocina y que ve el cliente: el
      // "sin cebolla" tiene que llegar a quien prepara el plato.
      notes: l.notes ?? undefined,
    })),
    deliveryAddress: o.deliveryAddress,
    driverName: o.driverName || undefined,
    // Privacy: never expose the driver's real number to the passenger.
    driverPhone: maskPhone(o.driverPhone),
    contactChannel: 'in_app_chat',
    maskedPhone: maskPhone(o.driverPhone),
    // Foto, calificación y placa del repartidor: el pedido solo guarda su
    // nombre desnormalizado, así que la ficha la resuelve quien llama.
    ...ficha,
    pickupPhotoUrl: o.pickupPhotoUrl ?? undefined,
    deliveryPhotoUrl: o.deliveryPhotoUrl ?? undefined,
    // Derivado del archivo: el booleano ya no se guarda, así que no puede
    // discrepar de la firma que de verdad hay.
    hasSignature: !!o.signatureUrl,
    signatureUrl: o.signatureUrl ?? undefined,
    signedByName: o.signedByName ?? undefined,
    signedAt: o.signedAt?.toISOString(),
    createdAt: o.createdAt.toISOString(),
    pickedUpAt: o.pickedUpAt?.toISOString(),
    deliveredAt: o.deliveredAt?.toISOString(),
    prepMinutes: o.prepMinutes ?? undefined,
    acceptedAt: o.acceptedAt?.toISOString(),
    readyAt: o.readyAt?.toISOString(),
    deliveryLat: o.deliveryLat ?? undefined,
    deliveryLng: o.deliveryLng ?? undefined,
  };
}

/**
 * Añade al pedido la geografía que el cliente necesita para seguirlo de
 * verdad: dónde está el negocio y dónde va su repartidor ahora mismo.
 *
 * Antes el mapa de seguimiento inventaba esas posiciones con el hash del
 * nombre del negocio y del texto de la dirección — un dibujo bonito que no
 * decía nada. Si el negocio no tiene coordenadas (los registrados por
 * autoservicio no las capturaban), se devuelve sin ellas y la app oculta el
 * mapa: mejor nada que algo falso.
 */
async function _withOrderGeo(
  dto: ClientOrderWithPinDTO,
  o: {
    businessId: string; driverId: string | null; status: string;
    hubAt: Date | null; hubLat: number | null; hubLng: number | null;
    deliveryLat: number | null; deliveryLng: number | null;
  },
  business?: {
    id: string; name: string; lat: number | null; lng: number | null; citySlug: string | null;
  } | null,
): Promise<ClientOrderWithPinDTO> {
  // El punto de recogida sale de la MISMA regla que la oferta del repartidor.
  // Antes se pintaba el punto GUARDADO del local: con un local mal
  // geocodificado (sin ciudad, cae en cualquier parte del país) el cliente veía
  // su pedido saliendo de Bucaramanga mientras el repartidor iba al sitio
  // correcto en Pamplona.
  if (business && business.lat != null && business.lng != null) {
    const { puntoDeRecogidaDePedido } = await import('./order-offer.service');
    const p = await puntoDeRecogidaDePedido(o, business);
    dto.businessLat = p.lat;
    dto.businessLng = p.lng;
  }
  const enCurso = o.status === 'DRIVER_TO_PICKUP' || o.status === 'AT_PICKUP' || o.status === 'IN_TRANSIT';
  if (o.driverId && enCurso) {
    const d = await prisma.driver.findUnique({
      where: { id: o.driverId },
      select: { lastLat: true, lastLng: true },
    });
    if (d?.lastLat != null && d.lastLng != null) {
      dto.driverLat = d.lastLat;
      dto.driverLng = d.lastLng;
    }
  }
  return dto;
}

type PrismaTrip = {
  id: string; requestRef: string; serviceType: string; status: string; citySlug: string | null;
  originAddress: string; destAddress: string; estimatedFare: number;
  finalFare: number | null;
  distanceKm: number | null; etaMinutes: number | null;
  createdAt: Date; acceptedAt: Date | null; completedAt: Date | null;
  recipientName: string | null; recipientPhone: string | null; packageDescription: string | null;
  senderName?: string | null; senderDocType?: string | null;
  senderDocNumber?: string | null; senderPhone?: string | null;
  cargoCategory?: string | null; declaredValue?: number | null;
  declaredAt?: Date | null;
  signatureUrl?: string | null; signedByName?: string | null; signedAt?: Date | null;
  deliveryPin?: string | null;
  passengerNote?: string | null;
  paymentMethod?: string | null;
  promoCode?: string | null;
  promoDiscount?: number | null;
  driverId?: string | null;
  scheduledFor?: Date | null;
  stops?: unknown;
};

/**
 * Viaje visto por SU cliente: incluye el PIN de custodia del envío.
 *
 * `_toTripDTO` nunca lo añade (seguro por defecto: ese mismo DTO viaja al
 * conductor en `trip_accepted` y a todos los suscriptores del WS). Solo estas
 * vistas del cliente, con propiedad ya verificada, lo exponen. Mismo patrón que
 * `ClientOrderWithPinDTO` y `ClientErrandWithPinsDTO`.
 */
export type ClientTripWithPinDTO = ClientTripDTO & {
  deliveryPin?: string;
  /**
   * El código que el pasajero le dice al conductor para iniciar el viaje.
   * Mismo trato que el PIN del envío: solo en las vistas propias del cliente.
   */
  boardingPin?: string;
};

function _conPin(
  dto: ClientTripDTO,
  pines: { deliveryPin: string | null; boardingPin: string | null },
): ClientTripWithPinDTO {
  return {
    ...dto,
    ...(pines.deliveryPin ? { deliveryPin: pines.deliveryPin } : {}),
    ...(pines.boardingPin ? { boardingPin: pines.boardingPin } : {}),
  };
}

/**
 * Ficha del conductor y su vehículo tal como la pinta el pasajero.
 *
 * Antes solo viajaba `"Marca Modelo • PLACA"` concatenado aquí: la app recibía
 * una cadena y no podía hacer nada con ella salvo imprimirla en gris. La placa
 * en su recuadro, el color del carro y la cara del conductor —lo que de verdad
 * mira alguien antes de subirse— son campos distintos, así que se mandan
 * distintos y que sea la app quien decida cómo maquetarlos.
 */
interface FichaConductor {
  driver?: {
    name: string; phone: string; avatarUrl: string | null;
    rating: number | null; totalTrips: number; isVerified: boolean; createdAt: Date;
  } | null;
  vehicle?: {
    brand: string; model: string; color: string; plate: string;
    type: string; photoUrl: string | null;
  } | null;
}

function _fichaToDTO(f: FichaConductor): Partial<ClientTripDTO> {
  return {
    driverName: f.driver?.name,
    // Privacidad: el pasajero ve una referencia enmascarada, no el número real.
    driverPhone: maskPhone(f.driver?.phone),
    contactChannel: 'in_app_chat',
    maskedPhone: maskPhone(f.driver?.phone),
    ...fichaFromDriver(f.driver, f.vehicle),
  };
}

function _toTripDTO(trip: PrismaTrip, _passengerId: string, ficha?: FichaConductor): ClientTripDTO {
  const statusMap: Record<string, ClientTripStatus> = {
    // SCHEDULED tiene que estar: el respaldo de abajo es 'searching', y sin
    // esta línea un viaje reservado para mañana le diría a la app «buscando
    // conductor» toda la noche.
    SCHEDULED: 'scheduled',
    SEARCHING: 'searching', ACCEPTED: 'accepted', ARRIVING: 'arriving',
    ARRIVED: 'arrived', IN_PROGRESS: 'in_progress', COMPLETED: 'completed', CANCELLED: 'cancelled',
  };
  return {
    id: trip.id,
    requestRef: trip.requestRef,
    serviceType: trip.serviceType.toLowerCase() as TransportServiceType,
    originAddress: trip.originAddress,
    destinationAddress: trip.destAddress,
    estimatedFare: trip.estimatedFare,
    finalFare: trip.finalFare ?? undefined,
    driverId: trip.driverId ?? undefined,
    scheduledFor: trip.scheduledFor?.toISOString(),
    promoCode: trip.promoCode ?? undefined,
    promoDiscount: trip.promoDiscount ?? undefined,
    // Derivado, nunca guardado: un total guardado y un descuento guardado
    // acaban discrepando y nadie sabe cuál miente. Antes de liquidar se usa la
    // estimación, que es la cifra sobre la que se aplicó el cupón.
    totalPasajero:
      totalPasajero(trip.finalFare ?? trip.estimatedFare, trip.promoDiscount) ??
      undefined,
    paymentMethod: trip.paymentMethod ?? undefined,
    distanceKm: trip.distanceKm ?? 0,
    etaMinutes: trip.etaMinutes ?? 0,
    status: statusMap[trip.status] ?? 'searching',
    ...(trip.status === 'COMPLETED' || trip.status === 'CANCELLED' ? {} : { cancelacion: cancelacionDeViajeDTO(trip) }),
    // Las paradas viajan también al conductor (este DTO es el de
    // `trip_accepted`): tiene que saber por dónde pasa ANTES de aceptar.
    ...(stopsFromDb(trip.stops) ? { stops: stopsFromDb(trip.stops) } : {}),
    // La indicación del pasajero. También al conductor (este DTO es el de
    // `trip_accepted`): es para él.
    ...(trip.passengerNote ? { passengerNote: trip.passengerNote } : {}),
    ...(ficha ? _fichaToDTO(ficha) : {}),
    createdAt: trip.createdAt.toISOString(),
    acceptedAt: trip.acceptedAt?.toISOString(),
    completedAt: trip.completedAt?.toISOString(),
    recipientName: trip.recipientName ?? undefined,
    recipientPhone: trip.recipientPhone ?? undefined,
    packageDescription: trip.packageDescription ?? undefined,
    // Quién entrega y qué declaró. Va también al CONDUCTOR a propósito: el
    // que recoge el paquete es el que tiene que contrastar el documento con
    // la persona que tiene enfrente, y el que carga responde por lo que lleva.
    senderName: trip.senderName ?? undefined,
    senderDocType: trip.senderDocType ?? undefined,
    senderDocNumber: trip.senderDocNumber ?? undefined,
    senderPhone: trip.senderPhone ?? undefined,
    cargoCategory: trip.cargoCategory ?? undefined,
    cargoCategoryLabel: etiquetaDeCategoria(trip.cargoCategory),
    declaredValue: trip.declaredValue ?? undefined,
    declaredAt: trip.declaredAt?.toISOString(),
    signatureUrl: trip.signatureUrl ?? undefined,
    signedByName: trip.signedByName ?? undefined,
    signedAt: trip.signedAt?.toISOString(),
  };
}
