/**
 * En qué sección del portal va cada pedido.
 *
 * QUÉ CORRIGE. Había UNA lista con todo —lo que acaba de entrar, lo entregado
 * ayer y lo cancelado— por fecha de creación. Con veintiocho pedidos el nuevo
 * se pierde entre los terminados. Un pedido que ya salió del local deja de
 * pedir atención: se aparta solo a su sección y ahí queda para consultarlo.
 *
 * Sin React ni Next: lo prueba el backend.
 */

export type Seccion = 'curso' | 'camino' | 'terminados'
export type Columna = 'nuevos' | 'haciendo' | 'listos'

export interface PedidoDeTablero {
  status: string
  createdAt: string
  acceptedAt?: string | null | undefined
  readyAt?: string | null | undefined
  pickedUpAt?: string | null | undefined
  deliveredAt?: string | null | undefined
  subtotal: number
  promoDiscount?: number | null | undefined
}

const CAMINO = new Set(['inTransit', 'inIntercityTransit', 'atDestinationHub'])
const TERMINADOS = new Set(['delivered', 'cancelled'])

/** Un estado que no se conozca se queda EN CURSO: esconderlo es perderlo. */
export function seccionDe(p: { status: string }): Seccion {
  if (TERMINADOS.has(p.status)) return 'terminados'
  return CAMINO.has(p.status) ? 'camino' : 'curso'
}

/** Las tres columnas de lo que está en curso. */
export function columnaDe(p: PedidoDeTablero): Columna {
  if (p.status === 'pending') return 'nuevos'
  return p.readyAt || p.status === 'atPickup' ? 'listos' : 'haciendo'
}

const ms = (iso?: string | null): number => (iso ? new Date(iso).getTime() : 0)

/** Cuándo terminó: lo que ordena y agrupa los terminados. */
export function terminoEn(p: PedidoDeTablero): string {
  return p.deliveredAt ?? p.pickedUpAt ?? p.readyAt ?? p.acceptedAt ?? p.createdAt
}

export interface Tablero<T> {
  curso: Record<Columna, T[]>
  camino: T[]
  terminados: T[]
}

/**
 * Lo que espera se atiende por orden de llegada: primero el más VIEJO. Con el
 * más nuevo arriba, el que lleva media hora se hunde. En camino y terminados,
 * al revés: lo último es lo que se busca.
 */
export function repartir<T extends PedidoDeTablero>(pedidos: readonly T[]): Tablero<T> {
  const t: Tablero<T> = { curso: { nuevos: [], haciendo: [], listos: [] }, camino: [], terminados: [] }
  for (const p of pedidos) {
    const s = seccionDe(p)
    if (s === 'curso') t.curso[columnaDe(p)].push(p)
    else t[s].push(p)
  }
  t.curso.nuevos.sort((a, b) => ms(a.createdAt) - ms(b.createdAt))
  t.curso.haciendo.sort((a, b) => ms(a.acceptedAt ?? a.createdAt) - ms(b.acceptedAt ?? b.createdAt))
  t.curso.listos.sort((a, b) => ms(a.readyAt ?? a.createdAt) - ms(b.readyAt ?? b.createdAt))
  t.camino.sort((a, b) => ms(b.pickedUpAt ?? b.createdAt) - ms(a.pickedUpAt ?? a.createdAt))
  t.terminados.sort((a, b) => ms(terminoEn(b)) - ms(terminoEn(a)))
  return t
}

/** El día en Colombia de un instante, «2026-12-22». */
export function diaColombia(iso: string | Date): string {
  return new Date(new Date(iso).getTime() - 5 * 3_600_000).toISOString().slice(0, 10)
}

/** «Hoy», «Ayer» o «sábado 19 de diciembre». */
export function nombreDelDia(dia: string, ahora: Date = new Date()): string {
  if (dia === diaColombia(ahora)) return 'Hoy'
  if (dia === diaColombia(new Date(ahora.getTime() - 86_400_000))) return 'Ayer'
  return new Intl.DateTimeFormat('es-CO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
    .format(new Date(`${dia}T12:00:00Z`))
}

/** Los terminados, por día y del más reciente al más viejo. */
export function porDia<T extends PedidoDeTablero>(terminados: readonly T[]): Array<{ dia: string; pedidos: T[] }> {
  const dias = new Map<string, T[]>()
  for (const p of terminados) {
    const d = diaColombia(terminoEn(p))
    dias.set(d, [...(dias.get(d) ?? []), p])
  }
  return [...dias.entries()].map(([dia, pedidos]) => ({ dia, pedidos }))
}

/**
 * Lo entregado HOY y lo que vale para el local.
 *
 * Se cuenta aquí y no con las cifras del servidor (`stats`), que solo miraban
 * pedidos sin cliente de la app: «Entregados» marcaba 0 con el local lleno. El
 * domicilio no se suma —es del repartidor—, misma regla que el reporte.
 */
export function resumenDeHoy(pedidos: readonly PedidoDeTablero[], ahora: Date = new Date()): { entregados: number; vendido: number } {
  const hoy = diaColombia(ahora)
  const mios = pedidos.filter((p) => p.status === 'delivered' && diaColombia(terminoEn(p)) === hoy)
  return {
    entregados: mios.length,
    vendido: mios.reduce((s, p) => s + p.subtotal - (p.promoDiscount ?? 0), 0),
  }
}

/** Busca en lo terminado por número, cliente, dirección, mesa o producto. */
export function coincide(
  p: { orderRef: string; deliveryAddress?: string; cliente?: string; tableLabel?: string; items: ReadonlyArray<{ productName: string }> },
  texto: string,
): boolean {
  const plano = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const donde = plano([p.orderRef, p.deliveryAddress, p.cliente, p.tableLabel && `mesa ${p.tableLabel}`,
    ...p.items.map((i) => i.productName)].filter(Boolean).join(' '))
  return plano(texto).split(/\s+/).filter(Boolean).every((w) => donde.includes(w))
}
