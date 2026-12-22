'use client'

import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Camera, Check, Loader2, Minus, Plus, Printer, Search, ShoppingCart, X } from 'lucide-react'

import { BOTON, CAMPO, CONTENEDOR, ESTADO, PASO, TARJETA } from '../../../ui'
import { formatCOP } from '../../../moneda'
import { conUnidad, formatCantidad, leerCantidad, vendeFracciones } from '../../cantidad'
import { puede } from '../../acceso'
import {
  cambioDe, faltaElegir, pideElegir, precioDe, subtotalDe, sumar,
  type LineaVenta, type ProductoVenta,
} from '../../venta-mostrador'
import { BarcodeScanner } from '../catalogo/BarcodeScanner'
import { OpcionesImpresora, useImpresora } from '../Impresora'
import { coincide, pedir } from '../inventario/tipos'
import { PortalShell } from '../PortalShell'
import { useAcceso } from '../useAcceso'

interface Venta {
  id: string; ref: string; hora: string; total: number; descuento: number; metodo: string
  quien: string | null; anulada: boolean
  lineas: Array<{ cantidad: number; nombre: string; opciones: string | null; subtotal: number }>
}
interface Mostrador {
  productos: ProductoVenta[]
  metodos: Array<{ valor: string; etiqueta: string }>
  ventas: Venta[]
}

/** Una clave por venta: reintentar con mala señal no la cobra dos veces. */
const nuevaClave = () => `vl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12).padEnd(10, '0')}`

const horaCorta = (iso: string) => new Intl.DateTimeFormat('es-CO', {
  timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false,
}).format(new Date(iso))

/** Vender en el local: buscar o escanear, cobrar y descontar del inventario. */
export default function MostradorPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params)
  const { acceso } = useAcceso(token)
  const { prefs, cambiar, imprimirTiquete } = useImpresora()

  const [data, setData] = useState<Mostrador | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [vista, setVista] = useState<'vender' | 'hoy'>('vender')
  const [q, setQ] = useState('')
  const [seccion, setSeccion] = useState('')
  const [lineas, setLineas] = useState<LineaVenta[]>([])
  const [eligiendo, setEligiendo] = useState<ProductoVenta | null>(null)
  const [camara, setCamara] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const [metodo, setMetodo] = useState('efectivo')
  const [recibido, setRecibido] = useState('')
  const [descuento, setDescuento] = useState('')
  const [cobrando, setCobrando] = useState(false)
  const [errorCobro, setErrorCobro] = useState<string | null>(null)
  const [hecha, setHecha] = useState<{ venta: Venta; cambio: number | null } | null>(null)
  const [cuentaAbierta, setCuentaAbierta] = useState(false)
  const clave = useRef('')
  const buscador = useRef<HTMLInputElement>(null)

  const cargar = useCallback(async () => {
    try {
      setData(await pedir<Mostrador>(`${token}/mostrador`))
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [token])
  useEffect(() => { void cargar() }, [cargar])

  const productos = useMemo(() => data?.productos ?? [], [data])
  const secciones = useMemo(() => [...new Set(productos.map((p) => p.seccion))], [productos])
  const visibles = productos
    .filter((p) => (q.trim() ? coincide(q, p.nombre, p.codigo, p.seccion) : !seccion || p.seccion === seccion))
    .slice(0, 60)

  const subtotal = Math.round(lineas.reduce((s, l) => s + subtotalDe(l), 0))
  const rebaja = Math.min(subtotal, Number(descuento) || 0)
  const total = subtotal - rebaja
  const pagan = recibido === '' ? null : Number(recibido)
  const cambio = cambioDe(total, pagan)

  const tocar = (p: ProductoVenta) => {
    setHecha(null)
    setErrorCobro(null)
    if (pideElegir(p)) { setCamara(false); setEligiendo(p); return }
    setLineas((l) => sumar(l, p, []))
    setAviso(`${p.nombre}: sumado`)
    setQ('')
    buscador.current?.focus({ preventScroll: true })
  }
  const porCodigo = (codigo: string) => {
    const p = productos.find((x) => x.codigo === codigo.trim())
    if (p) tocar(p)
    else setAviso(`El código ${codigo} no está en tu catálogo.`)
    return !!p
  }

  const cobrar = async () => {
    if (!clave.current) clave.current = nuevaClave()
    setCobrando(true)
    setErrorCobro(null)
    try {
      const venta = await pedir<Venta>(`${token}/mostrador/venta`, 'POST', {
        clave: clave.current, metodo, descuento: rebaja,
        items: lineas.map((l) => ({ productId: l.producto.id, quantity: l.cantidad, optionIds: l.optionIds })),
      })
      // Solo una respuesta buena estrena clave: tras un fallo se reintenta la MISMA.
      clave.current = ''
      setHecha({ venta, cambio: metodo === 'efectivo' ? cambioDe(venta.total, pagan) : null })
      setLineas([]); setRecibido(''); setDescuento(''); setMetodo('efectivo'); setCuentaAbierta(false); setAviso(null)
      void cargar()
    } catch (e) {
      setErrorCobro((e as Error).message)
    } finally {
      setCobrando(false)
    }
  }

  const imprimir = (v: Venta) => imprimirTiquete({
    titulo: 'COMPROBANTE', encabezado: acceso?.negocio || 'Venta', negocio: 'Gracias por tu compra',
    ref: v.ref, hora: v.hora, tomadoPor: undefined,
    lineas: v.lineas.map((l) => ({ cantidad: l.cantidad, nombre: l.nombre, opciones: l.opciones, subtotal: l.subtotal })),
    descuento: v.descuento || undefined, total: v.total, pago: `Pagó con: ${v.metodo}`,
  }, true)

  const anular = async (v: Venta) => {
    if (!confirm(`¿Anular la venta de ${formatCOP(v.total)}? Los productos vuelven al inventario y sale de la caja.`)) return
    try {
      await pedir(`${token}/mostrador/venta/${v.id}/anular`, 'POST')
      await cargar()
    } catch (e) {
      alert((e as Error).message)
    }
  }

  const cuenta = (
    <div className="space-y-4">
      {lineas.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">Escanea o toca un producto para empezar.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {lineas.map((l) => (
            <Linea
              key={l.clave} l={l}
              onCantidad={(cantidad) => setLineas((ls) => ls.map((x) => (x.clave === l.clave ? { ...x, cantidad } : x)))}
              onQuitar={() => setLineas((ls) => ls.filter((x) => x.clave !== l.clave))}
            />
          ))}
        </ul>
      )}
      {lineas.length > 0 && (
        <>
          <div className="border-t border-slate-200 pt-4">
            <p className="text-xs font-semibold text-slate-600">¿Con qué paga?</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {data?.metodos.map((m) => (
                <button
                  key={m.valor} type="button" aria-pressed={metodo === m.valor}
                  onClick={() => setMetodo(m.valor)}
                  className={`min-h-[44px] rounded-xl border px-2 text-sm font-semibold ${
                    metodo === m.valor ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-600'}`}
                >
                  {m.etiqueta}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {metodo === 'efectivo' && (
              <label className="text-xs font-semibold text-slate-600">
                Paga con
                <input className={`${CAMPO} mt-1`} inputMode="numeric" value={recibido} onChange={(e) => setRecibido(e.target.value.replace(/\D/g, ''))} maxLength={9} placeholder="$" />
              </label>
            )}
            <label className="text-xs font-semibold text-slate-600">
              Descuento
              <input className={`${CAMPO} mt-1`} inputMode="numeric" value={descuento} onChange={(e) => setDescuento(e.target.value.replace(/\D/g, ''))} maxLength={9} placeholder="$0" />
            </label>
          </div>
          <div className="space-y-1 text-sm">
            {rebaja > 0 && (
              <p className="flex justify-between text-slate-600"><span>Descuento</span><span className="tabular-nums">−{formatCOP(rebaja)}</span></p>
            )}
            <p className="flex items-baseline justify-between font-bold text-slate-900">
              <span>Total</span><span className="text-2xl tabular-nums">{formatCOP(total)}</span>
            </p>
            {metodo === 'efectivo' && pagan !== null && (
              <p className={`flex justify-between font-semibold ${cambio === null ? 'text-red-700' : 'text-slate-700'}`}>
                <span>{cambio === null ? 'Faltan' : 'Cambio'}</span>
                <span className="tabular-nums">{formatCOP(cambio ?? total - pagan)}</span>
              </p>
            )}
          </div>
          {errorCobro && <p role="alert" className="text-sm font-semibold text-red-700">{errorCobro}</p>}
          <button
            type="button"
            disabled={cobrando || lineas.some((l) => !(l.cantidad > 0)) || (pagan !== null && metodo === 'efectivo' && cambio === null)}
            onClick={() => void cobrar()}
            className={`${BOTON.principal} w-full`}
          >
            {cobrando && <Loader2 className="h-4 w-4 animate-spin" />} Cobrar {formatCOP(total)}
          </button>
        </>
      )}
    </div>
  )

  return (
    <PortalShell
      token={token} activa="mostrador" titulo="Vender en el local" subtitulo="Descuenta del inventario y suma a tu caja"
      acciones={<OpcionesImpresora prefs={prefs} cambiar={cambiar} cuando="aceptar" etiqueta="Imprimir solo al aceptar un pedido" />}
    >
      {camara && <BarcodeScanner onDetected={porCodigo} onClose={() => setCamara(false)} aviso={aviso} />}
      {eligiendo && (
        <Elegir
          p={eligiendo} onCerrar={() => setEligiendo(null)}
          onSumar={(ids) => { setLineas((l) => sumar(l, eligiendo, ids)); setAviso(`${eligiendo.nombre}: sumado`); setEligiendo(null); setQ('') }}
        />
      )}
      <main className={`${CONTENEDOR} space-y-4 py-5`}>
        <div role="tablist" aria-label="Ventas del local" className="flex gap-1 rounded-2xl bg-slate-200/70 p-1">
          {([['vender', 'Vender'], ['hoy', `Ventas de hoy${data ? ` (${data.ventas.filter((v) => !v.anulada).length})` : ''}`]] as const).map(([v, nombre]) => (
            <button
              key={v} type="button" role="tab" aria-selected={vista === v} onClick={() => setVista(v)}
              className={`min-h-[44px] flex-1 rounded-xl text-sm font-semibold ${vista === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
            >
              {nombre}
            </button>
          ))}
        </div>

        {hecha && vista === 'vender' && (
          <section role="status" className={`${TARJETA} flex flex-wrap items-center gap-4 border-emerald-200 bg-emerald-50 p-4`}>
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-emerald-900">Venta de {formatCOP(hecha.venta.total)} registrada</p>
              {hecha.cambio !== null && hecha.cambio > 0 && (
                <p className="text-xl font-bold tabular-nums text-emerald-900">Cambio: {formatCOP(hecha.cambio)}</p>
              )}
            </div>
            <button type="button" onClick={() => imprimir(hecha.venta)} className={BOTON.secundario}>
              <Printer className="h-4 w-4" /> Imprimir comprobante
            </button>
          </section>
        )}

        {error ? (
          <div className={`${TARJETA} p-6 text-center text-sm text-red-700`}>
            <p>{error}</p>
            <button type="button" onClick={() => void cargar()} className={`${BOTON.secundario} mt-3`}>Reintentar</button>
          </div>
        ) : !data ? (
          <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Cargando tus productos…</p>
        ) : vista === 'hoy' ? (
          <section className={`${TARJETA} overflow-hidden`}>
            {data.ventas.length === 0 ? (
              <p className="p-6 text-center text-sm text-slate-500">Hoy no se ha vendido nada en el local.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.ventas.map((v) => (
                  <li key={v.id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900">
                          {horaCorta(v.hora)} · {v.metodo}
                          {v.anulada && <span className={`ml-2 rounded-full px-2 py-0.5 text-xs ${ESTADO.problema}`}>Anulada</span>}
                        </p>
                        <p className="text-xs text-slate-600">
                          {v.lineas.map((l) => `${formatCantidad(l.cantidad)} ${l.nombre}${l.opciones ? ` (${l.opciones})` : ''}`).join(', ')}
                        </p>
                        <p className="text-xs text-slate-500">#{v.ref}{v.quien ? ` · ${v.quien}` : ''}</p>
                      </div>
                      <p className={`shrink-0 font-bold tabular-nums ${v.anulada ? 'text-slate-400 line-through' : 'text-slate-900'}`}>{formatCOP(v.total)}</p>
                    </div>
                    {!v.anulada && (
                      <div className="mt-1 flex gap-5 text-sm font-semibold">
                        <button type="button" onClick={() => imprimir(v)} className="min-h-[44px] text-emerald-700">Imprimir</button>
                        {puede(acceso?.rol ?? null, 'anularVenta') && (
                          <button type="button" onClick={() => void anular(v)} className="min-h-[44px] text-red-700">Anular</button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : (
          <div className="gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
            <div className="space-y-3">
              <div className="flex gap-2">
                <label className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    ref={buscador} className={`${CAMPO} pl-9`} aria-label="Buscar o escanear un producto"
                    placeholder="Busca o escanea" value={q} onChange={(e) => setQ(e.target.value)}
                    onKeyDown={(e) => {
                      // Un lector de códigos USB escribe el número y pulsa Enter.
                      if (e.key !== 'Enter' || !q.trim()) return
                      e.preventDefault()
                      if (/^\d{6,}$/.test(q.trim())) { if (porCodigo(q)) setQ('') } else if (visibles.length === 1) tocar(visibles[0]!)
                    }}
                  />
                </label>
                <button type="button" aria-label="Escanear con la cámara" onClick={() => { setAviso(null); setCamara(true) }} className={`${BOTON.icono} shrink-0 bg-white`}>
                  <Camera className="h-5 w-5" />
                </button>
              </div>
              {secciones.length > 1 && !q && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {['', ...secciones].map((s) => (
                    <button
                      key={s || 'todo'} type="button" aria-pressed={seccion === s} onClick={() => setSeccion(s)}
                      className={`min-h-[40px] shrink-0 rounded-full border px-4 text-sm font-semibold ${
                        seccion === s ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-white text-slate-600'}`}
                    >
                      {s || 'Todo'}
                    </button>
                  ))}
                </div>
              )}
              {aviso && !camara && <p role="status" className="text-xs text-slate-600">{aviso}</p>}
              {visibles.length === 0 ? (
                <p className={`${TARJETA} p-6 text-center text-sm text-slate-500`}>
                  {productos.length === 0 ? 'Agrega tus productos en Catálogo para poder venderlos aquí.' : 'No hay ningún producto con ese nombre o código.'}
                </p>
              ) : (
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {visibles.map((p) => (
                    <li key={p.id}>
                      <button type="button" onClick={() => tocar(p)} className={`${TARJETA} flex h-full min-h-[92px] w-full flex-col justify-between gap-2 p-3 text-left hover:border-emerald-300 active:bg-emerald-50`}>
                        <span className="line-clamp-2 text-sm font-semibold text-slate-900">{p.nombre}</span>
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-bold tabular-nums text-slate-900">{formatCOP(p.precio)}</span>
                          {p.stock !== null && (
                            <span className={`text-xs ${p.stock <= 0 ? 'font-semibold text-red-700' : 'text-slate-500'}`}>
                              {p.stock <= 0 ? 'Agotado' : conUnidad(p.stock, p.unidad)}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <aside className={`${TARJETA} sticky top-[84px] hidden max-h-[calc(100vh-100px)] overflow-y-auto p-4 lg:block`}>
              <h2 className="text-sm font-bold text-slate-900">Esta venta</h2>
              {cuenta}
            </aside>
          </div>
        )}
      </main>

      {vista === 'vender' && lineas.length > 0 && !cuentaAbierta && (
        <div className="fixed inset-x-0 bottom-[calc(60px+env(safe-area-inset-bottom))] z-20 px-4 pb-3 lg:hidden">
          <button type="button" onClick={() => setCuentaAbierta(true)} className={`${BOTON.principal} min-h-[52px] w-full justify-between shadow-lg`}>
            <span className="inline-flex items-center gap-2"><ShoppingCart className="h-5 w-5" /> Ver la venta ({lineas.length})</span>
            <span className="tabular-nums">{formatCOP(total)}</span>
          </button>
        </div>
      )}
      {cuentaAbierta && lineas.length > 0 && (
        <div className="fixed inset-0 z-40 flex items-end bg-slate-950/50 lg:hidden" onClick={() => setCuentaAbierta(false)}>
          <div role="dialog" aria-label="Esta venta" onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full overflow-y-auto rounded-t-3xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Esta venta</h2>
              <button type="button" aria-label="Seguir agregando" onClick={() => setCuentaAbierta(false)} className="grid h-11 w-11 place-items-center rounded-xl text-slate-500"><X className="h-5 w-5" /></button>
            </div>
            {cuenta}
          </div>
        </div>
      )}
    </PortalShell>
  )
}

function Linea({ l, onCantidad, onQuitar }: { l: LineaVenta; onCantidad: (n: number) => void; onQuitar: () => void }) {
  const p = l.producto
  const pesa = vendeFracciones(p.unidad)
  const [texto, setTexto] = useState(formatCantidad(l.cantidad))
  useEffect(() => { setTexto(formatCantidad(l.cantidad)) }, [l.cantidad])
  const opciones = p.grupos.flatMap((g) => g.options).filter((o) => l.optionIds.includes(o.id)).map((o) => o.name)
  return (
    <li className="py-3">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-sm font-semibold text-slate-900">
          {p.nombre}
          {opciones.length > 0 && <span className="block text-xs font-normal text-slate-500">{opciones.join(' · ')}</span>}
        </p>
        <button type="button" aria-label={`Quitar ${p.nombre}`} onClick={onQuitar} className="-mr-2 -mt-1 grid h-10 w-10 shrink-0 place-items-center rounded-xl text-slate-400 hover:text-red-600"><X className="h-4 w-4" /></button>
      </div>
      <div className="flex items-center justify-between gap-3">
        {pesa ? (
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <span className="w-24">
              <input
                className={`${CAMPO} text-right`} inputMode="decimal" aria-label={`Cuánto de ${p.nombre}`} value={texto}
                onChange={(e) => { setTexto(e.target.value); const n = leerCantidad(e.target.value); if (n !== null && n > 0) onCantidad(n) }}
                onBlur={() => setTexto(formatCantidad(l.cantidad))} maxLength={7}
              />
            </span>
            {p.unidad}
          </label>
        ) : (
          <div className="flex items-center gap-1">
            <button type="button" aria-label="Uno menos" onClick={() => (l.cantidad > 1 ? onCantidad(l.cantidad - 1) : onQuitar())} className={PASO}><Minus className="h-4 w-4" /></button>
            <span className="w-9 text-center text-sm font-bold tabular-nums">{l.cantidad}</span>
            <button type="button" aria-label="Uno más" onClick={() => onCantidad(l.cantidad + 1)} className={PASO}><Plus className="h-4 w-4" /></button>
          </div>
        )}
        <span className="text-sm font-bold tabular-nums text-slate-900">{formatCOP(Math.round(subtotalDe(l)))}</span>
      </div>
      {p.stock !== null && p.stock < l.cantidad && (
        <p className="mt-1 text-xs text-amber-700">El sistema dice que {p.stock > 0 ? `solo hay ${conUnidad(p.stock, p.unidad)}` : 'está agotado'}. Se vende igual y se corrige.</p>
      )}
    </li>
  )
}

/** La talla, la presentación… lo que el producto obliga a escoger. */
function Elegir({ p, onCerrar, onSumar }: { p: ProductoVenta; onCerrar: () => void; onSumar: (ids: string[]) => void }) {
  const [ids, setIds] = useState<string[]>([])
  const falta = faltaElegir(p, ids)
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 sm:items-center" onClick={onCerrar}>
      <div role="dialog" aria-label={`Opciones de ${p.nombre}`} onClick={(e) => e.stopPropagation()} className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:rounded-3xl">
        <div className="flex items-start justify-between gap-3">
          <h2 className="pt-2 text-base font-bold text-slate-900">{p.nombre}</h2>
          <button type="button" aria-label="Cerrar" onClick={onCerrar} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-slate-500"><X className="h-5 w-5" /></button>
        </div>
        {p.grupos.filter((g) => g.options.length > 0).map((g) => (
          <fieldset key={g.id} className="mt-3">
            <legend className="text-xs font-semibold text-slate-600">{g.name}{g.required ? '' : ' (opcional)'}</legend>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {g.options.filter((o) => o.isAvailable).map((o) => {
                const puesta = ids.includes(o.id)
                return (
                  <button
                    key={o.id} type="button" aria-pressed={puesta}
                    onClick={() => setIds((ya) => {
                      if (puesta) return ya.filter((x) => x !== o.id)
                      const delGrupo = ya.filter((x) => g.options.some((y) => y.id === x))
                      if (g.maxSelect <= 1) return [...ya.filter((x) => !delGrupo.includes(x)), o.id]
                      return delGrupo.length >= g.maxSelect ? ya : [...ya, o.id]
                    })}
                    className={`min-h-[48px] rounded-xl border px-3 text-left text-sm font-semibold ${
                      puesta ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-700'}`}
                  >
                    {o.name}
                    {o.priceDelta !== 0 && <span className="block text-xs font-normal text-slate-500">{formatCOP(precioDe(p, [o.id]))}</span>}
                  </button>
                )
              })}
            </div>
          </fieldset>
        ))}
        <button type="button" disabled={falta !== null} onClick={() => onSumar(ids)} className={`${BOTON.principal} mt-4 w-full`}>
          {falta ? `Elige ${falta.toLowerCase()}` : `Agregar ${formatCOP(precioDe(p, ids))}`}
        </button>
      </div>
    </div>
  )
}
