// El inventario del local. TODA escritura de `Product.stock` pasa por aquí.
//
// Un número que cambia sin decir por qué deja de creerse en una semana. Por eso
// el cambio y su movimiento se escriben en la MISMA transacción: no puede haber
// uno sin el otro. `inventario.test.ts` barre `src/` y falla si alguien suma,
// resta o anota existencias desde otro archivo.

import { Prisma, type StockMovementKind } from '@prisma/client';
import { prisma } from '../lib/prisma';
import {
  DIAS_DE_RITMO, InventarioError, costoPromedio, diasQueAlcanza, estadoDeExistencias,
  inventarioACsv, redondea, resumenDeInventario, saneaCantidad, saneaCosto,
  type EstadoExistencias, type ResumenInventario,
} from '../lib/inventario';

type Tx = Prisma.TransactionClient;

interface Motivo {
  kind: StockMovementKind;
  orderId?: string | null;
  unitCost?: number | null;
  supplier?: string | null;
  reference?: string | null;
  note?: string | null;
  by?: string | null;
}

const SELECT = {
  id: true, businessId: true, name: true, stock: true, costPrice: true, unit: true,
} as const;

async function _anotar(
  tx: Tx,
  p: { id: string; businessId: string; name: string; costPrice: number | null },
  quantity: number, stockAfter: number, m: Motivo,
): Promise<string> {
  const fila = await tx.stockMovement.create({
    data: {
      businessId: p.businessId, productId: p.id, productName: p.name,
      kind: m.kind, quantity: redondea(quantity), stockAfter: redondea(stockAfter),
      unitCost: m.unitCost ?? p.costPrice,
      orderId: m.orderId ?? null, supplier: m.supplier ?? null,
      reference: m.reference ?? null, note: m.note ?? null, by: m.by ?? null,
    },
    select: { id: true },
  });
  return fila.id;
}

/**
 * Bloquea la fila del producto hasta el final de la transacción. Contar,
 * recibir y vender el mismo artículo a la vez se ponen en fila en vez de
 * pisarse: el promedio y el «debería haber» salen de lo que de verdad hay.
 */
async function _bloquear(tx: Tx, productId: string, businessId?: string) {
  await tx.$executeRaw`SELECT 1 FROM "products" WHERE "id" = ${productId} FOR UPDATE`;
  const p = await tx.product.findUnique({ where: { id: productId }, select: SELECT });
  if (!p || (businessId && p.businessId !== businessId)) {
    throw new InventarioError('Uno de los productos no es de este local.');
  }
  return p;
}

// ─── Lo que se vende y lo que vuelve ─────────────────────────────────────────

/**
 * Saca del inventario lo que se vendió. Todo o nada: si algo se agotó mientras
 * el cliente confirmaba, no sale nada y se dice qué quitar del carrito.
 *
 * Con [forzar] (la venta del mostrador) no se rechaza nunca: el cajero tiene el
 * producto en la mano, así que el equivocado es el sistema. Se corrige primero
 * lo que faltaba, con su movimiento, y después se vende.
 */
export async function descontarInventario(
  aDescontar: readonly { productId: string; cantidad: number; nombre: string }[],
  m: { kind: 'VENTA_APP' | 'VENTA_LOCAL'; orderId?: string; by?: string | null; forzar?: boolean },
): Promise<string[]> {
  if (aDescontar.length === 0) return [];
  // Siempre en el mismo orden: dos pedidos con los mismos productos al revés
  // se bloquearían entre sí.
  const enOrden = [...aDescontar].sort((a, b) => a.productId.localeCompare(b.productId));
  return prisma.$transaction(async (tx) => {
    const ids: string[] = [];
    for (const item of enOrden) {
      const p = await _bloquear(tx, item.productId);
      if (p.stock === null) continue; // dejó de contarse entre tanto
      let hay = p.stock;
      if (hay < item.cantidad) {
        if (!m.forzar) throw new Error(`${item.nombre} se agotó mientras confirmabas el pedido.`);
        await _anotar(tx, p, item.cantidad - hay, item.cantidad, {
          kind: 'AJUSTE', by: m.by ?? null, orderId: m.orderId ?? null,
          note: 'Se vendió en el mostrador más de lo que decía el sistema',
        });
        hay = item.cantidad;
      }
      const queda = redondea(hay - item.cantidad);
      await tx.product.update({ where: { id: p.id }, data: { stock: queda } });
      ids.push(await _anotar(tx, p, -item.cantidad, queda, m));
    }
    return ids;
  });
}

/** Le pone el pedido a lo que se descontó antes de que existiera. */
export async function enlazarConPedido(movimientos: readonly string[], orderId: string): Promise<void> {
  if (movimientos.length === 0) return;
  await prisma.stockMovement.updateMany({ where: { id: { in: [...movimientos] } }, data: { orderId } });
}

/**
 * Devuelve al inventario lo que un pedido había sacado. Se llama una vez por
 * cancelación, junto al cambio de estado. Un producto que dejó de contarse no
 * empieza a contarse por esto.
 */
export async function devolverPedido(orderId: string): Promise<void> {
  const lineas = await prisma.orderLine.findMany({
    where: { orderId }, select: { productId: true, quantity: true, stockTaken: true },
  });
  await prisma.$transaction(async (tx) => {
    for (const l of [...lineas].sort((a, b) => a.productId.localeCompare(b.productId))) {
      // Los pedidos anteriores a `stockTaken` devuelven la cantidad.
      const vuelve = l.stockTaken ?? l.quantity;
      if (vuelve <= 0) continue;
      const p = await _bloquear(tx, l.productId);
      if (p.stock === null) continue;
      const queda = redondea(p.stock + vuelve);
      await tx.product.update({ where: { id: p.id }, data: { stock: queda } });
      await _anotar(tx, p, vuelve, queda, { kind: 'DEVOLUCION', orderId });
    }
  });
}

// ─── Lo que hace el local ────────────────────────────────────────────────────

/** Deja constancia de las existencias con las que NACE un producto. */
export async function anotarInicial(productId: string, by?: string | null): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const p = await _bloquear(tx, productId);
    if (p.stock !== null) await _anotar(tx, p, p.stock, p.stock, { kind: 'INICIAL', by: by ?? null });
  });
}

/**
 * Deja el producto con las existencias que se contaron. Null = deja de
 * contarse. No escribe movimiento si no cambió nada.
 */
export async function fijarExistencias(
  businessId: string, productId: string, contado: number | null,
  m: { by?: string | null; note?: string | null } = {},
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const p = await _bloquear(tx, productId, businessId);
    if (contado === null) {
      if (p.stock === null) return;
      await tx.product.update({ where: { id: p.id }, data: { stock: null } });
      await _anotar(tx, p, -p.stock, 0, { kind: 'AJUSTE', ...m, note: 'Se dejó de contar' });
      return;
    }
    const nuevo = redondea(Math.max(0, contado));
    if (p.stock === nuevo) return;
    await tx.product.update({ where: { id: p.id }, data: { stock: nuevo } });
    await _anotar(tx, p, nuevo - (p.stock ?? 0), nuevo, {
      ...m, kind: p.stock === null ? 'INICIAL' : 'AJUSTE',
    });
  });
}

export interface EntradaDTO {
  proveedor?: unknown;
  factura?: unknown;
  items?: Array<{ productId?: unknown; cantidad?: unknown; costo?: unknown }>;
}

const texto = (v: unknown, max: number): string | null =>
  (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '') || null;

/** Llegó mercancía: suma existencias y recalcula el costo promedio. */
export async function recibirMercancia(
  businessId: string, dto: EntradaDTO, by?: string | null,
): Promise<{ productos: number; total: number }> {
  const items = Array.isArray(dto.items) ? dto.items : [];
  if (items.length === 0) throw new InventarioError('Agrega al menos un producto a la compra.');
  if (items.length > 300) throw new InventarioError('Son demasiados productos en una sola compra (máximo 300).');
  const supplier = texto(dto.proveedor, 80);
  const reference = texto(dto.factura, 40);
  let total = 0;
  // Todo o nada: media factura cargada es peor que ninguna.
  await prisma.$transaction(async (tx) => {
    for (const it of [...items].sort((a, b) => String(a.productId).localeCompare(String(b.productId)))) {
      const p = await _bloquear(tx, String(it.productId ?? ''), businessId);
      const cantidad = saneaCantidad(it.cantidad, { unidad: p.unit, producto: p.name });
      const costo = saneaCosto(it.costo, p.name);
      const hay = p.stock ?? 0;
      const queda = redondea(hay + cantidad);
      await tx.product.update({
        where: { id: p.id },
        data: { stock: queda, costPrice: costoPromedio(hay, p.costPrice, cantidad, costo) },
      });
      await _anotar(tx, p, cantidad, queda, { kind: 'ENTRADA', unitCost: costo, supplier, reference, by: by ?? null });
      total += cantidad * (costo ?? 0);
    }
  }, { timeout: 30_000 });
  return { productos: items.length, total: Math.round(total) };
}

export const MOTIVOS_MERMA = ['Se dañó', 'Se venció', 'Se perdió o lo robaron', 'Consumo del local', 'Otro'] as const;

/** Salió sin venderse: dañado, vencido, perdido. */
export async function anotarMerma(
  businessId: string, dto: { productId?: unknown; cantidad?: unknown; motivo?: unknown }, by?: string | null,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const p = await _bloquear(tx, String(dto.productId ?? ''), businessId);
    if (p.stock === null) throw new InventarioError(`Primero cuenta cuántas unidades hay de ${p.name}.`);
    const cantidad = saneaCantidad(dto.cantidad, { unidad: p.unit, producto: p.name });
    if (cantidad > p.stock) {
      throw new InventarioError(`Solo hay ${String(p.stock).replace('.', ',')} de ${p.name}. Si hay más, cuéntalo primero.`);
    }
    const queda = redondea(p.stock - cantidad);
    await tx.product.update({ where: { id: p.id }, data: { stock: queda } });
    await _anotar(tx, p, -cantidad, queda, { kind: 'MERMA', note: texto(dto.motivo, 80) ?? 'Otro', by: by ?? null });
  });
}

/** El conteo físico: lo que se contó manda sobre lo que decía el sistema. */
export async function contarExistencias(
  businessId: string,
  dto: { items?: Array<{ productId?: unknown; contado?: unknown }>; nota?: unknown },
  by?: string | null,
): Promise<{ contados: number }> {
  const items = Array.isArray(dto.items) ? dto.items : [];
  if (items.length === 0) throw new InventarioError('Escribe lo que contaste en al menos un producto.');
  if (items.length > 500) throw new InventarioError('Guarda el conteo por partes (máximo 500 productos).');
  const productos = await prisma.product.findMany({
    where: { id: { in: items.map((i) => String(i.productId ?? '')) }, businessId },
    select: SELECT,
  });
  // Todas las cantidades se revisan ANTES de escribir la primera.
  const listos = items.map((i) => {
    const p = productos.find((x) => x.id === i.productId);
    if (!p) throw new InventarioError('Uno de los productos no es de este local.');
    return { id: p.id, n: saneaCantidad(i.contado, { unidad: p.unit, producto: p.name, permiteCero: true }) };
  });
  const note = texto(dto.nota, 80) ?? 'Conteo';
  for (const x of listos) await fijarExistencias(businessId, x.id, x.n, { by: by ?? null, note });
  return { contados: listos.length };
}

/** El mínimo, el costo, o dejar de contarlo. */
export async function ajustarFicha(
  businessId: string, productId: string,
  dto: { minimo?: unknown; costo?: unknown; dejarDeContar?: unknown },
  by?: string | null,
): Promise<void> {
  const p = await prisma.product.findFirst({ where: { id: productId, businessId }, select: SELECT });
  if (!p) throw new InventarioError('Producto no encontrado.');
  await prisma.product.update({
    where: { id: p.id },
    data: {
      ...(dto.minimo !== undefined && {
        minStock: dto.minimo === null || dto.minimo === ''
          ? null
          : saneaCantidad(dto.minimo, { unidad: p.unit, producto: p.name, permiteCero: true }),
      }),
      ...(dto.costo !== undefined && { costPrice: saneaCosto(dto.costo, p.name) }),
    },
  });
  if (dto.dejarDeContar === true) await fijarExistencias(businessId, p.id, null, { by: by ?? null });
}

// ─── Lo que se mira ──────────────────────────────────────────────────────────

export interface ProductoInventarioDTO {
  id: string;
  nombre: string;
  seccion: string;
  codigo: string | null;
  marca: string | null;
  imageUrl: string | null;
  unidad: string | null;
  precio: number;
  stock: number | null;
  minimo: number | null;
  costo: number | null;
  estado: EstadoExistencias;
  vendido30: number;
  /** Null sin ventas recientes: no se afirma nada. */
  alcanzaDias: number | null;
}

export interface InventarioDTO {
  productos: ProductoInventarioDTO[];
  resumen: ResumenInventario;
  /** Últimos 30 días, a lo que costó. */
  comprado30: number;
  perdido30: number;
}

export async function inventarioDelLocal(businessId: string): Promise<InventarioDTO> {
  const desde = new Date(Date.now() - DIAS_DE_RITMO * 86_400_000);
  const [productos, movs, primeros] = await Promise.all([
    prisma.product.findMany({
      where: { businessId },
      select: {
        ...SELECT, category: true, barcode: true, brand: true, imageUrl: true, price: true, minStock: true,
      },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    }),
    prisma.stockMovement.findMany({
      where: { businessId, createdAt: { gte: desde }, kind: { in: ['VENTA_APP', 'VENTA_LOCAL', 'DEVOLUCION', 'ENTRADA', 'MERMA'] } },
      select: { productId: true, kind: true, quantity: true, unitCost: true },
    }),
    prisma.stockMovement.groupBy({ by: ['productId'], where: { businessId }, _min: { createdAt: true } }),
  ]);
  const vendido = new Map<string, number>();
  let comprado30 = 0;
  let perdido30 = 0;
  for (const m of movs) {
    if (m.kind === 'ENTRADA') comprado30 += m.quantity * (m.unitCost ?? 0);
    else if (m.kind === 'MERMA') perdido30 += -m.quantity * (m.unitCost ?? 0);
    // Lo devuelto descuenta de lo vendido: un pedido cancelado no es demanda.
    else if (m.productId) vendido.set(m.productId, (vendido.get(m.productId) ?? 0) - m.quantity);
  }
  const inicio = new Map(primeros.map((x) => [x.productId, x._min.createdAt]));
  const filas = productos.map((p) => {
    const v = redondea(Math.max(0, vendido.get(p.id) ?? 0));
    const dias = Math.ceil((Date.now() - (inicio.get(p.id)?.getTime() ?? Date.now())) / 86_400_000);
    return {
      id: p.id, nombre: p.name, seccion: p.category, codigo: p.barcode, marca: p.brand,
      imageUrl: p.imageUrl, unidad: p.unit, precio: p.price, stock: p.stock, minimo: p.minStock,
      costo: p.costPrice, estado: estadoDeExistencias(p.stock, p.minStock),
      vendido30: v, alcanzaDias: diasQueAlcanza(p.stock, v, dias),
    };
  });
  return {
    productos: filas, resumen: resumenDeInventario(filas),
    comprado30: Math.round(comprado30), perdido30: Math.round(perdido30),
  };
}

export async function inventarioCsv(businessId: string): Promise<string> {
  return inventarioACsv((await inventarioDelLocal(businessId)).productos);
}

/** Cuántos productos hay que reponer: el número sobre «Inventario» en el menú. */
export async function porReponer(businessId: string): Promise<number> {
  const filas = await prisma.product.findMany({
    where: { businessId, stock: { not: null } }, select: { stock: true, minStock: true },
  });
  return filas.filter((f) => estadoDeExistencias(f.stock, f.minStock) !== 'bien').length;
}

export interface MovimientoDTO {
  id: string;
  producto: string;
  tipo: StockMovementKind;
  cantidad: number;
  queda: number;
  costo: number | null;
  pedido: string | null;
  proveedor: string | null;
  factura: string | null;
  nota: string | null;
  quien: string | null;
  fecha: string;
}

export async function movimientos(
  businessId: string, f: { productId?: string; tipo?: string; antes?: string } = {},
): Promise<MovimientoDTO[]> {
  const TIPOS: readonly string[] = ['INICIAL', 'ENTRADA', 'VENTA_APP', 'VENTA_LOCAL', 'DEVOLUCION', 'AJUSTE', 'MERMA'];
  const tipos = (f.tipo ?? '').split(',').filter((t) => TIPOS.includes(t)) as StockMovementKind[];
  const antes = f.antes ? new Date(f.antes) : null;
  const filas = await prisma.stockMovement.findMany({
    where: {
      businessId,
      ...(f.productId ? { productId: f.productId } : {}),
      ...(tipos.length ? { kind: { in: tipos } } : {}),
      ...(antes && !Number.isNaN(antes.getTime()) ? { createdAt: { lt: antes } } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 100,
  });
  const refs = await prisma.order.findMany({
    where: { id: { in: [...new Set(filas.flatMap((x) => (x.orderId ? [x.orderId] : [])))] } },
    select: { id: true, orderRef: true },
  });
  const ref = new Map(refs.map((o) => [o.id, o.orderRef]));
  return filas.map((x) => ({
    id: x.id, producto: x.productName, tipo: x.kind, cantidad: x.quantity, queda: x.stockAfter,
    costo: x.unitCost, pedido: x.orderId ? (ref.get(x.orderId) ?? null) : null,
    proveedor: x.supplier, factura: x.reference, nota: x.note, quien: x.by,
    fecha: x.createdAt.toISOString(),
  }));
}
