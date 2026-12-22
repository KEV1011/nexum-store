/**
 * Cantidades del inventario: «12,5 libras», «3». Sin React, lo prueba el
 * backend (patrón de `moneda.ts`).
 */

const POR_PESO = ['libra', 'kg', 'g', 'litro', 'ml', 'metro']

/** La misma lista del servidor (`lib/inventario.ts`): una prueba las compara. */
export function vendeFracciones(unidad: string | null | undefined): boolean {
  return POR_PESO.includes((unidad ?? '').trim().toLowerCase())
}

export function formatCantidad(n: number): string {
  return new Intl.NumberFormat('es-CO', { maximumFractionDigits: 3 }).format(n)
}

/** «libra» → «libras»; kg, g y ml no llevan plural. */
export function conUnidad(n: number, unidad: string | null | undefined): string {
  const u = (unidad ?? '').trim().toLowerCase()
  if (!u || u === 'unidad') return formatCantidad(n)
  const plural = ['kg', 'g', 'ml'].includes(u) || n === 1 ? u : `${u}s`
  return `${formatCantidad(n)} ${plural}`
}

/**
 * Lo que la persona tecleó, o null si todavía no es una cantidad.
 *
 * El punto se toma como decimal SOLO si es lo único que puede ser: «1.500» son
 * mil quinientos aquí, no uno y medio.
 */
export function leerCantidad(texto: string): number | null {
  const t = texto.trim()
  if (!t) return null
  const limpio = /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t.replace(',', '.')
  const n = Number(limpio)
  return Number.isFinite(n) && n >= 0 ? n : null
}
