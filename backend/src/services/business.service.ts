import { randomUUID } from 'crypto';
import { atiendeDirecto } from '../lib/comercio-no-reclamado';
import { Prisma, $Enums } from '@prisma/client';
import {
  OptionGroupDTO,
  Business,
  RegisterBusinessDTO,
  DeliveryOrderSummaryDTO,
  ProductDTO,
  CreateProductDTO,
  UpdateProductDTO,
  SetProductOptionsDTO,
  BusinessSettingsDTO,
  BusinessStatsDTO,
  BusinessPublicDTO,
  BusinessCategory,
} from '../types';
import { prisma } from '../lib/prisma';
import { domicilioDeTienda, domicilioFijo } from '../lib/tarifa-domicilio';
import { leerTramos, precioDelTramo } from '../lib/tarifa-domicilio-distancia';
import { domicilioPorDistancia } from './domicilio-distancia.service';
import { maskPhone } from './safe-contact.service';
import { normalizeColombianPhone } from './auth.service';
import { codigoEsLlaveMaestra } from './otp.service';
import { ClaveError, comprobarClave, emitirPaseClave, leerPaseClave } from './clave-personal.service';
import { ubicarComercio } from './ubicacion-comercio.service';
import { resolverAccesoPortal } from './personal.service';
import { CIUDAD_BASE, filtroDeCiudad, plazaDeCoordenadas } from './municipality.service';
import { conCiudad, valorTarifa } from '../lib/tarifas-ciudad';
import {
  saneaDestinos, destinosDesdeBD, type DestinoEnvio,
} from '../lib/destinos-envio';
import { porcentajeDescuento, rankingMasPedido, saneaPrecioAntes, saneaPromoTienda } from '../lib/vitrina';
import {
  LARGO_FRASE, MAX_FOTOS_LOCAL, paletaDeLocal, saneaColorMarca,
} from '../lib/marca-local';
import { precioVigente, saneaFinDePromo } from '../lib/promo-producto';
import { esAlcohol } from '../lib/alcohol';
import { motivoSinAlcoholEn } from './alcohol.service';
import { anotarInicial, fijarExistencias } from './inventario.service';
import { conservarAgotadas, filtroALaVenta } from '../lib/a-la-venta';
import { estadoCampana, filtroProductosVisibles, ordenarItemsDeCampana } from '../lib/campanas';
import { etiquetaDeGrupo, saneaGrupo } from '../lib/texto-opciones';
import { mismoNombreDeGrupo, seOfreceAlPagar, suenaAAcompanamiento } from '../lib/carta-rol';
import { sugerenciaDeCodigo, type SugerenciaDeCodigo } from '../lib/sugerencia-codigo';
import { reporteDeVentas, ventanaColombiana, type ReporteVentas } from '../lib/reporte-ventas';
import { promedioReputacion } from '../lib/reputacion';
import { limpiarTextoDeCarta, nombreDeProducto } from '../lib/texto-carta';
import { esElMismoNegocio } from '../lib/negocio-duplicado';
import { seDespacha } from '../lib/modo-pedido';
import {
  saneaHorario, estaDentroDelHorario, proximaApertura, horarioEnTexto,
  saneaPausa, enPausa, promoVigente, saneaVigencia, type Franja,
} from '../lib/horario-tienda';

// ─── Enum mappings ─────────────────────────────────────────────────────────────

type PrismaBusinessCategory = $Enums.BusinessCategory;

// `Record<BusinessCategory, …>` a propósito en los dos sentidos: añadir un
// valor al enum sin traducirlo aquí NO COMPILA. Es la misma guarda que ya
// evitó que un estado de pedido nuevo llegara a la app sin traducir.
const CATEGORY_TO_PRISMA: Record<BusinessCategory, PrismaBusinessCategory> = {
  restaurant: 'RESTAURANT',
  supermarket: 'SUPERMARKET',
  pharmacy: 'PHARMACY',
  store: 'STORE',
  liquor: 'LIQUOR',
  butcher: 'BUTCHER',
  other: 'OTHER',
};

const CATEGORY_FROM_PRISMA: Record<PrismaBusinessCategory, BusinessCategory> = {
  RESTAURANT: 'restaurant',
  SUPERMARKET: 'supermarket',
  PHARMACY: 'pharmacy',
  STORE: 'store',
  LIQUOR: 'liquor',
  BUTCHER: 'butcher',
  OTHER: 'other',
};

/**
 * La categoría tal como la lee la app, desde lo que hay en la columna.
 *
 * Tolera una cadena cualquiera —la columna se lee como `string` en varios
 * helpers— y cae a `other`, que es el cajón: un valor que no se reconozca no
 * puede tumbar el listado entero de comercios.
 */
export function categoriaDesdeBD(valor: string): BusinessCategory {
  return CATEGORY_FROM_PRISMA[valor as PrismaBusinessCategory] ?? 'other';
}

/**
 * La categoría de BD a partir de lo que se escribe en un formulario.
 *
 * Devuelve `null` en vez de caer a `OTHER`: cuando el admin se equivoca
 * escribiendo la categoría, meterla en el cajón sin avisar deja un comercio
 * mal clasificado que nadie va a revisar. Lo correcto es decírselo.
 */
export function categoriaDesdeEspanol(
  valor: string | undefined,
): PrismaBusinessCategory | null {
  const v = (valor ?? '').trim().toLowerCase();
  return CATEGORY_TO_PRISMA[v as BusinessCategory] ?? null;
}

const DELIVERY_STATUS_FROM_PRISMA: Record<string, string> = {
  CONFIRMED: 'pending',
  AT_PICKUP: 'at_pickup',
  IN_TRANSIT: 'in_transit',
  DELIVERED: 'delivered',
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function _dbToBusinessInterface(b: {
  id: string; name: string; ownerName: string | null; phone: string | null;
  address: string; category: string; token: string; whatsapp: string | null;
  createdAt: Date; isOpen: boolean; imageUrl: string | null;
  lat?: number | null; lng?: number | null;
  citySlug?: string | null; shipsTo?: unknown;
  unpaidSince?: Date | null;
}): Business {
  return {
    id: b.id,
    name: b.name,
    ownerName: b.ownerName ?? '',
    phone: b.phone ?? '',
    address: b.address,
    category: categoriaDesdeBD(b.category),
    accessToken: b.token,
    whatsapp: b.whatsapp ?? undefined,
    imageUrl: b.imageUrl ?? undefined,
    createdAt: b.createdAt,
    isActive: b.isOpen,
    lat: b.lat ?? undefined,
    lng: b.lng ?? undefined,
    citySlug: b.citySlug ?? null,
    shipsTo: destinosDesdeBD(b.shipsTo),
    pagoPendienteDesde: b.unpaidSince ? b.unpaidSince.toISOString() : null,
  };
}

function _toSummaryDTO(order: {
  id: string; orderRef: string; customerName: string | null; deliveryAddress: string;
  status: string; total: number; createdAt: Date; pickedUpAt: Date | null; deliveredAt: Date | null;
  pickupPhotoUrl: string | null; deliveryPhotoUrl: string | null;
  signatureUrl: string | null; signedByName: string | null; signedAt: Date | null;
  driverName: string | null; driverPhone: string | null; pickupPin?: string | null;
}): DeliveryOrderSummaryDTO {
  const hasPickupProof = !!order.pickupPhotoUrl;
  // Derivado del archivo, nunca de un flag guardado: si fueran dos datos,
  // acabarían diciendo que hay firma donde no la hay.
  const hasSignature = !!order.signatureUrl;
  const hasDeliveryProof = !!order.deliveryPhotoUrl || hasSignature;
  return {
    id: order.id,
    orderRef: order.orderRef,
    customerName: order.customerName ?? '',
    customerAddress: order.deliveryAddress,
    status: (DELIVERY_STATUS_FROM_PRISMA[order.status] ?? 'pending') as DeliveryOrderSummaryDTO['status'],
    grossFare: order.total,
    createdAt: order.createdAt.toISOString(),
    pickedUpAt: order.pickedUpAt?.toISOString(),
    deliveredAt: order.deliveredAt?.toISOString(),
    pickupPhotoUrl: order.pickupPhotoUrl ?? undefined,
    deliveryPhotoUrl: order.deliveryPhotoUrl ?? undefined,
    // PIN que el negocio dicta al repartidor para entregarle el pedido. Este
    // portal es del dueño del negocio (token propio); el repartidor no lo ve.
    pickupPin: order.pickupPin ?? undefined,
    hasSignature,
    signatureUrl: order.signatureUrl ?? undefined,
    signedByName: order.signedByName ?? undefined,
    signedAt: order.signedAt?.toISOString(),
    driverName: order.driverName ?? '',
    // Privacy: the driver's real number is never exposed to the business.
    driverPhone: maskPhone(order.driverPhone) ?? '',
    contactChannel: 'in_app_chat',
    maskedPhone: maskPhone(order.driverPhone),
    hasPickupProof,
    hasDeliveryProof,
    hasFullCustody: hasPickupProof && hasDeliveryProof,
  };
}

/**
 * El negocio de este teléfono que ya se llama igual, o `null`.
 *
 * Solo caza el doble envío del mismo formulario: mismo teléfono Y mismo
 * nombre. Un dueño con dos locales distintos («Pieros» y «Pieros Pizza») sigue
 * pudiendo registrar los dos.
 */
async function _negocioYaRegistrado(
  telefono: string,
  nombre: string,
): Promise<Business | null> {
  const normal = normalizeColombianPhone(telefono);
  const ultimos4 = normal.slice(-4);
  if (!/^\d{4}$/.test(ultimos4)) return null;

  const candidatos = await prisma.business.findMany({
    where: { phone: { endsWith: ultimos4 } },
    take: 50,
  });
  const yaEsta = candidatos.find(
    (b) =>
      normalizeColombianPhone(b.phone ?? '') === normal &&
      esElMismoNegocio(b.name, nombre),
  );
  return yaEsta ? _dbToBusinessInterface(yaEsta) : null;
}

// ─── Service ──────────────────────────────────────────────────────────────────

const service = {
  // ── Business registration ────────────────────────────────────────────────

  async registerBusiness(dto: RegisterBusinessDTO): Promise<Business> {
    // Un segundo toque en «Registrar» NO crea un segundo negocio.
    //
    // La ruta es pública y se usa desde un celular con mala señal: sin esta
    // comprobación quedaban dos portales con enlaces distintos, el dueño
    // cargaba el catálogo en uno y los clientes pedían en el otro, vacío.
    // Se devuelve el que ya existe en vez de rechazar: quien pulsó dos veces
    // quiere su portal, no un error.
    //
    // El criterio de teléfono es EL MISMO de `findBusinessesByPhone` —últimos
    // cuatro dígitos y comparación normalizada— porque el teléfono se guardó
    // como lo escribió el dueño. Con dos criterios, el registro diría «ya lo
    // tienes» y la recuperación no lo encontraría.
    const yaRegistrado = await _negocioYaRegistrado(dto.phone, dto.name);
    if (yaRegistrado) return yaRegistrado;

    const token = randomUUID().replace(/-/g, '').slice(0, 12);
    // Coordenadas desde la dirección escrita: sin ellas, el despacho de sus
    // pedidos se ancla al centro del pueblo y el cliente no ve dónde está el
    // negocio en el mapa. Best-effort puro: si no hay llave de Google o la
    // dirección no se resuelve, el registro continúa igual (el dueño puede
    // fijar el punto después desde Ajustes).
    //
    // CON la ciudad que declara el dueño: sin ella Google resolvía la dirección
    // en cualquier ciudad del país y el negocio quedaba a cientos de
    // kilómetros. Un punto lejos de su ciudad no se guarda. La plaza sale del
    // MISMO resolutor que la de viajes y conductores (`plazaDeCoordenadas`).
    const ubicacion = await ubicarComercio(dto.address, dto.city);
    const geo = ubicacion.lat != null && ubicacion.lng != null
      ? { lat: ubicacion.lat, lng: ubicacion.lng }
      : null;
    const citySlug = ubicacion.citySlug;
    const biz = await prisma.business.create({
      data: {
        name: dto.name,
        ownerName: dto.ownerName,
        phone: dto.phone,
        address: dto.address,
        category: CATEGORY_TO_PRISMA[dto.category] ?? 'OTHER',
        whatsapp: dto.whatsapp ?? null,
        lat: geo?.lat ?? null,
        lng: geo?.lng ?? null,
        citySlug,
        token,
        isOpen: true,
      },
    });
    return _dbToBusinessInterface(biz);
  },

  // ── Auth via access token ─────────────────────────────────────────────────

  /**
   * El negocio de un enlace de portal: el del dueño O el de una persona de su
   * equipo. Que el rol pueda hacer lo que pide lo decide antes el guardia de
   * las rutas (`permisos-portal`); aquí solo se resuelve de qué negocio es.
   */
  async getBusinessByToken(token: string): Promise<Business> {
    const biz = (await resolverAccesoPortal(token))?.business ?? null;
    if (!biz) throw new Error(`Business not found for token: ${token}`);
    if (!biz.isOpen) throw new Error('Business account is not active');
    return _dbToBusinessInterface(biz);
  },

  async getBusinessById(id: string): Promise<Business> {
    const biz = await prisma.business.findUnique({ where: { id } });
    if (!biz) throw new Error(`Business ${id} not found`);
    return _dbToBusinessInterface(biz);
  },

  // ── Orders ────────────────────────────────────────────────────────────────

  async getTodayOrdersForBusiness(businessId: string): Promise<DeliveryOrderSummaryDTO[]> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const orders = await prisma.order.findMany({
      // `mode: 'DELIVERY'` es obligatorio aquí: un pedido en mesa también tiene
      // `userId: null` (el comensal no necesita cuenta), así que sin el filtro
      // saldría en esta lista Y en la de pedidos online — el mismo plato
      // contado dos veces en el portal y en las cifras del día.
      where: { businessId, createdAt: { gte: today }, userId: null, mode: 'DELIVERY' },
      orderBy: { createdAt: 'desc' },
    });
    return orders.map(_toSummaryDTO);
  },

  async getOrderDetail(orderId: string, businessId: string): Promise<DeliveryOrderSummaryDTO> {
    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new Error(`Order ${orderId} not found`);
    if (order.businessId !== businessId) throw new Error('Order does not belong to this business');
    return _toSummaryDTO(order);
  },

  // ── Stats ─────────────────────────────────────────────────────────────────

  /**
   * Las cifras del día del dueño.
   *
   * `delivered`, `inTransit` y la custodia son de DOMICILIO: salen de
   * `getTodayOrdersForBusiness`, que filtra por `mode: 'DELIVERY'`. Los de mesa
   * van aparte y por eso se cuentan con su propia consulta.
   *
   * Contarlos juntos fue el defecto que esto corrige: al separar la lista para
   * que un pedido en mesa no saliera dos veces, «Entregados» dejó de contarlos
   * mientras «En preparación» —que sale de otra lista— los seguía contando. El
   * dueño veía dos números del mismo día que no cuadraban entre sí.
   *
   * Y va el DINERO, que es lo que de verdad quiere saber: cuánto vendió en el
   * salón y cuánto a domicilio. El total de mesa no incluye domicilio porque
   * ahí no se cobra ninguno.
   */
  async getDayStats(businessId: string) {
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);

    const [orders, mesa] = await Promise.all([
      this.getTodayOrdersForBusiness(businessId),
      prisma.order.findMany({
        where: { businessId, createdAt: { gte: hoy }, mode: 'DINE_IN' },
        select: { status: true, total: true },
      }),
    ]);
    const delivered = orders.filter((o) => o.status === 'delivered');
    const fullCustody = delivered.filter((o) => o.hasFullCustody).length;

    // Lo vendido: lo entregado a domicilio y lo servido en mesa. Lo cancelado
    // no se cuenta —nadie lo pagó— y lo que está en curso tampoco, porque
    // todavía puede caerse.
    const servidosEnMesa = mesa.filter((o) => o.status === 'DELIVERED');
    const ventaSalon = servidosEnMesa.reduce((s, o) => s + o.total, 0);
    const ventaDomicilio = delivered.reduce((s, o) => s + o.grossFare, 0);

    return {
      total: orders.length,
      pending: orders.filter((o) => o.status === 'pending' || o.status === 'at_pickup').length,
      inTransit: orders.filter((o) => o.status === 'in_transit').length,
      delivered: delivered.length,
      fullCustodyRate: delivered.length === 0 ? 0 : fullCustody / delivered.length,
      // ── Salón ──────────────────────────────────────────────────────────────
      /** Pedidos de mesa de hoy, en cualquier estado. */
      enMesa: mesa.length,
      /** De esos, los que ya salieron a la mesa. */
      servidosEnMesa: servidosEnMesa.length,
      /** De mesa, esperando o cocinándose. */
      enMesaEnCurso: mesa.filter((o) => o.status === 'PENDING' || o.status === 'PREPARING').length,
      ventaSalon,
      ventaDomicilio,
    };
  },
};

export function getBusinessService() {
  return service;
}

// ─── Public helpers used by client.service ────────────────────────────────────

/**
 * El producto como lo ve el CLIENTE. Un plato fuerte marcado por error como
 * «se ofrece al pagar» no se le ofrece; el portal sí ve la marca, para que el
 * dueño la quite.
 */
function _productoPublico(p: Parameters<typeof _productToDTO>[0]): ProductDTO {
  const { addonIgnorado, ...dto } = _productToDTO(p);
  return addonIgnorado ? { ...dto, suggestAsAddon: false } : dto;
}

// Mapper compartido Product (Prisma) → ProductDTO. Centraliza `imageUrl` para
// que ninguna respuesta olvide la foto del producto.
function _productToDTO(p: {
  id: string;
  businessId: string;
  name: string;
  description: string | null;
  price: number;
  compareAtPrice?: number | null;
  category: string;
  imageUrl: string | null;
  isAvailable: boolean;
  sortOrder?: number;
  barcode?: string | null;
  sku?: string | null;
  stock?: number | null;
  unit?: string | null;
  brand?: string | null;
  promoUntil?: Date | string | null;
  model?: string | null;
  warrantyMonths?: number | null;
  photos?: { id: string; url: string }[];
  suggestAsAddon?: boolean;
  campaignId?: string | null;
  campaignOnly?: boolean;
  campaign?: { title: string } | null;
  isAlcohol?: boolean | null;
  business?: { category: string } | null;
  gruposOpciones?: {
    group: {
      id: string;
      name: string;
      required: boolean;
      minSelect: number;
      maxSelect: number;
      options: { id: string; name: string; priceDelta: number; isAvailable: boolean; stockUnits?: number | null }[];
    };
  }[];
}): ProductDTO {
  // El precio que SE COBRA ahora. Es la misma función que usa la caja
  // (`order-lines.service`): con una promoción vencida, `price` todavía
  // guarda el rebajado, y si cada lado lo resolviera por su cuenta la
  // pantalla y el cobro acabarían diciendo cosas distintas.
  const v = precioVigente(p);
  return {
    id: p.id,
    businessId: p.businessId,
    name: p.name,
    description: p.description ?? '',
    price: v.precio,
    category: p.category,
    imageUrl: p.imageUrl ?? undefined,
    isAvailable: p.isAvailable,
    sortOrder: p.sortOrder ?? 0,
    // Sin promoción viva no se tacha nada: un precio tachado que ya no rige
    // anuncia un descuento que la caja no va a aplicar.
    compareAtPrice: v.antes ?? undefined,
    promoUntil: (v.enPromo && p.promoUntil) ? new Date(p.promoUntil).toISOString() : undefined,
    // El porcentaje se calcula UNA vez, aquí: si cada pantalla lo derivara,
    // acabarían redondeando distinto y el «-46 %» del listado no coincidiría
    // con el del detalle.
    descuentoPct: porcentajeDescuento(v.precio, v.antes) ?? undefined,
    barcode: p.barcode ?? undefined,
    sku: p.sku ?? undefined,
    stock: p.stock ?? undefined,
    unit: p.unit ?? undefined,
    brand: p.brand ?? undefined,
    model: p.model ?? undefined,
    warrantyMonths: p.warrantyMonths ?? undefined,
    images: (p.photos ?? []).map((ph) => ({ id: ph.id, url: ph.url })),
    suggestAsAddon: p.suggestAsAddon ?? false,
    ...(esAlcohol(p, p.business?.category) ? { alcohol: true } : {}),
    ...(typeof p.isAlcohol === 'boolean' ? { isAlcohol: p.isAlcohol } : {}),
    ...(p.campaignId
      ? {
          campaignId: p.campaignId,
          campaignOnly: p.campaignOnly ?? true,
          ...(p.campaign ? { campaignTitle: p.campaign.title } : {}),
        }
      : {}),
    pareceAcompanamiento: suenaAAcompanamiento(p.name, p.category ?? ''),
    ...(p.suggestAsAddon && !seOfreceAlPagar(p.name, p.category ?? '') ? { addonIgnorado: true } : {}),
    optionGroups: (p.gruposOpciones ?? []).map(({ group: g }) => ({
      id: g.id,
      name: g.name,
      required: g.required,
      minSelect: g.minSelect,
      maxSelect: g.maxSelect,
      label: etiquetaDeGrupo(g),
      options: g.options.map((o) => ({
        id: o.id,
        name: o.name,
        priceDelta: o.priceDelta,
        isAvailable: o.isAvailable,
        // El editor reescribe las opciones al guardar: sin devolverlo aquí, un
        // six pack volvería a descontar una sola unidad.
        ...(o.stockUnits != null && { stockUnits: o.stockUnits }),
      })),
    })),
  };
}

/**
 * ¿La tienda está recibiendo pedidos AHORA?
 *
 * Tres condiciones, y las tres tienen que darse. Vive en una sola función
 * porque la usan la vitrina, el detalle y —lo que importa— la creación del
 * pedido: si la pantalla y la caja lo decidieran por separado, el cliente
 * vería «cerrado» y aun así podría pedir, o al revés.
 */
export function tiendaRecibiendo(b: {
  acceptingOrders: boolean;
  hours?: unknown;
  pausedUntil?: Date | null;
}, ahora = new Date()): { abierta: boolean; motivo: string | null } {
  if (!b.acceptingOrders) return { abierta: false, motivo: 'No está recibiendo pedidos' };
  if (enPausa(b.pausedUntil, ahora)) {
    return { abierta: false, motivo: 'Pausado temporalmente' };
  }
  const franjas = _franjas(b.hours);
  if (!estaDentroDelHorario(franjas, ahora)) {
    return { abierta: false, motivo: proximaApertura(franjas, ahora) ?? 'Cerrado ahora' };
  }
  return { abierta: true, motivo: null };
}

/**
 * Lo que la vitrina dice del estado de la tienda: si recibe, por qué no, su
 * horario y su promoción — con la promoción CALLADA si no está vigente,
 * porque anunciar una que ya venció es prometer lo que la caja no aplica.
 */
function _estadoVitrina(b: {
  acceptingOrders: boolean; hours: unknown; pausedUntil: Date | null;
  pauseReason: string | null; openingHours: string | null;
  promoMinAmount: number | null; promoDiscount: number | null;
  promoFrom: Date | null; promoUntil: Date | null;
  claimed?: boolean; unpaidSince?: Date | null;
}) {
  const estado = tiendaRecibiendo(b);
  const franjas = _franjas(b.hours);
  const vigente = promoVigente(b.promoFrom, b.promoUntil);
  return {
    isOpen: estado.abierta,
    cerradoMotivo: estado.abierta ? undefined : (b.pauseReason || estado.motivo || undefined),
    // Si el local es nuestro cliente o si la ficha la abrimos nosotros desde
    // una foto de su carta. Sale de AQUÍ, el mismo sitio del que sale si está
    // abierta, para que la lista y el detalle no puedan contradecirse: uno
    // diciendo «precios de referencia» y el otro cobrando como si fueran
    // firmes es exactamente la queja que esto quiere evitar.
    //
    // Y no es el `claimed` de la base sino si le llegan los pedidos: un local
    // con el plan sin pagar se enseña igual que uno sin reclamar (precios de
    // referencia, compra por mandado). La app lleva tiempo leyendo este campo
    // así, de modo que las apps instaladas lo respetan sin actualizar nada.
    claimed: atiendeDirecto({ claimed: b.claimed ?? true, unpaidSince: b.unpaidSince ?? null }),
    // El horario en texto sale del estructurado si lo hay; si no, del campo
    // libre de siempre, que es lo único que tienen los negocios ya registrados.
    openingHours: horarioEnTexto(franjas) || b.openingHours || undefined,
    hours: franjas.length ? franjas : undefined,
    promoMinAmount: vigente ? (b.promoMinAmount ?? undefined) : undefined,
    promoDiscount: vigente ? (b.promoDiscount ?? undefined) : undefined,
  };
}

/** El horario guardado como JSON, tolerando basura sin reventar. */
function _franjas(hours: unknown): Franja[] {
  if (!Array.isArray(hours)) return [];
  try {
    return saneaHorario(hours);
  } catch {
    // Un horario corrupto en la base NO puede cerrar una tienda: se ignora y
    // la tienda queda como estaba antes de tener horario.
    return [];
  }
}

/**
 * Marca los productos que más se piden en ESA tienda.
 *
 * Sale de las líneas de pedidos ya entregados: es un dato real, no una
 * curaduría. Si la tienda no ha vendido lo suficiente, `rankingMasPedido`
 * devuelve vacío y no se marca nada — un «#1 más pedido» sobre tres unidades
 * solo dice qué compró la última persona que entró.
 *
 * Best-effort: si la consulta falla, la carta sale sin insignias en vez de no
 * salir. Es adorno, no el pedido.
 */
async function _conMasPedido(businessId: string, productos: ProductDTO[]): Promise<ProductDTO[]> {
  try {
    const filas = await prisma.orderLine.groupBy({
      by: ['productId'],
      where: { order: { businessId, status: 'DELIVERED' } },
      _sum: { quantity: true },
    });
    const unidades = new Map<string, number>();
    for (const f of filas) {
      // `productId` es opcional en la línea: un producto borrado deja la línea
      // con su nombre pero sin referencia, y esa venta ya no se le puede
      // atribuir a nada que siga en la carta.
      if (f.productId) unidades.set(f.productId, f._sum?.quantity ?? 0);
    }
    const puestos = new Map(
      rankingMasPedido(unidades).map((r) => [r.productId, r.puesto]),
    );
    if (puestos.size === 0) return productos;
    return productos.map((p) =>
      puestos.has(p.id) ? { ...p, masPedidoPuesto: puestos.get(p.id) } : p,
    );
  } catch {
    return productos;
  }
}

// Incluir galería y grupos de opciones ordenados en cada consulta de producto.
const _photoInclude = {
  photos: { orderBy: { sortOrder: 'asc' as const } },
  campaign: { select: { title: true } },
  // El rubro del local decide si un producto sin marcar es licor (`esAlcohol`).
  business: { select: { category: true } },
  // Los grupos cuelgan del NEGOCIO y el plato los adjunta, así que se leen por
  // el puente. El orden es el del plato (`ProductOptionGroup.sortOrder`), que
  // puede no ser el de la biblioteca: en una hamburguesa el tamaño va primero
  // y en un jugo no hay tamaño.
  gruposOpciones: {
    orderBy: { sortOrder: 'asc' as const },
    include: {
      group: { include: { options: { orderBy: { sortOrder: 'asc' as const } } } },
    },
  },
};

export async function getProductsForBusiness(businessId: string): Promise<ProductDTO[]> {
  const products = await prisma.product.findMany({
    // Lo especial de una campaña que no rige NO existe para el cliente
    // (`lib/campanas.ts`): la misma regla que aplica la caja.
    where: { businessId, ...filtroALaVenta(), ...filtroProductosVisibles() },
    orderBy: { createdAt: 'asc' },
    include: _photoInclude,
  });
  const dtos = products.map(_productoPublico);
  if (!dtos.some((d) => d.alcohol)) return dtos;
  const b = await prisma.business.findUnique({ where: { id: businessId }, select: { citySlug: true } });
  return (await motivoSinAlcoholEn(b?.citySlug)) ? dtos.filter((d) => !d.alcohol) : dtos;
}

/**
 * Lo que un local enseña cuando NO se puede vender licor (ley seca u horario):
 * la carta sale sin él y la licorera, cerrada con el motivo. Es la misma regla
 * que aplica la caja (`resolverLineasDePedido`).
 */
function _segunAlcohol<T extends { isOpen: boolean; cerradoMotivo?: string | undefined; products: ProductDTO[] }>(
  negocio: T,
  categoria: string,
  motivo: string | null,
): T {
  if (!motivo) return negocio;
  const products = negocio.products.filter((p) => !p.alcohol);
  return categoria === 'LIQUOR' && negocio.isOpen
    ? { ...negocio, products, isOpen: false, cerradoMotivo: motivo }
    : { ...negocio, products };
}

/**
 * Reordena la carta. Devuelve el catálogo ya ordenado.
 *
 * El `businessId` va en el `where` de cada actualización, no en una
 * comprobación previa: así un token no puede reordenar —ni tocar— el catálogo
 * de otro negocio ni aunque acierte con un id ajeno. Los ids que no sean suyos
 * simplemente no afectan filas.
 *
 * Todo en una transacción: media carta reordenada es peor que ninguna, porque
 * el dueño no sabría qué quedó donde.
 */
export async function reorderBusinessProducts(
  businessId: string,
  orden: Array<{ id: string; sortOrder: number }>,
): Promise<ProductDTO[]> {
  await prisma.$transaction(
    orden.map((o) =>
      prisma.product.updateMany({
        where: { id: o.id, businessId },
        data: { sortOrder: o.sortOrder },
      }),
    ),
  );
  return getManagedProductsForBusiness(businessId);
}

// Catálogo COMPLETO para gestión (incluye no disponibles). Solo para el portal.
export async function getManagedProductsForBusiness(businessId: string): Promise<ProductDTO[]> {
  const products = await prisma.product.findMany({
    where: { businessId },
    // El dueño tiene que ver su carta en el MISMO orden en que la ve el
    // cliente; si no, ordenarla a ciegas es imposible.
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    include: _photoInclude,
  });
  return products.map(_productToDTO);
}

export async function getProductById(productId: string): Promise<ProductDTO | undefined> {
  const p = await prisma.product.findUnique({
    where: { id: productId },
    include: _photoInclude,
  });
  if (!p) return undefined;
  return _productToDTO(p);
}

// ─── Galería de fotos del producto ────────────────────────────────────────────

async function _assertProductOwnership(businessId: string, productId: string): Promise<void> {
  const existing = await prisma.product.findUnique({ where: { id: productId } });
  if (!existing || existing.businessId !== businessId) {
    throw new Error('Producto no encontrado.');
  }
}

/** Agrega una foto a la galería del producto. Devuelve el producto actualizado. */
export async function addProductPhoto(
  businessId: string,
  productId: string,
  url: string,
): Promise<ProductDTO> {
  await _assertProductOwnership(businessId, productId);
  const count = await prisma.productPhoto.count({ where: { productId } });
  await prisma.productPhoto.create({
    data: { productId, url, sortOrder: count },
  });
  const p = await prisma.product.findUnique({ where: { id: productId }, include: _photoInclude });
  return _productToDTO(p!);
}

/** Elimina una foto de la galería del producto. */
export async function deleteProductPhoto(
  businessId: string,
  productId: string,
  photoId: string,
): Promise<ProductDTO> {
  await _assertProductOwnership(businessId, productId);
  await prisma.productPhoto.deleteMany({ where: { id: photoId, productId } });
  const p = await prisma.product.findUnique({ where: { id: productId }, include: _photoInclude });
  return _productToDTO(p!);
}

// ─── Variantes / opciones del producto ────────────────────────────────────────

/**
 * Reemplaza TODAS las opciones del producto por la estructura recibida (el
 * portal edita todo y guarda de una vez). Borra los grupos existentes (cascade
 * borra sus opciones) y recrea. Devuelve el producto actualizado.
 */
export async function setProductOptions(
  businessId: string,
  productId: string,
  dto: SetProductOptionsDTO,
): Promise<ProductDTO> {
  await _assertProductOwnership(businessId, productId);

  const saneados: Array<{ id?: string; grupo: ReturnType<typeof _grupoSanoOFalla>; enviadas: OpcionesEnviadas }> = [];
  for (const g of dto.groups ?? []) {
    saneados.push({ ...(g.id ? { id: g.id } : {}), grupo: _grupoSanoOFalla(g), enviadas: g.options });
  }

  // Un id que no sea de este negocio no se toca: con el id de otro local se
  // podrían reescribir sus precios desde aquí.
  const ajenos = saneados.filter((x) => x.id).map((x) => x.id!);
  if (ajenos.length > 0) {
    const mios = await prisma.optionGroup.count({
      where: { id: { in: ajenos }, businessId },
    });
    if (mios !== new Set(ajenos).size) {
      throw new Error('Uno de los grupos no es de este negocio.');
    }
  }

  await prisma.$transaction(async (tx) => {
    const adjuntar: string[] = [];
    for (const { id, grupo, enviadas } of saneados) {
      if (id) {
        const options = await _opcionesConservando(tx, id, grupo.options, enviadas);
        // Editar un grupo COMPARTIDO lo cambia en todos los platos que lo
        // usan. Es justo lo que se quiere —el precio del aguacate vive en un
        // sitio— y por eso el portal avisa antes de guardar.
        await tx.optionGroup.update({
          where: { id },
          data: {
            name: grupo.name,
            required: grupo.required,
            minSelect: grupo.minSelect,
            maxSelect: grupo.maxSelect,
            options: {
              deleteMany: {},
              create: options.map((o, oi) => ({ ...o, sortOrder: oi })),
            },
          },
        });
        adjuntar.push(id);
      } else {
        const creado = await tx.optionGroup.create({
          data: {
            businessId,
            name: grupo.name,
            required: grupo.required,
            minSelect: grupo.minSelect,
            maxSelect: grupo.maxSelect,
            options: { create: grupo.options.map((o, oi) => ({ ...o, sortOrder: oi })) },
          },
        });
        adjuntar.push(creado.id);
      }
    }

    // Los que el plato deja de usar se DESADJUNTAN, no se borran: puede
    // usarlos otro plato, y aunque no, siguen en la biblioteca para volver a
    // ponerlos. Borrarlos aquí haría perder un grupo de treinta adiciones por
    // haberlo quitado de un solo producto.
    await tx.productOptionGroup.deleteMany({ where: { productId } });
    for (const [i, groupId] of adjuntar.entries()) {
      await tx.productOptionGroup.create({ data: { productId, groupId, sortOrder: i } });
    }
  });

  const p = await prisma.product.findUnique({ where: { id: productId }, include: _photoInclude });
  return _productToDTO(p!);
}

type OpcionesEnviadas = ReadonlyArray<{ id?: string; name?: string }>;

/** Las opciones a guardar, sin devolver a la carta lo que está agotado. */
async function _opcionesConservando(
  db: Prisma.TransactionClient,
  groupId: string,
  nuevas: ReturnType<typeof _grupoSanoOFalla>['options'],
  enviadas: OpcionesEnviadas,
) {
  const actuales = await db.productOption.findMany({
    where: { groupId }, select: { id: true, name: true, isAvailable: true },
  });
  return conservarAgotadas(nuevas, enviadas, actuales);
}

/** Sanea y lanza con el motivo en español, que es lo que lee el dueño. */
function _grupoSanoOFalla(g: SetProductOptionsDTO['groups'][number]) {
  const r = saneaGrupo(g);
  if ('error' in r) throw new Error(r.error);
  return r.grupo;
}

// ─── La biblioteca de adiciones del negocio ──────────────────────────────────
//
// POR QUÉ EXISTE. Antes un grupo colgaba de un plato, así que las once
// «ADICIONALES» de una carta de doce arepas eran 132 filas escritas a mano, y
// subir el aguacate pedía tocar doce sitios. Aquí el grupo se crea UNA vez y
// los platos lo adjuntan.

/** Los grupos del negocio con en cuántos platos se usa cada uno. */
export async function listOptionGroups(businessId: string): Promise<OptionGroupDTO[]> {
  const grupos = await prisma.optionGroup.findMany({
    where: { businessId },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    include: {
      options: { orderBy: { sortOrder: 'asc' } },
      _count: { select: { usos: true } },
    },
  });
  return grupos.map((g) => ({
    id: g.id,
    name: g.name,
    required: g.required,
    minSelect: g.minSelect,
    maxSelect: g.maxSelect,
    label: etiquetaDeGrupo(g),
    usedBy: g._count.usos,
    options: g.options.map((o) => ({
      id: o.id,
      name: o.name,
      priceDelta: o.priceDelta,
      isAvailable: o.isAvailable,
      ...(o.stockUnits != null && { stockUnits: o.stockUnits }),
    })),
  }));
}

/** Crea o actualiza un grupo de la biblioteca, sin tocar a qué platos va. */
export async function upsertOptionGroup(
  businessId: string,
  groupId: string | undefined,
  dto: SetProductOptionsDTO['groups'][number],
): Promise<OptionGroupDTO[]> {
  const grupo = _grupoSanoOFalla(dto);
  const datos = {
    name: grupo.name,
    required: grupo.required,
    minSelect: grupo.minSelect,
    maxSelect: grupo.maxSelect,
  };
  if (groupId) {
    // `updateMany` con businessId en el where: el id de otro local no entra.
    const tocadas = await prisma.optionGroup.updateMany({
      where: { id: groupId, businessId },
      data: datos,
    });
    if (tocadas.count === 0) throw new Error('Ese grupo no existe en este negocio.');
    const options = await _opcionesConservando(prisma, groupId, grupo.options, dto.options);
    await prisma.productOption.deleteMany({ where: { groupId } });
    await prisma.productOption.createMany({
      data: options.map((o, i) => ({ ...o, groupId, sortOrder: i })),
    });
  } else {
    await prisma.optionGroup.create({
      data: {
        businessId,
        ...datos,
        options: { create: grupo.options.map((o, i) => ({ ...o, sortOrder: i })) },
      },
    });
  }
  return listOptionGroups(businessId);
}

/** Borra un grupo de la biblioteca; se cae solo de los platos que lo usaban. */
export async function deleteOptionGroup(
  businessId: string,
  groupId: string,
): Promise<OptionGroupDTO[]> {
  const borradas = await prisma.optionGroup.deleteMany({ where: { id: groupId, businessId } });
  if (borradas.count === 0) throw new Error('Ese grupo no existe en este negocio.');
  return listOptionGroups(businessId);
}

/**
 * Adjunta un grupo a TODOS los platos de una sección.
 *
 * Es la acción que de verdad ahorra la tarde: las once adiciones a las doce
 * arepas en un toque. Se escriben las filas de una vez, EXPLÍCITAMENTE, en vez
 * de guardar «este grupo aplica a la categoría X» — porque entonces un plato
 * que cambia de sección perdería sus adiciones sin que nadie lo tocara, y eso
 * no se nota hasta que un cliente no puede pedir el aguacate.
 *
 * Devuelve a cuántos platos se añadió (los que ya lo tenían no cuentan).
 */
export async function applyOptionGroupToCategory(
  businessId: string,
  groupId: string,
  categoria: string,
): Promise<{ anadidos: number; total: number }> {
  const grupo = await prisma.optionGroup.findFirst({ where: { id: groupId, businessId } });
  if (!grupo) throw new Error('Ese grupo no existe en este negocio.');

  const where = categoria.trim()
    ? { businessId, category: categoria.trim() }
    : { businessId };
  const productos = await prisma.product.findMany({ where, select: { id: true } });
  if (productos.length === 0) throw new Error('Esa sección no tiene productos.');

  const yaLoTienen = new Set(
    (await prisma.productOptionGroup.findMany({
      where: { groupId, productId: { in: productos.map((p) => p.id) } },
      select: { productId: true },
    })).map((r) => r.productId),
  );
  const faltan = productos.filter((p) => !yaLoTienen.has(p.id));

  if (faltan.length > 0) {
    // `sortOrder` al final: el grupo nuevo se añade DEBAJO de los que el plato
    // ya tenía, que es donde el dueño espera encontrarlo.
    await prisma.productOptionGroup.createMany({
      data: faltan.map((p) => ({ productId: p.id, groupId, sortOrder: 99 })),
      skipDuplicates: true,
    });
  }
  return { anadidos: faltan.length, total: productos.length };
}

/**
 * Lo que la carta por foto deja hecho DESPUÉS de crear los productos: marca
 * los acompañamientos y monta los adicionales en la biblioteca, adjuntos a sus
 * platos.
 *
 * LOS ADICIONALES NO SON PRODUCTOS. «Queso 3.000» como producto suelto se
 * podría pedir solo, a domicilio, y la cocina recibiría «un queso» sin saber
 * de qué plato. Por eso cada sección de adicionales es UN grupo de la
 * biblioteca (opcional, «hasta N») que los platos adjuntan.
 *
 * SI EL GRUPO YA EXISTE con ese nombre —el dueño volvió a subir la carta, o ya
 * lo había armado a mano— se le AÑADEN las opciones que le falten y nada más:
 * no se le cambia ningún precio. Reescribirlo pisaría lo que el dueño corrigió
 * a mano; duplicarlo dejaría dos «Adicionales» en cada plato.
 *
 * Los grupos llegan YA saneados por la ruta, antes de crear nada.
 */
export async function aplicarRolesDeCarta(
  businessId: string,
  datos: {
    acompanamientoIds: string[];
    platos: Array<{ id: string; seccion: string }>;
    grupos: Array<{ nombre: string; opciones: Array<{ nombre: string; precio: number }>; aplicarA: string[] }>;
    /** Todo lo creado (platos y acompañamientos): a ellos van las guarniciones. */
    productos?: Array<{ id: string; seccion: string }>;
    /** Lo que viene con el plato y se escoge: grupos OBLIGATORIOS. */
    guarniciones?: Array<{
      nombre: string;
      opciones: Array<{ nombre: string; precio: number }>;
      required: true;
      minSelect: number;
      maxSelect: number;
      aplicarA: string[];
    }>;
  },
): Promise<{
  acompanamientos: number;
  grupos: number;
  opcionesNuevas: number;
  platosConAdicionales: number;
  gruposGuarnicion: number;
  platosConGuarnicion: number;
}> {
  let acompanamientos = 0;
  if (datos.acompanamientoIds.length > 0) {
    // `businessId` en el where: un id que no sea de este local no se toca.
    const r = await prisma.product.updateMany({
      where: { id: { in: datos.acompanamientoIds }, businessId },
      data: { suggestAsAddon: true },
    });
    acompanamientos = r.count;
  }

  let opcionesNuevas = 0;
  const existentes = await prisma.optionGroup.findMany({
    where: { businessId },
    select: { id: true, name: true, maxSelect: true, options: { select: { name: true } } },
  });

  /**
   * Crea el grupo o le añade lo que le falte, y lo adjunta a esos productos.
   *
   * `abierto` = el grupo es «hasta todas» (adicionales): si ya lo era, lo
   * sigue siendo al ganar opciones. Una guarnición NO: «elige 1» con una
   * opción más sigue siendo «elige 1» — subirle el máximo dejaría al cliente
   * pedir papa Y arroz Y patacón con el mismo plato.
   */
  const montar = async (
    g: { nombre: string; opciones: Array<{ nombre: string; precio: number }> },
    reglas: { required: boolean; minSelect: number; maxSelect: number; abierto: boolean },
    destino: Array<{ id: string }>,
  ): Promise<void> => {
    const ya = existentes.find((e) => mismoNombreDeGrupo(e.name, g.nombre));
    let groupId: string;
    if (ya) {
      const tiene = new Set(ya.options.map((o) => o.name.trim().toLowerCase()));
      const faltan = g.opciones.filter((o) => !tiene.has(o.nombre.trim().toLowerCase()));
      if (faltan.length > 0) {
        await prisma.productOption.createMany({
          data: faltan.map((o, i) => ({
            groupId: ya.id,
            name: o.nombre,
            priceDelta: o.precio,
            sortOrder: ya.options.length + i,
          })),
        });
        opcionesNuevas += faltan.length;
        // Si el grupo era «hasta todas» (el máximo cubría todas sus opciones),
        // lo sigue siendo: quedarse en «hasta 1» tras añadir el huevo haría
        // que el cliente no pudiera pedir queso Y huevo, que antes sí podía.
        if (reglas.abierto && ya.maxSelect >= ya.options.length) {
          await prisma.optionGroup.update({
            where: { id: ya.id },
            data: { maxSelect: ya.options.length + faltan.length },
          });
        }
        ya.options.push(...faltan.map((o) => ({ name: o.nombre })));
      }
      groupId = ya.id;
    } else {
      const creado = await prisma.optionGroup.create({
        data: {
          businessId,
          name: g.nombre,
          required: reglas.required,
          minSelect: reglas.minSelect,
          maxSelect: reglas.maxSelect,
          options: {
            create: g.opciones.map((o, i) => ({ name: o.nombre, priceDelta: o.precio, sortOrder: i })),
          },
        },
      });
      opcionesNuevas += g.opciones.length;
      groupId = creado.id;
      // Que el siguiente grupo de esta misma carta lo vea como existente.
      existentes.push({
        id: creado.id, name: creado.name, maxSelect: creado.maxSelect,
        options: g.opciones.map((o) => ({ name: o.nombre })),
      });
    }

    if (destino.length > 0) {
      await prisma.productOptionGroup.createMany({
        data: destino.map((p) => ({ productId: p.id, groupId, sortOrder: 99 })),
        skipDuplicates: true,
      });
    }
  };

  const enSecciones = <T extends { seccion: string }>(lista: T[], secciones: string[]): T[] => {
    const destino = new Set(secciones.map((x) => x.trim().toLowerCase()));
    return lista.filter((p) => destino.has(p.seccion.trim().toLowerCase()));
  };

  const platosTocados = new Set<string>();
  for (const g of datos.grupos) {
    const platos = enSecciones(datos.platos, g.aplicarA);
    // «Hasta N»: un adicional se puede pedir junto con los demás.
    await montar(g, { required: false, minSelect: 0, maxSelect: g.opciones.length, abierto: true }, platos);
    for (const p of platos) platosTocados.add(p.id);
  }

  const conGuarnicion = new Set<string>();
  for (const g of datos.guarniciones ?? []) {
    const destino = enSecciones(datos.productos ?? datos.platos, g.aplicarA);
    await montar(g, { required: true, minSelect: g.minSelect, maxSelect: g.maxSelect, abierto: false }, destino);
    for (const p of destino) conGuarnicion.add(p.id);
  }

  return {
    acompanamientos,
    grupos: datos.grupos.length,
    opcionesNuevas,
    platosConAdicionales: platosTocados.size,
    gruposGuarnicion: (datos.guarniciones ?? []).length,
    platosConGuarnicion: conGuarnicion.size,
  };
}

// ─── Gestión del catálogo (dueño desde el portal, autenticado por token) ──────

/**
 * Normaliza los campos de inventario que llegan del portal. Un texto vacío se
 * guarda como null (no como ""), para que "sin código de barras" y "código
 * vacío" sean la misma cosa y el índice no se llene de cadenas vacías.
 */
function _inventarioData(dto: {
  barcode?: string; sku?: string; unit?: string; brand?: string;
  model?: string; warrantyMonths?: number | null;
}) {
  const limpio = (v?: string) => (v?.trim() ? v.trim() : null);
  return {
    ...(dto.barcode !== undefined && { barcode: limpio(dto.barcode) }),
    ...(dto.sku !== undefined && { sku: limpio(dto.sku) }),
    ...(dto.unit !== undefined && { unit: limpio(dto.unit) }),
    ...(dto.brand !== undefined && { brand: limpio(dto.brand) }),
    ...(dto.model !== undefined && { model: limpio(dto.model) }),
    // La garantía se guarda en MESES enteros y no negativos. Un «24» mal
    // escrito como «-24» dejaría una ficha que promete una garantía imposible.
    ...(dto.warrantyMonths !== undefined && {
      warrantyMonths: dto.warrantyMonths === null
        ? null
        : Math.max(0, Math.trunc(Number(dto.warrantyMonths) || 0)) || null,
    }),
  };
}

/**
 * Busca un producto por su código de barras DENTRO de un negocio. El mismo EAN
 * existe en muchos comercios y cada uno tiene su precio, por eso la búsqueda
 * siempre va acotada al negocio. Devuelve null si no lo tiene todavía.
 */
export async function findProductByBarcode(
  businessId: string,
  barcode: string,
): Promise<ProductDTO | null> {
  const codigo = barcode.trim();
  if (!codigo) return null;
  const p = await prisma.product.findFirst({
    where: { businessId, barcode: codigo },
    include: _photoInclude,
  });
  return p ? _productToDTO(p) : null;
}

/**
 * Qué proponerle al dueño para un código que él NO tiene, a partir de cómo lo
 * tienen registrado los demás comercios de la plataforma.
 *
 * El reporte era «solo se sube un código, mas no reconoce el producto»: el
 * escáner rellenaba trece dígitos y el nombre quedaba en blanco, así que había
 * que teclearlo igual. El dato ya estaba en la base.
 *
 * El PRECIO no se consulta ni se devuelve — ver `sugerencia-codigo.ts`. Se
 * limita el número de filas porque un EAN muy común lo tienen cientos de
 * comercios y para votar un nombre bastan unos pocos.
 */
export async function suggestProductByBarcode(
  businessId: string,
  barcode: string,
): Promise<SugerenciaDeCodigo | null> {
  const codigo = barcode.trim();
  if (!codigo) return null;
  const filas = await prisma.product.findMany({
    where: { barcode: codigo, businessId: { not: businessId } },
    select: { name: true, brand: true, unit: true },
    orderBy: { createdAt: 'desc' },
    take: 25,
  });
  return sugerenciaDeCodigo(filas);
}

/**
 * Todos los códigos de barras que el negocio ya tiene, para que la vista previa
 * del CSV sepa qué fila crea y cuál actualiza.
 */
export async function getBarcodeIndexForBusiness(
  businessId: string,
): Promise<Map<string, { id: string; name: string }>> {
  const rows = await prisma.product.findMany({
    where: { businessId, barcode: { not: null } },
    select: { id: true, name: true, barcode: true },
  });
  const map = new Map<string, { id: string; name: string }>();
  for (const r of rows) {
    if (r.barcode) map.set(r.barcode, { id: r.id, name: r.name });
  }
  return map;
}

/**
 * Aplica una importación YA revisada por el dueño. Crea los nuevos y actualiza
 * los existentes; las filas con error nunca llegan aquí (se descartaron en la
 * vista previa). Devuelve el recuento real de lo aplicado.
 */
export async function applyProductImport(
  businessId: string,
  nuevos: Array<{ nombre: string; precio: number; seccion: string; descripcion?: string;
    barcode?: string; brand?: string; unit?: string; stock?: number | null }>,
  actualizaciones: Array<{ productId: string; nombre: string; precio: number; seccion: string;
    descripcion?: string; barcode?: string; brand?: string; unit?: string; stock?: number | null }>,
): Promise<{ creados: number; actualizados: number; idsNuevos: string[] }> {
  let creados = 0;
  let actualizados = 0;
  // Alineado con `nuevos`, posición a posición: la carta por foto necesita el
  // id del producto que acaba de crear para colgarle sus tamaños, y buscarlo
  // después por nombre fallaría justo donde más duele —dos platos que se
  // llaman igual—.
  const idsNuevos: string[] = [];

  // El nombre y la sección pasan por el limpiador IGUAL que en el alta normal.
  // Antes se escribían crudos: `createBusinessProduct` sí aplica
  // `nombreDeProducto`, pero esta ruta —que es por donde entran el CSV y la
  // carta leída de una foto, o sea justo de donde vienen las viñetas del
  // papel— escribía directo y se las saltaba.
  for (const n of nuevos) {
    const creado = await prisma.product.create({
      data: {
        businessId,
        name: nombreDeProducto(n.nombre),
        price: n.precio,
        category: limpiarTextoDeCarta(n.seccion) || 'General',
        description: limpiarTextoDeCarta(n.descripcion ?? '') || null,
        barcode: n.barcode ?? null,
        brand: n.brand ?? null,
        unit: n.unit ?? null,
        stock: n.stock ?? null,
      },
    });
    await anotarInicial(creado.id);
    idsNuevos.push(creado.id);
    creados++;
  }

  for (const a of actualizaciones) {
    // updateMany con businessId en el where: un token no puede tocar el
    // catálogo de otro negocio ni aunque le pasen un productId ajeno.
    const res = await prisma.product.updateMany({
      where: { id: a.productId, businessId },
      data: {
        name: nombreDeProducto(a.nombre),
        price: a.precio,
        category: limpiarTextoDeCarta(a.seccion) || 'General',
        ...(a.descripcion !== undefined && {
          description: limpiarTextoDeCarta(a.descripcion) || null,
        }),
        ...(a.brand !== undefined && { brand: a.brand }),
        ...(a.unit !== undefined && { unit: a.unit }),
      },
    });
    if (res.count > 0) {
      actualizados++;
      if (a.stock !== undefined) {
        await fijarExistencias(businessId, a.productId, a.stock, { note: 'Carga por archivo' });
      }
    }
  }

  return { creados, actualizados, idsNuevos };
}

/**
 * La campaña en la que el local quiere inscribir un producto, comprobada.
 *
 * Tiene que existir, estar encendida, no haber terminado (inscribir en una
 * campaña vencida crearía un producto que nace invisible y el dueño creería
 * que el portal no guardó) y ser de SU ciudad: una campaña de Cúcuta no se
 * anuncia en Pamplona, y el producto no saldría en ninguna sección.
 */
async function _campanaParaInscribir(
  businessId: string,
  campaignId: string,
): Promise<{ id: string; endsAt: Date }> {
  const [c, biz] = await Promise.all([
    prisma.campaign.findUnique({ where: { id: campaignId } }),
    prisma.business.findUnique({ where: { id: businessId }, select: { citySlug: true } }),
  ]);
  if (!c) throw new Error('Esa campaña no existe.');
  const estado = estadoCampana(c);
  if (estado === 'apagada') throw new Error(`La campaña «${c.title}» no está activa.`);
  if (estado === 'terminada') throw new Error(`La campaña «${c.title}» ya terminó.`);
  if (c.citySlug && c.citySlug !== biz?.citySlug) {
    throw new Error(`La campaña «${c.title}» es de otra ciudad.`);
  }
  return { id: c.id, endsAt: c.endsAt };
}

export async function createBusinessProduct(
  businessId: string,
  dto: CreateProductDTO,
): Promise<ProductDTO> {
  // Quita los emojis y rechaza el nombre que era SOLO un emoji: la fuente del
  // sitio no los dibuja y el plato aparecía sin nombre en la carta.
  const name = nombreDeProducto(dto.name);
  if (!(dto.price >= 0)) throw new Error('El precio debe ser un número válido.');

  // Las adiciones que el dueño marcó al crear el plato. Se ADJUNTAN tal cual
  // están en la biblioteca: no se reescriben (reescribirlas cambiaría el precio
  // del aguacate en los otros once platos que lo usan) y van en la MISMA
  // transacción que el producto — si el enlace fallara después, quedaría un
  // plato a la venta sin las adiciones que el dueño creyó haberle puesto.
  const grupos = [...new Set((dto.optionGroupIds ?? []).filter((x) => typeof x === 'string' && x))];
  if (grupos.length > 0) {
    const mios = await prisma.optionGroup.count({ where: { id: { in: grupos }, businessId } });
    // Un id de otro negocio no se enlaza: sería venderle a este cliente las
    // adiciones —y los precios— de otro local.
    if (mios !== grupos.length) throw new Error('Una de las adiciones no es de este negocio.');
  }

  const campana = typeof dto.campaignId === 'string' && dto.campaignId
    ? await _campanaParaInscribir(businessId, dto.campaignId)
    : null;
  // Lanza con el motivo si el «antes» está al revés o es increíble.
  const antes = saneaPrecioAntes(dto.price, dto.compareAtPrice);
  // Una promoción de campaña termina con la campaña si el dueño no dijo otra
  // cosa: si no, el precio rebajado del Burger Show seguiría en enero.
  const finPromo = dto.promoUntil ?? (campana && antes !== null ? campana.endsAt.toISOString() : null);

  const p = await prisma.product.create({
    data: {
      ...(grupos.length > 0 && {
        gruposOpciones: { create: grupos.map((groupId, sortOrder) => ({ groupId, sortOrder })) },
      }),
      businessId,
      name,
      price: dto.price,
      compareAtPrice: antes,
      // Y una fecha ya pasada se rechaza: guardarla dejaría una promoción que
      // nace muerta y el dueño creería que el portal no guardó.
      promoUntil: saneaFinDePromo(finPromo),
      ...(campana && { campaignId: campana.id, campaignOnly: dto.campaignOnly ?? true }),
      description: limpiarTextoDeCarta(dto.description ?? '') || null,
      category: limpiarTextoDeCarta(dto.category ?? '') || 'General',
      imageUrl: dto.imageUrl ?? null,
      ...(dto.suggestAsAddon !== undefined && { suggestAsAddon: dto.suggestAsAddon }),
      ...(typeof dto.isAlcohol === 'boolean' && { isAlcohol: dto.isAlcohol }),
      ..._inventarioData(dto),
      stock: _existencias(dto.stock) ?? null,
    },
    include: _photoInclude,
  });
  await anotarInicial(p.id);
  return _productToDTO(p);
}

/** null explícito = el negocio deja de contar este producto. */
function _existencias(v: number | null | undefined): number | null | undefined {
  if (v === undefined || v === null) return v;
  return Math.max(0, Number(v) || 0);
}

export async function updateBusinessProduct(
  businessId: string,
  productId: string,
  dto: UpdateProductDTO,
): Promise<ProductDTO> {
  // Asegura que el producto pertenece a ESTE negocio (el token no debe editar
  // el catálogo de otro).
  const existing = await prisma.product.findUnique({ where: { id: productId } });
  if (!existing || existing.businessId !== businessId) {
    throw new Error('Producto no encontrado.');
  }
  const campana = typeof dto.campaignId === 'string' && dto.campaignId
    ? await _campanaParaInscribir(businessId, dto.campaignId)
    : null;
  // Recién inscrito, con «antes» y sin fecha de fin: la promoción termina con
  // la campaña (ver `createBusinessProduct`).
  const quedaEnPromo = dto.compareAtPrice !== undefined
    ? dto.compareAtPrice !== null && dto.compareAtPrice !== ''
    : existing.compareAtPrice !== null;
  const finPromo = dto.promoUntil !== undefined
    ? dto.promoUntil
    : campana && quedaEnPromo && !existing.promoUntil
      ? campana.endsAt.toISOString()
      : undefined;
  const existencias = _existencias(dto.stock);
  if (existencias !== undefined) {
    await fijarExistencias(businessId, productId, existencias, { note: 'Editado en el catálogo' });
  }
  const p = await prisma.product.update({
    where: { id: productId },
    data: {
      ...(dto.name !== undefined && { name: nombreDeProducto(dto.name) }),
      ...(finPromo !== undefined && { promoUntil: saneaFinDePromo(finPromo) }),
      ...(dto.campaignId === null && { campaignId: null }),
      ...(campana && { campaignId: campana.id }),
      ...(dto.campaignOnly !== undefined && { campaignOnly: dto.campaignOnly === true }),
      ...(dto.price !== undefined && { price: dto.price }),
      // Se valida contra el precio que va a QUEDAR, no contra el que había:
      // bajar el precio sin tocar el «antes» debe seguir siendo coherente.
      ...(dto.compareAtPrice !== undefined && {
        compareAtPrice: saneaPrecioAntes(dto.price ?? existing.price, dto.compareAtPrice),
      }),
      ...(dto.description !== undefined && { description: dto.description.trim() || null }),
      ...(dto.category !== undefined && { category: dto.category.trim() || 'General' }),
      ...(dto.imageUrl !== undefined && { imageUrl: dto.imageUrl }),
      ...(dto.isAvailable !== undefined && { isAvailable: dto.isAvailable }),
      ...(dto.sortOrder !== undefined && { sortOrder: dto.sortOrder }),
      ...(dto.suggestAsAddon !== undefined && { suggestAsAddon: dto.suggestAsAddon }),
      ...(typeof dto.isAlcohol === 'boolean' && { isAlcohol: dto.isAlcohol }),
      ..._inventarioData(dto),
    },
    include: _photoInclude,
  });
  return _productToDTO(p);
}

export async function deleteBusinessProduct(businessId: string, productId: string): Promise<void> {
  const existing = await prisma.product.findUnique({ where: { id: productId } });
  if (!existing || existing.businessId !== businessId) {
    throw new Error('Producto no encontrado.');
  }
  await prisma.product.delete({ where: { id: productId } });
}

/** Actualiza la foto de portada del local y devuelve el negocio ya mapeado. */
export async function updateBusinessCover(businessId: string, imageUrl: string): Promise<Business> {
  const biz = await prisma.business.update({
    where: { id: businessId },
    data: { imageUrl },
  });
  return _dbToBusinessInterface(biz);
}

// ─── Ajustes del negocio (perfil + vitrina) ───────────────────────────────────

export interface BusinessSettingsView {
  /**
   * El domicilio que cobra ZIPA a todos los pedidos, o null si manda el que
   * pone cada comercio. Con un valor, el portal enseña el campo bloqueado: si
   * el dueño lo viera editable creería que cobra lo que escribió.
   */
  domicilioFijo: number | null;
  category: BusinessCategory;
  name: string;
  address: string;
  phone: string;
  whatsapp: string;
  deliveryFee: number;
  etaMinutes: number;
  acceptingOrders: boolean;
  openingHours: string;
  imageUrl?: string;
  promoMinAmount?: number;
  promoDiscount?: number;
  promoFrom?: string;
  promoUntil?: string;
  /** Horario estructurado. [] = sin horario declarado (siempre abierta). */
  hours: Franja[];
  /** Hasta cuándo está pausada, si lo está. */
  pausedUntil?: string;
  pauseReason?: string;
  /**
   * Si está recibiendo pedidos AHORA y por qué no. Es lo mismo que ve el
   * cliente: el dueño tiene que poder comprobar en su portal lo que la app
   * está enseñando de su tienda, sin abrir la app.
   */
  isOpen: boolean;
  cerradoMotivo?: string;
}

function _settingsView(b: {
  category: string; name: string; address: string; phone: string | null; whatsapp: string | null;
  deliveryFee: number; etaMinutes: number; acceptingOrders: boolean;
  openingHours: string | null; imageUrl: string | null;
  promoMinAmount?: number | null; promoDiscount?: number | null;
  promoFrom?: Date | null; promoUntil?: Date | null;
  hours?: unknown; pausedUntil?: Date | null; pauseReason?: string | null;
}): BusinessSettingsView {
  const estado = tiendaRecibiendo({
    acceptingOrders: b.acceptingOrders,
    hours: b.hours,
    pausedUntil: b.pausedUntil ?? null,
  });
  return {
    category: categoriaDesdeBD(b.category),
    name: b.name,
    address: b.address,
    phone: b.phone ?? '',
    whatsapp: b.whatsapp ?? '',
    deliveryFee: b.deliveryFee,
    domicilioFijo: domicilioFijo(),
    etaMinutes: b.etaMinutes,
    acceptingOrders: b.acceptingOrders,
    openingHours: b.openingHours ?? '',
    imageUrl: b.imageUrl ?? undefined,
    promoMinAmount: b.promoMinAmount ?? undefined,
    promoDiscount: b.promoDiscount ?? undefined,
    promoFrom: b.promoFrom?.toISOString(),
    promoUntil: b.promoUntil?.toISOString(),
    hours: _franjas(b.hours),
    // Una pausa vencida no se enseña: sería un aviso de algo que ya pasó.
    pausedUntil: enPausa(b.pausedUntil ?? null) ? b.pausedUntil!.toISOString() : undefined,
    pauseReason: enPausa(b.pausedUntil ?? null) ? (b.pauseReason ?? undefined) : undefined,
    isOpen: estado.abierta,
    cerradoMotivo: estado.abierta ? undefined : (estado.motivo ?? undefined),
  };
}

export async function getBusinessSettings(businessId: string): Promise<BusinessSettingsView> {
  const b = await prisma.business.findUnique({ where: { id: businessId } });
  if (!b) throw new Error('Business not found');
  return _settingsView(b);
}

export async function updateBusinessSettings(
  businessId: string,
  dto: BusinessSettingsDTO,
): Promise<BusinessSettingsView> {
  if (dto.category !== undefined && !(dto.category in CATEGORY_TO_PRISMA)) {
    throw new Error('Ese tipo de local no existe.');
  }
  const b = await prisma.business.update({
    where: { id: businessId },
    data: {
      ...(dto.category !== undefined && {
        category: CATEGORY_TO_PRISMA[dto.category as BusinessCategory],
      }),
      ...(dto.name !== undefined && dto.name.trim() ? { name: dto.name.trim() } : {}),
      ...(dto.address !== undefined && dto.address.trim() ? { address: dto.address.trim() } : {}),
      ...(dto.phone !== undefined && { phone: dto.phone.trim() || null }),
      ...(dto.whatsapp !== undefined && { whatsapp: dto.whatsapp.trim() || null }),
      ...(dto.deliveryFee !== undefined && Number.isFinite(dto.deliveryFee) && dto.deliveryFee >= 0
        ? { deliveryFee: Math.round(dto.deliveryFee) }
        : {}),
      ...(dto.etaMinutes !== undefined && Number.isFinite(dto.etaMinutes) && dto.etaMinutes > 0
        ? { etaMinutes: Math.round(dto.etaMinutes) }
        : {}),
      ...(dto.acceptingOrders !== undefined && { acceptingOrders: dto.acceptingOrders }),
      ...(dto.openingHours !== undefined && { openingHours: dto.openingHours.trim() || null }),
      // El horario estructurado. `saneaHorario` lanza con el día y el motivo:
      // guardar una franja rota dejaría la tienda cerrada sin que el dueño
      // pueda saber por qué.
      ...(dto.hours !== undefined && {
        hours: saneaHorario(dto.hours) as unknown as Prisma.InputJsonValue,
      }),
      // La pausa se guarda como el INSTANTE en que termina, no como minutos:
      // así se levanta sola sin que nadie tenga que acordarse de nada.
      ...(dto.pauseMinutes !== undefined
        ? (() => {
            const hasta = saneaPausa(dto.pauseMinutes);
            return {
              pausedUntil: hasta,
              pauseReason: hasta ? (dto.pauseReason?.trim() || null) : null,
            };
          })()
        : {}),
      // Las dos juntas o ninguna: `saneaPromoTienda` lanza si llega media.
      // Se renombran a mano a propósito: un spread NO pasa por el control de
      // propiedades sobrantes de TypeScript, así que las claves en español se
      // colaban hasta Prisma sin que el compilador dijera nada.
      ...(dto.promoMinAmount !== undefined || dto.promoDiscount !== undefined
        ? (() => {
            const p = saneaPromoTienda(dto.promoMinAmount, dto.promoDiscount);
            const v = saneaVigencia(dto.promoFrom, dto.promoUntil);
            // Al quitar la promoción se van también sus fechas: dejarlas sería
            // dejar una vigencia huérfana que reviviría la siguiente promoción
            // ya vencida.
            const sinPromo = p.minimo === null;
            return {
              promoMinAmount: p.minimo,
              promoDiscount: p.descuento,
              promoFrom: sinPromo ? null : v.desde,
              promoUntil: sinPromo ? null : v.hasta,
            };
          })()
        : {}),
    },
  });
  return _settingsView(b);
}

// ─── Calificaciones que recibe el negocio ─────────────────────────────────────

export interface BusinessReviewsView {
  /** Promedio, o null si todavía nadie lo ha calificado. */
  rating: number | null;
  ratingCount: number;
  /** Cuántos pusieron 5, 4, 3… para ver de dónde sale el promedio. */
  distribucion: Record<number, number>;
  comentarios: Array<{
    estrellas: number;
    comentario: string;
    fecha: string;
    /**
     * De dónde viene la queja: `salon` o `domicilio`.
     *
     * Sin esto, el dueño lee «dos estrellas, llegó frío» y no sabe si el
     * problema fue su cocina o el repartidor — y son dos cosas que arregla de
     * formas opuestas. El dato existía en el pedido y no se le estaba dando.
     */
    origen: 'salon' | 'domicilio';
  }>;
}

/**
 * Lo que la gente ha dicho de este local.
 *
 * Se le enseña al dueño porque una nota sin los comentarios es un castigo sin
 * explicación: sabe que bajó a 3,8 y no sabe si es por la comida, por la
 * demora o por un pedido que salió mal una noche.
 */
export async function getBusinessReviews(businessId: string): Promise<BusinessReviewsView> {
  const [pedidos, compras] = await Promise.all([
    prisma.order.findMany({
      where: { businessId, rating: { not: null } },
      select: { rating: true, ratingComment: true, updatedAt: true, mode: true },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    }),
    // Las compras que hizo un repartidor en el mostrador: también son clientes
    // suyos, y llegan a domicilio.
    prisma.errand.findMany({
      where: { businessId, rating: { not: null } },
      select: { rating: true, ratingComment: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    }),
  ]);
  const filas = [...pedidos, ...compras.map((c) => ({ ...c, mode: 'DELIVERY' as const }))]
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    .slice(0, 200);

  const distribucion: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const f of filas) {
    const n = f.rating as number;
    if (n >= 1 && n <= 5) distribucion[n] = (distribucion[n] ?? 0) + 1;
  }

  const { rating, ratingCount } = promedioReputacion(filas.map((f) => f.rating as number));
  return {
    rating,
    ratingCount,
    distribucion,
    comentarios: filas
      .filter((f) => f.ratingComment)
      .slice(0, 30)
      .map((f) => ({
        estrellas: f.rating as number,
        comentario: f.ratingComment as string,
        fecha: f.updatedAt.toISOString(),
        // Lo que no se reparte se consumió o se recogió EN el local, así
        // que cuenta como salón. Con `=== 'DINE_IN'`, un «para llevar»
        // aparecería como domicilio y falsearía de qué lado viene la
        // calificación.
        origen: (seDespacha(f.mode) ? 'domicilio' : 'salon') as 'salon' | 'domicilio',
      })),
  };
}

// ─── Estadísticas de ventas ───────────────────────────────────────────────────

export async function getBusinessStats(
  businessId: string,
  fromISO?: string,
  toISO?: string,
): Promise<BusinessStatsDTO> {
  // Rango por defecto: hoy (00:00 → ahora).
  const from = fromISO ? new Date(fromISO) : new Date(new Date().setHours(0, 0, 0, 0));
  const to = toISO ? new Date(toISO) : new Date();

  const orders = await prisma.order.findMany({
    where: { businessId, createdAt: { gte: from, lte: to } },
    include: { lines: true },
  });

  let deliveredCount = 0;
  let cancelledCount = 0;
  let inProgressCount = 0;
  let revenue = 0;
  const productMap = new Map<string, { name: string; quantity: number; revenue: number }>();

  for (const o of orders) {
    if (o.status === 'CANCELLED') {
      cancelledCount++;
      continue;
    }
    if (o.status === 'DELIVERED') deliveredCount++;
    else inProgressCount++;
    revenue += o.subtotal;
    for (const l of o.lines) {
      const key = l.productName;
      const agg = productMap.get(key) ?? { name: key, quantity: 0, revenue: 0 };
      agg.quantity += l.quantity;
      agg.revenue += l.subtotal;
      productMap.set(key, agg);
    }
  }

  const topProducts = [...productMap.values()]
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, 5);

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    ordersCount: orders.length,
    deliveredCount,
    cancelledCount,
    inProgressCount,
    revenue,
    topProducts,
  };
}

/**
 * La identidad del local, tal como viaja al cliente.
 *
 * UN SOLO SITIO lo decide porque hay TRES mappers que construyen un
 * `BusinessPublicDTO` —la lista, el detalle y la carta del QR— y lo que se
 * copia en tres sitios se separa en cuanto alguien toca uno. Pasó con el
 * formateador de moneda, que acabó en diecisiete copias y dos formatos.
 *
 * La ausencia es informativa y por eso va `undefined` y no una cadena vacía:
 * la pantalla distingue «no declaró logo» de «logo vacío» y dibuja la inicial
 * del local en vez de un hueco.
 */
export function marcaDelLocal(b: {
  logoUrl?: string | null; tagline?: string | null;
  gallery?: unknown; brandColor?: string | null;
}): Pick<BusinessPublicDTO, 'logoUrl' | 'tagline' | 'gallery' | 'marca'> {
  const fotos = Array.isArray(b.gallery)
    ? (b.gallery as unknown[])
        .map((f) => (typeof f === 'string' ? f : (f as { url?: unknown })?.url))
        .filter((u): u is string => typeof u === 'string' && u.length > 0)
        .slice(0, MAX_FOTOS_LOCAL)
    : [];
  // Se sanea AL SALIR además de al guardar: una fila vieja o escrita a mano no
  // puede meter en el atributo `style` de la carta algo que no sea un color.
  // Y si no hay color propio NO se manda la paleta: la ausencia es lo que le
  // dice a la carta que use la de ZIPA, en vez de recibir un verde que
  // parecería una elección del local.
  const p = paletaDeLocal(b.brandColor);
  return {
    ...(b.logoUrl ? { logoUrl: b.logoUrl } : {}),
    ...(b.tagline ? { tagline: b.tagline } : {}),
    ...(fotos.length ? { gallery: fotos } : {}),
    ...(p.propia ? { marca: { color: p.marca, sobre: p.sobreMarca, suave: p.suave } } : {}),
  };
}

/** `ciudad`: solo los locales de esa ciudad abierta. Null = los de la ciudad base. */
export async function getAllBusinessesPublic(ciudad: string | null = null): Promise<BusinessPublicDTO[]> {
  const esDeAqui = await filtroDeCiudad(ciudad ?? CIUDAD_BASE);
  const businesses = (await prisma.business.findMany({
    where: { isOpen: true },
    include: {
      products: {
        // Lo especial de una campaña que no rige no existe para el cliente.
        where: { ...filtroALaVenta(), ...filtroProductosVisibles() },
        // La carta se lee en un orden concreto: entradas antes que postres.
        // Por fecha de creación salían mezcladas.
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: _photoInclude,
      },
    },
    orderBy: { name: 'asc' },
  })).filter((b) => esDeAqui(b.citySlug));
  const motivos = new Map<string | null, string | null>();
  for (const { citySlug } of businesses) {
    if (!motivos.has(citySlug)) motivos.set(citySlug, await motivoSinAlcoholEn(citySlug));
  }
  return businesses.map((b) => _segunAlcohol({
    id: b.id,
    name: b.name,
    category: categoriaDesdeBD(b.category),
    address: b.address,
    rating: b.ratingCount > 0 ? b.rating : null,
    ratingCount: b.ratingCount,
    etaMinutes: b.etaMinutes,
    // El que se cobra, no el que puso el local (ver `_domicilioPublico`).
    ..._domicilioPublico(b.deliveryFee, b.citySlug),
    // "Abierto" para el cliente = la vitrina está recibiendo pedidos.
    ..._estadoVitrina(b),
    imageUrl: b.imageUrl ?? undefined,
    ...marcaDelLocal(b),
    products: b.products.map(_productoPublico),
  }, b.category, motivos.get(b.citySlug) ?? null));
}

/**
 * El domicilio que se anuncia en la lista y en la carta, antes de saber a
 * dónde va el pedido.
 *
 * Con el cobro por distancia el precio depende de la dirección, así que se
 * anuncia «desde» el tramo más barato y la app lo dice así. Antes se anunciaba
 * el domicilio fijo de $4.000 y en la caja aparecía otro valor: el cliente
 * veía un precio y le cobraban otro.
 */
function _domicilioPublico(feeDelComercio: number | null, citySlug: string | null): { deliveryFee: number; domicilioDesde?: true } {
  if (domicilioPorDistancia()) {
    return {
      deliveryFee: conCiudad(citySlug, () => precioDelTramo(0, leerTramos(valorTarifa('DOMICILIO_TRAMOS')))),
      domicilioDesde: true,
    };
  }
  return { deliveryFee: domicilioDeTienda(feeDelComercio) };
}

export async function getBusinessPublicById(
  id: string,
  /** En la mesa no rige el horario de domicilios de licor, solo la ley seca. */
  canal: 'domicilio' | 'mesa' = 'domicilio',
): Promise<BusinessPublicDTO> {
  const b = await prisma.business.findUnique({
    where: { id },
    include: {
      products: {
        // Lo especial de una campaña que no rige no existe para el cliente.
        where: { ...filtroALaVenta(), ...filtroProductosVisibles() },
        // La carta se lee en un orden concreto: entradas antes que postres.
        // Por fecha de creación salían mezcladas.
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: _photoInclude,
      },
    },
  });
  if (!b) throw new Error(`Business ${id} not found`);
  return _segunAlcohol({
    id: b.id,
    name: b.name,
    category: categoriaDesdeBD(b.category),
    address: b.address,
    rating: b.ratingCount > 0 ? b.rating : null,
    ratingCount: b.ratingCount,
    etaMinutes: b.etaMinutes,
    // El que se cobra, no el que puso el local (ver `_domicilioPublico`).
    ..._domicilioPublico(b.deliveryFee, b.citySlug),
    ..._estadoVitrina(b),
    imageUrl: b.imageUrl ?? undefined,
    citySlug: b.citySlug,
    shipsTo: destinosDesdeBD(b.shipsTo),
    ...marcaDelLocal(b),
    products: await _conMasPedido(b.id, b.products.map(_productoPublico)),
  }, b.category, await motivoSinAlcoholEn(b.citySlug, canal));
}

// ─── Recuperación del enlace del portal ───────────────────────────────────────

export interface BusinessLinkDTO {
  id: string;
  name: string;
  token: string;
  category: string;
  isOpen: boolean;
}

/**
 * Negocios asociados a un teléfono, para recuperar el enlace del portal.
 *
 * El portal es un enlace mágico sin contraseña: si el dueño lo pierde, hoy se
 * queda por fuera para siempre. Esta búsqueda es la puerta de vuelta.
 *
 * No puede ser una igualdad simple: el teléfono se guarda tal como lo escribió
 * el dueño al registrarse ("300 111 2233", "+573001112233", "3001112233"). Se
 * filtran candidatos por los últimos 4 dígitos —contiguos en cualquiera de esos
 * formatos— y recién ahí se comparan ya normalizados. Así también funciona con
 * los negocios que ya estaban registrados antes de esta función.
 */
/**
 * Los negocios que se le pueden devolver a quien recupera su enlace.
 *
 * Con SMS de verdad, todos los de su teléfono. Sin SMS el código es una llave
 * maestra —lo sabe cualquiera que pruebe la app— y el enlace del portal es la
 * llave del negocio entero: con saber el número del dueño, cualquiera se lo
 * llevaba. Entonces el negocio que tiene clave personal solo se entrega con
 * su clave; el que todavía no tiene, se entrega con el aviso de que la cree.
 */
export type RecuperacionNegocios =
  | { businesses: BusinessLinkDTO[]; pinSetupRequired?: boolean }
  | { needsPin: true; pinTicket: string };

export async function recuperarNegocios(
  rawPhone: string,
  clave?: string,
): Promise<RecuperacionNegocios> {
  const phone = normalizeColombianPhone(rawPhone);
  const negocios = await findBusinessesByPhone(phone);
  if (!codigoEsLlaveMaestra(phone) || negocios.length === 0) return { businesses: negocios };

  const conClave = new Set(
    (
      await prisma.business.findMany({
        where: { id: { in: negocios.map((b) => b.id) }, loginPinHash: { not: null } },
        select: { id: true },
      })
    ).map((b) => b.id),
  );
  if (conClave.size === 0) return { businesses: negocios, pinSetupRequired: true };
  if (!clave || !clave.trim()) {
    return { needsPin: true, pinTicket: emitirPaseClave('business', phone) };
  }

  const abiertos = new Set<string>();
  let ultimoError: unknown = null;
  for (const id of conClave) {
    try {
      await comprobarClave({ tipo: 'business', id }, clave);
      abiertos.add(id);
    } catch (err) {
      ultimoError = err;
    }
  }
  if (abiertos.size === 0) throw ultimoError;
  return {
    businesses: negocios.filter((b) => !conClave.has(b.id) || abiertos.has(b.id)),
    ...(negocios.some((b) => !conClave.has(b.id)) ? { pinSetupRequired: true } : {}),
  };
}

/** Termina una recuperación que se quedó esperando la clave. */
export async function recuperarNegociosConPase(
  pinTicket: unknown,
  clave: string | undefined,
): Promise<RecuperacionNegocios> {
  const phone = leerPaseClave(pinTicket, 'business');
  if (!clave || !clave.trim()) {
    throw new ClaveError('Escribe tu clave personal.', 'clave_requerida', 403);
  }
  return recuperarNegocios(phone, clave);
}

export async function findBusinessesByPhone(rawPhone: string): Promise<BusinessLinkDTO[]> {
  const normalizado = normalizeColombianPhone(rawPhone);
  const ultimos4 = normalizado.slice(-4);
  if (!/^\d{4}$/.test(ultimos4)) return [];

  const candidatos = await prisma.business.findMany({
    where: {
      OR: [{ phone: { endsWith: ultimos4 } }, { whatsapp: { endsWith: ultimos4 } }],
    },
    select: {
      id: true, name: true, token: true, category: true, isOpen: true,
      phone: true, whatsapp: true,
    },
    take: 200,
  });

  return candidatos
    .filter(
      (b) =>
        (b.phone != null && normalizeColombianPhone(b.phone) === normalizado) ||
        (b.whatsapp != null && normalizeColombianPhone(b.whatsapp) === normalizado),
    )
    .map((b) => ({
      id: b.id,
      name: b.name,
      token: b.token,
      category: String(b.category),
      isOpen: b.isOpen,
    }));
}

/**
 * Fija a mano el punto del negocio en el mapa.
 *
 * Los negocios registrados antes de la geocodificación automática no tienen
 * coordenadas, y hay direcciones que Google no resuelve. Sin esta vía, esos
 * negocios se quedarían para siempre anclados al centro del pueblo.
 */
export async function updateBusinessLocation(
  businessId: string,
  lat: number,
  lng: number,
): Promise<{ lat: number; lng: number }> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new Error('Coordenadas inválidas.');
  }
  // Mover el punto mueve la plaza: es la única vía por la que un comercio ya
  // registrado consigue ciudad, porque al registrarse puede que la dirección no
  // se resolviera (sin llave de Google, o escrita de forma rara).
  const citySlug = await plazaDeCoordenadas(lat, lng);
  await prisma.business.update({
    where: { id: businessId },
    data: { lat, lng, citySlug },
  });
  return { lat, lng };
}

/**
 * Declara a qué otras ciudades despacha el comercio, a qué precio y en cuánto.
 *
 * Se valida contra `municipalities`: un destino que no existe o está inactivo se
 * rechaza aquí y no cuando un cliente intente comprar. El resto de reglas —el
 * auto-destino, el cero de más, la ciudad repetida— vive en `lib/destinos-envio`
 * con sus pruebas.
 */
export async function updateBusinessShipping(
  businessId: string,
  destinosCrudos: unknown,
): Promise<DestinoEnvio[]> {
  const biz = await prisma.business.findUnique({
    where: { id: businessId },
    select: { citySlug: true },
  });
  if (!biz) throw new Error('El negocio no existe.');

  const destinos = saneaDestinos(destinosCrudos, biz.citySlug);

  if (destinos.length > 0) {
    const encontrados = await prisma.municipality.findMany({
      where: { slug: { in: destinos.map((d) => d.city) }, isActive: true },
      select: { slug: true },
    });
    const validos = new Set(encontrados.map((m) => m.slug));
    const faltan = destinos.filter((d) => !validos.has(d.city)).map((d) => d.city);
    if (faltan.length > 0) {
      throw new Error(
        `No conocemos estos municipios: ${faltan.join(', ')}. ` +
          'Elígelos del buscador para que queden bien escritos.',
      );
    }
  }

  await prisma.business.update({
    where: { id: businessId },
    data: { shipsTo: destinos as unknown as Prisma.InputJsonValue },
  });
  return destinos;
}

// ─── La identidad del local en su carta ───────────────────────────────────────

/** El logo del local. Reemplaza al anterior; `null` lo quita. */
export async function updateBusinessLogo(
  businessId: string, logoUrl: string | null,
): Promise<{ logoUrl: string | null }> {
  const b = await prisma.business.update({
    where: { id: businessId }, data: { logoUrl },
    select: { logoUrl: true },
  });
  return b;
}

/**
 * Añade una foto del LOCAL a la galería (el salón, la parrilla, la terraza).
 *
 * Se añade al final en vez de reemplazar porque el dueño las sube de una en
 * una desde el teléfono, y pasado el tope se RECHAZA diciéndolo en vez de
 * tirar la más antigua en silencio: la que se perdería es la que él acaba de
 * decidir que quiere, y no se enteraría.
 */
export async function addFotoDelLocal(
  businessId: string, url: string,
): Promise<{ gallery: string[] }> {
  const actual = await prisma.business.findUnique({
    where: { id: businessId }, select: { gallery: true },
  });
  const fotos = marcaDelLocal({ gallery: actual?.gallery }).gallery ?? [];
  if (fotos.length >= MAX_FOTOS_LOCAL) {
    throw new Error(
      `Ya tienes ${MAX_FOTOS_LOCAL} fotos del local, que es el máximo. `
      + 'Quita alguna antes de subir otra.',
    );
  }
  const siguiente = [...fotos, url];
  await prisma.business.update({
    where: { id: businessId }, data: { gallery: siguiente },
  });
  return { gallery: siguiente };
}

/** Quita una foto del local por su URL. */
export async function quitarFotoDelLocal(
  businessId: string, url: string,
): Promise<{ gallery: string[] }> {
  const actual = await prisma.business.findUnique({
    where: { id: businessId }, select: { gallery: true },
  });
  const siguiente = (marcaDelLocal({ gallery: actual?.gallery }).gallery ?? [])
    .filter((f) => f !== url);
  await prisma.business.update({
    where: { id: businessId }, data: { gallery: siguiente },
  });
  return { gallery: siguiente };
}

/**
 * El color de marca y la frase del local.
 *
 * El color se sanea aquí y se guarda `null` si no es un color: guardar
 * «granate» dejaría la carta pintando un `style` que el navegador ignora, y
 * el dueño vería su carta en verde sin saber por qué.
 *
 * La frase se limpia como el nombre de un plato —los emojis no se dibujan
 * igual en todos los teléfonos— y se corta, porque lo que no cabe en dos
 * renglones sale con puntos suspensivos, que es peor que no escribirla.
 */
export async function updateMarcaDelLocal(
  businessId: string,
  dto: { brandColor?: string | null; tagline?: string | null },
): Promise<{ brandColor: string | null; tagline: string | null }> {
  const data: { brandColor?: string | null; tagline?: string | null } = {};
  if (dto.brandColor !== undefined) {
    data.brandColor = saneaColorMarca(dto.brandColor);
    if (dto.brandColor && !data.brandColor) {
      throw new Error('El color debe ir en formato #RRGGBB, por ejemplo #E11D48.');
    }
  }
  if (dto.tagline !== undefined) {
    const limpia = limpiarTextoDeCarta(dto.tagline ?? '').slice(0, LARGO_FRASE);
    data.tagline = limpia || null;
  }
  const b = await prisma.business.update({
    where: { id: businessId }, data,
    select: { brandColor: true, tagline: true },
  });
  return b;
}

/**
 * Lo que el negocio vendió en un período, con su detalle.
 *
 * Es lo que pedían los dueños —«toda la facturación de lo que se pide»— y lo
 * que el portal no tenía: solo había el panel de HOY, así que no se podía
 * cerrar una semana ni un mes. NO es una factura electrónica (ver
 * `reporte-ventas.ts`): es el reporte con el que se cuadra la caja.
 *
 * Se consulta por `createdAt` y no por `deliveredAt` porque es la fecha que el
 * dueño reconoce —cuándo le pidieron— y es la que ya usa su panel del día; un
 * pedido tomado a las 11 de la noche y entregado a medianoche cambiaría de día
 * entre las dos pantallas.
 */
export async function getSalesReportForBusiness(
  businessId: string,
  from?: string,
  to?: string,
): Promise<ReporteVentas> {
  // La ventana se calcula en hora de COLOMBIA, no con `rangoFechas`: aquél
  // toma «2026-06-10» como medianoche UTC —las 7 de la tarde del 9 aquí—, y
  // entonces la consulta cortaba el día a las 6:59 p. m. y la venta de la noche
  // caía en el día siguiente. La consulta y el agrupamiento parten el día en el
  // mismo instante o el total no cuadra con la suma de los días.
  const rango = ventanaColombiana(from, to);
  const pedidos = await prisma.order.findMany({
    where: {
      businessId,
      status: 'DELIVERED',
      ...(rango.gte || rango.lte ? { createdAt: rango } : {}),
    },
    select: {
      orderRef: true, createdAt: true, mode: true, counterSale: true, status: true,
      subtotal: true, promoDiscount: true, deliveryFee: true, intercityFee: true,
      tipAmount: true, paymentMethod: true,
      lines: { select: { productName: true, quantity: true, unitPrice: true } },
    },
    orderBy: { createdAt: 'asc' },
  });

  return reporteDeVentas(
    pedidos.map((p) => ({
      ref: p.orderRef,
      fecha: p.createdAt,
      mode: p.mode,
      counterSale: p.counterSale,
      status: p.status,
      subtotal: p.subtotal,
      promoDiscount: p.promoDiscount,
      deliveryFee: p.deliveryFee,
      intercityFee: p.intercityFee,
      tipAmount: p.tipAmount,
      paymentMethod: p.paymentMethod,
      lines: p.lines.map((l) => ({
        nombre: l.productName, quantity: l.quantity, unitPrice: l.unitPrice,
      })),
    })),
    rango.gte,
    rango.lte,
  );
}

// ─── Vitrina de una campaña («Burger Show») ──────────────────────────────────

export interface ItemCampanaDTO {
  product: ProductDTO;
  business: {
    id: string;
    name: string;
    imageUrl?: string;
    logoUrl?: string;
    /** Recibiendo pedidos ahora (la misma regla que la vitrina normal). */
    isOpen: boolean;
    cerradoMotivo?: string;
  };
}

/**
 * Los productos de UNA campaña, de todos los locales abiertos, en el orden de
 * `ordenarItemsDeCampana`: lo que se puede pedir ya y con promoción, primero.
 * Solo mientras la campaña rige: terminada, la sección no existe.
 */
export async function getCampaignShowcase(
  campaignId: string,
  ahora: Date = new Date(),
): Promise<ItemCampanaDTO[] | null> {
  const c = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!c || estadoCampana(c, ahora) !== 'vigente') return null;
  const productos = await prisma.product.findMany({
    where: { campaignId, ...filtroALaVenta(), business: { isOpen: true } },
    include: { ..._photoInclude, business: true },
  });
  const motivos = new Map<string | null, string | null>();
  for (const { business: { citySlug } } of productos) {
    if (!motivos.has(citySlug)) motivos.set(citySlug, await motivoSinAlcoholEn(citySlug));
  }
  const items = productos.filter(
    (p) => !motivos.get(p.business.citySlug) || !esAlcohol(p, p.business.category),
  ).map((p) => {
    const dto = _productoPublico(p);
    const v = _estadoVitrina(p.business);
    return {
      product: dto,
      business: {
        id: p.business.id,
        name: p.business.name,
        ...(p.business.imageUrl ? { imageUrl: p.business.imageUrl } : {}),
        ...(p.business.logoUrl ? { logoUrl: p.business.logoUrl } : {}),
        isOpen: v.isOpen,
        ...(v.cerradoMotivo ? { cerradoMotivo: v.cerradoMotivo } : {}),
      },
      recibiendo: v.isOpen,
      descuentoPct: dto.descuentoPct,
      precio: dto.price,
      nombre: dto.name,
    };
  });
  return ordenarItemsDeCampana(items).map(({ product, business }) => ({ product, business }));
}
