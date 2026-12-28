// ── Pedirle a un comercio que todavía no es cliente ──────────────────────────
//
// Ver la cabecera de `lib/comercio-no-reclamado.ts` para el porqué comercial y
// las tres reglas que hacen que esto sea honesto. Aquí está la ejecución.
//
// NO HAY MODELO NUEVO, y es deliberado: el mandado (`Errand`) YA es exactamente
// esto —el cliente pide una compra, autoriza un presupuesto, el repartidor va,
// paga, registra el costo real y entrega con PIN—, incluido el comentario de
// su propio código diciendo que se recoge «en establecimientos que no están
// registrados en la plataforma». Construir un segundo camino de pedido al lado
// habría repartido la trazabilidad, que es la lección que ya costó cara con
// `CargoTrip` al lado de `FreightRequest`.
//
// Lo único que se añade es el PUENTE: traducir un carrito del catálogo a la
// lista de compras que el repartidor lee en el mostrador.

import { estaALaVenta } from '../lib/a-la-venta';
import { cotizarDomicilio, domicilioPorDistancia, ubicarDireccion, NOTA_ESTUDIANTE } from './domicilio-distancia.service';
import { MOTIVO_MARCAR_UBICACION } from '../lib/tarifa-domicilio-distancia';
import { esAlcohol, exigirMayoriaDeEdad } from '../lib/alcohol';
import { motivoSinAlcoholEn } from './alcohol.service';
import { productoVisible } from '../lib/campanas';
import { prisma } from '../lib/prisma';
import { domicilioDeTienda } from '../lib/tarifa-domicilio';
import {
  CODIGO_PEDIR_DIRECTO,
  atiendeDirecto,
  listaDeCompra,
  motivoParaNoComprar,
  metodoDeCompra,
  presupuestoSugerido,
  sumaReferencial,
  type LineaDeCompra,
} from '../lib/comercio-no-reclamado';
import { requestClientErrand, type ClientErrandWithPinsDTO } from './errand.service';
import { coordsOf, plazaDeCoordenadas } from './municipality.service';
import { anclaDeCompra, localLejosDeLaEntrega, type OrigenAncla } from '../lib/ubicacion-comercio';
import { INTERCITY_CITY_COORDS } from '../config/constants';
import type { BusinessCategory } from '@prisma/client';

export class CompraError extends Error {
  /** Con `code`, la app sabe qué hacer sin enseñarle el rechazo a nadie. */
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

export interface ItemDeCompra {
  productId: string;
  quantity: number;
  notes?: string;
}

export interface ComprarEnComercioDTO {
  businessId: string;
  items: ItemDeCompra[];
  dropoffAddress: string;
  dropoffLat?: number;
  dropoffLng?: number;
  notes?: string;
  /** Con qué le paga al repartidor al entregar. Ver `metodoDeCompra`. */
  paymentMethod?: string;
  /** Marcó «Soy estudiante UP» (muestra el carnet al recibir). */
  estudianteUP?: boolean;
  /** Declaró ser mayor de 18 (si la compra lleva licor). */
  mayorDeEdad?: boolean;
  /** Cupón de ZIPA: baja solo el domicilio. */
  promoCode?: string;
}

/**
 * La categoría de mandado que le corresponde al comercio.
 *
 * Importa porque es lo que el repartidor ve en la oferta y lo que le dice si
 * va a cargar un almuerzo o un mercado de treinta kilos. Un mapa completo
 * (`Record<BusinessCategory, …>`) y no un `switch` con `default`: añadir una
 * categoría de comercio sin decidir su mandado NO COMPILA, que es la misma
 * guarda que ya se puso en los mapas de etiquetas.
 */
const CATEGORIA_MANDADO: Record<BusinessCategory, string> = {
  RESTAURANT: 'food',
  SUPERMARKET: 'groceries',
  PHARMACY: 'pharmacy',
  STORE: 'shopping',
  LIQUOR: 'shopping',
  BUTCHER: 'groceries',
  OTHER: 'shopping',
};

export interface ResultadoCompra {
  errand: ClientErrandWithPinsDTO;
  /** Para arrancar el ciclo de despacho anclado al local, no al centro. */
  pickup: { lat: number; lng: number } | null;
  /**
   * Dónde se busca repartidor: el local si su punto es de fiar; si no, el
   * centro de SU ciudad; si tampoco se sabe, la entrega del cliente. Ver
   * `anclaDeCompra`: un local guardado en otra ciudad dejaba la compra
   * buscando repartidor donde no había nadie.
   */
  ancla: { lat: number; lng: number; origen: OrigenAncla };
  /** Lo que sumaba la lista a precios de la carta, para enseñárselo al cliente. */
  referencial: number;
  presupuesto: number;
}

/**
 * Convierte un carrito de una ficha NO RECLAMADA en un mandado de compra.
 *
 * El precio lo pone la BASE, nunca el teléfono: es la misma regla del pedido
 * normal y aquí importa igual, porque de ese número sale el presupuesto que
 * se autoriza a gastar.
 */
export async function comprarEnComercio(
  clientId: string,
  dto: ComprarEnComercioDTO,
): Promise<ResultadoCompra> {
  const negocio = await prisma.business.findUnique({
    where: { id: dto.businessId },
    select: {
      id: true, name: true, address: true, lat: true, lng: true, citySlug: true,
      category: true, claimed: true, isOpen: true, unpaidSince: true, deliveryFee: true,
    },
  });
  if (!negocio || !negocio.isOpen) {
    throw new CompraError('No encontramos ese comercio.');
  }
  // Este camino es SOLO para las fichas que publicamos nosotros. A un comercio
  // que sí entró al portal se le manda el pedido a su pantalla: mandarle un
  // repartidor a comprar en su mostrador sería saltarse su cocina, su
  // inventario y su cobro.
  if (atiendeDirecto(negocio)) {
    throw new CompraError(
      `${negocio.name} recibe pedidos directamente: pídelo desde su catálogo.`,
      CODIGO_PEDIR_DIRECTO,
    );
  }
  if (!Array.isArray(dto.items) || dto.items.length === 0) {
    throw new CompraError('Agrega al menos un producto.');
  }
  if (!dto.dropoffAddress?.trim()) {
    throw new CompraError('Falta la dirección de entrega.');
  }

  // Los productos, resueltos contra la BD. La pertenencia al negocio se
  // comprueba aquí: sin eso se podría armar una lista con el precio de otro
  // local y el presupuesto saldría de un sitio que nadie eligió.
  const lineas: LineaDeCompra[] = [];
  let hasAlcohol = false;
  for (const item of dto.items) {
    const p = await prisma.product.findUnique({
      where: { id: item.productId },
      select: {
        businessId: true, name: true, category: true, price: true, isAvailable: true, stock: true, campaignOnly: true, isAlcohol: true,
        campaign: { select: { title: true, active: true, startsAt: true, endsAt: true } },
      },
    });
    if (!p || p.businessId !== negocio.id) {
      throw new CompraError('Uno de los productos ya no está en esta carta.');
    }
    if (!estaALaVenta(p)) {
      throw new CompraError(`«${p.name}» se agotó.`);
    }
    if (!productoVisible(p)) {
      throw new CompraError(`«${p.name}» era especial de una campaña y ya no está disponible.`);
    }
    if (esAlcohol(p, negocio.category)) {
      const sinLicor = await motivoSinAlcoholEn(negocio.citySlug);
      if (sinLicor) throw new CompraError(`${p.name}: ${sinLicor}.`);
      hasAlcohol = true;
    }
    lineas.push({
      nombre: p.name,
      seccion: p.category,
      cantidad: Math.round(item.quantity),
      precioRef: p.price,
      notas: item.notes,
    });
  }

  exigirMayoriaDeEdad(hasAlcohol, dto.mayorDeEdad);

  const motivo = motivoParaNoComprar(lineas);
  if (motivo) throw new CompraError(motivo);
  const pago = metodoDeCompra(dto.paymentMethod);
  if (pago.motivo) throw new CompraError(pago.motivo);

  const referencial = sumaReferencial(lineas);
  const presupuesto = presupuestoSugerido(lineas);

  const plaza = negocio.citySlug ? await coordsOf(negocio.citySlug) : null;
  let local = negocio.lat != null && negocio.lng != null ? { lat: negocio.lat, lng: negocio.lng } : null;
  // Un local sin ciudad y con un punto que no cae en NINGUNA plaza donde
  // operamos: ahí no hay repartidores, así que ese punto no sirve para buscar.
  if (local && !negocio.citySlug && !(await plazaDeCoordenadas(local.lat, local.lng))) local = null;
  let entrega = typeof dto.dropoffLat === 'number' && typeof dto.dropoffLng === 'number'
    ? { lat: dto.dropoffLat, lng: dto.dropoffLng }
    : null;
  // Sin punto no hay distancia: se intenta ubicar lo escrito cerca del local
  // y, si no se puede, se pide marcarlo (igual que en un pedido normal).
  if (!entrega && domicilioPorDistancia()) {
    entrega = await ubicarDireccion(dto.dropoffAddress, local ?? plaza);
    if (!entrega) throw new CompraError(MOTIVO_MARCAR_UBICACION);
  }
  const ancla = anclaDeCompra(local, plaza, entrega, INTERCITY_CITY_COORDS.pamplona);
  if (localLejosDeLaEntrega(local, entrega)) {
    // Queda escrito con nombre: es un comercio cuya ubicación hay que corregir.
    console.warn(
      `[Compra] «${negocio.name}» (${negocio.id}) tiene su punto lejos de donde le piden: ` +
        `no se usa para buscar repartidor. Hay que fijar su ubicación en el mapa.`,
    );
  }
  // El punto del local va en el mandado solo si es de fiar: si no, el
  // repartidor vería el pin a cientos de kilómetros y la dirección escrita al
  // lado. Sin él va el centro de SU ciudad, que es lo que la oferta ya hace
  // cuando falta el punto (antes caía al de Pamplona) y lo que usa el rescate
  // tras un reinicio para volver a buscar en el mismo sitio. La entrega del
  // cliente NO se guarda como recogida: el pin estaría en su casa.
  const pickupFiable = ancla.origen === 'comercio' || ancla.origen === 'ciudad'
    ? { lat: ancla.lat, lng: ancla.lng }
    : null;

  // El domicilio: la MISMA regla que el pedido normal (tramos, sector y
  // recargos), desde el punto de donde sale el repartidor a comprar; con la
  // tarifa de estudiante si la marcó y le corresponde.
  const domicilio = domicilioPorDistancia() && entrega
    ? await cotizarDomicilio(
        ancla.origen === 'entrega' ? null : { lat: ancla.lat, lng: ancla.lng },
        entrega,
        undefined,
        dto.estudianteUP === true,
      )
    : null;
  const notas = [dto.notes?.trim(), domicilio?.tarifaEstudiante ? NOTA_ESTUDIANTE : '']
    .filter(Boolean).join('\n');

  const errand = await requestClientErrand(clientId, {
    category: CATEGORIA_MANDADO[negocio.category] as 'food',
    description: listaDeCompra(negocio.name, lineas),
    pickupAddress: negocio.address,
    dropoffAddress: dto.dropoffAddress.trim(),
    ...(pickupFiable ? { pickupLat: pickupFiable.lat, pickupLng: pickupFiable.lng } : {}),
    ...(entrega ? { dropoffLat: entrega.lat, dropoffLng: entrega.lng } : {}),
    purchaseBudget: presupuesto,
    ...(notas ? { notes: notas } : {}),
    ...(pago.metodo ? { paymentMethod: pago.metodo } : {}),
    ...(dto.promoCode ? { promoCode: dto.promoCode } : {}),
  }, {
    businessId: negocio.id,
    // Para el cliente es un domicilio de un restaurante, igual que un pedido
    // normal: cuesta lo mismo, no lo de un mandado.
    serviceFee: domicilio ? domicilio.total : domicilioDeTienda(negocio.deliveryFee),
    studentRate: domicilio?.tarifaEstudiante === true,
    hasAlcohol,
    mayorDeEdad: dto.mayorDeEdad === true,
  });

  return {
    errand,
    pickup: pickupFiable,
    ancla,
    referencial,
    presupuesto,
  };
}
