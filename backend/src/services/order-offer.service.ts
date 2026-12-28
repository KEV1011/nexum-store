import { notaDeCupon } from '../lib/cupon-domicilio';
import { prisma } from '../lib/prisma';
import { NOTA_ESTUDIANTE } from './domicilio-distancia.service';
import { nombreConTipo } from '../lib/nombre-con-tipo';
import { metodoPorValor } from '../lib/metodos-pago';
import { anclaDeCompra, localLejosDeLaEntrega } from '../lib/ubicacion-comercio';
import { coordsOf, plazaDeCoordenadas } from './municipality.service';

// ─────────────────────────────────────────────────────────────────────────────
// Información de oferta de PEDIDOS para el motor de matching.
//
// Vive en su propio módulo (y no en client.service) porque matching.service
// necesita leerla y client.service ya importa matching.service: importarlo de
// vuelta crearía un ciclo. Aquí solo hay lecturas con prisma.
// ─────────────────────────────────────────────────────────────────────────────

// Centro de Pamplona: ancla del matching cuando el negocio no tiene coordenadas.
const PAMPLONA = { lat: 7.3754, lng: -72.6486 };

/** DTO que recibe el repartidor por WS en `order_request`. */
export interface OrderRequestDTO {
  id: string;
  orderRef: string;
  businessName: string;
  businessAddress: string;
  deliveryAddress: string;
  deliveryFee: number;
  itemsCount: number;
  /**
   * Qué hay que recoger, producto por producto. Sin esto el repartidor solo
   * leía «3 producto(s) de BETO» y llegaba al mostrador sin saber qué pedir
   * ni con qué comparar lo que le entregan. Opcional para no romper a nadie:
   * las apps viejas lo ignoran.
   */
  items?: Array<{ name: string; quantity: number; options?: string; notes?: string }>;
  total: number;
  // Coordenadas reales para el mapa del repartidor (fallback centro Pamplona).
  businessLat: number;
  businessLng: number;
  deliveryLat: number | null;
  deliveryLng: number | null;

  /**
   * Cómo va a cobrar: «Te paga por Nequi», «Ya pagado en la app».
   *
   * Ausente en los pedidos anteriores a que esto se guardara, y entonces la
   * app no enseña nada en vez de afirmar «efectivo» sobre un pedido del que
   * no se sabe con qué se paga.
   */
  paymentNote?: string;
  /** Si el dinero lo recibe él en la puerta. Confundirlo cuesta plata. */
  cobraElRepartidor?: boolean;
  /** Lleva licor: hay que ver la cédula de quien recibe. */
  pideCedula?: boolean;
}

export async function getOrderOfferInfo(orderId: string): Promise<{
  status: string;
  /** El modo: lo que decide si este pedido se reparte o no. */
  mode: string;
  hasDriver: boolean;
  dto: OrderRequestDTO;
  lat: number;
  lng: number;
} | null> {
  const o = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      business: { select: { id: true, name: true, address: true, lat: true, lng: true, citySlug: true } },
      lines: { select: {
        quantity: true, productName: true, optionsSummary: true, notes: true,
        product: { select: { category: true } },
      } },
    },
  });
  if (!o) return null;

  // De dónde recoge: la MISMA regla que el mapa del cliente (ver abajo).
  const enDestino = (o.status === 'AT_DESTINATION_HUB' || o.hubAt != null)
    && o.hubLat != null && o.hubLng != null;
  const ancla = await puntoDeRecogidaDePedido(o, o.business);
  const businessLat = ancla.lat;
  const businessLng = ancla.lng;
  return {
    status: o.status,
    mode: o.mode,
    hasDriver: o.driverId != null,
    dto: {
      id: o.id,
      orderRef: o.orderRef,
      businessName: o.business.name,
      // Al repartidor de última milla no se le dice la dirección del comercio
      // de origen —que está en otra ciudad— sino dónde está la caja.
      businessAddress: enDestino
        ? `Encomienda recibida en ${o.destCitySlug ?? 'destino'}`
        : o.business.address,
      deliveryAddress: o.deliveryAddress,
      deliveryFee: o.deliveryFee,
      itemsCount: o.lines.reduce((sum, l) => sum + l.quantity, 0),
      items: o.lines.map((l) => ({
        name: nombreConTipo(l.productName, l.product?.category),
        quantity: l.quantity,
        ...(l.optionsSummary ? { options: l.optionsSummary } : {}),
        ...(l.notes ? { notes: l.notes } : {}),
      })),
      total: o.total,
      businessLat,
      businessLng,
      deliveryLat: o.deliveryLat,
      deliveryLng: o.deliveryLng,
      ...(o.hasAlcohol ? { pideCedula: true } : {}),
      // Con qué le van a pagar al llegar. Es lo que decide si tiene que
      // cobrar en la puerta o si ya está pagado, y hasta ahora no le llegaba:
      // el repartidor aceptaba sin saberlo. Lo redacta el servidor desde el
      // catálogo, para que un método nuevo no le deje un hueco en blanco.
      ...(() => {
        const m = metodoPorValor(o.paymentMethod);
        // Tarifa de estudiante UP: el descuento se sostiene con el carnet, y la
        // nota de pago es lo que el repartidor ya lee en la oferta (también en
        // las apps instaladas).
        const cupon = notaDeCupon(o.deliveryFee, o.couponDiscount);
        const carnet = (o.studentRate ? ` · ${NOTA_ESTUDIANTE}` : '') + (cupon ? ` · ${cupon}` : '');
        if (!m) return carnet ? { paymentNote: `Te paga en efectivo${carnet}`, cobraElRepartidor: true } : {};
        return {
          paymentNote: (m.avisoAlConductor ?? 'Te paga en efectivo') + carnet,
          cobraElRepartidor: m.quienCobra === 'conductor',
        };
      })(),
    },
    lat: businessLat,
    lng: businessLng,
  };
}

/**
 * ¿De dónde recoge el repartidor un pedido? Una sola regla para la oferta del
 * repartidor Y para el mapa del cliente: si cada uno leyera el punto a su
 * manera, el cliente vería su pedido saliendo de otra ciudad (el punto
 * guardado de un local mal geocodificado) mientras el repartidor va al sitio
 * correcto.
 *
 * Normalmente del comercio. Pero en la última milla de una encomienda el
 * comercio está en OTRA CIUDAD: la caja quedó en la taquilla de destino, en el
 * punto donde el conductor del bus firmó el acta. `hubAt` y no solo el estado:
 * si el repartidor de la última milla lo retoma o lo suelta, el pedido ya no
 * está en AT_DESTINATION_HUB y la caja sigue en la taquilla.
 *
 * Fuera de la última milla, el punto del local se usa SOLO si es de fiar: la
 * MISMA regla que la compra en un local sin registrar (`anclaDeCompra`). La
 * referencia es la entrega del cliente —el único punto que pone alguien que
 * de verdad está ahí—; sin ella, el centro de la ciudad del local, y solo al
 * final el de Pamplona.
 */
export async function puntoDeRecogidaDePedido(
  o: {
    status: string;
    hubAt: Date | null;
    hubLat: number | null;
    hubLng: number | null;
    deliveryLat: number | null;
    deliveryLng: number | null;
  },
  business: { id: string; name: string; lat: number | null; lng: number | null; citySlug: string | null },
): Promise<{ lat: number; lng: number }> {
  const enDestino = (o.status === 'AT_DESTINATION_HUB' || o.hubAt != null)
    && o.hubLat != null && o.hubLng != null;
  if (enDestino) return { lat: o.hubLat!, lng: o.hubLng! };

  const plaza = business.citySlug ? await coordsOf(business.citySlug) : null;
  let local = business.lat != null && business.lng != null
    ? { lat: business.lat, lng: business.lng }
    : null;
  if (local && !business.citySlug && !(await plazaDeCoordenadas(local.lat, local.lng))) local = null;
  const entrega = o.deliveryLat != null && o.deliveryLng != null
    ? { lat: o.deliveryLat, lng: o.deliveryLng }
    : null;
  if (localLejosDeLaEntrega(local, entrega)) {
    console.warn(
      `[Pedido] «${business.name}» (${business.id}) tiene su punto lejos de la entrega: ` +
        `no se usa para buscar repartidor. Hay que fijar su ubicación en el mapa.`,
    );
  }
  const a = anclaDeCompra(local, plaza, entrega, PAMPLONA);
  return { lat: a.lat, lng: a.lng };
}
