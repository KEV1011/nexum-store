/**
 * Las cuentas de la venta en el local, para enseñarlas mientras se arma. El
 * precio que se COBRA lo decide el servidor con su catálogo; esto es la vista
 * previa. Sin React: lo prueba el backend.
 */

export interface OpcionVenta { id: string; name: string; priceDelta: number; isAvailable: boolean }
export interface GrupoVenta {
  id: string; name: string; required: boolean; minSelect: number; maxSelect: number; options: OpcionVenta[]
}
export interface ProductoVenta {
  id: string; nombre: string; precio: number; seccion: string; codigo: string | null
  imageUrl: string | null; unidad: string | null; stock: number | null; grupos: GrupoVenta[]
}
export interface LineaVenta { clave: string; producto: ProductoVenta; optionIds: string[]; cantidad: number }

/** Hay que preguntar algo antes de sumarlo: talla, presentación… */
export function pideElegir(p: ProductoVenta): boolean {
  return p.grupos.some((g) => (g.required || g.minSelect > 0) && g.options.length > 0)
}

/** El primer grupo sin elegir lo que pide, o null si se puede sumar. */
export function faltaElegir(p: ProductoVenta, elegidas: readonly string[]): string | null {
  const g = p.grupos.find((x) => {
    const n = x.options.filter((o) => elegidas.includes(o.id)).length
    return n < Math.max(x.required ? 1 : 0, x.minSelect)
  })
  return g?.name ?? null
}

export function precioDe(p: ProductoVenta, optionIds: readonly string[]): number {
  const recargo = p.grupos.flatMap((g) => g.options).filter((o) => optionIds.includes(o.id))
    .reduce((s, o) => s + o.priceDelta, 0)
  return Math.max(0, p.precio + recargo)
}

export function subtotalDe(l: LineaVenta): number {
  return l.cantidad * precioDe(l.producto, l.optionIds)
}

/** Suma el producto; si ya está con las MISMAS opciones, le sube uno. */
export function sumar(lineas: readonly LineaVenta[], producto: ProductoVenta, optionIds: string[]): LineaVenta[] {
  const clave = [producto.id, ...[...optionIds].sort()].join('|')
  if (lineas.some((l) => l.clave === clave)) {
    return lineas.map((l) => (l.clave === clave ? { ...l, cantidad: l.cantidad + 1 } : l))
  }
  return [{ clave, producto, optionIds, cantidad: 1 }, ...lineas]
}

/** Lo que hay que devolver, o null si todavía no alcanza. */
export function cambioDe(total: number, recibido: number | null): number | null {
  return recibido === null || recibido < total ? null : recibido - total
}
