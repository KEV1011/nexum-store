import type { CancelacionDTO } from '../lib/cancelacion-cliente';
import type { DriverCardFields } from '../lib/driver-card';

// ─── Location ────────────────────────────────────────────────────────────────

export interface Location {
  lat: number;
  lng: number;
  address: string;
}

// ─── Vehicle ─────────────────────────────────────────────────────────────────

export interface Vehicle {
  brand: string;
  model: string;
  year: number;
  plate: string;
  color: string;
}

// ─── Bank Account ─────────────────────────────────────────────────────────────

export interface BankAccount {
  bank: string;
  type: string;
  number: string;
}

// ─── Driver ──────────────────────────────────────────────────────────────────

export type DriverStatus = 'online' | 'offline' | 'busy';

export interface Driver {
  id: string;
  name: string;
  phone: string;
  rating: number | null;  // null = todavía sin calificaciones
  totalTrips: number;
  vehicle: Vehicle;
  bankAccount: BankAccount;
}

export interface DriverDTO {
  id: string;
  name: string;
  phone: string;
  rating: number | null;  // null = todavía sin calificaciones
  totalTrips: number;
  vehicle: Vehicle;
  bankAccount: BankAccount;
}

export interface DriverStatusDTO {
  status: DriverStatus;
  dailyTrips: number;
  dailyEarnings: number;
}

// ─── Passenger ───────────────────────────────────────────────────────────────

export interface Passenger {
  id: string;
  name: string;
  /// Null: todavía no existe calificación de pasajeros. NO se inventa un 5,0.
  rating: number | null;
  /** Identidad del pasajero verificada (KYC) — el conductor decide con confianza. */
  verified?: boolean;
}

// ─── Trip ─────────────────────────────────────────────────────────────────────

export type TripState =
  | 'pending'
  | 'accepted'
  | 'going_to_pickup'
  | 'arrived_at_pickup'
  | 'in_progress'
  | 'completed'
  | 'rejected'
  | 'cancelled';

export interface Trip {
  id: string;
  passenger: Passenger;
  origin: Location;
  destination: Location;
  distanceKm: number;
  estimatedMinutes: number;
  state: TripState;
  grossFare: number;
  netEarning: number;
  createdAt: Date;
  acceptedAt?: Date;
  startedAt?: Date;
  arrivedAt?: Date;
  completedAt?: Date;
  driverId?: string;
}

export interface TripRequestDTO {
  id: string;
  passenger: Passenger;
  origin: Location;
  destination: Location;
  distanceKm: number;
  estimatedMinutes: number;
  estimatedFare: number;
  /** TAXI | MOTO | PARTICULAR | ENVIOS | MANDADO — ENVIOS exige prueba de foto. */
  serviceType?: string;
  /**
   * La tarifa de este viaje la fija el decreto municipal.
   *
   * Viaja en la oferta porque la app lo deducía con `serviceType == 'TAXI'`, y
   * eso es cierto solo si el operador cargó el decreto: sin él, el taxi cobra
   * con NUESTRA tabla y enseñarle «Tarifa autorizada» al conductor es decirle
   * que el precio es el oficial cuando no lo es.
   */
  tarifaRegulada?: boolean;
  /** Cómo pagará el pasajero. Los valores los define `lib/metodos-pago`. */
  paymentMethod?: string;
  /**
   * Ese método, ya redactado para el conductor («Te paga por Nequi»). Lo
   * escribe el servidor para que añadir un método no deje un hueco en blanco
   * en las apps que no se hayan actualizado.
   */
  paymentNote?: string;
  /**
   * Cupón del pasajero, si lo hay. Va en la OFERTA a propósito.
   *
   * `estimatedFare` es lo que el conductor GANA, y no cambia por el cupón: el
   * descuento lo pone la plataforma. Pero en un viaje en efectivo lo que
   * recibe en la mano es `cobraAlPasajero`, que es menos. Enterarse de eso al
   * final del día cuadrando la caja sería una sorpresa desagradable con toda
   * la razón; verlo antes de aceptar, no.
   */
  promoDiscount?: number;
  /** Lo que el conductor debe cobrarle al pasajero = tarifa − descuento. */
  cobraAlPasajero?: number;
  /** Paradas intermedias, en orden. Van en la oferta: cambian el viaje. */
  stops?: TripStopDTO[];
  /**
   * Para iniciar el viaje hay que teclear el código de abordaje del pasajero.
   * Va el AVISO, nunca el código: si el conductor pudiera leerlo, no probaría
   * nada (ver `lib/codigo-abordaje`).
   */
  requiresBoardingPin?: boolean;
  /** Lo que el pasajero le escribió («Estoy en la portería»). */
  passengerNote?: string;
}

export interface TripSummaryDTO {
  id: string;
  passenger: Passenger;
  origin: Location;
  destination: Location;
  distanceKm: number;
  durationMinutes: number;
  grossFare: number;
  commission: number;
  netEarning: number;
  completedAt: string;
}

// ─── Earnings ─────────────────────────────────────────────────────────────────

export interface TripEarningEntry {
  tripId: string;
  origin: string;
  destination: string;
  grossFare: number;
  netEarning: number;
  completedAt: string;
}

export interface DailyEarningsDTO {
  date: string;
  totalEarnings: number;
  totalTrips: number;
  averagePerTrip: number;
  trips: TripEarningEntry[];
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

export interface JwtPayload {
  driverId: string;  // documentNumber for new (unregistered) drivers during registration
  phone: string;
}

export interface RegisterDriverDTO {
  phone: string;
  fullName: string;
  documentType: 'CC' | 'CE' | 'PA';  // Cédula, Cédula Extranjería, Pasaporte
  documentNumber: string;
  vehicleBrand: string;
  vehicleModel: string;
  vehicleYear: number;
  vehiclePlate: string;      // Formato colombiano ABC-123
  vehicleColor: string;
  vehicleType: 'particular' | 'taxi';
  bankName: string;
  bankAccountType: 'Ahorros' | 'Corriente';
  bankAccountNumber: string;
}

// ─── API Responses ────────────────────────────────────────────────────────────

export interface SuccessResponse<T = unknown> {
  success: true;
  data: T;
}

export interface ErrorResponse {
  success: false;
  error: string;
}

export type ApiResponse<T = unknown> = SuccessResponse<T> | ErrorResponse;

// ─── WebSocket Messages ───────────────────────────────────────────────────────

export type WsMessageType =
  | 'auth'
  | 'auth_ok'
  | 'auth_error'
  // El servidor rechaza ponerlo EN LÍNEA (identidad sin verificar o documentos
  // vencidos). Trae `code` y `error`, igual que la respuesta REST.
  | 'driver_blocked'
  | 'client_auth'
  | 'client_auth_ok'
  | 'client_auth_error'
  | 'subscribe_order'
  | 'unsubscribe_order'
  | 'order_update'
  | 'trip_request'
  | 'accept'
  | 'reject'
  | 'trip_cancelled'
  | 'trip_accepted'
  | 'trip_rejected'
  | 'status_update'
  | 'subscribe_trip'
  | 'unsubscribe_trip'
  | 'trip_update'
  | 'location_update'
  | 'driver_location'
  | 'trip_request_client'
  | 'ping'
  | 'offer_resync'
  | 'pong'
  | 'error'
  | 'operator_auth'
  | 'operator_auth_ok'
  | 'operator_auth_error'
  | 'freight_new'
  | 'business_auth'
  | 'business_auth_ok'
  | 'business_auth_error'
  | 'new_order'
  // Trip status updates from driver
  | 'trip_status'
  | 'trip_status_ack'
  // Mandado (errand) messages
  | 'driver_mode'
  | 'errand_request'
  | 'accept_errand'
  | 'reject_errand'
  | 'errand_accepted'
  | 'errand_rejected'
  | 'errand_status'
  | 'errand_status_ack'
  | 'errand_update'
  | 'errand_cancelled'
  | 'subscribe_errand'
  | 'unsubscribe_errand'
  // Pedidos: despacho real a repartidores
  | 'order_request' // server → driver: oferta de pedido para entregar
  | 'accept_order'
  | 'reject_order'
  | 'order_accept_ok'
  | 'order_rejected'
  | 'order_status'
  | 'order_status_ack'
  | 'entrega_cambiada' // server → driver: el cliente corrigió a dónde se lleva
  | 'order_cancelled' // server → driver: el cliente canceló el pedido
  // Intercity messages
  | 'subscribe_intercity'
  | 'unsubscribe_intercity'
  | 'intercity_update'
  | 'intercity_request' // server → driver: oferta de reserva intermunicipal
  | 'intercity_accept' // driver → server: acepta (counterFare opcional)
  | 'intercity_reject' // driver → server: rechaza la oferta
  | 'intercity_accept_ok' // server → driver: aceptación registrada
  | 'intercity_cancelled' // server → driver: el cliente canceló la reserva
  | 'intercity_stage' // driver → server: voy en camino / llegué a recoger
  | 'intercity_stage_ok'
  | 'intercity_start' // driver → server: inicia el viaje confirmado
  | 'intercity_start_ok' // server → driver: inicio registrado (IN_PROGRESS)
  | 'intercity_complete' // driver → server: finaliza el viaje
  | 'intercity_complete_ok' // server → driver: viaje liquidado (COMPLETED)
  // Shared pooled-ride (Modelo A) messages
  | 'subscribe_pooled'
  | 'unsubscribe_pooled'
  | 'pooled_update'
  // Ride negotiation (inDriver-style: multi-driver + bids + chat)
  | 'driver_register' // driver joins the live pool to receive ride requests
  | 'ride_request_new' // server → drivers: a new ride is open for bidding
  | 'ride_bid' // driver → server: place/counter a bid
  | 'ride_bid_withdraw' // driver → server: withdraw bid
  | 'ride_accept_bid' // client → server: accept a driver's bid
  | 'ride_cancel' // either party cancels
  | 'ride_status' // matched driver advances lifecycle
  | 'ride_update' // server → both: ride state changed
  | 'subscribe_ride' // client/driver watch a specific ride
  | 'unsubscribe_ride'
  | 'ride_location' // matched driver GPS → client
  // Chat (Feature A)
  | 'chat_send'
  | 'chat_message'
  | 'subscribe_chat'
  | 'unsubscribe_chat'
  // Chat del viaje normal (persistente)
  | 'subscribe_trip_chat'
  | 'unsubscribe_trip_chat'
  | 'trip_chat_send'
  | 'trip_chat_message'
  | 'trip_chat_history';

export interface WsMessage {
  type: WsMessageType;
  [key: string]: unknown;
}

export interface WsAuthMessage {
  type: 'auth';
  token: string;
}

export interface WsAcceptMessage {
  type: 'accept';
  tripId: string;
}

export interface WsRejectMessage {
  type: 'reject';
  tripId: string;
}

export interface WsTripRequestMessage {
  type: 'trip_request';
  trip: TripRequestDTO;
}

export interface WsTripCancelledMessage {
  type: 'trip_cancelled';
  tripId: string;
  reason: string;
}

// ─── Business ─────────────────────────────────────────────────────────────────

/**
 * Qué vende el comercio.
 *
 * `store` es el almacén de mercancía (ropa, calzado, tecnología,
 * electrodomésticos); `other` sigue siendo el cajón de lo que no encaja en
 * ninguna —una peluquería, una lavandería—, que es justo por lo que no se
 * reutilizó para la mercancía.
 */
export type BusinessCategory =
  | 'restaurant' | 'supermarket' | 'pharmacy' | 'store' | 'liquor' | 'butcher' | 'other';

/** Las categorías válidas, para validar lo que llega de fuera. */
export const BUSINESS_CATEGORIES: readonly BusinessCategory[] = [
  'restaurant', 'supermarket', 'pharmacy', 'store', 'liquor', 'butcher', 'other',
] as const;

export interface Business {
  id: string;
  name: string;
  ownerName: string;
  phone: string;
  address: string;
  category: BusinessCategory;
  accessToken: string;     // short unique token for portal URL /negocio/[token]
  whatsapp?: string;       // optional WhatsApp number for notifications
  imageUrl?: string;       // foto de portada del local (null = sin portada)
  createdAt: Date;
  isActive: boolean;
  /** Punto del negocio en el mapa (null si aún no se ha fijado). */
  lat?: number;
  lng?: number;
  /** Plaza del comercio (`plazaDeCoordenadas`), null si su punto no cayó en una. */
  citySlug?: string | null;
  /** A qué otras ciudades despacha. Vacía = solo la suya. */
  shipsTo?: Array<{ city: string; fee: number; etaHours: number; cutoff?: string }>;
  /**
   * Desde cuándo el plan del comercio está sin pagar (ISO), o null si está al
   * día. El portal lo usa para avisarle que sus pedidos están saliendo como
   * mandados de compra en vez de llegarle.
   */
  pagoPendienteDesde?: string | null;
}

export interface RegisterBusinessDTO {
  name: string;
  ownerName: string;
  phone: string;
  address: string;
  category: BusinessCategory;
  whatsapp?: string;
  /** Slug del municipio. Sin él, la dirección se resuelve en cualquier ciudad. */
  city?: string;
}

// ─── Delivery Orders ──────────────────────────────────────────────────────────

export type DeliveryOrderStatus =
  | 'pending'     // driver heading to business
  | 'at_pickup'   // driver arrived at business
  | 'in_transit'  // picked up with photo, heading to customer
  | 'delivered';  // delivered with proof

// `DeliveryOrder`, `CreateDeliveryOrderDTO` y `OrderStatusUpdateDTO` vivían
// aquí sin un solo consumidor: eran los tipos de `POST /business/orders` y
// `PATCH /business/orders/:id/status`, dos rutas retiradas por inseguras. Se
// borran con la firma porque dos de ellos declaraban el `hasSignature` que
// nadie escribía, y un tipo muerto que menciona un campo muerto es la forma
// más fácil de resucitar los dos.

export interface DeliveryOrderSummaryDTO {
  id: string;
  orderRef: string;
  customerName: string;
  customerAddress: string;
  status: DeliveryOrderStatus;
  grossFare: number;
  createdAt: string;
  pickedUpAt?: string;
  deliveredAt?: string;
  pickupPhotoUrl?: string;
  deliveryPhotoUrl?: string;
  /** PIN que el negocio dicta al repartidor al entregarle el pedido. */
  pickupPin?: string;
  /** Derivado de `signatureUrl`. No hay columna: un flag guardado al lado del
   *  archivo acaba diciendo que hay firma donde no la hay. */
  hasSignature: boolean;
  /** La firma dibujada por quien recibió, para poder abrirla. */
  signatureUrl?: string;
  signedByName?: string;
  signedAt?: string;
  driverName: string;
  driverPhone: string;
  contactChannel?: 'in_app_chat' | 'call_proxy';
  maskedPhone?: string;
  hasPickupProof: boolean;
  hasDeliveryProof: boolean;
  hasFullCustody: boolean;
}

// ─── WhatsApp Notifications ───────────────────────────────────────────────────

export type WhatsAppTemplateId =
  | 'driver_arriving'      // conductor en camino al local
  | 'order_picked_up'      // pedido recogido (con foto)
  | 'order_delivered';     // pedido entregado al cliente

export interface WhatsAppNotification {
  to: string;              // +57XXXXXXXXXX
  templateId: WhatsAppTemplateId;
  variables: Record<string, string>;
  sentAt: Date;
}

// ─── Business WebSocket Messages ──────────────────────────────────────────────

export type BusinessWsMessageType =
  | 'operator_auth'
  | 'operator_auth_ok'
  | 'operator_auth_error'
  | 'freight_new'
  | 'business_auth'
  | 'business_auth_ok'
  | 'business_auth_error'
  | 'order_status_update'
  | 'new_order'
  | 'ping'
  | 'pong';

export interface BusinessWsMessage {
  type: BusinessWsMessageType;
  [key: string]: unknown;
}

// ─── Client ───────────────────────────────────────────────────────────────────

export interface ClientDTO {
  id: string;
  /** Null en cuentas abiertas con Google o Apple. */
  phone: string | null;
  /** Para pintar. Cae a un genérico cuando el pasajero aún no lo ha dicho. */
  name: string;
  /**
   * El pasajero todavía no ha dicho cómo se llama, así que `name` es de
   * relleno. La app lo pregunta UNA vez; el servidor no lo inventa ni lo
   * guarda, porque entonces no habría forma de distinguir «no lo dijo» de
   * «se llama así».
   */
  needsName?: boolean;
}

export interface ClientJwtPayload {
  clientId: string;
  /** Null en cuentas abiertas con Google o Apple (ver acceso-social). */
  phone: string | null;
  role: 'client';
}

export interface ClientProfileDTO {
  id: string;
  /** Null en cuentas abiertas con Google o Apple. */
  phone: string | null;
  /** A dónde lo llama el repartidor, si dejó uno distinto. Sin verificar. */
  contactPhone?: string;
  /** No hay a dónde llamarlo: la app se lo pide antes de un servicio. */
  needsPhone?: boolean;
  /** Para pintar. Cae a un genérico cuando el pasajero aún no lo ha dicho. */
  name: string;
  /**
   * Mismo significado que en `ClientDTO`: el nombre que va arriba es de
   * relleno. La pantalla de Cuenta lo usa para invitar a ponerlo y, sobre
   * todo, para NO precargar el relleno en el campo de edición: quien pulsa
   * «Guardar» sin mirar se quedaría llamándose «Pasajero».
   */
  needsName?: boolean;
  email?: string;
  avatarUrl?: string;
  memberSince: string;
}

// ─── Products & Public Business ──────────────────────────────────────────────

export interface ProductPhotoDTO {
  id: string;
  url: string;
}

export interface ProductOptionDTO {
  id: string;
  name: string;
  priceDelta: number;
  isAvailable: boolean;
  /** Unidades del inventario que saca (six pack = 6). Ausente = 1. */
  stockUnits?: number;
}

export interface OptionGroupDTO {
  id: string;
  name: string;
  required: boolean;
  minSelect: number;
  maxSelect: number;
  /**
   * «Obligatorio · elige 1», «Opcional · hasta 10».
   *
   * La REDACTA el servidor (`etiquetaDeGrupo`) y la enseñan igual el portal,
   * la app y la carta del QR: si cada superficie compusiera su frase, el dueño
   * creería publicar una regla y en el teléfono saldría otra.
   */
  label: string;
  /**
   * En cuántos platos se usa este grupo. Solo se rellena en la biblioteca del
   * portal: es lo que avisa de que tocar el precio del aguacate cambia las
   * doce arepas a la vez.
   */
  usedBy?: number;
  options: ProductOptionDTO[];
}

export interface ProductDTO {
  id: string;
  businessId: string;
  name: string;
  description: string;
  price: number;
  /** Precio antes de la rebaja. Ausente = este producto no está en oferta. */
  compareAtPrice?: number;
  /** Hasta cuándo rige la promoción de este producto. */
  promoUntil?: string | null;
  /** El porcentaje ya calculado, para que la app no repita la aritmética. */
  descuentoPct?: number;
  /** Puesto en «lo más pedido» de SU tienda. Ausente = no está entre los primeros
   *  o la tienda todavía no ha vendido lo suficiente para que signifique algo. */
  masPedidoPuesto?: number;
  category: string;
  imageUrl?: string;
  isAvailable: boolean;
  /** Posición en la carta. El cliente y el portal la ven en este orden. */
  sortOrder: number;
  // Galería adicional (además de `imageUrl`). Vacía si no hay más fotos.
  images: ProductPhotoDTO[];
  // Variantes/opciones del producto (tamaños, adiciones, quitar). Vacío si no.
  optionGroups: OptionGroupDTO[];
  /** Se ofrece en «Acompaña tu pedido» al pagar. */
  suggestAsAddon: boolean;
  /**
   * Suena a bebida o acompañamiento (`carta-rol`). Solo ORIENTA al portal: qué
   * proponer en «Bebidas y acompañamientos» y cuándo avisar de que se marcó
   * algo que parece un plato.
   */
  pareceAcompanamiento: boolean;
  /**
   * Solo en el portal: está marcado para ofrecerse al pagar, pero es un plato
   * fuerte (`seOfreceAlPagar`) y al cliente no se le ofrece.
   */
  addonIgnorado?: true;
  // ── Inventario (supermercados y farmacias) ──────────────────────────────
  // Ausentes en un restaurante, que no lleva control de existencias.
  barcode?: string;
  sku?: string;
  /** undefined = el negocio no controla inventario de este producto. */
  stock?: number;
  unit?: string;
  brand?: string;
  model?: string;
  warrantyMonths?: number | null;
  /** Campaña en la que está inscrito. Ausente = producto de siempre. */
  campaignId?: string;
  /** Solo existe mientras la campaña rige (especial del evento). */
  campaignOnly?: boolean;
  /** Nombre de la campaña, para la etiqueta del portal. */
  campaignTitle?: string;
  /** Es licor: +18 en la app y cédula en la puerta. Ya resuelto (`esAlcohol`). */
  alcohol?: boolean;
  /** Lo que marcó el dueño. Ausente = no lo ha dicho y `alcohol` se dedujo. */
  isAlcohol?: boolean;
}

// Payload para reemplazar TODAS las opciones de un producto de una vez (el
// portal edita la estructura completa y la guarda con un PUT).
export interface SetProductOptionsDTO {
  groups: Array<{
    /**
     * Grupo que YA existe en la biblioteca del negocio. Sin id se crea uno
     * nuevo. Es lo que permite que dos platos compartan el mismo grupo y que
     * su precio viva en un solo sitio.
     */
    id?: string;
    name: string;
    required?: boolean;
    minSelect?: number;
    maxSelect?: number;
    options: Array<{ name: string; priceDelta?: number; isAvailable?: boolean; stockUnits?: number | null }>;
  }>;
}

// El dueño gestiona su catálogo desde el portal (`/negocio/[token]`).
export interface CreateProductDTO {
  name: string;
  price: number;
  /** Precio anterior para el tachado. Vacío/null = sin descuento. */
  compareAtPrice?: number | string | null;
  /** Hasta cuándo rige la promoción de este producto. */
  promoUntil?: string | null;
  description?: string;
  category?: string;
  imageUrl?: string;
  // ── Inventario (supermercados/farmacias). Omitir en restaurantes. ────────
  barcode?: string;
  sku?: string;
  /** null explícito = dejar de controlar inventario de este producto. */
  stock?: number | null;
  unit?: string;
  brand?: string;
  model?: string;
  warrantyMonths?: number | null;
  /**
   * Grupos de la biblioteca de adiciones que el plato usa desde que nace.
   * Se adjuntan sin reescribirlos: son compartidos con otros platos.
   */
  optionGroupIds?: string[];
  /**
   * Ofrecerlo en «Acompaña tu pedido» al pagar.
   *
   * Sigue siendo un producto normal: entra como una línea más, descuenta
   * existencias y cuenta en el reporte de ventas. Lo único que cambia es que
   * se le propone al cliente antes de cerrar el carrito.
   */
  suggestAsAddon?: boolean;
  /**
   * Inscribirlo en una campaña («Burger Show»). Null explícito = sacarlo.
   * Debe ser una campaña que no haya terminado y de la ciudad del local.
   */
  campaignId?: string | null;
  /** Solo existe mientras la campaña rige. Por defecto, sí. */
  campaignOnly?: boolean;
  /** Es licor, dicho por el dueño. */
  isAlcohol?: boolean;
}

export interface UpdateProductDTO {
  name?: string;
  /** Posición en la carta. Menor = más arriba. */
  sortOrder?: number;
  price?: number;
  /** Precio anterior para el tachado. Null/vacío = quitar el descuento. */
  compareAtPrice?: number | string | null;
  /** Hasta cuándo rige la promoción de este producto. */
  promoUntil?: string | null;
  description?: string;
  category?: string;
  imageUrl?: string;
  isAvailable?: boolean;
  // ── Inventario (supermercados/farmacias). Omitir en restaurantes. ────────
  barcode?: string;
  sku?: string;
  /** null explícito = dejar de controlar inventario de este producto. */
  stock?: number | null;
  unit?: string;
  brand?: string;
  model?: string;
  warrantyMonths?: number | null;
  /**
   * Ofrecerlo en «Acompaña tu pedido» al pagar.
   *
   * Sigue siendo un producto normal: entra como una línea más, descuenta
   * existencias y cuenta en el reporte de ventas. Lo único que cambia es que
   * se le propone al cliente antes de cerrar el carrito.
   */
  suggestAsAddon?: boolean;
  /**
   * Inscribirlo en una campaña («Burger Show»). Null explícito = sacarlo.
   * Debe ser una campaña que no haya terminado y de la ciudad del local.
   */
  campaignId?: string | null;
  /** Solo existe mientras la campaña rige. Por defecto, sí. */
  campaignOnly?: boolean;
  /** Es licor, dicho por el dueño. */
  isAlcohol?: boolean;
}

export interface BusinessPublicDTO {
  id: string;
  name: string;
  category: BusinessCategory;
  address: string;
  /**
   * Reputación REAL, o null si nadie la ha calificado todavía.
   *
   * Antes era `@default(5.0)` en la base y NUNCA se calculaba: la app enseñaba
   * un «5.0» que no dio nadie. Null significa «sin calificaciones», y la app
   * escribe «Nuevo» en vez de inventar una nota.
   */
  rating: number | null;
  /** Sobre cuántas calificaciones. Cero = la nota es null. */
  ratingCount: number;
  etaMinutes: number;
  deliveryFee: number;
  /** El domicilio depende de la dirección: `deliveryFee` es el «desde». */
  domicilioDesde?: true;
  isOpen: boolean;
  /** Por qué está cerrada, si lo está: «Abre mañana a las 08:00», «Pausado». */
  cerradoMotivo?: string;
  /**
   * Si el local es nuestro cliente (`true`) o si la ficha la abrimos nosotros
   * desde una foto de su carta (`false`).
   *
   * Es lo que cambia TODA la pantalla: con `false`, los precios se enseñan
   * como REFERENCIA y el botón no dice «pedir» sino que vamos a comprarlo. Va
   * ausente en los DTO que no lo consultan, y la app lo trata como `true`:
   * una app vieja sigue viendo exactamente lo de hoy.
   */
  claimed?: boolean;
  imageUrl?: string;
  openingHours?: string;
  /** Horario estructurado, si el negocio lo declaró. */
  hours?: Array<{ dia: number; abre: string; cierra: string }>;
  /** Promoción de la tienda. Ausentes = no tiene ninguna que anunciar. */
  promoMinAmount?: number;
  promoDiscount?: number;
  /** La plaza del comercio, o null si su dirección no cayó en ninguna. */
  citySlug?: string | null;
  /**
   * A qué otras ciudades despacha, con su precio y su promesa.
   *
   * Lista vacía = solo entrega en su propia ciudad, que es como está todo
   * comercio hasta que su dueño declare destinos.
   */
  shipsTo?: Array<{ city: string; fee: number; etaHours: number; cutoff?: string }>;

  /**
   * La identidad del local, para su propia carta del QR.
   *
   * Los cuatro son opcionales y su ausencia es informativa: sin logo va la
   * inicial, sin frase no va nada, sin fotos no se dibuja la galería y sin
   * color se usa el de ZIPA. Nada se rellena con un sustituto bonito, que en
   * una carta haría creer que hay una foto donde no la hay.
   *
   * LA PALETA LA CALCULA EL SERVIDOR, no la pantalla. Qué texto se lee encima
   * del color del local es una cuenta de contraste (WCAG), determinista y con
   * una garantía probada de 4,5:1; hacerla también en TypeScript del navegador
   * sería tener la misma cuenta en dos sitios, que es exactamente cómo el
   * formateador de moneda acabó en diecisiete copias y dos formatos.
   *
   * `marca` ausente = el local no declaró color y la carta usa el de ZIPA.
   */
  logoUrl?: string;
  tagline?: string;
  gallery?: string[];
  marca?: { color: string; sobre: string; suave: string };

  products: ProductDTO[];
}

// Ajustes que el dueño edita desde el portal (perfil + vitrina).
export interface BusinessSettingsDTO {
  name?: string;
  /** El rubro del local: decide su catálogo, su portal y en qué filtro sale. */
  category?: string;
  address?: string;
  phone?: string;
  whatsapp?: string;
  deliveryFee?: number;
  etaMinutes?: number;
  /** Promoción de la tienda. Las dos o ninguna; vacías = quitarla. */
  promoMinAmount?: number | string | null;
  promoDiscount?: number | string | null;
  /** Vigencia de la promoción (ISO o ''). Vacías = siempre vigente. */
  promoFrom?: string | null;
  promoUntil?: string | null;
  acceptingOrders?: boolean;
  openingHours?: string;
  /** Horario estructurado: [{dia,abre,cierra}]. [] = sin horario (siempre abierta). */
  hours?: unknown;
  /** Pausa temporal en minutos desde ahora. 0/null = quitarla. */
  pauseMinutes?: number | string | null;
  pauseReason?: string | null;
}

// Estadísticas de ventas del negocio en un rango de fechas.
export interface BusinessStatsDTO {
  from: string;
  to: string;
  ordersCount: number;
  deliveredCount: number;
  cancelledCount: number;
  inProgressCount: number;
  revenue: number; // suma de subtotales de pedidos no cancelados
  topProducts: Array<{ name: string; quantity: number; revenue: number }>;
}

// ─── Client Orders ────────────────────────────────────────────────────────────

export interface ClientOrderLineDTO {
  productId: string;
  quantity: number;
  unitPrice: number;
  /**
   * Opciones elegidas, por id. Es lo que el servidor usa para recalcular el
   * precio y componer el resumen que lee la cocina.
   *
   * Opcional a propósito: hay apps instaladas que no lo mandan y deben seguir
   * funcionando. Sin ids se aplica la validación antigua (suelo el precio del
   * catálogo, techo el triple) — menos exacta, pero no deja a nadie fuera.
   */
  optionIds?: string[];
  /**
   * Resumen de las opciones. Solo se usa cuando la app no manda `optionIds`;
   * con ids, el servidor lo genera y descarta este.
   */
  optionsSummary?: string;
  /** Nota del cliente para la cocina: "sin cebolla", "bien cocida". */
  notes?: string;
}

export interface ClientPlaceOrderDTO {
  businessId: string;
  deliveryAddress: string;
  items: ClientOrderLineDTO[];
  // Coordenadas de la dirección de entrega, cuando el cliente la eligió de
  // las sugerencias o la marcó en el mapa. Sin ellas el pedido funciona
  // igual, pero su seguimiento no puede dibujarse en el mapa.
  deliveryLat?: number;
  deliveryLng?: number;
  /**
   * Solo para envíos a otra ciudad: que un repartidor la lleve hasta la puerta
   * en destino, en vez de recogerla el cliente en la taquilla.
   *
   * Ausente o false = recoge en taquilla, y entonces NO se le cobra domicilio.
   */
  lastMile?: boolean;

  /** Marcó «Soy estudiante UP»: domicilio con tarifa de estudiante (con carnet). */
  estudianteUP?: boolean;
  /** Declaró ser mayor de 18 años (solo se pregunta si el pedido lleva licor). */
  mayorDeEdad?: boolean;

  /**
   * Con qué va a pagar. Los valores los define `lib/metodos-pago`, el MISMO
   * catálogo del viaje urbano.
   *
   * Ausente = efectivo, que es lo que hacían todos los pedidos antes de que
   * esto existiera y lo que siguen mandando las apps ya instaladas.
   */
  paymentMethod?: string;
  /** Cupón de ZIPA. Baja solo el domicilio; el valor lo pone el servidor. */
  promoCode?: string;
}

export interface ClientOrderSummaryDTO extends DriverCardFields {
  id: string;
  orderRef: string;
  businessId: string;
  businessName: string;
  status: string;
  /**
   * Cómo se sirve. `DINE_IN` = el comensal pidió desde el QR de su mesa: no hay
   * repartidor, ni domicilio cobrado, ni dirección real que mostrar.
   *
   * Opcional para que las apps ya instaladas sigan leyendo este DTO.
   */
  mode?: 'DELIVERY' | 'DINE_IN' | 'TAKEAWAY';
  /** La mesa, solo en los pedidos en mesa. Es lo que la cocina tiene que ver. */
  tableLabel?: string;
  subtotal: number;
  /** Descuento de la promoción de la tienda que se aplicó a ESTE pedido. */
  promoDiscount?: number;
  deliveryFee: number;
  /**
   * Flete de la encomienda a otra ciudad, aparte del domicilio.
   *
   * Van separados porque son de dos bolsillos: el domicilio lo cobra el
   * repartidor urbano y el flete la transportadora. Sin este campo el recibo
   * del cliente no cuadra —subtotal + domicilio no da el total— y la app
   * tendría que adivinar la diferencia.
   */
  intercityFee?: number;
  /** Cupón de ZIPA que bajó el domicilio. Ya está restado en `total`. */
  couponCode?: string;
  couponDiscount?: number;
  /** Hasta cuándo se cancela gratis y cuánto costaría después. */
  cancelacion?: CancelacionDTO;
  total: number;
  /** Lleva licor: el repartidor pide la cédula al entregar. */
  llevaLicor?: boolean;
  etaMinutes: number;
  /**
   * Cuándo se prometió la entrega, en ISO. Solo en envíos a otra ciudad.
   *
   * Es un instante y no unas horas a propósito: «doce horas» dicho a las cinco
   * de la tarde, con el bus de las cuatro ya ido, es mentira. `etaMinutes`
   * sigue ahí para las apps instaladas que no lo leen.
   */
  promisedAt?: string;
  /** Si se la llevan hasta la puerta en destino o la recoge en la taquilla. */
  lastMile?: boolean;
  /**
   * Se agotó la búsqueda de repartidor y ya se avisó.
   *
   * Con el pedido esperando en la taquilla de destino, es lo que permite
   * ofrecerle al cliente ir por él: antes de agotarse no se le propone nada
   * —todavía puede aparecer alguien— y dárselo como opción desde el primer
   * minuto haría que renunciara a un reparto que sí iba a llegar.
   */
  sinRepartidor?: boolean;

  /** Con qué paga el cliente (`lib/metodos-pago`). Ausente = efectivo. */
  paymentMethod?: string;
  /** «Nequi», «Llave Bre-B»… El texto lo resuelve el servidor. */
  paymentLabel?: string;
  /** Lo que lee quien entrega: «Te paga por Nequi», «Ya pagado en la app». */
  paymentNote?: string;
  /**
   * Si el dinero lo recibe el repartidor en la puerta.
   *
   * Es lo que separa «cobra» de «no cobra», y confundirlo cuesta plata real:
   * decirle «ya está pagado» cuando le van a transferir es dejar que entregue
   * sin recibir nada.
   */
  cobraElRepartidor?: boolean;

  /**
   * Qué pasó y cuándo, paso a paso.
   *
   * Lo arma el servidor (`lib/linea-tiempo-pedido`) porque los pasos dependen
   * de la FORMA del pedido —en mesa, domicilio urbano, encomienda en taquilla
   * o encomienda a la puerta— y cada versión instalada de la app contaría una
   * historia distinta si los dedujera por su cuenta.
   */
  timeline?: Array<{
    clave: string;
    titulo: string;
    detalle?: string;
    /** ISO, o null si ese paso no dejó registro. Nunca se inventa. */
    at: string | null;
    estado: 'cumplido' | 'actual' | 'pendiente' | 'cancelado';
  }>;
  items: Array<{
    productName: string;
    quantity: number;
    unitPrice: number;
    subtotal: number;
    optionsSummary?: string;
    /** Lo que el cliente pidió de palabra: "sin cebolla", "bien cocida". */
    notes?: string;
  }>;
  deliveryAddress: string;
  driverName?: string;
  driverPhone?: string;
  contactChannel?: 'in_app_chat' | 'call_proxy';
  maskedPhone?: string;
  pickupPhotoUrl?: string;
  deliveryPhotoUrl?: string;
  /** Derivado de `signatureUrl`; no hay columna que pueda discrepar. */
  hasSignature: boolean;
  signatureUrl?: string;
  signedByName?: string;
  signedAt?: string;
  createdAt: string;
  pickedUpAt?: string;
  deliveredAt?: string;
  // Cocina: tiempo de preparación fijado por el restaurante y sus marcas de
  // tiempo. Permiten al cliente ver un ETA en vivo (aceptado + prep → listo).
  prepMinutes?: number;
  acceptedAt?: string;
  readyAt?: string;
  // Geografía real del pedido, para que el cliente vea DÓNDE va su repartidor
  // en vez de un dibujo. Antes el mapa de seguimiento inventaba las posiciones
  // con el hash del nombre del negocio y del texto de la dirección.
  // Nulos cuando el negocio no tiene coordenadas: la app oculta el mapa en vez
  // de mostrar uno falso.
  businessLat?: number;
  businessLng?: number;
  deliveryLat?: number;
  deliveryLng?: number;
  // Posición viva del repartidor (heartbeat), solo mientras lleva el pedido.
  driverLat?: number;
  driverLng?: number;
}

// ─── Client Trips ─────────────────────────────────────────────────────────────

export type ClientTripStatus =
  /** Reservado para más tarde; todavía no se le ofrece a nadie. */
  | 'scheduled'
  | 'searching'
  | 'accepted'
  | 'arriving'
  | 'arrived'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

export type TransportServiceType = 'taxi' | 'moto' | 'particular' | 'envios';

export interface ClientTripDTO {
  id: string;
  /** Hasta cuándo se cancela gratis y cuánto cuesta después (vivo). */
  cancelacion?: CancelacionDTO;
  requestRef: string;
  /** La indicación que el pasajero le dejó al conductor. */
  passengerNote?: string;
  serviceType: TransportServiceType;
  originAddress: string;
  destinationAddress: string;
  estimatedFare: number;
  /** Tarifa final liquidada por el backend (solo al completar). */
  finalFare?: number;
  /** Para cuándo está reservado, en ISO. Ausente = viaje inmediato. */
  scheduledFor?: string;
  /** Cupón aplicado a este viaje, si lo hubo. */
  promoCode?: string;
  /**
   * Lo que se le descuenta al pasajero. NO sale del bolsillo del conductor:
   * su liquidación es la misma que sin cupón (ver `lib/descuento-viaje`).
   */
  promoDiscount?: number;
  /**
   * Lo que el pasajero paga de verdad = tarifa − descuento. Se DERIVA, nunca
   * se guarda: un total guardado y un descuento guardado acaban discrepando y
   * nadie sabe cuál miente.
   */
  totalPasajero?: number;
  /**
   * Por qué NO se aplicó el cupón que se pidió. El viaje sale igual —dejar a
   * alguien sin taxi por un descuento sería un mal cambio— pero se dice, en
   * vez de cobrar de más en silencio.
   */
  promoError?: string;
  /**
   * Cómo acordó pagar el pasajero. El conductor tiene que saberlo ANTES de
   * llegar: con 'transferencia' no puede esperar billetes en la mano.
   */
  paymentMethod?: string;
  distanceKm: number;
  etaMinutes: number;
  status: ClientTripStatus;
  /**
   * Viaje encadenado: el conductor ya aceptó este viaje pero sigue terminando
   * otro con un pasajero a bordo, cerca de su destino. La app lo dice para que
   * el carro yendo hacia otro lado no se lea como que no viene. Ausente = no.
   */
  driverFinishingOtherTrip?: boolean;
  /**
   * Para poder abrir su perfil público desde la ficha. Es un identificador
   * opaco y la ruta que lo consume exige sesión del pasajero: no revela nada
   * que no vea ya en la tarjeta del conductor.
   */
  driverId?: string;
  driverName?: string;
  driverPhone?: string;
  contactChannel?: 'in_app_chat' | 'call_proxy';
  maskedPhone?: string;
  /**
   * Descripción legible "Marca Modelo • PLACA". Se mantiene por las apps ya
   * instaladas, pero la ficha NUEVA usa los campos sueltos de abajo: una app no
   * puede maquetar una placa en su recuadro ni el color del carro a partir de
   * una cadena concatenada en el servidor.
   */
  driverVehicle?: string;
  /** Tipo REAL del vehículo asignado (PARTICULAR|TAXI|MOTO|TURBO|CAMION|MULA) —
   *  la app elige el ícono del mapa con esto, no con el tipo de servicio. */
  driverVehicleType?: string;
  // ── Ficha del conductor y su vehículo ──────────────────────────────────────
  // Es lo que el pasajero mira para decidir si se sube al carro correcto: la
  // placa grande, el color, la cara del conductor y por qué puede confiar.
  driverPhotoUrl?: string;
  driverRating?: number;
  driverTotalTrips?: number;
  /** Alta del conductor en la plataforma (ISO) → "Conductor desde 2026". */
  driverSince?: string;
  /** Identidad comprobada por el administrador (documentos aprobados). */
  driverVerified?: boolean;
  vehicleBrand?: string;
  vehicleModel?: string;
  vehicleColor?: string;
  vehiclePlate?: string;
  /** Foto REAL del vehículo, si la flota la subió al registrarlo. */
  vehiclePhotoUrl?: string;
  driverLat?: number;
  driverLng?: number;
  /** Paradas intermedias del trayecto, en orden. */
  stops?: TripStopDTO[];
  createdAt: string;
  acceptedAt?: string;
  completedAt?: string;
  recipientName?: string;
  recipientPhone?: string;
  packageDescription?: string;
  /**
   * Quién ENTREGÓ el paquete y qué declaró que iba dentro.
   *
   * Viaja al conductor a propósito: el que recoge es el que tiene que
   * contrastar el documento con la persona que tiene enfrente, y el que
   * carga responde por lo que lleva.
   */
  senderName?: string;
  senderDocType?: string;
  senderDocNumber?: string;
  senderPhone?: string;
  cargoCategory?: string;
  /** La etiqueta en español, redactada por el servidor. Sin ella la app
   *  pintaría la clave interna («materiales_construccion»). */
  cargoCategoryLabel?: string;
  /** Lo que el remitente DICE que vale. No es un seguro. */
  declaredValue?: number;
  declaredAt?: string;
  /**
   * La firma de quien recibió el envío, con su nombre y la hora.
   *
   * Sí viaja al conductor, al revés que el PIN: el PIN es un secreto que se
   * pide, la firma es una constancia ya dada. Que el repartidor pueda volver
   * a verla es lo que le permite defenderse cuando alguien dice que no le
   * entregaron.
   */
  signatureUrl?: string;
  signedByName?: string;
  signedAt?: string;
  // El PIN de entrega NO vive aquí a propósito: este DTO viaja al conductor
  // (`trip_accepted`) y a los suscriptores del WS. Lo expone únicamente
  // `ClientTripWithPinDTO`, en las vistas propias del cliente.
}

export interface RequestClientTripDTO {
  serviceType: TransportServiceType;
  originAddress: string;
  destinationAddress: string;
  estimatedFare: number;
  distanceKm: number;
  etaMinutes: number;
  originLat?: number;
  originLng?: number;
  destLat?: number;
  destLng?: number;
  recipientName?: string;
  recipientPhone?: string;
  packageDescription?: string;
  /**
   * Quién ENTREGA el paquete, con documento, y qué declara que va dentro.
   *
   * Solo tienen sentido en un ENVÍO: en una carrera de pasajeros no hay
   * remitente y guardar una «declaración de contenido» ahí haría que el
   * registro dijera algo falso. Las reglas viven en `lib/remitente`.
   */
  remitente?: unknown;
  declaracion?: unknown;
  /** Los valores los define `lib/metodos-pago`. Ausente = efectivo. */
  paymentMethod?: string;
  /**
   * Para cuándo lo quiere, en ISO. Ausente = ahora mismo. El servidor valida
   * la antelación y decide cuándo empezar a buscar (`lib/viaje-programado`).
   */
  scheduledFor?: string;
  /**
   * Código del cupón, si el pasajero puso uno. Va el CÓDIGO y nunca el monto:
   * si el teléfono dijera cuánto descontar, sería el mismo agujero que ya se
   * cerró con la tarifa. El descuento lo calcula el servidor al canjear.
   */
  promoCode?: string;
  /** Indicación para el conductor. Se sanea en `lib/codigo-abordaje`. */
  passengerNote?: string;
  /**
   * Paradas intermedias (máx. 6). El precio se mide PASANDO por ellas, así que
   * añadirlas encarece el viaje: si no, el pasajero mete tres desvíos y el
   * conductor conduce de más por el mismo dinero.
   */
  stops?: TripStopDTO[];
}

// ─── Work Mode ────────────────────────────────────────────────────────────────

export type WorkMode = 'pasajero' | 'pedido' | 'paquete' | 'mandado';

// ─── Mandados (Errands) ───────────────────────────────────────────────────────

export type ErrandCategory =
  | 'pharmacy'
  | 'groceries'
  | 'documents'
  | 'payments'
  | 'food'
  | 'shopping'
  | 'other';

export type ErrandStatus =
  | 'searching'
  | 'accepted'
  | 'shopping'
  | 'on_the_way'
  | 'delivered'
  | 'cancelled';

export interface RequestClientErrandDTO {
  category: ErrandCategory;
  description: string;
  pickupAddress: string;
  dropoffAddress: string;
  /** Punto de recogida: se persiste para poder reanudar la búsqueda. */
  pickupLat?: number;
  pickupLng?: number;
  /** Punto de entrega, si el cliente lo eligió en el mapa o de la lista. */
  dropoffLat?: number;
  dropoffLng?: number;
  /**
   * Dónde está el cliente (su GPS). NO es la recogida: sirve para saber su
   * ciudad (y así ubicar lo escrito) y para buscar repartidor si no hay otro
   * punto. Las apps viejas no lo mandan.
   */
  clienteLat?: number;
  clienteLng?: number;
  purchaseBudget?: number;
  notes?: string;
  /** Con qué le paga al repartidor al entregar (ya saneado contra el catálogo). */
  paymentMethod?: string;
  /** Cupón de ZIPA. Baja solo el servicio; el valor lo pone el servidor. */
  promoCode?: string;
}

export interface ClientErrandDTO extends DriverCardFields {
  id: string;
  requestRef: string;
  category: ErrandCategory;
  description: string;
  pickupAddress: string;
  dropoffAddress: string;
  /** Punto de entrega, si se conoce: para corregirlo desde donde está. */
  dropoffLat?: number;
  dropoffLng?: number;
  serviceFee: number;
  /** Cupón de ZIPA que baja el servicio. NO está restado en `serviceFee`. */
  couponCode?: string;
  couponDiscount?: number;
  /** Hasta cuándo se cancela gratis y cuánto costaría después. */
  cancelacion?: CancelacionDTO;
  /** El local al que se le compró, y la nota que le puso el cliente. */
  businessId?: string;
  rating?: number;
  purchaseBudget?: number;
  actualPurchaseCost?: number;
  notes?: string;
  status: ErrandStatus;
  driverName?: string;
  driverPhone?: string;
  contactChannel?: 'in_app_chat' | 'call_proxy';
  maskedPhone?: string;
  createdAt: string;
  acceptedAt?: string;
  deliveredAt?: string;
  /** Prueba de custodia del mandadero (recogida y entrega). */
  pickupPhotoUrl?: string;
  deliveryPhotoUrl?: string;
  /** La firma de quien recibió, con su nombre. Ausente = nadie firmó. */
  signatureUrl?: string;
  signedByName?: string;
  signedAt?: string;
  /**
   * Minutos que PROMETIÓ el repartidor. Ausente = todavía no dijo nada, y
   * entonces la pantalla no escribe ningún tiempo: inventarlo haría bajar al
   * cliente a la portería a esperar algo que nadie prometió.
   */
  etaMinutes?: number;
  /** Cuándo lo prometió, para saber si la promesa ya está vieja. */
  etaSetAt?: string;
  /**
   * Se agotó la búsqueda y nadie lo tomó. El mandado sigue abierto (el cliente
   * decide si cancela o vuelve a intentar), pero la pantalla tiene que dejar
   * de decir «buscando»: quedarse ahí para siempre es la queja que lo destapó.
   */
  sinRepartidor?: boolean;
}

// Sent to driver when a mandado is dispatched
export interface ErrandRequestDTO {
  id: string;
  category: ErrandCategory;
  description: string;
  pickupAddress: string;
  dropoffAddress: string;
  serviceFee: number;
  purchaseBudget?: number;
  notes?: string;
  /**
   * Dónde está el local al que hay que ir.
   *
   * El dato SIEMPRE existió en la base —`Errand.pickupLat/Lng`, que se
   * guardan justamente para poder reanudar la búsqueda y pintar el mapa— y
   * este DTO lo tiraba: el conductor recibía la oferta con el mapa apuntando
   * al centro del pueblo. Con el comercio no reclamado eso pasa de molesto a
   * bloqueante, porque TIENE que ir al local a comprar.
   *
   * Ausentes cuando el mandado se pidió sin punto (lo escribió a mano): la
   * app cae a su respaldo en vez de dibujar un sitio inventado.
   */
  pickupLat?: number;
  pickupLng?: number;
  /** A dónde se entrega, cuando el cliente eligió el punto. */
  dropoffLat?: number;
  dropoffLng?: number;
  /**
   * Cómo le van a pagar al entregar («Te paga por Nequi»). Mismo texto y misma
   * fuente que en el pedido. Ausente en los mandados sin método declarado: la
   * app no afirma nada en vez de inventar «efectivo».
   */
  paymentNote?: string;
  cobraElRepartidor?: boolean;
  /** Lleva licor: hay que ver la cédula de quien recibe. */
  pideCedula?: boolean;
}

// ─── Intercity Bookings ───────────────────────────────────────────────────────

/**
 * Municipio de origen/destino, por su slug ('pamplona', 'villa-del-rosario').
 *
 * Era una lista cerrada de siete valores: cada pueblo nuevo exigía tocar el
 * código y desplegar. Ahora los municipios viven en la tabla `municipalities`
 * y esto es simplemente su identificador.
 */
export type IntercityCity = string;

export type IntercitySeats = 'one' | 'two' | 'three' | 'fleet';

export type IntercityStatus =
  | 'searching'
  | 'driver_found'
  | 'confirmed'
  | 'driver_to_pickup'
  | 'at_pickup'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

/** Parada intermedia de un trayecto intermunicipal ("pasa por"). */
export interface TripStopDTO {
  name: string;
  lat?: number;
  lng?: number;
  order: number;
}

export interface RequestIntercityDTO {
  origin: IntercityCity;
  destination: IntercityCity;
  departureTime: string;
  seats: IntercitySeats;
  offeredFare: number;
  pickupAddress?: string;
  dropoffAddress?: string;
  notes?: string;
  /** Paradas intermedias opcionales (máx. 6). */
  stops?: TripStopDTO[];
}

export interface IntercityBookingDTO extends DriverCardFields {
  id: string;
  requestRef: string;
  origin: IntercityCity;
  destination: IntercityCity;
  departureTime: string;
  seats: IntercitySeats;
  offeredFare: number;
  counterFare?: number;
  status: IntercityStatus;
  driverName?: string;
  driverPhone?: string;
  contactChannel?: 'in_app_chat' | 'call_proxy';
  maskedPhone?: string;
  driverVehicle?: string;
  /** Tipo REAL del vehículo asignado (PARTICULAR|TAXI|MOTO|TURBO|CAMION|MULA). */
  driverVehicleType?: string;
  pickupAddress?: string;
  dropoffAddress?: string;
  notes?: string;
  /** Paradas intermedias del trayecto ("pasa por"). */
  stops?: TripStopDTO[];
  createdAt: string;
  confirmedAt?: string;
  /**
   * Lo que finalmente se cobró, sellado al completar el viaje. Es el importe
   * real —el que se liquidó al conductor y el que cuadra la contabilidad—, no
   * el que se ofreció ni el de la contraoferta. Sin él, la app tenía que
   * deducirlo de `counterFare ?? offeredFare`: un número derivado en lugar del
   * verdadero, que además falla en cuanto la tarifa se ajuste por otro motivo.
   */
  finalFare?: number;
  completedAt?: string;
  /** Calificación del pasajero al viaje completado (1-5). */
  rating?: number;
  ratingComment?: string;
  /** Posición en vivo del conductor asignado (heartbeat GPS), solo cuando el
   *  viaje está CONFIRMED/IN_PROGRESS — para el mapa de seguimiento. */
  driverLat?: number;
  driverLng?: number;
  /** Marcas de la trazabilidad: alimentan la línea de tiempo del pasajero. */
  enRouteAt?: string;
  arrivedAt?: string;
}

// ─── Shared Pooled Rides (Modelo A: conductor publica → pasajero reserva) ───────

/**
 * A trip published by a particular driver who shares the cost of an
 * intercity ride. Passengers book individual seats until the vehicle fills.
 */
export type PooledTripStatus =
  | 'open' // accepting seat bookings
  | 'full' // all seats booked
  | 'departed' // trip in progress
  | 'completed'
  | 'cancelled';

export type SeatBookingStatus = 'confirmed' | 'cancelled';

/** Driver-supplied payload when publishing a shared trip. */
export interface PublishPooledTripDTO {
  origin: IntercityCity;
  destination: IntercityCity;
  departureTime: string;
  totalSeats: number; // total seats offered (1-7)
  farePerSeat: number; // cost-share per seat (validated against legal cap)
  vehicleDescription: string; // e.g. "Toyota Corolla Blanco • ABC 123"
  notes?: string;
  allowFleet?: boolean; // passenger may book the whole vehicle at once
  /** Paradas intermedias opcionales (máx. 6). */
  stops?: TripStopDTO[];
  /**
   * Vehículo con el que viaja, para vender SILLA NUMERADA en vez de cupos.
   * Omitirlo deja la salida como siempre: se venden puestos sin número.
   */
  seatType?: 'VAN' | 'BUSETA' | 'BUS';
  /** Filas de pasajeros del vehículo. Sin él, las del típico de ese tipo. */
  seatRows?: number;
  /**
   * Distribución real del vehículo de la empresa. Es lo que permite publicar
   * las capacidades que de verdad ruedan —una buseta de 19 o un bus de 40—,
   * que con el molde fijo del tipo no se podían representar.
   *
   * Sin declararla se usa el molde del tipo, como siempre.
   */
  seatConfig?: {
    izquierda: number;
    derecha: number;
    filas: number;
    frenteIzquierda?: number;
    frenteDerecha?: number;
    fondoCorrido?: number;
    bano?: 'izquierda' | 'derecha';
  };
  /**
   * Qué trae el vehículo: claves del catálogo de `lib/amenidades.ts`.
   *
   * El baño NO se manda desde aquí aunque venga: se deriva de `seatConfig`
   * para que el chip no prometa lo que el plano no dibuja.
   */
  amenities?: string[];
  /**
   * Si recoge en la casa del pasajero. Omitirlo lo deduce del vehículo, que es
   * lo que hace que las salidas ya publicadas se comporten como siempre.
   */
  doorToDoor?: boolean;
  /** Puntos de abordaje con su hora (máx. 6). */
  boardingPoints?: Array<{
    id?: string;
    name: string;
    address?: string;
    time: string;
    lat?: number;
    lng?: number;
  }>;
}

/** A single passenger's booking on a pooled trip. */
export interface SeatBookingDTO {
  id: string;
  tripId: string;
  passengerName: string;
  passengerPhone: string;
  contactChannel?: 'in_app_chat' | 'call_proxy';
  maskedPhone?: string;
  seatsBooked: number;
  /**
   * Qué sillas le tocaron, ordenadas. Vacío en las salidas sin numerar.
   *
   * Sin esto el conductor tiene el nombre y «2 puestos» pero no sabe a quién
   * sentar dónde, que es justo para lo que se numeró.
   */
  seats?: number[];
  pickupAddress?: string;
  notes?: string;
  status: SeatBookingStatus;
  bookedAt: string;
  /**
   * Cómo calificó el pasajero esta salida. Ausente = todavía no lo ha hecho,
   * que es lo que la app usa para ofrecerle calificar.
   */
  rating?: number;
  ratingComment?: string;
  /** El punto de recogida en el mapa (puesto urbano). Los dos o ninguno. */
  pickupLat?: number;
  pickupLng?: number;
  /** Cómo paga (`lib/metodos-pago.ts`) y cómo se le dice al conductor. */
  paymentMethod?: string;
  paymentLabel?: string;
  /** La nota que el conductor le puso a este pasajero. */
  passengerRating?: number;
  /** El punto donde sube, tal como se lo dijeron al reservar. */
  boardingPoint?: PuntoEmbarqueDTO;
  /** Lo que costó, sellado al reservar. */
  fareTotal?: number;
  /** Descuento de la empresa, y el código con el que se aplicó. */
  discount?: number;
  promoCode?: string;
  /** Lo que de verdad paga: `fareTotal - discount`. */
  amountToPay?: number;
  /**
   * Quién viaja en cada silla, uno por puesto.
   *
   * Es la planilla con la que la empresa responde por quién iba a bordo.
   * Ausente en las reservas hechas antes de que existiera el campo: el
   * manifiesto lo dice así en vez de repetir el nombre de la cuenta tantas
   * veces como puestos, que sería inventar pasajeros.
   */
  passengers?: { tipoDoc: string; documento: string; nombre: string }[];
  /**
   * El código que el pasajero enseña al subir, agrupado para leerlo en voz
   * alta («K7M 3PQ»).
   *
   * Ausente en las reservas anteriores a que existiera el tiquete: la app
   * dice entonces que se identifique con su nombre, que es como funcionaba
   * antes, en vez de enseñar un recuadro vacío.
   */
  ticketCode?: string;
  /**
   * Cuándo subió. Para el conductor es la mitad útil del manifiesto —ver de
   * un vistazo quién falta— y para el pasajero la confirmación de que su
   * tiquete ya se usó.
   */
  boardedAt?: string;
}

/** Client-supplied payload when reserving seats on a pooled trip. */
export interface BookSeatsDTO {
  seatsBooked: number;
  /**
   * Sillas concretas, cuando la salida va numerada.
   *
   * Obligatorio si `PooledTrip.seatType` está puesto; ignorado si no, que es
   * como siguen funcionando las salidas publicadas antes de que existiera la
   * numeración. `seatsBooked` debe cuadrar con la cantidad.
   */
  seats?: number[];
  pickupAddress?: string;
  notes?: string;
  /**
   * Cuál de los puntos de embarque eligió. Sin él se toma el primero —la
   * terminal—, porque las apps ya instaladas no lo mandan y dejarlas sin poder
   * reservar sería peor.
   */
  boardingPointId?: string;
  /** Código de descuento de la EMPRESA de la salida, si tiene uno. */
  promoCode?: string;
  /**
   * Quién viaja en cada silla: uno por puesto comprado.
   *
   * Opcional a propósito: las apps ya instaladas no lo mandan y exigirlo hoy
   * las dejaría sin poder reservar. La exigencia se enciende con
   * `PASAJEROS_EXIGIR_DOCUMENTO` cuando los APK nuevos estén repartidos.
   */
  passengers?: { tipoDoc: string; documento: string; nombre: string }[];
  /**
   * Dónde recogerlo en un viaje por puestos URBANO: el punto marcado en el
   * mapa. Obligatorio ahí junto con `pickupAddress` (`lib/reserva-puesto-urbano`);
   * ignorado en la salida intermunicipal.
   */
  pickupLat?: number;
  pickupLng?: number;
  /** Cómo le pagará al conductor en un puesto urbano. Opcional. */
  paymentMethod?: string;
}

/** Un punto donde el pasajero puede subirse, con su hora. */
export interface PuntoEmbarqueDTO {
  id: string;
  name: string;
  address?: string;
  /** Hora local «HH:MM». En un nocturno puede ser del día siguiente. */
  time: string;
  lat?: number;
  lng?: number;
}

/** Una celda del mapa de sillas, tal como la pinta la app. */
export interface CeldaAsientoDTO {
  tipo: 'silla' | 'pasillo' | 'vacio' | 'conductor' | 'puerta';
  numero?: number;
  /** Solo en las sillas: si ya se vendió. */
  ocupada?: boolean;
}

/** El mapa completo de una salida numerada. */
export interface MapaAsientosDTO {
  tipo: string;
  etiqueta: string;
  columnas: number;
  filas: CeldaAsientoDTO[][];
  sillas: number;
  libres: number;
  ocupadas: number[];
}

/** Full pooled-trip view returned to drivers and passengers. */
export interface PooledTripDTO {
  id: string;
  tripRef: string;
  /**
   * Los cuatro del conductor van AUSENTES mientras no haya uno: la salida la
   * publicó un pasajero y está en el tablero esperando. Antes eran obligatorios
   * porque toda salida la publicaba quien la iba a manejar. Ausente ≠ vacío: la
   * app pinta «Sin conductor todavía» en vez de un nombre inventado.
   */
  driverId?: string;
  driverName?: string;
  driverPhone?: string;
  contactChannel?: 'in_app_chat' | 'call_proxy';
  maskedPhone?: string;
  vehicleDescription?: string;
  /** true = la publicó un pasajero y sigue sin conductor. */
  sinConductor?: boolean;
  /** El pasajero que la publicó, si la publicó un pasajero. */
  createdByUserId?: string;
  origin: IntercityCity;
  destination: IntercityCity;
  departureTime: string;
  totalSeats: number;
  availableSeats: number;
  farePerSeat: number;
  maxFarePerSeat: number; // legal cost-share cap for this route
  allowFleet: boolean;
  status: PooledTripStatus;
  notes?: string;
  /** Paradas intermedias de la salida ("pasa por"). */
  stops?: TripStopDTO[];
  /**
   * Mapa de sillas, solo si la salida va numerada. Ausente = se vende por
   * cantidad de cupos y la app no debe pedir silla.
   */
  seatMap?: MapaAsientosDTO;
  distanceKm?: number;
  durationMinutes?: number;
  createdAt: string;
  /**
   * Qué trae el vehículo, ya resuelto: lo que declaró la empresa más el baño
   * si el plano lo dibuja. Lista vacía = no declaró nada, que es distinto de
   * «no tiene» y por eso la app no pinta chips en vez de pintar cruces.
   */
  amenities?: string[];
  /**
   * Dónde y a qué hora se puede subir. Vacío/ausente = la salida no los
   * declara y se sigue usando el texto libre de siempre.
   */
  boardingPoints?: PuntoEmbarqueDTO[];
  /**
   * Si recoge al pasajero en su casa. YA RESUELTO: lo declara la empresa y, si
   * no lo declaró, se deduce del vehículo (las vans sí, los buses no). La app
   * lo usa para decidir si pide la dirección o solo ofrece los puntos.
   */
  doorToDoor?: boolean;
  /** Empresa que publicó la salida (null/ausente = conductor particular). */
  operatorId?: string;
  /** Razón social de la empresa, para mostrar confianza en la búsqueda. */
  operatorName?: string;
  /**
   * Nota de la empresa, promediada de sus servicios calificados. Ausente =
   * nadie la ha calificado todavía, y la app dice «Nuevo» — nunca un número
   * de fábrica.
   */
  operatorRating?: number;
  operatorRatingCount?: number;
  /**
   * Condiciones del tiquete YA REDACTADAS (equipaje, mascotas, menores,
   * cancelación). Se mandan en prosa y no en campos sueltos porque el portal
   * y la app tienen que decir exactamente lo mismo: si cada uno redactara su
   * versión, la empresa creería estar publicando una regla y el pasajero
   * leería otra. Ausente/vacío = la empresa no las ha publicado.
   */
  operatorPolicies?: string[];
  /**
   * Cómo cobra la empresa, YA REDACTADO (mismo criterio que las condiciones).
   *
   * A diferencia de aquéllas, esto viene SIEMPRE: cuando la empresa no lo ha
   * publicado, la línea dice que el pago se acuerda con ella. Callar sería
   * dejar la reserva terminando sin una palabra sobre el dinero, que es el
   * defecto que esto viene a cerrar.
   */
  operatorPayment?: string[];
  /** Una línea corta para la tarjeta de la búsqueda. Ausente = sin declarar. */
  operatorPaymentSummary?: string;
  /**
   * Dónde va el bus AHORA, del último latido del conductor.
   *
   * Solo con la salida en curso (DEPARTED): antes de arrancar, la posición del
   * conductor no es la del bus —está en su casa— y enseñarla como si lo fuera
   * sería peor que no enseñar nada. Es lo primero que mira quien compró un
   * pasaje, y era el único de los cinco servicios que no lo tenía.
   */
  driverLat?: number;
  driverLng?: number;
  /**
   * Intermunicipal o puesto de taxi urbano. Va SIEMPRE para que ninguna
   * pantalla tenga que deducirlo de que falten las ciudades.
   */
  kind?: PooledKind;
  /** Nombre de la ruta urbana («Terminal → Universidad»). */
  routeName?: string;
  /** Los dos extremos de la ruta urbana, tal como los escribió el conductor. */
  originLabel?: string;
  destLabel?: string;
  originLat?: number;
  originLng?: number;
  destLat?: number;
  destLng?: number;
  /** Lo que costaría el mismo trayecto en una carrera sola, sellado al publicar. */
  soloFareRef?: number;
  /** Cuánto se ahorra frente a ir solo. Ausente = no hay con qué compararlo. */
  savingsPerSeat?: number;
  /** Present only on driver-facing responses. */
  bookings?: SeatBookingDTO[];
}

export type PooledKind = 'intercity' | 'urbano';

/**
 * Publicar un puesto de taxi urbano.
 *
 * La ciudad es UNA: el trayecto es dentro de ella y los extremos de verdad son
 * las dos etiquetas. Ver `lib/puesto-urbano.ts`.
 */
export interface PublishUrbanSeatDTO {
  /** Slug del municipio donde corre la ruta. */
  city: string;
  originLabel: string;
  destLabel: string;
  /** Opcional: si la app ya resolvió los puntos, se ahorra el geocodificado. */
  originLat?: number;
  originLng?: number;
  destLat?: number;
  destLng?: number;
  /** Cómo se llama la ruta. Sin él se arma con los dos extremos. */
  routeName?: string;
  departureTime: string;
  totalSeats: number;
  /**
   * @deprecated Lo IGNORA el servidor: el precio del puesto lo pone la
   * plataforma (`precioDelPuesto`). Se conserva en el tipo para que una app ya
   * instalada que lo manda siga compilando y funcionando.
   */
  farePerSeat?: number;
  vehicleDescription: string;
  notes?: string;
}

/**
 * Lo que manda un PASAJERO al publicar un viaje por puestos.
 *
 * Es el mismo viaje que publica un taxista, al revés: aquí lo arma quien
 * necesita moverse y el conductor aparece después, tomándolo del tablero. Por
 * eso no hay `vehicleDescription` —todavía no se sabe con qué carro va— y sí
 * `seatsForMe`: quien publica viaja, y hay que saber cuántos puestos ocupa.
 */
export interface PublishPassengerSeatDTO {
  city: string;
  originLabel: string;
  destLabel: string;
  originLat?: number;
  originLng?: number;
  destLat?: number;
  destLng?: number;
  routeName?: string;
  departureTime: string;
  totalSeats: number;
  /** Cuántos de esos puestos ocupa quien publica (al menos 1, nunca todos). */
  seatsForMe: number;
  /** @deprecated Igual que arriba: lo ignora el servidor. */
  farePerSeat?: number;
  notes?: string;
  /** Cómo le pagará al conductor (`lib/metodos-pago.ts`). Opcional. */
  paymentMethod?: string;
}

// ─── Ride Negotiation (inDriver-style: bids + chat + multi-driver) ──────────────

export type RideNegotiationStatus =
  | 'open' // accepting bids from drivers
  | 'matched' // client accepted a bid, driver assigned
  | 'arriving' // driver en route to pickup
  | 'arrived' // driver at pickup
  | 'in_progress' // trip underway
  | 'completed'
  | 'cancelled';

export type BidStatus = 'pending' | 'accepted' | 'rejected';

export type ChatRole = 'client' | 'driver';

export interface CreateRideRequestDTO {
  serviceType: TransportServiceType;
  originAddress: string;
  destinationAddress: string;
  originLat?: number;
  originLng?: number;
  destinationLat?: number;
  destinationLng?: number;
  offeredFare: number;
  distanceKm: number;
  etaMinutes: number;
  notes?: string;
}

export interface PlaceBidDTO {
  fare: number;
  etaMinutes: number;
}

export interface RideBidDTO {
  id: string;
  driverId: string;
  driverName: string;
  driverPhone: string;
  contactChannel?: 'in_app_chat' | 'call_proxy';
  maskedPhone?: string;
  driverRating: number | null;  // null = sin calificaciones
  driverTotalTrips: number;
  vehicleDescription: string;
  fare: number;
  etaMinutes: number;
  status: BidStatus;
  createdAt: string;
}

export interface RideRequestDTO {
  id: string;
  rideRef: string;
  clientId: string;
  clientName: string;
  clientPhone: string;
  contactChannel?: 'in_app_chat' | 'call_proxy';
  maskedPhone?: string;
  serviceType: TransportServiceType;
  originAddress: string;
  destinationAddress: string;
  originLat?: number;
  originLng?: number;
  destinationLat?: number;
  destinationLng?: number;
  offeredFare: number;
  distanceKm: number;
  etaMinutes: number;
  notes?: string;
  status: RideNegotiationStatus;
  bids: RideBidDTO[];
  bidCount: number;
  matchedDriverId?: string;
  matchedBidId?: string;
  driverLat?: number;
  driverLng?: number;
  createdAt: string;
  matchedAt?: string;
  completedAt?: string;
}

export interface ChatMessageDTO {
  id: string;
  rideId: string;
  fromRole: ChatRole;
  fromId: string;
  text: string;
  sentAt: string;
}

// ─── Driver Profile & Document Verification (Features D + E) ────────────────────

// These match the Prisma DocumentType / DocumentStatus enums.
export type DriverDocumentType =
  | 'CEDULA'
  | 'LICENSE'
  | 'SOAT'
  | 'PROPERTY_CARD'
  | 'PROFILE_PHOTO'
  | 'BACKGROUND_CHECK'
  | 'VEHICLE_PHOTO';

// 'missing' is a synthetic front-end-only status (no DB row yet).
export type DocumentStatus = 'missing' | 'PENDING' | 'APPROVED' | 'REJECTED';

export interface UpsertDriverDocumentDTO {
  type: DriverDocumentType;
  fileUrl: string;
  expiresAt?: string;
}

export interface DriverDocumentDTO {
  type: DriverDocumentType;
  label: string;
  fileUrl: string;
  status: DocumentStatus;
  expiresAt?: string;
  rejectionReason?: string;
  uploadedAt: string;
  reviewedAt?: string;
  /** Qué subir y cómo, en una línea (la app lo enseña bajo el documento). */
  hint?: string;
}

export interface DriverProfileDTO {
  driverId: string;
  fullName: string;
  /**
   * Lo que sus pasajeros destacan, de más a menos. Es la parte útil de la
   * calificación para el conductor: un 4,8 no le enseña qué hizo bien.
   */
  elogios?: { clave: string; etiqueta: string; veces: number }[];
  phone: string;
  photoUrl?: string;
  bio?: string;
  rating: number | null;  // null = todavía sin calificaciones
  totalTrips: number;
  vehicleDescription: string;
  // Desglose del vehículo activo (para la pantalla de perfil del conductor).
  vehicleBrand?: string;
  vehicleModel?: string;
  vehicleYear?: number;
  vehiclePlate?: string;
  vehicleColor?: string;
  vehicleType?: string;
  /** Foto del vehículo activo (la que ve el pasajero), si ya hay una. */
  vehiclePhotoUrl?: string;
  // Identidad y datos bancarios (ya existen en el modelo Driver).
  documentNumber?: string;
  bankName?: string;
  bankAccountType?: string;
  bankAccountNumber?: string;
  memberSince: string;
  isVerified: boolean;
  // false en modo piloto (PILOT_SKIP_VERIFICATION) → la app deja conectarse sin
  // esperar la aprobación; true = comportamiento normal (exige verificación).
  verificationRequired: boolean;
  // Kill-switch documental: BLOCKED = documento obligatorio vencido (la app
  // muestra el banner rojo y deshabilita Conectarse). blockedReason lo detalla.
  complianceStatus: 'CLEAR' | 'EXPIRING' | 'BLOCKED';
  blockedReason?: string;
  documents: DriverDocumentDTO[];
  requiredDocsCount: number;
  approvedDocsCount: number;
  // Afiliación a empresa/operador. Ausente = conductor independiente. Permite que la
  // app conductor muestre "Conduces para {empresa}" y su estado de verificación.
  affiliation?: DriverAffiliationDTO;
}

export interface DriverAffiliationDTO {
  operatorId: string;
  legalName: string;
  type: string; // TAXI | INTERCITY | MIXED
  status: string; // PENDING | ACTIVE | SUSPENDED
  isVerified: boolean;
  employmentType: string; // OWN | AFFILIATED
}

export interface DriverPublicProfileDTO {
  driverId: string;
  fullName: string;
  photoUrl?: string;
  bio?: string;
  rating: number | null;  // null = todavía sin calificaciones
  /** Sobre cuántas calificaciones. Un 4,9 con dos votos no dice lo mismo. */
  ratingCount?: number;
  totalTrips: number;
  vehicleDescription: string;
  memberSince: string;
  isVerified: boolean;
  /** Plaza donde opera. */
  citySlug?: string;
  /**
   * Lo que sus pasajeros destacan, de más a menos, con el número de veces.
   *
   * El número va SIEMPRE: «Puntual · 3» dice mucho más que la etiqueta suelta,
   * y evita que un solo viaje parezca una costumbre. Solo salen los que
   * alguien marcó — «Buena música · 0» sería ruido y se leería como reproche.
   */
  elogios?: { clave: string; etiqueta: string; veces: number }[];
  /**
   * Su nivel en Nexum Pro («Plata», «Oro»…). Los beneficios de esos niveles
   * prometen «insignia visible en tu perfil» desde que existen; hasta ahora el
   * perfil no enseñaba ninguna.
   */
  nivelPro?: string;
  /**
   * Hitos alcanzados: «100+ servicios», «1.000+ km recorridos». Solo el
   * escalón más alto de cada familia, y solo con datos medidos de verdad.
   */
  hitos?: { clave: string; etiqueta: string }[];
  /**
   * Lo que el pasajero mira antes de subirse al carro de un desconocido.
   *
   * Van SIEMPRE las seis, verificadas o no: esconder las que faltan haría que
   * «3 verificaciones» pareciera la lista completa. La regla de qué cuenta
   * está en `lib/verificaciones-conductor`.
   */
  verificaciones?: { clave: string; etiqueta: string; verificada: boolean }[];
  verificacionesCumplidas?: number;
  verificacionesTotal?: number;
}

// ─── Wompi Payments ───────────────────────────────────────────────────────────

export interface PaymentInitDTO {
  amount: number;
  description: string;
  orderId?: string;
  tripId?: string;
  customerEmail?: string;
}

export interface PaymentLinkResponseDTO {
  paymentId: string;
  referenceCode: string;
  paymentUrl: string;
  amount: number;
}
