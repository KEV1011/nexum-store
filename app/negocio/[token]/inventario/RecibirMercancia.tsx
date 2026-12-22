'use client'

import { useMemo, useState } from 'react'
import { Camera, Loader2, PackagePlus, X } from 'lucide-react'

import { BOTON, CAMPO, TARJETA } from '../../../ui'
import { formatCOP } from '../../../moneda'
import { conUnidad, leerCantidad } from '../../cantidad'
import { BarcodeScanner } from '../catalogo/BarcodeScanner'
import { coincide, pedir, type ProductoInventario } from './tipos'

interface Renglon { id: string; cantidad: string; costo: string }

/** Llegó mercancía: se arma la compra producto por producto y entra completa. */
export function RecibirMercancia({
  token, productos, onListo,
}: {
  token: string
  productos: ProductoInventario[]
  onListo: (mensaje: string) => void
}) {
  const [renglones, setRenglones] = useState<Renglon[]>([])
  const [proveedor, setProveedor] = useState('')
  const [factura, setFactura] = useState('')
  const [q, setQ] = useState('')
  const [camara, setCamara] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  const por = useMemo(() => new Map(productos.map((p) => [p.id, p])), [productos])
  const opciones = q.trim()
    ? productos.filter((p) => !renglones.some((r) => r.id === p.id) && coincide(q, p.nombre, p.marca, p.codigo, p.seccion)).slice(0, 8)
    : []

  const agregar = (p: ProductoInventario, suma = false) => {
    setRenglones((rs) => {
      const ya = rs.find((r) => r.id === p.id)
      if (!ya) return [{ id: p.id, cantidad: suma ? '1' : '', costo: p.costo === null ? '' : String(Math.round(p.costo)) }, ...rs]
      // Escanear otra vez la misma caja es «llegó una más».
      return suma ? rs.map((r) => (r.id === p.id ? { ...r, cantidad: String((leerCantidad(r.cantidad) ?? 0) + 1) } : r)) : rs
    })
    setQ('')
    setError(null)
  }
  const porCodigo = (codigo: string) => {
    const p = productos.find((x) => x.codigo === codigo.trim())
    if (p) { agregar(p, true); setAviso(`${p.nombre}: sumado`) }
    else setAviso(`El código ${codigo} no está en tu catálogo. Créalo primero en Catálogo.`)
    return !!p
  }
  const cambiar = (id: string, c: Partial<Renglon>) =>
    setRenglones((rs) => rs.map((r) => (r.id === id ? { ...r, ...c } : r)))

  const total = renglones.reduce((s, r) => s + (leerCantidad(r.cantidad) ?? 0) * (Number(r.costo) || 0), 0)
  const sinCosto = renglones.filter((r) => !r.costo).length

  const guardar = async () => {
    setGuardando(true)
    setError(null)
    try {
      await pedir(`${token}/inventario/entrada`, 'POST', {
        proveedor, factura,
        items: renglones.map((r) => ({ productId: r.id, cantidad: leerCantidad(r.cantidad), costo: r.costo === '' ? null : Number(r.costo) })),
      })
      const n = renglones.length
      setRenglones([]); setProveedor(''); setFactura('')
      onListo(`Entró la mercancía: ${n} ${n === 1 ? 'producto' : 'productos'}.`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className="space-y-4">
      {camara && (
        <BarcodeScanner onDetected={porCodigo} onClose={() => setCamara(false)} aviso={aviso} />
      )}
      <section className={`${TARJETA} space-y-3 p-4`}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-semibold text-slate-600">
            Proveedor (opcional)
            <input className={`${CAMPO} mt-1`} value={proveedor} onChange={(e) => setProveedor(e.target.value)} maxLength={80} placeholder="Postobón" />
          </label>
          <label className="text-xs font-semibold text-slate-600">
            N.º de factura o remisión (opcional)
            <input className={`${CAMPO} mt-1`} value={factura} onChange={(e) => setFactura(e.target.value)} maxLength={40} placeholder="F-1024" />
          </label>
        </div>
        <div>
          <p className="text-xs font-semibold text-slate-600">¿Qué llegó?</p>
          <div className="mt-1 flex gap-2">
            <input
              className={CAMPO}
              aria-label="Buscar el producto que llegó"
              placeholder="Busca o escanea el producto"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                // Un lector de códigos USB escribe el número y pulsa Enter.
                if (e.key !== 'Enter') return
                e.preventDefault()
                if (/^\d{6,}$/.test(q.trim())) { if (porCodigo(q)) setQ('') } else if (opciones[0]) agregar(opciones[0])
              }}
            />
            <button type="button" aria-label="Escanear con la cámara" onClick={() => { setAviso(null); setCamara(true) }} className={`${BOTON.icono} shrink-0`}>
              <Camera className="h-5 w-5" />
            </button>
          </div>
          {aviso && !camara && <p className="mt-2 text-xs text-slate-600">{aviso}</p>}
          {q.trim() && (
            <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
              {opciones.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => agregar(p)} className="flex min-h-[48px] w-full items-center justify-between gap-3 px-3 text-left text-sm hover:bg-slate-50">
                    <span className="min-w-0 truncate font-semibold text-slate-800">{p.nombre}</span>
                    <span className="shrink-0 text-xs text-slate-500">{p.stock === null ? 'Sin contar' : `Hay ${conUnidad(p.stock, p.unidad)}`}</span>
                  </button>
                </li>
              ))}
              {opciones.length === 0 && (
                <li className="px-3 py-3 text-sm text-slate-500">No está en tu catálogo. Créalo primero en Catálogo.</li>
              )}
            </ul>
          )}
        </div>
      </section>

      {renglones.length > 0 && (
        <section className={`${TARJETA} p-4`}>
          <ul className="divide-y divide-slate-100">
            {renglones.map((r) => {
              const p = por.get(r.id)
              return (
                <li key={r.id} className="flex flex-wrap items-end gap-3 py-3 first:pt-0">
                  <p className="min-w-0 flex-1 basis-full text-sm font-semibold text-slate-900 sm:basis-40">{p?.nombre ?? 'Producto'}</p>
                  <label className="w-24 text-xs text-slate-500">
                    Llegaron{p?.unidad && p.unidad !== 'unidad' ? ` (${p.unidad})` : ''}
                    <input className={`${CAMPO} mt-1`} inputMode="decimal" value={r.cantidad} onChange={(e) => cambiar(r.id, { cantidad: e.target.value })} maxLength={9} placeholder="0" />
                  </label>
                  <label className="w-32 text-xs text-slate-500">
                    Costo c/u
                    <input className={`${CAMPO} mt-1`} inputMode="numeric" value={r.costo} onChange={(e) => cambiar(r.id, { costo: e.target.value.replace(/\D/g, '') })} maxLength={10} placeholder="$" />
                  </label>
                  <button type="button" aria-label={`Quitar ${p?.nombre ?? 'producto'}`} onClick={() => setRenglones((rs) => rs.filter((x) => x.id !== r.id))} className={BOTON.icono}>
                    <X className="h-4 w-4" />
                  </button>
                </li>
              )
            })}
          </ul>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
            <div>
              <p className="text-xs text-slate-500">Total de la compra</p>
              <p className="text-xl font-bold tabular-nums text-slate-900">{formatCOP(total)}</p>
              {sinCosto > 0 && <p className="text-xs text-slate-500">{sinCosto} sin costo: no {sinCosto === 1 ? 'suma' : 'suman'} aquí.</p>}
            </div>
            <button type="button" disabled={guardando} onClick={() => void guardar()} className={BOTON.principal}>
              {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackagePlus className="h-4 w-4" />} Entrar al inventario
            </button>
          </div>
        </section>
      )}
      {error && <p role="alert" className="text-sm font-semibold text-red-700">{error}</p>}
    </div>
  )
}
