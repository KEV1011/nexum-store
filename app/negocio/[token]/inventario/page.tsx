'use client'

import { use, useCallback, useEffect, useMemo, useState } from 'react'
import { ClipboardList, Copy, Download, Loader2, Search } from 'lucide-react'

import { BACKEND_URL } from '../../../backend'
import { BOTON, CAMPO, CONTENEDOR, TARJETA } from '../../../ui'
import { formatCOP, formatNumero } from '../../../moneda'
import { conUnidad, leerCantidad } from '../../cantidad'
import { PortalShell } from '../PortalShell'
import { useAcceso } from '../useAcceso'
import { FilaProducto } from './FilaProducto'
import { Movimientos } from './Movimientos'
import { RecibirMercancia } from './RecibirMercancia'
import { coincide, pedir, type Inventario, type ProductoInventario } from './tipos'

type Vista = 'existencias' | 'recibir' | 'movimientos'
type Filtro = 'todos' | 'contados' | 'reponer' | 'sin_control'

/**
 * El inventario del local: qué hay, qué falta pedir y por qué cambió.
 *
 * Un restaurante también lo tiene, pero solo le enseña lo que ya cuenta: una
 * gaseosa se cuenta, una bandeja paisa no.
 */
export default function InventarioPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params)
  const { acceso } = useAcceso(token)
  const comida = acceso?.categoria === 'restaurant'

  const [vista, setVista] = useState<Vista>('existencias')
  const [data, setData] = useState<Inventario | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [elegido, setElegido] = useState<Filtro | null>(null)
  const [contando, setContando] = useState(false)
  const [conteo, setConteo] = useState<Record<string, string>>({})
  const [guardando, setGuardando] = useState(false)
  const [soloProducto, setSoloProducto] = useState<{ id: string; nombre: string } | null>(null)

  const cargar = useCallback(async () => {
    try {
      setData(await pedir<Inventario>(`${token}/inventario`))
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [token])
  useEffect(() => { void cargar() }, [cargar])

  const filtro: Filtro = elegido ?? (comida ? 'contados' : 'todos')
  const productos = data?.productos
  const visibles = useMemo(() => (productos ?? []).filter((p) => {
    // Buscando se mira todo: así se empieza a contar algo que aún no se cuenta.
    if (q.trim()) return coincide(q, p.nombre, p.marca, p.codigo, p.seccion)
    if (filtro === 'contados') return p.stock !== null
    if (filtro === 'reponer') return p.estado === 'agotado' || p.estado === 'bajo'
    if (filtro === 'sin_control') return p.stock === null
    return true
  }), [productos, q, filtro])
  const reponer = (productos ?? []).filter((p) => p.estado === 'agotado' || p.estado === 'bajo')

  const guardarConteo = async () => {
    const items = Object.entries(conteo).filter(([, v]) => v.trim() !== '')
      .map(([productId, v]) => ({ productId, contado: leerCantidad(v) }))
    setGuardando(true)
    try {
      await pedir(`${token}/inventario/conteo`, 'POST', { items })
      setAviso(`Conteo guardado: ${items.length} ${items.length === 1 ? 'producto' : 'productos'}.`)
      setConteo({})
      setContando(false)
      await cargar()
    } catch (e) {
      setAviso(null)
      alert((e as Error).message)
    } finally {
      setGuardando(false)
    }
  }
  const contados = Object.values(conteo).filter((v) => v.trim() !== '').length

  const copiarLista = async () => {
    const linea = (p: ProductoInventario) =>
      `• ${p.nombre}${p.marca ? ` (${p.marca})` : ''}: ${p.stock ? `quedan ${conUnidad(p.stock, p.unidad)}` : 'agotado'}`
    try {
      await navigator.clipboard.writeText(`Por pedir — ${acceso?.negocio ?? 'mi local'}\n${reponer.map(linea).join('\n')}`)
      setAviso('Lista copiada. Pégala en el WhatsApp de tu proveedor.')
    } catch {
      setAviso('Tu navegador no dejó copiar la lista.')
    }
  }

  const r = data?.resumen
  const FILTROS: Array<{ f: Filtro; nombre: string; n: number }> = r ? [
    { f: 'todos', nombre: 'Todos', n: r.contados + r.sinControl },
    { f: 'contados', nombre: 'Los que cuento', n: r.contados },
    { f: 'reponer', nombre: 'Por reponer', n: r.agotados + r.bajos },
    { f: 'sin_control', nombre: 'Sin contar', n: r.sinControl },
  ] : []

  return (
    <PortalShell
      token={token} porReponer={data ? reponer.length : undefined} activa="inventario" titulo="Inventario" subtitulo="Lo que hay, lo que falta y por qué cambió"
      acciones={(
        <a href={`${BACKEND_URL}/business/${token}/inventario.csv`} aria-label="Descargar Excel" className={BOTON.secundario}>
          <Download className="h-4 w-4" /> <span className="hidden sm:inline">Excel</span>
        </a>
      )}
    >
      <main className={`${CONTENEDOR} space-y-4 py-5`}>
        <div role="tablist" aria-label="Inventario" className="flex gap-1 rounded-2xl bg-slate-200/70 p-1">
          {([['existencias', 'Existencias'], ['recibir', 'Recibir'], ['movimientos', 'Movimientos']] as const).map(([v, nombre]) => (
            <button
              key={v} type="button" role="tab" aria-selected={vista === v}
              onClick={() => { setVista(v); setAviso(null); if (v !== 'movimientos') setSoloProducto(null) }}
              className={`min-h-[44px] flex-1 rounded-xl text-sm font-semibold ${vista === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
            >
              {nombre}
            </button>
          ))}
        </div>
        {aviso && <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">{aviso}</p>}

        {error ? (
          <div className={`${TARJETA} p-6 text-center text-sm text-red-700`}>
            <p>{error}</p>
            <button type="button" onClick={() => void cargar()} className={`${BOTON.secundario} mt-3`}>Reintentar</button>
          </div>
        ) : !data || !r ? (
          <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Cargando el inventario…</p>
        ) : vista === 'movimientos' ? (
          <Movimientos token={token} producto={soloProducto} onQuitarProducto={() => setSoloProducto(null)} />
        ) : vista === 'recibir' ? (
          <RecibirMercancia
            token={token} productos={data.productos}
            onListo={(m) => { setAviso(m); setVista('existencias'); void cargar() }}
          />
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className={`${TARJETA} p-4`}>
                <dt className="text-xs text-slate-500">Agotados</dt>
                <dd className={`text-2xl font-bold tabular-nums ${r.agotados ? 'text-red-700' : 'text-slate-900'}`}>{formatNumero(r.agotados)}</dd>
              </div>
              <div className={`${TARJETA} p-4`}>
                <dt className="text-xs text-slate-500">Se están acabando</dt>
                <dd className={`text-2xl font-bold tabular-nums ${r.bajos ? 'text-amber-700' : 'text-slate-900'}`}>{formatNumero(r.bajos)}</dd>
              </div>
              <div className={`${TARJETA} p-4`}>
                <dt className="text-xs text-slate-500">Lo que tienes invertido</dt>
                <dd className="text-2xl font-bold tabular-nums text-slate-900">{r.valorCosto > 0 || r.sinCosto === 0 ? formatCOP(r.valorCosto) : '—'}</dd>
                {r.sinCosto > 0 && (
                  <dd className="text-xs text-slate-500">Falta el costo de {formatNumero(r.sinCosto)}</dd>
                )}
              </div>
              <div className={`${TARJETA} p-4`}>
                <dt className="text-xs text-slate-500">Mermas, últimos 30 días</dt>
                <dd className="text-2xl font-bold tabular-nums text-slate-900">{formatCOP(data.perdido30)}</dd>
              </div>
            </dl>

            <section className={`${TARJETA} overflow-hidden`}>
              <div className="space-y-3 border-b border-slate-100 p-4">
                <div className="flex flex-wrap gap-2">
                  <label className="relative min-w-0 flex-1 basis-56">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input className={`${CAMPO} pl-9`} type="search" aria-label="Buscar en el inventario" placeholder="Busca por nombre, marca o código" value={q} onChange={(e) => setQ(e.target.value)} />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      if (contando && contados > 0 && !confirm('¿Descartar lo que llevas contado?')) return
                      setContando((v) => !v); setConteo({})
                    }}
                    className={BOTON.secundario}
                  >
                    <ClipboardList className="h-4 w-4" /> {contando ? 'Cancelar conteo' : 'Hacer conteo'}
                  </button>
                </div>
                <div className="flex gap-2 overflow-x-auto">
                  {FILTROS.map((f) => (
                    <button
                      key={f.f} type="button" aria-pressed={!q && filtro === f.f}
                      onClick={() => { setElegido(f.f); setQ('') }}
                      className={`min-h-[40px] shrink-0 rounded-full border px-4 text-sm font-semibold ${
                        !q && filtro === f.f ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-600'}`}
                    >
                      {f.nombre} <span className="tabular-nums opacity-70">{formatNumero(f.n)}</span>
                    </button>
                  ))}
                </div>
                {filtro === 'reponer' && !q && reponer.length > 0 && (
                  <button type="button" onClick={() => void copiarLista()} className={BOTON.secundario}>
                    <Copy className="h-4 w-4" /> Copiar lista para el proveedor
                  </button>
                )}
                {contando && <p className="text-xs text-slate-600">Escribe lo que hay en la estantería. Lo que dejes vacío no cambia.</p>}
              </div>
              {visibles.length === 0 ? (
                <p className="p-6 text-center text-sm text-slate-500">
                  {q.trim()
                    ? 'No hay ningún producto con ese nombre o código.'
                    : filtro === 'reponer'
                      ? 'No hay nada por reponer.'
                      : comida
                        ? 'Cuenta lo que compras hecho: gaseosas, cervezas, postres. Búscalo arriba y escribe cuántas hay. Los platos no se cuentan.'
                        : 'Todavía no hay productos aquí. Agrégalos en Catálogo.'}
                </p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {visibles.slice(0, 300).map((p) => (
                    <FilaProducto
                      // La ficha vuelve a nacer cuando cambian sus datos: si no,
                      // los campos seguirían enseñando el costo anterior.
                      key={`${p.id}:${p.stock}:${p.costo}:${p.minimo}`}
                      p={p} token={token} contando={contando}
                      contado={conteo[p.id] ?? ''}
                      onContado={(v) => setConteo((c) => ({ ...c, [p.id]: v }))}
                      onCambio={() => void cargar()}
                      onMovimientos={() => { setSoloProducto({ id: p.id, nombre: p.nombre }); setVista('movimientos') }}
                    />
                  ))}
                </ul>
              )}
              {visibles.length > 300 && (
                <p className="border-t border-slate-100 p-4 text-center text-xs text-slate-500">
                  Se muestran 300 de {formatNumero(visibles.length)}. Busca por nombre para ver el resto.
                </p>
              )}
            </section>

            {contando && (
              <div className="sticky bottom-[calc(60px+env(safe-area-inset-bottom))] z-20 lg:bottom-4">
                <button type="button" disabled={contados === 0 || guardando} onClick={() => void guardarConteo()} className={`${BOTON.principal} w-full shadow-lg`}>
                  {guardando && <Loader2 className="h-4 w-4 animate-spin" />}
                  {contados === 0 ? 'Escribe al menos una cantidad' : `Guardar conteo (${contados})`}
                </button>
              </div>
            )}
          </>
        )}
      </main>
    </PortalShell>
  )
}
