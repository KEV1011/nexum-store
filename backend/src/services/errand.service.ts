import {
  ErrandCategory,
  ErrandStatus,
  ClientErrandDTO,
  RequestClientErrandDTO,
  ErrandRequestDTO,
} from '../types';
import { DriverStatus, ErrandStatus as ErrandStatusDb } from '@prisma/client';
import { AlcoholError, mandadoPideAlcohol } from '../lib/alcohol';
import { motivoSinAlcoholEn } from './alcohol.service';
import { fichaPorConductor, fichasPorConductores, type DriverCardFields } from '../lib/driver-card';
import { ERRAND_SERVICE_FEE, INTERCITY_CITY_COORDS } from '../config/constants';
import { prisma } from '../lib/prisma';
import {
  CANCELABLES_POR_ADMIN, cancelacionDTO, estadoDeCancelacion, mandadoACancelar,
} from '../lib/cancelacion-cliente';
import { notaDeCupon } from '../lib/cupon-domicilio';
import { canjearEnDomicilio, devolverCupon, ligarCupon, soltarCanje } from './promo.service';
import { saneaComentario, saneaEstrellas } from '../lib/reputacion';
import {
  ETA_MAXIMO_MIN, ETA_MINIMO_MIN, saneaEtaDeclarada, textoEtaDeclarada,
} from '../lib/eta-declarada';
import { nuevaReferencia } from '../lib/referencia';
import { liberarConductorSiNoTieneMas } from '../lib/liberar-conductor';
import { tasaComision } from './comision.service';
import { cancelSearchRetry } from './matching.service';
import { generatePin, assertCustodyPin } from '../lib/custody-pin';
import { guardaNoTerminal, esEstadoTerminal } from '../lib/estado-terminal';
import { maskPhone } from './safe-contact.service';
import { sendPushToClient, sendPushToDriver } from './push.service';
import { recordCompletedTrip } from './earnings.service';
import { metodoPorValor } from '../lib/metodos-pago';
import { separarPuntos, esRecogidaACriterio, cercaDe, type Punto } from '../lib/punto-mandado';
import { geocodeAddress } from './geo.service';
import { direccionLegible } from './direccion-legible.service';
import { cotizarDomicilio, domicilioPorDistancia } from './domicilio-distancia.service';
import { plazaDeCoordenadas, getMunicipality } from './municipality.service';

// Inyectado por ws.handler al arrancar (mismo patrón que los demás servicios):
// avisa al mandadero asignado cuando el cliente cancela su mandado.
let _errandSendToDriver: ((driverId: string, msg: Record<string, unknown>) => void) | null = null;
export function registerErrandSendToDriver(
  fn: (driverId: string, msg: Record<string, unknown>) => void,
): void {
  _errandSendToDriver = fn;
}

// ─── Ephemeral WS subscription state ──────────────────────────────────────────
type ErrandCallback = (errandId: string, errand: ClientErrandDTO) => void;
const errandListeners = new Map<string, Set<ErrandCallback>>();

// ─── Enum mappings ─────────────────────────────────────────────────────────────

const CATEGORY_TO_PRISMA: Record<ErrandCategory, string> = {
  pharmacy: 'PHARMACY', groceries: 'GROCERIES', documents: 'DOCUMENTS',
  payments: 'PAYMENTS', food: 'FOOD', shopping: 'SHOPPING', other: 'OTHER',
};

const STATUS_TO_PRISMA: Record<ErrandStatus, 'SEARCHING' | 'ACCEPTED' | 'SHOPPING' | 'ON_THE_WAY' | 'DELIVERED' | 'CANCELLED'> = {
  searching: 'SEARCHING', accepted: 'ACCEPTED', shopping: 'SHOPPING',
  on_the_way: 'ON_THE_WAY', delivered: 'DELIVERED', cancelled: 'CANCELLED',
};

const STATUS_FROM_PRISMA: Record<string, ErrandStatus> = {
  SEARCHING: 'searching', ACCEPTED: 'accepted', SHOPPING: 'shopping',
  ON_THE_WAY: 'on_the_way', DELIVERED: 'delivered', CANCELLED: 'cancelled',
};

const CATEGORY_FROM_PRISMA: Record<string, ErrandCategory> = {
  PHARMACY: 'pharmacy', GROCERIES: 'groceries', DOCUMENTS: 'documents',
  PAYMENTS: 'payments', FOOD: 'food', SHOPPING: 'shopping', OTHER: 'other',
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

type DbErrand = {
  id: string; requestRef: string; category: string; description: string;
  pickupAddress: string; dropoffAddress: string; serviceFee: number;
  dropoffLat: number | null; dropoffLng: number | null;
  purchaseBudget: number | null; actualCost: number | null; notes: string | null;
  status: string; driverName: string | null; driverPhone: string | null;
  driverId?: string | null;
  createdAt: Date; acceptedAt: Date | null; deliveredAt: Date | null;
  userId: string;
  proofPhotoUrl: string | null; deliveryPhotoUrl: string | null;
  signatureUrl?: string | null; signedByName?: string | null; signedAt?: Date | null;
  // Opcionales porque no todas las consultas los piden en su `select`: donde
  // no vengan, el DTO simplemente no los lleva.
  etaMinutes?: number | null; etaSetAt?: Date | null;
  noDriverNotifiedAt?: Date | null;
  couponCode?: string | null; couponDiscount?: number | null;
  businessId?: string | null; rating?: number | null;
};

function _toDTO(e: DbErrand, ficha: DriverCardFields = {}): ClientErrandDTO {
  return {
    id: e.id,
    requestRef: e.requestRef,
    category: (CATEGORY_FROM_PRISMA[e.category] ?? 'other') as ErrandCategory,
    description: e.description,
    pickupAddress: e.pickupAddress,
    dropoffAddress: e.dropoffAddress,
    ...(e.dropoffLat != null && e.dropoffLng != null
      ? { dropoffLat: e.dropoffLat, dropoffLng: e.dropoffLng } : {}),
    serviceFee: e.serviceFee,
    couponCode: e.couponCode ?? undefined,
    couponDiscount: e.couponDiscount || undefined,
    cancelacion: cancelacionDTO(mandadoACancelar(e)),
    businessId: e.businessId ?? undefined,
    rating: e.rating ?? undefined,
    purchaseBudget: e.purchaseBudget ?? undefined,
    actualPurchaseCost: e.actualCost ?? undefined,
    notes: e.notes ?? undefined,
    status: (STATUS_FROM_PRISMA[e.status] ?? 'searching') as ErrandStatus,
    driverName: e.driverName ?? undefined,
    // Privacy: masked reference only, communication via in-app chat.
    driverPhone: maskPhone(e.driverPhone),
    contactChannel: 'in_app_chat',
    maskedPhone: maskPhone(e.driverPhone),
    // Foto, calificación y placa del mandadero: el mandado guarda su nombre
    // desnormalizado, así que la ficha la resuelve quien llama.
    ...ficha,
    createdAt: e.createdAt.toISOString(),
    acceptedAt: e.acceptedAt?.toISOString(),
    deliveredAt: e.deliveredAt?.toISOString(),
    // Prueba de custodia subida por el mandadero (recogida y entrega).
    pickupPhotoUrl: e.proofPhotoUrl ?? undefined,
    deliveryPhotoUrl: e.deliveryPhotoUrl ?? undefined,
    signatureUrl: e.signatureUrl ?? undefined,
    signedByName: e.signedByName ?? undefined,
    signedAt: e.signedAt?.toISOString(),
    etaMinutes: e.etaMinutes ?? undefined,
    etaSetAt: e.etaSetAt?.toISOString(),
    ...(e.status === 'SEARCHING' && e.noDriverNotifiedAt != null ? { sinRepartidor: true } : {}),
  };
}

function _notify(errandId: string, errand: ClientErrandDTO): void {
  for (const cb of errandListeners.get(errandId) ?? []) cb(errandId, errand);
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * La liquidación de un mandado: el servicio, menos la comisión. La misma que
 * paga al mandadero y la que le devuelve su resumen al entregar.
 */
export async function liquidacionDeMandado(e: {
  serviceFee: number;
  operatorId: string | null;
  driverId: string | null;
  pickupLat: number | null;
  pickupLng: number | null;
}): Promise<{ finalFare: number; commission: number; netEarning: number }> {
  const tasa = await tasaComision({
    operatorId: e.operatorId,
    driverId: e.driverId,
    lat: e.pickupLat,
    lng: e.pickupLng,
  });
  const commission = Math.round(e.serviceFee * tasa);
  return { finalFare: e.serviceFee, commission, netEarning: e.serviceFee - commission };
}

/**
 * Recogida y entrega del mandado, con lo escrito ubicado en el mapa cuando se
 * puede. Sin esto el repartidor veía el «local» en el centro de Pamplona
 * (Pasaje La Curia) y navegaba hacia allá. Ver `lib/punto-mandado.ts`.
 *
 * Solo se geocodifica conociendo la ciudad del cliente (por su GPS o por la
 * entrega que eligió), y el resultado se descarta si cae lejos de él:
 * «Parque Principal» existe en todos los pueblos. Nunca lanza: sin punto, el
 * mandado sale igual, como antes.
 */
async function _resolverPuntos(dto: RequestClientErrandDTO): Promise<{
  recogida: Punto | null; entrega: Punto | null; cliente: Punto | null;
}> {
  const p = separarPuntos(dto);
  try {
    const referencia = p.cliente ?? p.entrega ?? p.recogida;
    if (!referencia || (p.recogida && p.entrega)) return p;
    const slug = await plazaDeCoordenadas(referencia.lat, referencia.lng);
    const ciudad = slug ? (await getMunicipality(slug))?.name : undefined;
    if (!ciudad) return p;
    if (!p.recogida && !esRecogidaACriterio(dto.pickupAddress)) {
      p.recogida = cercaDe(await geocodeAddress(dto.pickupAddress, ciudad), referencia);
    }
    if (!p.entrega) {
      p.entrega = cercaDe(await geocodeAddress(dto.dropoffAddress, ciudad), p.cliente ?? referencia);
    }
  } catch {
    // Best-effort: un fallo de Google no puede impedir pedir el mandado.
  }
  return p;
}

/** Dónde buscar repartidor para un mandado recién creado. */
export async function anclaDeMandadoNuevo(
  errandId: string,
  cliente: Punto | null,
): Promise<Punto> {
  const e = await prisma.errand.findUnique({
    where: { id: errandId },
    select: { pickupLat: true, pickupLng: true, dropoffLat: true, dropoffLng: true },
  });
  if (e?.pickupLat != null && e.pickupLng != null) return { lat: e.pickupLat, lng: e.pickupLng };
  if (e?.dropoffLat != null && e.dropoffLng != null) return { lat: e.dropoffLat, lng: e.dropoffLng };
  return cliente ?? INTERCITY_CITY_COORDS.pamplona;
}

/**
 * El servicio del mandado: con el punto de entrega, la MISMA regla que el
 * domicilio (tramos, sector y recargos) con piso en el mandado de siempre;
 * sin él, el piso. Lo usan la cotización que ve el cliente y la creación,
 * así el precio que acepta es el que se cobra.
 */
async function _precioDelMandado(
  puntos: { recogida: Punto | null; entrega: Punto | null },
): Promise<{ total: number; detalle: string | null }> {
  if (!domicilioPorDistancia() || !puntos.entrega) return { total: ERRAND_SERVICE_FEE, detalle: null };
  const p = await cotizarDomicilio(puntos.recogida, puntos.entrega, ERRAND_SERVICE_FEE, false, true);
  return { total: p.total, detalle: p.detalle };
}

/**
 * Lo que costará el mandado, antes de pedirlo. Recibe lo mismo que la
 * creación y resuelve los puntos igual, para que la cifra no cambie al pedir.
 */
export async function cotizarMandado(
  dto: Pick<RequestClientErrandDTO, 'pickupAddress' | 'dropoffAddress'> &
    Partial<RequestClientErrandDTO>,
): Promise<{ serviceFee: number; detalle: string | null }> {
  const puntos = await _resolverPuntos(dto as RequestClientErrandDTO);
  const r = await _precioDelMandado(puntos);
  return { serviceFee: r.total, detalle: r.detalle };
}

export async function requestClientErrand(
  clientId: string,
  dto: RequestClientErrandDTO,
  // Solo para quien llama desde el servidor: la compra a un comercio cobra el
  // domicilio de los comercios, no el del mandado. NO va en el DTO a
  // propósito: el DTO lo arma la ruta con lo que manda la app, y el precio no
  // puede decidirlo el teléfono.
  opciones: {
    serviceFee?: number; studentRate?: boolean; hasAlcohol?: boolean; mayorDeEdad?: boolean;
    /** El local de donde sale la compra, para que la nota le llegue. */
    businessId?: string;
  } = {},
): Promise<ClientErrandWithPinsDTO> {
  const requestRef = nuevaReferencia('NXE');
  const puntos = await _resolverPuntos(dto);
  // La compra a un comercio ya lo resolvió contra su carta; en el mandado
  // escrito a mano se mira lo que pidió.
  const hasAlcohol = opciones.hasAlcohol ?? mandadoPideAlcohol(dto.description);
  if (hasAlcohol && opciones.hasAlcohol === undefined) {
    const donde = puntos.entrega ?? puntos.recogida ?? puntos.cliente;
    const motivo = await motivoSinAlcoholEn(donde ? await plazaDeCoordenadas(donde.lat, donde.lng) : null);
    if (motivo) throw new AlcoholError(`${motivo}.`);
  }
  // Una compra a un comercio trae su propio precio, ya calculado; el mandado
  // se cobra con la MISMA cuenta que la app enseñó antes de pedir.
  const servicio = opciones.serviceFee ?? (await _precioDelMandado(puntos)).total;
  // Si el cupón no sirve, el mandado no sale y se dice por qué: crearlo sin el
  // descuento que el cliente vio sería cobrarle más de lo que aceptó.
  const cupon = dto.promoCode?.trim()
    ? await canjearEnDomicilio(clientId, dto.promoCode, {
        total: servicio + (dto.purchaseBudget ?? 0), domicilio: servicio,
      })
    : null;
  const crear = async () => prisma.errand.create({
    data: {
      requestRef,
      userId: clientId,
      category: CATEGORY_TO_PRISMA[dto.category] as 'PHARMACY',
      description: dto.description,
      // «A criterio del mensajero» se respeta; un relleno como «Mi ubicación
      // actual» se cambia por la calle real si hay punto.
      pickupAddress: await direccionLegible(dto.pickupAddress, puntos.recogida?.lat, puntos.recogida?.lng),
      dropoffAddress: await direccionLegible(dto.dropoffAddress, puntos.entrega?.lat, puntos.entrega?.lng),
      // Se persisten para poder reanudar la búsqueda si el ciclo se pierde.
      pickupLat: puntos.recogida?.lat ?? null,
      pickupLng: puntos.recogida?.lng ?? null,
      // El segundo sitio donde se busca repartidor, y el destino real del mapa.
      dropoffLat: puntos.entrega?.lat ?? null,
      dropoffLng: puntos.entrega?.lng ?? null,
      serviceFee: servicio,
      couponCode: cupon?.code ?? null,
      couponDiscount: cupon?.descuento ?? 0,
      businessId: opciones.businessId ?? null,
      purchaseBudget: dto.purchaseBudget ?? null,
      notes: dto.notes ?? null,
      paymentMethod: dto.paymentMethod ?? null,
      studentRate: opciones.studentRate === true,
      hasAlcohol,
      ...(hasAlcohol && opciones.mayorDeEdad ? { ageDeclaredAt: new Date() } : {}),
      status: 'SEARCHING',
      // Cadena de custodia: SOLO PIN de entrega. Se recoge en establecimientos
      // que no están registrados en la plataforma y no podrían dictar un PIN.
      deliveryPin: generatePin(),
    },
  });
  const errand = await crear().catch(async (err: unknown) => {
    if (cupon) await soltarCanje(cupon.redemptionId);
    throw err;
  });
  if (cupon) await ligarCupon(cupon.redemptionId, errand.id);
  return { ..._toDTO(errand), deliveryPin: errand.deliveryPin ?? undefined };
}

export async function acceptClientErrand(
  errandId: string,
  driverName: string,
  driverPhone: string,
  driverId?: string,
): Promise<ClientErrandDTO | null> {
  const existing = await prisma.errand.findUnique({ where: { id: errandId } });
  if (!existing || existing.status !== 'SEARCHING') return null;

  // Sella la empresa del conductor al aceptar: el mandado queda atribuido a
  // su flota y aparece en la liquidación del portal (/operator/trips + CSV).
  let operatorSeal: string | null = null;
  if (driverId) {
    const d = await prisma.driver.findUnique({
      where: { id: driverId },
      select: { operatorId: true },
    });
    operatorSeal = d?.operatorId ?? null;
  }

  // Toma ATÓMICA: `status: 'SEARCHING'` en el WHERE. El `if` de arriba corta
  // pronto, pero entre leerlo y escribirlo caben dos mandaderos aceptando la
  // misma oferta; con `update` a secas los dos "ganaban" y el segundo pisaba al
  // primero, así que uno salía hacia una recogida que ya no era suya.
  const tomado = await prisma.errand.updateMany({
    where: { id: errandId, status: 'SEARCHING' },
    data: {
      status: 'ACCEPTED',
      acceptedAt: new Date(),
      driverName,
      driverPhone,
      ...(driverId ? { driverId } : {}),
      ...(operatorSeal ? { operatorId: operatorSeal } : {}),
    },
  });
  if (tomado.count === 0) return null; // otro llegó antes

  const updated = await prisma.errand.findUnique({ where: { id: errandId } });
  if (!updated) return null;

  // Marca al conductor en viaje para que el matching geoespacial no le ofrezca
  // otro servicio mientras hace el mandado (se libera al entregar/cancelar).
  if (driverId) {
    await prisma.driver.update({
      where: { id: driverId },
      data: { status: DriverStatus.ON_TRIP },
    });
  }

  const dto = _toDTO(updated, await fichaPorConductor(updated.driverId));
  _notify(errandId, dto);

  // Push FCM en paralelo al WS: el cliente se entera aunque tenga la app cerrada.
  void sendPushToClient(existing.userId, {
    title: 'Mandadero asignado',
    body: `${driverName} se encargará de tu mandado.`,
    data: { type: 'errand_accepted', errandId },
  });
  return dto;
}

export async function updateErrandStatus(
  errandId: string,
  status: ErrandStatus,
  actualCost?: number,
  pin?: string,
): Promise<ClientErrandDTO | null> {
  const existing = await prisma.errand.findUnique({ where: { id: errandId } });
  if (!existing) return null;
  // Un mandado cerrado (entregado o cancelado) no admite más transiciones:
  // evita revivir un cancelado y que un doble "delivered" liquide dos veces.
  //
  // Este `if` se queda para cortar pronto y no pedir el PIN de un mandado ya
  // cerrado, pero NO es la guarda de verdad: entre leerlo aquí y escribirlo
  // más abajo hay una ventana por la que pasan dos peticiones casi simultáneas
  // —un doble toque basta— y las dos liquidarían. La guarda que manda va en el
  // `where` del `updateMany`, donde decide la base de datos.
  if (esEstadoTerminal('errand', existing.status)) return null;

  // Cadena de custodia: SOLO en la entrega. En un mandado el mandadero recoge
  // en un establecimiento cualquiera (farmacia, tienda, oficina) que NO está
  // registrado en la plataforma: nadie allí puede ver ni dictar un PIN, así que
  // exigirlo al recoger dejaría el mandado bloqueado sin salida. Quien recibe sí
  // es el cliente, y su PIN prueba que la entrega ocurrió.
  if (status === 'delivered') {
    assertCustodyPin(existing.deliveryPin, pin, 'entrega');
  }

  const avance = await prisma.errand.updateMany({
    where: {
      id: errandId,
      status: guardaNoTerminal('errand') as { notIn: ErrandStatusDb[] },
    },
    data: {
      status: STATUS_TO_PRISMA[status],
      ...(actualCost !== undefined && { actualCost }),
      ...(status === 'on_the_way' && { pickupPinAt: new Date() }),
      ...(status === 'delivered' && { deliveredAt: new Date(), deliveryPinAt: new Date() }),
    },
  });
  if (avance.count === 0) return null;

  const updated = await prisma.errand.findUnique({ where: { id: errandId } });
  if (!updated) return null;
  const dto = _toDTO(updated, await fichaPorConductor(updated.driverId));
  _notify(errandId, dto);

  if (status === 'delivered') {
    // Liquidación real del mandado: el serviceFee (menos comisión) alimenta la
    // billetera del mandadero, igual que viajes/pedidos/fletes.
    if (existing.driverId) {
      const liq = await liquidacionDeMandado(existing);
      recordCompletedTrip(
        {
          tripId: errandId,
          origin: existing.pickupAddress,
          destination: existing.dropoffAddress,
          grossFare: liq.finalFare,
          netEarning: liq.netEarning,
          completedAt: new Date().toISOString(),
        },
        existing.driverId,
        existing.paymentMethod,
        existing.couponDiscount,
      );
    }
    // De un local: se le pide la nota, que es lo que le arma sus estrellas.
    const local = existing.businessId ? localDeLaCompra(existing.description) : null;
    void sendPushToClient(existing.userId, {
      title: local ? '¡Ya llegó tu pedido!' : 'Mandado entregado',
      body: local
        ? `¿Cómo estuvo ${local}? Califícalo en un toque.`
        : 'Tu mandado fue entregado. ¡Gracias por usar ZIPA!',
      data: { type: 'errand_delivered', errandId },
    });
  }
  return dto;
}

/**
 * El repartidor dice en cuánto entrega.
 *
 * POR QUÉ ES UNA RUTA Y NO UN CÁLCULO. En una compra a un comercio que no está
 * conectado no hay cocina que declare un tiempo de preparación ni ruta que
 * medir hasta que la compra empiece: el cliente no tiene NINGUNA forma de
 * saber cuánto falta, y el único que lo sabe es quien está en el mostrador
 * viendo la fila. Se le pregunta a él.
 *
 * Se puede corregir —la fila se mueve— y cada corrección vuelve a avisar: un
 * tiempo que cambió y no se dijo es peor que no haber prometido nada.
 */
export async function declararEtaDeMandado(
  driverId: string,
  errandId: string,
  minutos: unknown,
): Promise<{ ok: true; minutos: number } | { ok: false; motivo: string }> {
  const eta = saneaEtaDeclarada(minutos);
  if (eta === null) {
    return {
      ok: false,
      motivo: `Di un tiempo entre ${ETA_MINIMO_MIN} y ${ETA_MAXIMO_MIN} minutos.`,
    };
  }

  // Pertenencia y estado en la MISMA escritura: ni el mandado de otro ni uno
  // ya entregado admiten una promesa nueva.
  const avance = await prisma.errand.updateMany({
    where: {
      id: errandId,
      driverId,
      status: guardaNoTerminal('errand') as { notIn: ErrandStatusDb[] },
    },
    data: { etaMinutes: eta, etaSetAt: new Date() },
  });
  if (avance.count === 0) {
    return { ok: false, motivo: 'Este mandado ya no está activo o no es tuyo.' };
  }

  const e = await prisma.errand.findUnique({ where: { id: errandId } });
  if (e) {
    _notify(errandId, _toDTO(e, await fichaPorConductor(e.driverId)));
    void sendPushToClient(e.userId, {
      title: 'Tu mandado va en camino',
      body: `${e.driverName ?? 'Tu repartidor'} lo entrega ${textoEtaDeclarada(eta)}.`,
      data: { type: 'errand_eta', errandId },
      voz: 'mandado_en_camino',
    });
  }
  return { ok: true, minutos: eta };
}

/** «Compra en BETO:» → BETO. Null si no es una compra de una carta. */
export function localDeLaCompra(description: string): string | null {
  return /^Compra en (.+?):/.exec(description)?.[1] ?? null;
}

/**
 * El cliente califica la compra, y la nota le llega al LOCAL. Mismas reglas que
 * `rateClientOrder`: solo el dueño, solo entregada, y se puede corregir.
 *
 * Antes las estrellas de un mandado se quedaban en el teléfono, así que un
 * local que vende por compra no podía tener ninguna.
 */
export async function rateClientErrand(
  clientId: string,
  errandId: string,
  estrellas: unknown,
  comentario: unknown,
): Promise<{ rating: number; businessId: string | null }> {
  const stars = saneaEstrellas(estrellas);
  const comment = saneaComentario(comentario);
  const e = await prisma.errand.findFirst({
    where: { id: errandId, userId: clientId }, select: { status: true, businessId: true },
  });
  if (!e) throw new Error('El pedido no existe.');
  if (e.status !== 'DELIVERED') throw new Error('Solo puedes calificar un pedido que ya te entregaron.');
  await prisma.errand.update({ where: { id: errandId }, data: { rating: stars, ratingComment: comment } });
  return { rating: stars, businessId: e.businessId };
}

/** Como `cancelClientOrder`: devuelve el motivo si no se pudo, o null. */
export async function cancelClientErrand(
  clientId: string,
  errandId: string,
  opts: { porAdmin?: boolean } = {},
): Promise<string | null> {
  const errand = await prisma.errand.findUnique({ where: { id: errandId } });
  if (!errand || errand.userId !== clientId) return 'Ese mandado no existe.';
  const c = estadoDeCancelacion(mandadoACancelar(errand));
  const pasa = opts.porAdmin ? CANCELABLES_POR_ADMIN.errand.includes(errand.status) : c.modo === 'gratis';
  if (!pasa) return c.modo === 'gratis' ? 'Ese mandado ya no se puede cancelar.' : c.motivo;

  // Guard atómico: solo si sigue como se leyó. Si un repartidor lo aceptó o
  // avanzó entre la lectura y el update, la cancelación no aplica.
  const res = await prisma.errand.updateMany({
    where: { id: errandId, userId: clientId, status: errand.status, driverId: errand.driverId },
    data: { status: 'CANCELLED', cancelledBy: opts.porAdmin ? 'admin' : 'cliente' },
  });
  if (res.count === 0) return 'Tu mandado acaba de cambiar de estado. Míralo otra vez antes de cancelar.';
  // Después de cancelar de verdad: un intento rechazado no puede dejar el
  // mandado vivo y sin nadie buscándole repartidor.
  cancelSearchRetry(`errand:${errandId}`);
  await devolverCupon(errandId);

  const updated = await prisma.errand.findUniqueOrThrow({ where: { id: errandId } });
  _notify(errandId, _toDTO(updated, await fichaPorConductor(updated.driverId)));

  // Si ya había mandadero asignado: se le avisa (WS + push, la app ya escucha
  // `errand_cancelled`) y se libera — estaba ON_TRIP desde que aceptó y sin
  // esto quedaba colgado sin recibir nuevos servicios.
  if (errand.status === 'ACCEPTED' && errand.driverId) {
    _errandSendToDriver?.(errand.driverId, { type: 'errand_cancelled', errandId });
    void sendPushToDriver(errand.driverId, {
      title: 'Mandado cancelado',
      body: 'El cliente canceló el mandado que tenías asignado.',
      data: { type: 'errand_cancelled', errandId },
    });
    await liberarConductorSiNoTieneMas(errand.driverId);
  }
  return null;
}

/**
 * Cancela un mandado por decisión del ADMINISTRADOR, sin las restricciones que
 * sí tiene el cliente.
 *
 * `cancelClientErrand` se niega en SHOPPING/ON_THE_WAY, y hace bien: el cliente
 * no puede echarse atrás cuando el mandadero ya compró. Pero el admin que
 * desatasca a un conductor desaparecido está en la situación contraria — el
 * mandado está muerto justamente PORQUE nadie va a entregarlo— y necesita
 * cerrarlo. Sin esta puerta, un mandado en curso con el conductor sin señal se
 * quedaba abierto para siempre.
 */
export async function cancelErrandByAdmin(errandId: string): Promise<boolean> {
  cancelSearchRetry(`errand:${errandId}`);
  const res = await prisma.errand.updateMany({
    where: { id: errandId, status: { in: ['SEARCHING', 'ACCEPTED', 'SHOPPING', 'ON_THE_WAY'] } },
    data: { status: 'CANCELLED', cancelledBy: 'admin' },
  });
  if (res.count === 0) return false;
  await devolverCupon(errandId);

  const updated = await prisma.errand.findUniqueOrThrow({ where: { id: errandId } });
  _notify(errandId, _toDTO(updated, await fichaPorConductor(updated.driverId)));

  if (updated.driverId) {
    _errandSendToDriver?.(updated.driverId, { type: 'errand_cancelled', errandId });
    void sendPushToDriver(updated.driverId, {
      title: 'Mandado cancelado',
      body: 'Soporte canceló el mandado que tenías asignado.',
      data: { type: 'errand_cancelled', errandId },
    });
  }
  return true;
}

/**
 * Mandado visto por SU cliente: incluye los PIN de custodia. `_toDTO` nunca los
 * añade (seguro por defecto: el mismo DTO viaja al mandadero por WS y jamás
 * debe llevar PIN); solo estas vistas del cliente los exponen.
 */
export type ClientErrandWithPinsDTO = ClientErrandDTO & {
  /** PIN que el cliente dicta al mandadero al recibir. No hay PIN de recogida:
   *  el establecimiento de origen no está registrado en la plataforma. */
  deliveryPin?: string;
};

export async function getActiveClientErrand(
  clientId: string,
): Promise<ClientErrandWithPinsDTO | null> {
  const errand = await prisma.errand.findFirst({
    where: {
      userId: clientId,
      status: { in: ['SEARCHING', 'ACCEPTED', 'SHOPPING', 'ON_THE_WAY'] },
    },
    orderBy: { createdAt: 'desc' },
  });
  if (!errand) return null;
  return {
    ..._toDTO(errand, await fichaPorConductor(errand.driverId)),
    deliveryPin: errand.deliveryPin ?? undefined,
  };
}

/**
 * Los mandados del cliente, del más nuevo al más viejo, para «Mis pedidos».
 *
 * Existe por la compra a un local que no atiende directo (sin portal o sin
 * pago): ese pedido se hace como MANDADO, y «Mis pedidos» solo leía la tabla
 * de pedidos — el cliente compraba, recibía y no lo encontraba en ningún
 * historial. El PIN de entrega NO va en la lista: solo lo trae el detalle del
 * mandado abierto, que es donde se dicta.
 */
export async function listClientErrands(
  clientId: string,
  limite = 50,
): Promise<ClientErrandDTO[]> {
  const mandados = await prisma.errand.findMany({
    where: { userId: clientId },
    orderBy: { createdAt: 'desc' },
    take: limite,
  });
  const fichas = await fichasPorConductores(mandados.map((m) => m.driverId));
  return mandados.map((m) => _toDTO(m, (m.driverId && fichas.get(m.driverId)) || {}));
}

export async function getClientErrandById(
  clientId: string,
  errandId: string,
): Promise<ClientErrandWithPinsDTO | null> {
  const errand = await prisma.errand.findUnique({ where: { id: errandId } });
  if (!errand || errand.userId !== clientId) return null;
  return {
    ..._toDTO(errand, await fichaPorConductor(errand.driverId)),
    deliveryPin: errand.deliveryPin ?? undefined,
  };
}

export async function getClientErrandRaw(
  errandId: string,
): Promise<{ clientId: string; driverId: string | null; abierto: boolean } | undefined> {
  const errand = await prisma.errand.findUnique({
    where: { id: errandId },
    select: { userId: true, driverId: true, status: true },
  });
  if (!errand) return undefined;
  return {
    clientId: errand.userId,
    driverId: errand.driverId,
    // Ni entregado ni cancelado: todavía hay alguien haciéndolo.
    abierto: errand.status !== 'DELIVERED' && errand.status !== 'CANCELLED',
  };
}

export function subscribeClientErrand(errandId: string, cb: ErrandCallback): () => void {
  if (!errandListeners.has(errandId)) errandListeners.set(errandId, new Set());
  errandListeners.get(errandId)!.add(cb);
  return () => errandListeners.get(errandId)?.delete(cb);
}

export async function getClientErrandSnapshot(errandId: string): Promise<ClientErrandDTO | null> {
  const errand = await prisma.errand.findUnique({ where: { id: errandId } });
  return errand ? _toDTO(errand, await fichaPorConductor(errand.driverId)) : null;
}

/**
 * Le cuenta a quien esté siguiendo el mandado cómo está ahora. Lo usa el
 * despacho al rendirse: sin esto, el cliente con el WebSocket abierto seguía
 * viendo «buscando» —el aviso solo salía por push— y el mandado parecía
 * colgado para siempre.
 */
export async function avisarEstadoMandado(errandId: string): Promise<void> {
  const dto = await getClientErrandSnapshot(errandId);
  if (dto) _notify(errandId, dto);
}

/**
 * El cliente pide volver a buscar después de que la búsqueda se rindió.
 *
 * Solo el dueño, solo si sigue sin repartidor y solo si de verdad se rindió:
 * reabrir una búsqueda en curso lanzaría un segundo ciclo y el mismo repartidor
 * recibiría la oferta dos veces. Devuelve dónde volver a buscar, o null.
 */
export async function reabrirBusquedaMandado(
  clientId: string,
  errandId: string,
): Promise<{ lat: number; lng: number } | null> {
  const r = await prisma.errand.updateMany({
    where: {
      id: errandId, userId: clientId, status: 'SEARCHING', driverId: null,
      noDriverNotifiedAt: { not: null },
    },
    data: { noDriverNotifiedAt: null },
  });
  if (r.count === 0) return null;
  const e = await prisma.errand.findUnique({
    where: { id: errandId },
    select: { pickupLat: true, pickupLng: true, dropoffLat: true, dropoffLng: true },
  });
  void avisarEstadoMandado(errandId);
  // Sin punto de recogida se busca donde está el cliente, no en Pamplona.
  return {
    lat: e?.pickupLat ?? e?.dropoffLat ?? INTERCITY_CITY_COORDS.pamplona.lat,
    lng: e?.pickupLng ?? e?.dropoffLng ?? INTERCITY_CITY_COORDS.pamplona.lng,
  };
}

export function toErrandRequestDTO(errand: {
  id: string; category: string; description: string; pickupAddress: string;
  dropoffAddress: string; serviceFee: number; purchaseBudget: number | null;
  notes: string | null;
  pickupLat?: number | null; pickupLng?: number | null;
  dropoffLat?: number | null; dropoffLng?: number | null;
  paymentMethod?: string | null;
  hasAlcohol?: boolean;
  couponDiscount?: number | null;
}): ErrandRequestDTO {
  const metodo = metodoPorValor(errand.paymentMethod ?? null);
  const cupon = notaDeCupon(errand.serviceFee, errand.couponDiscount ?? 0);
  return {
    id: errand.id,
    category: (CATEGORY_FROM_PRISMA[errand.category] ?? 'other') as ErrandCategory,
    description: errand.description,
    pickupAddress: errand.pickupAddress,
    dropoffAddress: errand.dropoffAddress,
    serviceFee: errand.serviceFee,
    purchaseBudget: errand.purchaseBudget ?? undefined,
    notes: errand.notes ?? undefined,
    // El punto del local, que hasta ahora se quedaba en la base: sin él la
    // oferta llegaba con el mapa en el centro del pueblo y el repartidor no
    // sabía a dónde ir a comprar.
    ...(errand.pickupLat != null ? { pickupLat: errand.pickupLat } : {}),
    ...(errand.pickupLng != null ? { pickupLng: errand.pickupLng } : {}),
    ...(errand.dropoffLat != null ? { dropoffLat: errand.dropoffLat } : {}),
    ...(errand.dropoffLng != null ? { dropoffLng: errand.dropoffLng } : {}),
    ...(errand.hasAlcohol ? { pideCedula: true } : {}),
    // Con qué le pagan al entregar: el mismo texto que la oferta de un pedido,
    // redactado desde el catálogo. Sin método no se dice nada.
    ...(metodo || cupon
      ? {
          paymentNote: [metodo?.avisoAlConductor ?? 'Te paga en efectivo', cupon].filter(Boolean).join(' · '),
          cobraElRepartidor: metodo ? metodo.quienCobra === 'conductor' : true,
        }
      : {}),
  };
}

/**
 * Datos que el motor de matching necesita para ofrecer un mandado a un
 * conductor: el estado actual (para no ofrecer uno ya aceptado/cancelado) y el
 * DTO `errand_request` que se envía por WebSocket. Devuelve null si no existe.
 */
export async function getErrandOfferInfo(
  errandId: string,
): Promise<{ status: ErrandStatus; dto: ErrandRequestDTO } | null> {
  const errand = await prisma.errand.findUnique({ where: { id: errandId } });
  if (!errand) return null;
  return {
    status: (STATUS_FROM_PRISMA[errand.status] ?? 'searching') as ErrandStatus,
    dto: toErrandRequestDTO(errand),
  };
}
