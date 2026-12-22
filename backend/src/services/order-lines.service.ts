// ── Las líneas de un pedido y el inventario ──────────────────────────────────
//
// POR QUÉ ESTÁ AQUÍ Y NO DENTRO DE `placeClientOrder`. Ahora hay DOS formas de
// pedir —a domicilio desde la app y desde el QR de una mesa— y esto es lo que
// decide el PRECIO y lo que descuenta EXISTENCIAS. Copiarlo habría dejado dos
// sitios donde validar el precio, y al segundo se le olvidaría: el agujero que
// esto cierra ya existió una vez (se cobraba `line.unitPrice` tal como lo
// mandaba el teléfono, así que bastaba enviar `unitPrice: 1`).
//
// Regla que no se negocia: **el precio lo decide siempre el servidor.** Lo que
// manda el cliente es qué productos y cuántos.

import { redondea, unidadesPorOpciones } from '../lib/inventario';
import { esAlcohol } from '../lib/alcohol';
import { productoVisible } from '../lib/campanas';
import { motivoSinAlcoholEn } from './alcohol.service';
import { prisma } from '../lib/prisma';
import { resolverOpciones, sanearNota } from '../lib/order-options';
import { precioVigente } from '../lib/promo-producto';

/** Un renglón tal como lo pidió el cliente. */
export interface ItemPedido {
  productId: string;
  quantity: number;
  /** Solo se mira en la rama antigua (apps sin `optionIds`). */
  unitPrice?: number;
  optionsSummary?: string;
  optionIds?: string[];
  notes?: string;
}

/** Un renglón ya resuelto contra el catálogo, listo para escribir. */
export interface LineaResuelta {
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  optionsSummary: string | null;
  optionIds: string[];
  notes: string | null;
  /** Lo que saca del inventario: 0 si el producto no se cuenta. */
  stockTaken: number;
}

export interface LineasResueltas {
  subtotal: number;
  lines: LineaResuelta[];
  /** Productos con inventario que hay que descontar. */
  aDescontar: Array<{ productId: string; cantidad: number; nombre: string }>;
  /** Alguna línea es licor: hay que ver la cédula al entregar. */
  hasAlcohol: boolean;
}

/**
 * Resuelve los renglones contra el catálogo del negocio: pertenencia,
 * disponibilidad, existencias y **precio de la base de datos**.
 *
 * No escribe nada. El descuento de inventario va aparte (`inventario.service`)
 * porque solo debe ocurrir cuando ya se va a crear el pedido.
 */
export async function resolverLineasDePedido(
  businessId: string,
  items: readonly ItemPedido[],
  canal: 'domicilio' | 'mesa' | 'mostrador' = 'domicilio',
): Promise<LineasResueltas> {
  let subtotal = 0;
  let hasAlcohol = false;
  const lines: LineaResuelta[] = [];
  const aDescontar: LineasResueltas['aDescontar'] = [];

  for (const line of items) {
    if (!(line.quantity > 0)) {
      throw new Error('La cantidad de cada producto debe ser mayor a cero.');
    }
    // Media unidad solo la puede vender quien la pesa: la caja del local.
    if (canal !== 'mostrador' && !Number.isInteger(line.quantity)) {
      throw new Error('La cantidad de cada producto debe ser un número entero.');
    }
    const producto = await prisma.product.findUnique({
      where: { id: line.productId },
      include: {
        // Por el puente: los grupos cuelgan del negocio y el plato los
        // adjunta. Es el MISMO camino que usa la carta, así que lo que se
        // cobra no puede salir de una lista distinta de la que se enseñó.
        gruposOpciones: {
          orderBy: { sortOrder: 'asc' },
          include: {
            group: { include: { options: { orderBy: { sortOrder: 'asc' } } } },
          },
        },
        campaign: { select: { title: true, active: true, startsAt: true, endsAt: true } },
        business: { select: { category: true, citySlug: true } },
      },
    });
    // La pertenencia al negocio se comprueba AQUÍ: es lo que impide pedir en un
    // local el producto (y el precio) de otro.
    if (!producto || producto.businessId !== businessId) {
      throw new Error('Uno de los productos ya no está disponible en este negocio.');
    }
    // En el mostrador el producto está en la mano del cajero: que el dueño lo
    // haya apagado en la app (o que sea de una campaña) no impide venderlo.
    if (!producto.isAvailable && canal !== 'mostrador') {
      throw new Error(`${producto.name} no está disponible en este momento.`);
    }
    // Lo especial de una campaña solo se vende mientras la campaña rige: la
    // MISMA regla que decide si la carta lo enseña (`lib/campanas.ts`).
    if (canal !== 'mostrador' && !productoVisible(producto)) {
      throw new Error(
        `${producto.name} era especial de «${producto.campaign?.title ?? 'una campaña'}» y ya no está disponible.`,
      );
    }
    // La MISMA regla que decide si la carta lo enseña (`lib/alcohol.ts`).
    if (esAlcohol(producto, producto.business.category)) {
      const motivo = await motivoSinAlcoholEn(
        producto.business.citySlug, canal === 'domicilio' ? 'domicilio' : 'mesa',
      );
      if (motivo) throw new Error(`${producto.name}: ${motivo}.`);
      hasAlcohol = true;
    }
    // stock null = el negocio no controla inventario (caso restaurante).
    // Un six pack saca seis: lo dice la opción elegida (`stockUnits`).
    const stockTaken = producto.stock === null ? 0 : redondea(line.quantity * unidadesPorOpciones(
      producto.gruposOpciones.flatMap((a) => a.group.options), line.optionIds ?? [],
    ));
    if (producto.stock !== null) {
      const ya = aDescontar.find((x) => x.productId === producto.id);
      const pide = stockTaken + (ya?.cantidad ?? 0);
      // El mismo producto en dos líneas (unidad y six pack) sale de la MISMA
      // estantería: se comprueba la suma.
      if (canal !== 'mostrador' && producto.stock < pide) {
        throw new Error(
          producto.stock <= 0
            ? `${producto.name} se agotó.`
            : `Solo quedan ${String(producto.stock).replace('.', ',')} de ${producto.name}.`,
        );
      }
      if (ya) ya.cantidad = redondea(pide);
      else aDescontar.push({ productId: producto.id, cantidad: stockTaken, nombre: producto.name });
    }

    // ── El precio ─────────────────────────────────────────────────────────
    // Con los ids de las opciones el servidor calcula el recargo EXACTO desde
    // el catálogo, compone el resumen que leerá la cocina y rechaza cualquier
    // opción que el negocio acabe de agotar.
    //
    // Sin ids se aplica el criterio antiguo (suelo el precio del catálogo,
    // techo el triple). No es exacto y puede recortar un pedido legítimo con
    // muchas adiciones, pero hay apps instaladas que todavía mandan solo el
    // total sumado y dejarlas fuera sería peor. Cuando esas versiones se
    // hayan renovado, esta rama se retira.
    let precioUnitario: number;
    let resumen: string | null;
    let idsOpciones: string[] = [];

    // EL PRECIO BASE SALE DE `precioVigente`, no de `producto.price` a secas.
    //
    // Es la MISMA función que usa la vitrina, y tiene que serlo: con una
    // promoción vencida, `price` todavía guarda el precio rebajado y la
    // pantalla ya muestra el normal. Si la caja leyera `price` directamente
    // cobraría el descuento de la semana pasada para siempre — y al revés,
    // una pantalla que promete lo que el cobro no aplica es la peor queja
    // posible. Esa lección ya se pagó con `promoDeTienda`.
    const base = precioVigente(producto).precio;

    if (Array.isArray(line.optionIds)) {
      const resueltas = resolverOpciones(
        producto.gruposOpciones.map((a) => a.group),
        line.optionIds,
        producto.name,
      );
      // El recargo puede ser negativo si el negocio descuenta por quitar algo;
      // el precio de una línea nunca baja de cero.
      precioUnitario = Math.max(0, base + resueltas.recargo);
      resumen = resueltas.resumen;
      idsOpciones = resueltas.ids;
    } else {
      const enviado = Number(line.unitPrice) || 0;
      precioUnitario = Math.min(Math.max(base, enviado), base * 3);
      resumen = line.optionsSummary?.trim() || null;
    }

    const sub = line.quantity * precioUnitario;
    subtotal += sub;
    lines.push({
      productId: line.productId,
      productName: producto.name,
      quantity: line.quantity,
      unitPrice: precioUnitario,
      subtotal: sub,
      optionsSummary: resumen,
      optionIds: idsOpciones,
      notes: sanearNota(line.notes),
      stockTaken,
    });
  }

  return { subtotal, lines, aDescontar, hasAlcohol };
}
