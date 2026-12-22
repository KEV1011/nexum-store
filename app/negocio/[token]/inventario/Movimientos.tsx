'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { BOTON, TARJETA } from '../../../ui'
import { formatCantidad } from '../../cantidad'
import { pedir, type Movimiento } from './tipos'

const NOMBRE: Record<Movimiento['tipo'], string> = {
  INICIAL: 'Primer conteo', ENTRADA: 'Llegó mercancía', VENTA_APP: 'Venta por ZIPA',
  VENTA_LOCAL: 'Venta en el local', DEVOLUCION: 'Volvió por cancelación', AJUSTE: 'Corrección', MERMA: 'Merma',
}
const FILTROS = [
  { tipo: '', nombre: 'Todo' },
  { tipo: 'ENTRADA', nombre: 'Compras' },
  { tipo: 'VENTA_APP,VENTA_LOCAL', nombre: 'Ventas' },
  { tipo: 'MERMA', nombre: 'Mermas' },
  { tipo: 'AJUSTE,INICIAL', nombre: 'Conteos' },
]
const fecha = (iso: string) => new Intl.DateTimeFormat('es-CO', {
  timeZone: 'America/Bogota', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
}).format(new Date(iso))

/** Por qué cambió cada existencia: quién, cuándo y cómo quedó. */
export function Movimientos({
  token, producto, onQuitarProducto,
}: {
  token: string
  producto: { id: string; nombre: string } | null
  onQuitarProducto: () => void
}) {
  const [tipo, setTipo] = useState('')
  const [filas, setFilas] = useState<Movimiento[] | null>(null)
  const [hayMas, setHayMas] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const cargar = useCallback(async (antes?: string) => {
    setError(null)
    const p = new URLSearchParams()
    if (producto) p.set('producto', producto.id)
    if (tipo) p.set('tipo', tipo)
    if (antes) p.set('antes', antes)
    try {
      const d = await pedir<Movimiento[]>(`${token}/inventario/movimientos?${p}`)
      setHayMas(d.length === 100)
      setFilas((ya) => (antes ? [...(ya ?? []), ...d] : d))
    } catch (e) {
      setError((e as Error).message)
    }
  }, [token, producto, tipo])
  useEffect(() => { setFilas(null); void cargar() }, [cargar])

  return (
    <section className={`${TARJETA} overflow-hidden`}>
      <div className="flex gap-2 overflow-x-auto border-b border-slate-100 p-3">
        {FILTROS.map((f) => (
          <button
            key={f.nombre}
            type="button"
            aria-pressed={tipo === f.tipo}
            onClick={() => setTipo(f.tipo)}
            className={`min-h-[40px] shrink-0 rounded-full border px-4 text-sm font-semibold ${
              tipo === f.tipo ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-600'}`}
          >
            {f.nombre}
          </button>
        ))}
      </div>
      {producto && (
        <p className="flex items-center justify-between gap-3 bg-slate-50 px-4 py-2 text-sm text-slate-700">
          <span className="min-w-0 truncate">Solo <b>{producto.nombre}</b></span>
          <button type="button" onClick={onQuitarProducto} className="min-h-[40px] shrink-0 font-semibold text-emerald-700">Ver todos</button>
        </p>
      )}
      {error ? (
        <p role="alert" className="p-4 text-sm text-red-700">
          {error} <button type="button" onClick={() => void cargar()} className="font-semibold underline">Reintentar</button>
        </p>
      ) : filas === null ? (
        <p className="flex items-center gap-2 p-4 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Cargando…</p>
      ) : filas.length === 0 ? (
        <p className="p-6 text-center text-sm text-slate-500">Todavía no hay movimientos aquí.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {filas.map((m) => (
            <li key={m.id} className="flex items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-slate-900">{m.producto}</p>
                <p className="text-xs text-slate-600">
                  {NOMBRE[m.tipo]}
                  {[m.pedido && `#${m.pedido}`, m.proveedor, m.factura, m.nota].filter(Boolean).map((t) => ` · ${t}`).join('')}
                </p>
                <p className="text-xs text-slate-500">{fecha(m.fecha)}{m.quien ? ` · ${m.quien}` : ''}</p>
              </div>
              <div className="shrink-0 text-right">
                <p className={`text-sm font-bold tabular-nums ${m.cantidad >= 0 ? 'text-emerald-700' : 'text-slate-900'}`}>
                  {m.cantidad > 0 ? '+' : ''}{formatCantidad(m.cantidad)}
                </p>
                <p className="text-xs text-slate-500">Queda {formatCantidad(m.queda)}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {hayMas && filas && (
        <div className="border-t border-slate-100 p-3 text-center">
          <button type="button" onClick={() => void cargar(filas[filas.length - 1]!.fecha)} className={BOTON.secundario}>Ver más antiguos</button>
        </div>
      )}
    </section>
  )
}
