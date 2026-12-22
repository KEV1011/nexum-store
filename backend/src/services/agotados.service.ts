// ── «Se acabó»: lo que la cocina ve primero ─────────────────────────────────
//
// Marcar un producto o una adición como agotados, y devolverlos. Lo usa la
// cocina (que no ve el catálogo ni los precios), el encargado y el dueño.
//
// NO toca existencias: eso es del inventario. Lo que está en cero se enseña
// como tal y vuelve solo cuando se recibe mercancía.

import { prisma } from '../lib/prisma';

export interface AgotadosDTO {
  productos: Array<{ id: string; nombre: string; seccion: string; disponible: boolean; enCero: boolean }>;
  grupos: Array<{
    id: string;
    nombre: string;
    obligatorio: boolean;
    opciones: Array<{ id: string; nombre: string; disponible: boolean }>;
  }>;
}

export async function listarDisponibilidad(businessId: string): Promise<AgotadosDTO> {
  const [productos, grupos] = await Promise.all([
    prisma.product.findMany({
      where: { businessId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, name: true, category: true, isAvailable: true, stock: true },
    }),
    prisma.optionGroup.findMany({
      where: { businessId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true, name: true, required: true, minSelect: true,
        options: { orderBy: { sortOrder: 'asc' }, select: { id: true, name: true, isAvailable: true } },
      },
    }),
  ]);
  return {
    productos: productos.map((p) => ({
      id: p.id, nombre: p.name, seccion: p.category,
      disponible: p.isAvailable, enCero: p.stock !== null && p.stock <= 0,
    })),
    grupos: grupos.map((g) => ({
      id: g.id, nombre: g.name, obligatorio: g.required || g.minSelect > 0,
      opciones: g.options.map((o) => ({ id: o.id, nombre: o.name, disponible: o.isAvailable })),
    })),
  };
}

/** El negocio va en el `where`: con el id de otro local no se escribe nada. */
export async function marcarDisponible(
  businessId: string,
  tipo: 'producto' | 'opcion',
  id: string,
  disponible: boolean,
): Promise<void> {
  const r = tipo === 'producto'
    ? await prisma.product.updateMany({ where: { id, businessId }, data: { isAvailable: disponible } })
    : await prisma.productOption.updateMany({ where: { id, group: { businessId } }, data: { isAvailable: disponible } });
  if (r.count === 0) {
    throw new Error('Eso cambió en el catálogo. Vuelve a abrir la lista e inténtalo de nuevo.');
  }
}
