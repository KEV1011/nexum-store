'use client'

/**
 * «Se acabó»: la lista que abre la cocina para quitar algo de la carta.
 *
 * Un toque por fila y nada más: ni precios ni edición. Con el buscador arriba
 * y lo agotado primero, porque se abre para dos cosas —marcar uno que se
 * acaba de terminar, o devolver a la carta lo que se marcó ayer—.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Loader2, Search, X } from 'lucide-react'

import { BACKEND_URL } from '../../../backend'

interface Producto { id: string; nombre: string; seccion: string; disponible: boolean; enCero: boolean }
interface Grupo { id: string; nombre: string; obligatorio: boolean; opciones: Array<{ id: string; nombre: string; disponible: boolean }> }
interface Datos { productos: Producto[]; grupos: Grupo[] }

interface Fila { tipo: 'producto' | 'opcion'; id: string; nombre: string; de: string; disponible: boolean; enCero: boolean }

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function Agotados({ token, onCerrar }: { token: string; onCerrar: () => void }) {
  const [datos, setDatos] = useState<Datos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busca, setBusca] = useState('')
  const [guardando, setGuardando] = useState<string | null>(null)
  // Quién va arriba se decide al ABRIR: si la fila saltara de sitio al
  // tocarla, el siguiente toque caería sobre otro plato.
  const [arriba, setArriba] = useState<ReadonlySet<string>>(new Set())

  const cargar = useCallback(async () => {
    try {
      const res = await fetch(`${BACKEND_URL}/business/${token}/agotados`)
      const json = (await res.json()) as { success: boolean; data?: Datos; error?: string }
      if (!json.success || !json.data) { setError(json.error ?? 'No pudimos cargar la carta.'); return false }
      setDatos(json.data)
      setArriba(new Set([
        ...json.data.productos.filter((p) => !p.disponible || p.enCero).map((p) => p.id),
        ...json.data.grupos.flatMap((g) => g.opciones).filter((o) => !o.disponible).map((o) => o.id),
      ]))
      return true
    } catch {
      setError('Sin conexión con el servidor.')
      return false
    }
  }, [token])

  useEffect(() => { void cargar() }, [cargar])
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') onCerrar() }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [onCerrar])

  const filas = useMemo<Fila[]>(() => {
    if (!datos) return []
    const todas: Fila[] = [
      ...datos.productos.map((p): Fila => ({ tipo: 'producto', id: p.id, nombre: p.nombre, de: p.seccion, disponible: p.disponible, enCero: p.enCero })),
      ...datos.grupos.flatMap((g) => g.opciones.map((o): Fila => ({ tipo: 'opcion', id: o.id, nombre: o.nombre, de: g.nombre, disponible: o.disponible, enCero: false }))),
    ]
    const q = sinTildes(busca.trim())
    const vistas = q ? todas.filter((f) => sinTildes(`${f.nombre} ${f.de}`).includes(q)) : todas
    return [...vistas.filter((f) => arriba.has(f.id)), ...vistas.filter((f) => !arriba.has(f.id))]
  }, [datos, busca, arriba])

  // Sin ninguna opción disponible en un grupo obligatorio, el plato no se
  // puede pedir aunque salga en la carta. Hay que decirlo donde se marca.
  const sinSalida = (datos?.grupos ?? []).filter((g) => g.obligatorio && g.opciones.length > 0 && g.opciones.every((o) => !o.disponible))

  async function cambiar(f: Fila) {
    const disponible = !f.disponible
    setGuardando(f.id)
    setError(null)
    try {
      const res = await fetch(`${BACKEND_URL}/business/${token}/agotados`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tipo: f.tipo, id: f.id, disponible }),
      })
      const json = (await res.json()) as { success: boolean; error?: string }
      if (!json.success) {
        // La carta cambió mientras estaba abierta: se trae la de ahora.
        await cargar()
        setError(json.error ?? 'No se pudo guardar.')
        return
      }
      setDatos((d) => d && ({
        productos: d.productos.map((p) => (p.id === f.id ? { ...p, disponible } : p)),
        grupos: d.grupos.map((g) => ({ ...g, opciones: g.opciones.map((o) => (o.id === f.id ? { ...o, disponible } : o)) })),
      }))
    } catch {
      setError('Sin conexión con el servidor. No se guardó.')
    } finally {
      setGuardando(null)
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Marcar agotados" className="fixed inset-0 z-50 flex flex-col bg-slate-950 text-white">
      <div className="border-b border-white/10 px-4 py-3">
        <div className="mx-auto flex w-full max-w-3xl items-center gap-3">
          <h2 className="text-lg font-bold">¿Qué se acabó?</h2>
          <button
            type="button"
            onClick={onCerrar}
            className="ml-auto inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/15 px-4 text-sm font-semibold text-slate-300 hover:bg-white/5"
          >
            <X className="h-4 w-4" /> Cerrar
          </button>
        </div>
        <label className="mx-auto mt-3 flex w-full max-w-3xl items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3">
          <Search className="h-5 w-5 shrink-0 text-slate-400" />
          <input
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar plato, bebida o adición"
            className="min-h-[48px] min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-slate-500"
            style={{ color: '#fff' }}
          />
        </label>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3">
        <div className="mx-auto w-full max-w-3xl space-y-2 pb-[env(safe-area-inset-bottom)]">
          {error && (
            <p role="alert" className="flex items-center gap-2 rounded-xl bg-red-500/15 px-4 py-3 text-sm font-semibold text-red-300">
              <AlertTriangle className="h-4 w-4 shrink-0" /> {error}
            </p>
          )}
          {sinSalida.map((g) => (
            <p key={g.id} className="flex items-start gap-2 rounded-xl bg-amber-500/15 px-4 py-3 text-sm font-semibold text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              Todo «{g.nombre}» está agotado y es obligatorio: los platos que lo piden no se pueden pedir. Márcalos agotados también.
            </p>
          ))}
          {!datos && !error && (
            <p className="flex items-center gap-2 py-8 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Cargando…</p>
          )}
          {datos && filas.length === 0 && (
            <p className="py-10 text-center text-slate-400">{busca ? 'No hay nada con ese nombre.' : 'Este local todavía no tiene productos.'}</p>
          )}
          {filas.map((f) => (
            <div key={`${f.tipo}-${f.id}`} className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-2">
              <span className="min-w-0 flex-1">
                <span className={`block text-base font-bold leading-tight ${f.disponible && !f.enCero ? '' : 'text-slate-400 line-through'}`}>{f.nombre}</span>
                <span className="block truncate text-xs text-slate-400">{f.tipo === 'opcion' ? `Adición · ${f.de}` : f.de}</span>
              </span>
              {f.enCero && f.disponible ? (
                // En cero no se arregla aquí: vuelve al recibir mercancía.
                <span className="shrink-0 rounded-xl bg-white/5 px-3 py-2 text-xs font-semibold text-slate-400">En cero en el inventario</span>
              ) : (
                <button
                  type="button"
                  disabled={guardando !== null}
                  onClick={() => void cambiar(f)}
                  aria-label={f.disponible ? `Marcar ${f.nombre} agotado` : `${f.nombre} ya hay`}
                  className={`grid min-h-[48px] w-[116px] shrink-0 place-items-center rounded-xl text-sm font-bold disabled:opacity-60 ${
                    f.disponible ? 'border border-white/20 text-slate-200 hover:bg-white/5' : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                  }`}
                >
                  {guardando === f.id ? <Loader2 className="h-5 w-5 animate-spin" /> : f.disponible ? 'Se acabó' : 'Ya hay'}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
