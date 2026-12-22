'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Printer } from 'lucide-react'

import { BOTON } from '../../ui'
import {
  TIQUETE_POR_DEFECTO, htmlDelTiquete, leerPreferencias,
  type DatosTiquete, type ImprimeSolo, type PreferenciasTiquete,
} from '../tiquete'

const CLAVE = 'zipa_tiquete'

/** iPhone y iPad imprimen la página entera, no el marco: ahí se abre aparte. */
function esIOS(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function imprimir(html: string): boolean {
  if (esIOS()) {
    const w = window.open('', '_blank')
    if (!w) return false
    w.document.write(html)
    w.document.close()
    w.focus()
    w.print()
    return true
  }
  const marco = document.createElement('iframe')
  marco.setAttribute('aria-hidden', 'true')
  marco.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  marco.srcdoc = html
  marco.onload = () => {
    marco.contentWindow?.focus()
    marco.contentWindow?.print()
    // Se quita después: algunos navegadores siguen leyéndolo al imprimir.
    setTimeout(() => marco.remove(), 60_000)
  }
  document.body.appendChild(marco)
  return true
}

/**
 * La impresora de ESTE equipo. Las preferencias viven en el navegador y no en
 * la cuenta del local: la que imprime es la caja, y el teléfono del dueño no
 * tiene por qué abrir un diálogo de impresión con cada pedido.
 */
export function useImpresora() {
  const [prefs, setPrefs] = useState<PreferenciasTiquete>(TIQUETE_POR_DEFECTO)
  const actual = useRef(prefs)
  useEffect(() => {
    const leer = () => {
      try {
        const p = leerPreferencias(localStorage.getItem(CLAVE))
        actual.current = p
        setPrefs(p)
      } catch { /* navegación privada: se imprime con lo de fábrica */ }
    }
    leer()
    // Pedidos y Cocina suelen estar abiertas a la vez en el mismo equipo: si
    // una no se entera de lo que cambió la otra, el pedido sale dos veces.
    window.addEventListener('storage', leer)
    return () => window.removeEventListener('storage', leer)
  }, [])
  const cambiar = useCallback((cambio: Partial<PreferenciasTiquete>) => {
    const p = { ...actual.current, ...cambio }
    actual.current = p
    setPrefs(p)
    try { localStorage.setItem(CLAVE, JSON.stringify(p)) } catch { /* no se recuerda */ }
  }, [])
  /** `conPrecios`: el comprobante del cliente los lleva siempre. */
  const imprimirTiquete = useCallback((d: DatosTiquete, conPrecios = false) => {
    const { precios, ancho } = actual.current
    const datos = precios || conPrecios
      ? d
      : { ...d, total: undefined, pago: undefined, lineas: d.lineas.map((l) => ({ ...l, subtotal: undefined })) }
    if (!imprimir(htmlDelTiquete(datos, ancho))) {
      alert('El navegador bloqueó la ventana de impresión. Permite las ventanas emergentes para este sitio.')
    }
  }, [])
  /** ¿Sale solo en este momento? Se lee al vuelo, no la foto del render. */
  const saleSolo = useCallback((cuando: ImprimeSolo) => actual.current.solo === cuando, [])
  return { prefs, cambiar, imprimirTiquete, saleSolo }
}

/** El botón con las opciones de impresión de este equipo. */
export function OpcionesImpresora({
  prefs, cambiar, cuando, etiqueta, oscuro = false,
}: {
  prefs: PreferenciasTiquete
  cambiar: (c: Partial<PreferenciasTiquete>) => void
  /** En esta pantalla, el momento en que sale solo. */
  cuando: Exclude<ImprimeSolo, 'no'>
  etiqueta: string
  oscuro?: boolean
}) {
  const [abierto, setAbierto] = useState(false)
  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Opciones de impresión"
        aria-expanded={abierto}
        onClick={() => setAbierto((v) => !v)}
        className={oscuro
          ? 'grid h-11 w-11 place-items-center rounded-xl border border-white/15 text-slate-300 hover:bg-white/5'
          : `${BOTON.icono} ${prefs.solo === cuando ? 'border-emerald-300 text-emerald-700' : ''}`}
      >
        <Printer className="h-4 w-4" />
      </button>
      {abierto && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setAbierto(false)} />
          <div className="absolute right-0 top-12 z-40 w-72 space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-left text-slate-900 shadow-xl">
            <p className="text-sm font-bold">Impresora de este equipo</p>
            <label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm">
              <input
                type="checkbox"
                className="h-5 w-5 accent-emerald-600"
                checked={prefs.solo === cuando}
                onChange={(e) => cambiar({ solo: e.target.checked ? cuando : 'no' })}
              />
              {etiqueta}
            </label>
            <label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm">
              <input
                type="checkbox"
                className="h-5 w-5 accent-emerald-600"
                checked={prefs.precios}
                onChange={(e) => cambiar({ precios: e.target.checked })}
              />
              Con precios y total
            </label>
            <div className="flex gap-2">
              {([80, 58] as const).map((a) => (
                <button
                  key={a}
                  type="button"
                  aria-pressed={prefs.ancho === a}
                  onClick={() => cambiar({ ancho: a })}
                  className={`min-h-[44px] flex-1 rounded-xl border text-sm font-semibold ${
                    prefs.ancho === a ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-600'
                  }`}
                >
                  Papel {a} mm
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
