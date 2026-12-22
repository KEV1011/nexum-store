// Vender en el local: lo que la caja cobra directo, sin app ni QR.
//
// POR QUÉ VA CON EL INVENTARIO. La mayor parte de lo que vende un supermercado
// sale por el mostrador. Si eso no descuenta, las existencias están mal desde
// el primer día y la app vende lo que ya no hay.
//
// NO es un modelo nuevo: es un `Order` para llevar que nace entregado, con las
// mismas líneas y el mismo precio de catálogo. Por eso entra solo en la caja
// del turno, en el reporte de ventas y en el inventario. `counterSale` lo saca
// del tablero de pedidos y de las cifras de ZIPA, que no participó en la venta.
//
// Y NO es una factura: la electrónica la emite un facturador autorizado por la
// DIAN. El comprobante lo dice.

import { prisma } from '../lib/prisma';
import { nuevaReferencia } from '../lib/referencia';
import { diaColombiano, ventanaColombiana } from '../lib/reporte-ventas';
import { InventarioError, METODOS_MOSTRADOR, etiquetaMetodoMostrador } from '../lib/inventario';
import { resolverLineasDePedido } from './order-lines.service';
import { descontarInventario, devolverPedido } from './inventario.service';
import { registrarEventoPedido } from './pedido-eventos.service';
import { getManagedProductsForBusiness } from './business.service';

export interface VentaMostradorDTO {
  id: string;
  ref: string;
  hora: string;
  total: number;
  descuento: number;
  metodo: string;
  quien: string | null;
  anulada: boolean;
  lineas: Array<{ cantidad: number; nombre: string; opciones: string | null; subtotal: number }>;
}

type Fila = {
  id: string; orderRef: string; createdAt: Date; total: number; promoDiscount: number | null;
  paymentMethod: string | null; takenByName: string | null; status: string;
  lines: Array<{ quantity: number; productName: string; optionsSummary: string | null; subtotal: number }>;
};

function _dto(o: Fila): VentaMostradorDTO {
  return {
    id: o.id, ref: o.orderRef, hora: o.createdAt.toISOString(), total: o.total,
    descuento: o.promoDiscount ?? 0,
    metodo: etiquetaMetodoMostrador(o.paymentMethod) ?? 'Efectivo',
    quien: o.takenByName, anulada: o.status === 'CANCELLED',
    lineas: o.lines.map((l) => ({
      cantidad: l.quantity, nombre: l.productName, opciones: l.optionsSummary, subtotal: l.subtotal,
    })),
  };
}

/** Lo que la caja necesita para vender, y lo que lleva vendido hoy. */
export async function mostradorDelLocal(businessId: string) {
  const hoy = diaColombiano(new Date());
  const [productos, ventas] = await Promise.all([
    getManagedProductsForBusiness(businessId),
    prisma.order.findMany({
      where: { businessId, counterSale: true, createdAt: ventanaColombiana(hoy, hoy) },
      include: { lines: true }, orderBy: { createdAt: 'desc' }, take: 200,
    }),
  ]);
  return {
    // Solo lo que hace falta para vender: ni costos ni ajustes del dueño.
    productos: productos.map((p) => ({
      id: p.id, nombre: p.name, precio: p.price, seccion: p.category, codigo: p.barcode ?? null,
      imageUrl: p.imageUrl ?? null, unidad: p.unit ?? null, stock: p.stock ?? null,
      grupos: p.optionGroups ?? [],
    })),
    metodos: METODOS_MOSTRADOR,
    ventas: ventas.map(_dto),
  };
}

export interface VenderDTO {
  /** La pone el portal: si la red falla y se reintenta, no se cobra dos veces. */
  clave?: unknown;
  items?: Array<{ productId?: unknown; quantity?: unknown; optionIds?: unknown }>;
  metodo?: unknown;
  descuento?: unknown;
}

export async function venderEnMostrador(
  businessId: string, dto: VenderDTO, quien: string | null,
): Promise<VentaMostradorDTO> {
  const clave = typeof dto.clave === 'string' && /^[\w-]{16,64}$/.test(dto.clave) ? dto.clave : undefined;
  if (clave) {
    const ya = await prisma.order.findUnique({ where: { id: clave }, include: { lines: true } });
    if (ya && ya.businessId === businessId && ya.counterSale) return _dto(ya);
  }
  const items = Array.isArray(dto.items) ? dto.items : [];
  if (items.length === 0) throw new InventarioError('Agrega al menos un producto a la venta.');
  const metodo = METODOS_MOSTRADOR.find((m) => m.valor === dto.metodo)?.valor;
  if (!metodo) throw new InventarioError('Elige con qué te pagaron.');

  const { subtotal, lines, aDescontar, hasAlcohol } = await resolverLineasDePedido(
    businessId,
    items.map((i) => ({
      productId: String(i.productId ?? ''),
      quantity: Math.round((Number(i.quantity) || 0) * 1000) / 1000,
      optionIds: Array.isArray(i.optionIds) ? i.optionIds.map(String) : [],
    })),
    'mostrador',
  );
  const descuento = Math.round(Number(dto.descuento) || 0);
  if (descuento < 0 || descuento > subtotal) {
    throw new InventarioError('El descuento no puede ser mayor que la venta.');
  }
  const ahora = new Date();
  // Primero la venta: su id es la guarda contra el doble cobro. El inventario
  // después, y no puede rechazarla (`forzar`).
  const order = await prisma.order.create({
    data: {
      ...(clave ? { id: clave } : {}),
      orderRef: nuevaReferencia('VL'),
      businessId, userId: null, counterSale: true, mode: 'TAKEAWAY', status: 'DELIVERED',
      deliveryAddress: 'Venta en el local',
      takenByName: quien, paymentMethod: metodo, hasAlcohol,
      // Media libra a $9.999 no da pesos enteros.
      subtotal: Math.round(subtotal), deliveryFee: 0,
      promoDiscount: descuento > 0 ? descuento : null,
      total: Math.round(subtotal) - descuento,
      etaMinutes: null, deliveredAt: ahora, readyAt: ahora,
      lines: { create: lines },
    },
    include: { lines: true },
  });
  await descontarInventario(aDescontar, { kind: 'VENTA_LOCAL', orderId: order.id, by: quien, forzar: true });
  await registrarEventoPedido(order.id, 'DELIVERED', { actor: 'negocio', note: 'Venta en el local' });
  return _dto(order);
}

/**
 * Anula una venta del día: devuelve lo vendido al inventario y sale de la caja.
 * Solo el mismo día — después la caja ya se cerró y se arqueó con ella dentro.
 */
export async function anularVenta(businessId: string, orderId: string): Promise<VentaMostradorDTO> {
  const hoy = diaColombiano(new Date());
  const v = await prisma.order.findFirst({ where: { id: orderId, businessId, counterSale: true } });
  if (!v) throw new InventarioError('No encontramos esa venta.');
  if (diaColombiano(v.createdAt) !== hoy) {
    throw new InventarioError('Solo se puede anular una venta de hoy: la caja de ese día ya se cerró.');
  }
  const cerrada = await prisma.cashSession.findFirst({
    where: { businessId, openedAt: { lte: v.createdAt }, closedAt: { gte: v.createdAt } }, select: { id: true },
  });
  if (cerrada) throw new InventarioError('La caja de esa venta ya se cerró. Corrige las existencias con un conteo.');
  // Atómico: dos toques en «Anular» no devuelven la mercancía dos veces.
  const r = await prisma.order.updateMany({
    where: { id: orderId, status: 'DELIVERED' }, data: { status: 'CANCELLED' },
  });
  if (r.count > 0) {
    await devolverPedido(orderId);
    await registrarEventoPedido(orderId, 'CANCELLED', { actor: 'negocio', note: 'Venta anulada' });
  }
  return _dto((await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { lines: true } })));
}
