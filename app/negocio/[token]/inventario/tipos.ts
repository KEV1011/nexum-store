import { BACKEND_URL } from '../../../backend'

export interface ProductoInventario {
  id: string
  nombre: string
  seccion: string
  codigo: string | null
  marca: string | null
  imageUrl: string | null
  unidad: string | null
  precio: number
  stock: number | null
  minimo: number | null
  costo: number | null
  estado: 'sin_control' | 'agotado' | 'bajo' | 'bien'
  vendido30: number
  alcanzaDias: number | null
}

export interface Inventario {
  productos: ProductoInventario[]
  resumen: {
    contados: number; sinControl: number; agotados: number; bajos: number
    valorCosto: number; valorVenta: number; sinCosto: number
  }
  comprado30: number
  perdido30: number
}

export interface Movimiento {
  id: string
  producto: string
  tipo: 'INICIAL' | 'ENTRADA' | 'VENTA_APP' | 'VENTA_LOCAL' | 'DEVOLUCION' | 'AJUSTE' | 'MERMA'
  cantidad: number
  queda: number
  costo: number | null
  pedido: string | null
  proveedor: string | null
  factura: string | null
  nota: string | null
  quien: string | null
  fecha: string
}

/** Una petición del portal. Lanza con el motivo en español, listo para enseñar. */
export async function pedir<T>(ruta: string, metodo = 'GET', cuerpo?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${BACKEND_URL}/business/${ruta}`, {
      method: metodo, cache: 'no-store',
      ...(cuerpo !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) }),
    })
  } catch {
    throw new Error('No se pudo conectar con el servidor.')
  }
  const json = (await res.json().catch(() => ({}))) as { success?: boolean; data?: T; error?: string }
  if (!res.ok || !json.success) throw new Error(json.error ?? 'No se pudo completar. Inténtalo de nuevo.')
  return json.data as T
}

/** Buscar sin tildes y por cualquier palabra: nombre, marca, sección o código. */
export function coincide(q: string, ...campos: Array<string | null | undefined>): boolean {
  const n = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const donde = n(campos.filter(Boolean).join(' '))
  return n(q).split(/\s+/).filter(Boolean).every((p) => donde.includes(p))
}
