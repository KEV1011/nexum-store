'use client'

import { useState } from 'react'
import { ChevronDown, Loader2 } from 'lucide-react'

import { BOTON, CAMPO, ESTADO } from '../../../ui'
import { formatCOP } from '../../../moneda'
import { conUnidad, formatCantidad, leerCantidad } from '../../cantidad'
import { pedir, type ProductoInventario } from './tipos'

const MOTIVOS = ['Se dañó', 'Se venció', 'Se perdió o lo robaron', 'Consumo del local', 'Otro']

const PILDORA: Record<ProductoInventario['estado'], { texto: string; clase: string } | null> = {
  agotado: { texto: 'Agotado', clase: ESTADO.problema },
  bajo: { texto: 'Por reponer', clase: ESTADO.nuevo },
  sin_control: { texto: 'Sin contar', clase: ESTADO.listo },
  bien: null,
}

const enTexto = (n: number | null) => (n === null ? '' : formatCantidad(n).replace(/\./g, ''))

export function FilaProducto({
  p, token, contando, contado, onContado, onCambio, onMovimientos,
}: {
  p: ProductoInventario
  token: string
  /** Modo conteo: la fila pide el número y nada más. */
  contando: boolean
  contado: string
  onContado: (v: string) => void
  onCambio: () => void
  onMovimientos: () => void
}) {
  const [abierta, setAbierta] = useState(false)
  const [minimo, setMinimo] = useState(enTexto(p.minimo))
  const [costo, setCosto] = useState(p.costo === null ? '' : String(Math.round(p.costo)))
  const [cuenta, setCuenta] = useState('')
  const [merma, setMerma] = useState('')
  const [motivo, setMotivo] = useState(MOTIVOS[0]!)
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const hacer = async (accion: () => Promise<unknown>) => {
    setOcupado(true)
    setError(null)
    try {
      await accion()
      setCuenta('')
      setMerma('')
      onCambio()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setOcupado(false)
    }
  }

  const pildora = PILDORA[p.estado]
  const costoNum = costo.trim() === '' ? null : Number(costo.replace(/\D/g, ''))
  // Sin costo no hay ganancia que enseñar: cero diría que se vende al costo.
  const ganancia = p.costo !== null && p.precio > 0
    ? `Ganas ${formatCOP(p.precio - p.costo)} por ${p.unidad && p.unidad !== 'unidad' ? p.unidad : 'unidad'} (${Math.round(((p.precio - p.costo) / p.precio) * 100)} %)`
    : null

  const datos = (
    <span className="min-w-0 flex-1 text-left">
      <span className="line-clamp-2 text-sm font-semibold text-slate-900">{p.nombre}</span>
      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
        {pildora && <span className={`rounded-full px-2 py-0.5 font-semibold ${pildora.clase}`}>{pildora.texto}</span>}
        <span className="truncate">{p.seccion}</span>
        {p.alcanzaDias !== null && (
          <span>{p.alcanzaDias === 0 ? 'Se acaba hoy' : `Alcanza para ~${p.alcanzaDias} ${p.alcanzaDias === 1 ? 'día' : 'días'}`}</span>
        )}
      </span>
    </span>
  )

  if (contando) {
    return (
      <li className="flex items-center gap-3 px-4 py-3">
        {datos}
        <span className="w-28 shrink-0">
          <input
            className={`${CAMPO} text-right`}
            inputMode="decimal"
            aria-label={`Cuántas hay de ${p.nombre}`}
            placeholder={p.stock === null ? '—' : formatCantidad(p.stock)}
            value={contado}
            onChange={(e) => onContado(e.target.value)}
            maxLength={9}
          />
        </span>
      </li>
    )
  }

  return (
    <li>
      <button
        type="button"
        aria-expanded={abierta}
        onClick={() => setAbierta((v) => !v)}
        className="flex min-h-[64px] w-full items-center gap-3 px-4 py-3 hover:bg-slate-50"
      >
        {datos}
        <span className="shrink-0 text-right">
          <span className={`block text-lg font-bold tabular-nums ${
            p.estado === 'agotado' ? 'text-red-700' : p.estado === 'bajo' ? 'text-amber-700' : 'text-slate-900'}`}>
            {p.stock === null ? '—' : conUnidad(p.stock, p.unidad)}
          </span>
          <span className="block text-xs text-slate-500">{formatCOP(p.precio)}</span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${abierta ? 'rotate-180' : ''}`} />
      </button>

      {abierta && (
        <div className="space-y-4 bg-slate-50 px-4 py-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const n = leerCantidad(cuenta)
                if (n === null) { setError('Escribe cuántas hay.'); return }
                void hacer(() => pedir(`${token}/inventario/conteo`, 'POST', { items: [{ productId: p.id, contado: n }] }))
              }}
            >
              <label className="text-xs font-semibold text-slate-600">
                {p.stock === null ? 'Empezar a contar: ¿cuántas hay?' : 'Corregir: ¿cuántas hay de verdad?'}
                <span className="mt-1 flex gap-2">
                  <input className={CAMPO} inputMode="decimal" value={cuenta} onChange={(e) => setCuenta(e.target.value)} maxLength={9} placeholder={enTexto(p.stock) || '0'} />
                  <button type="submit" disabled={ocupado} className={BOTON.secundario}>Guardar</button>
                </span>
              </label>
            </form>
            {p.stock !== null && p.stock > 0 && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void hacer(() => pedir(`${token}/inventario/merma`, 'POST', { productId: p.id, cantidad: leerCantidad(merma), motivo }))
                }}
              >
                <label className="text-xs font-semibold text-slate-600">
                  Se dañó o se perdió
                  <span className="mt-1 flex gap-2">
                    <span className="w-20 shrink-0">
                      <input className={CAMPO} inputMode="decimal" value={merma} onChange={(e) => setMerma(e.target.value)} maxLength={9} placeholder="0" />
                    </span>
                    <select aria-label="Motivo" className={CAMPO} value={motivo} onChange={(e) => setMotivo(e.target.value)}>
                      {MOTIVOS.map((m) => <option key={m}>{m}</option>)}
                    </select>
                    <button type="submit" disabled={ocupado || !merma} className={BOTON.secundario}>Sacar</button>
                  </span>
                </label>
              </form>
            )}
          </div>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              void hacer(() => pedir(`${token}/inventario/${p.id}`, 'PATCH', {
                minimo: minimo.trim() === '' ? null : leerCantidad(minimo), costo: costoNum,
              }))
            }}
          >
            <label className="w-32 text-xs font-semibold text-slate-600">
              Avisarme si quedan
              <input className={`${CAMPO} mt-1`} inputMode="decimal" value={minimo} onChange={(e) => setMinimo(e.target.value)} maxLength={7} placeholder="5" />
            </label>
            <label className="w-32 text-xs font-semibold text-slate-600">
              Me cuesta (c/u)
              <input className={`${CAMPO} mt-1`} inputMode="numeric" value={costo} onChange={(e) => setCosto(e.target.value.replace(/\D/g, ''))} maxLength={10} placeholder="$" />
            </label>
            <button type="submit" disabled={ocupado} className={BOTON.secundario}>
              {ocupado && <Loader2 className="h-4 w-4 animate-spin" />} Guardar
            </button>
          </form>
          {ganancia && <p className="text-xs text-slate-600">{ganancia}</p>}
          {error && <p role="alert" className="text-sm font-semibold text-red-700">{error}</p>}
          <div className="flex flex-wrap gap-x-5 text-sm font-semibold">
            <button type="button" onClick={onMovimientos} className="min-h-[44px] text-emerald-700">Ver sus movimientos</button>
            {p.stock !== null && (
              <button
                type="button"
                disabled={ocupado}
                onClick={() => {
                  if (confirm(`¿Dejar de contar «${p.nombre}»? Se podrá vender sin límite.`)) {
                    void hacer(() => pedir(`${token}/inventario/${p.id}`, 'PATCH', { dejarDeContar: true }))
                  }
                }}
                className="min-h-[44px] text-slate-500"
              >
                Dejar de contarlo
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  )
}
