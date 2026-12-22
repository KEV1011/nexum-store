'use client'

import { useState } from 'react'
import Link from 'next/link'
import {
  BarChart3, Boxes, ChefHat, ClipboardCheck, Ellipsis, Package, Receipt, ScanBarcode, Settings, ShoppingBag,
  UtensilsCrossed, Wallet, X,
} from 'lucide-react'

import { CONTENEDOR } from '../../ui'
import { ZipaLogo } from '../../ZipaLogo'
import { PANTALLAS, puedeVer, type Pantalla } from '../acceso'
import { operacionDe } from '../perfil-operacion'
import { useAcceso, type Acceso } from './useAcceso'

interface Entrada {
  pantalla: Pantalla
  nombre: string
  icono: React.ElementType
}

/**
 * El menú del local: qué pantallas ve ESTA persona y cómo se llaman en SU
 * negocio. Una licorera alista, no cocina, y no tiene mesas.
 */
function menu(acceso: Acceso | null): Entrada[] {
  const op = operacionDe(acceso?.categoria)
  const comida = op.preparar.nombre === 'Cocina'
  const todas: Array<Entrada | null> = [
    { pantalla: 'pedidos', nombre: 'Pedidos', icono: ShoppingBag },
    { pantalla: 'cocina', nombre: op.preparar.nombre, icono: comida ? ChefHat : ClipboardCheck },
    op.mesas || acceso?.tieneMesas ? { pantalla: 'cuentas', nombre: 'Mesas', icono: Receipt } : null,
    // Un restaurante cobra por mesas; su mostrador es «Para llevar», que sí
    // pasa por la cocina.
    comida ? null : { pantalla: 'mostrador', nombre: 'Vender', icono: ScanBarcode },
    { pantalla: 'catalogo', nombre: 'Catálogo', icono: comida ? UtensilsCrossed : Package },
    { pantalla: 'inventario', nombre: 'Inventario', icono: Boxes },
    { pantalla: 'caja', nombre: 'Caja', icono: Wallet },
    { pantalla: 'ventas', nombre: 'Ventas', icono: BarChart3 },
    { pantalla: 'ajustes', nombre: 'Ajustes', icono: Settings },
  ]
  return todas.filter((e): e is Entrada => e !== null && puedeVer(acceso?.rol ?? null, e.pantalla))
}

/**
 * El armazón de todas las pantallas del portal.
 *
 * Antes cada pantalla llevaba su propia cabecera: para ir de Ventas a Catálogo
 * había que volver a Pedidos, y en el teléfono Caja, Mesas y Cocina solo
 * estaban en una de ellas. Ahora el menú es uno y está siempre: a la izquierda
 * en el computador y abajo, donde llega el pulgar, en el teléfono.
 *
 * La cocina NO lo lleva: es una pantalla a oscuras y a página completa para
 * dejarla puesta en una tablet.
 */
export function PortalShell({
  token, activa, titulo, subtitulo, acciones, aviso = 0, porReponer, children,
}: {
  token: string
  activa: Pantalla
  titulo: string
  subtitulo?: string
  /** Botones de la pantalla, arriba a la derecha. */
  acciones?: React.ReactNode
  /** Pedidos que esperan respuesta: el número sobre «Pedidos». */
  aviso?: number
  /** Por reponer, ya recalculado: manda sobre el que trajo el acceso. */
  porReponer?: number | undefined
  children: React.ReactNode
}) {
  const { acceso } = useAcceso(token)
  const [masAbierto, setMasAbierto] = useState(false)
  const entradas = menu(acceso)
  // En el teléfono caben cinco. Lo que no cabe va en «Más», no se esconde.
  const abajo = entradas.length <= 5 ? entradas : entradas.slice(0, 4)
  const resto = entradas.slice(abajo.length)
  const nombre = acceso?.negocio || 'Mi negocio'
  const quien = acceso && acceso.rol !== 'DUENO'
    ? `${acceso.rolNombre}${acceso.nombre ? ` · ${acceso.nombre}` : ''}`
    : 'Portal del negocio'
  const ruta = (p: Pantalla) => `/negocio/${token}${PANTALLAS[p].ruta}`
  const globo = (p: Pantalla) =>
    p === 'pedidos' ? aviso : p === 'inventario' ? (porReponer ?? acceso?.porReponer ?? 0) : 0

  return (
    // El color de letra va AQUÍ: el de la página es casi blanco (la portada es
    // oscura) y todo texto sin color propio saldría invisible sobre blanco.
    <div className="min-h-screen bg-slate-50 text-slate-900 lg:flex">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col bg-slate-950 lg:flex">
        <div className="flex items-center gap-3 border-b border-white/10 px-4 py-5">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-700">
            <ZipaLogo size={26} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-white">{nombre}</p>
            <p className="truncate text-xs text-slate-400">{quien}</p>
          </div>
        </div>
        <nav aria-label="Secciones del portal" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {entradas.map((e) => (
            <Link
              key={e.pantalla}
              href={ruta(e.pantalla)}
              aria-current={e.pantalla === activa ? 'page' : undefined}
              className={`flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm font-semibold transition-colors ${
                e.pantalla === activa
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              <e.icono className="h-[18px] w-[18px] shrink-0" />
              <span className="flex-1 truncate">{e.nombre}</span>
              {globo(e.pantalla) > 0 && (
                <span className="grid h-6 min-w-6 place-items-center rounded-full bg-amber-400 px-1.5 text-xs font-bold text-slate-950">
                  {globo(e.pantalla)}
                </span>
              )}
            </Link>
          ))}
        </nav>
      </aside>

      <div className="min-w-0 flex-1 pb-24 lg:pb-0">
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
          <div className={`${CONTENEDOR} flex min-h-[64px] items-center gap-3 py-2`}>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-700 lg:hidden">
              <ZipaLogo size={24} />
            </span>
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-base font-bold leading-tight text-slate-900 sm:text-lg">{titulo}</h1>
              <p className="truncate text-xs text-slate-500">
                <span className="lg:hidden">{nombre}{subtitulo ? ' · ' : ''}</span>{subtitulo}
              </p>
            </div>
            {acciones && <div className="flex shrink-0 items-center gap-2">{acciones}</div>}
          </div>
        </header>
        {children}
      </div>

      {entradas.length > 1 && (
        <nav
          aria-label="Secciones del portal"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
        >
          <div className="flex">
            {abajo.map((e) => (
              <Link
                key={e.pantalla}
                href={ruta(e.pantalla)}
                aria-current={e.pantalla === activa ? 'page' : undefined}
                className={`relative flex min-h-[60px] flex-1 flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
                  e.pantalla === activa ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                <e.icono className="h-5 w-5" />
                {e.nombre}
                {globo(e.pantalla) > 0 && (
                  <span className="absolute left-1/2 top-1.5 ml-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-amber-400 px-1 text-[11px] font-bold text-slate-950">
                    {globo(e.pantalla)}
                  </span>
                )}
              </Link>
            ))}
            {resto.length > 0 && (
              <button
                type="button"
                onClick={() => setMasAbierto(true)}
                aria-expanded={masAbierto}
                className={`flex min-h-[60px] flex-1 flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
                  resto.some((e) => e.pantalla === activa) ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                <span className="relative">
                  <Ellipsis className="h-5 w-5" />
                  {resto.some((e) => globo(e.pantalla) > 0) && (
                    <span className="absolute -right-1.5 -top-1 h-2.5 w-2.5 rounded-full bg-amber-400" />
                  )}
                </span>
                Más
              </button>
            )}
          </div>
        </nav>
      )}

      {masAbierto && (
        <div className="fixed inset-0 z-40 flex items-end bg-slate-950/50 lg:hidden" onClick={() => setMasAbierto(false)}>
          <div
            role="dialog"
            aria-label="Más secciones"
            onClick={(e) => e.stopPropagation()}
            className="w-full rounded-t-3xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-bold text-slate-900">Más</p>
              <button
                type="button"
                aria-label="Cerrar"
                onClick={() => setMasAbierto(false)}
                className="grid h-11 w-11 place-items-center rounded-xl text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {resto.map((e) => (
              <Link
                key={e.pantalla}
                href={ruta(e.pantalla)}
                className={`flex min-h-[52px] items-center gap-3 rounded-xl px-3 text-base font-semibold ${
                  e.pantalla === activa ? 'bg-emerald-50 text-emerald-800' : 'text-slate-700'
                }`}
              >
                <e.icono className="h-5 w-5" /> <span className="flex-1">{e.nombre}</span>
                {globo(e.pantalla) > 0 && (
                  <span className="grid h-6 min-w-6 place-items-center rounded-full bg-amber-400 px-1.5 text-xs font-bold text-slate-950">
                    {globo(e.pantalla)}
                  </span>
                )}
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
