'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ChevronDown, Clock, MapPin, Printer, ShoppingBag, Truck, Utensils } from 'lucide-react'

import { BACKEND_URL } from '../../backend'
import { formatCOP } from '../../moneda'
import { BOTON, ESTADO, TARJETA, TARJETA_NUEVA } from '../../ui'
import type { PerfilOperacion } from '../perfil-operacion'
import { terminoEn } from '../tablero-pedidos'
import type { DatosTiquete } from '../tiquete'

export interface ClientOrder {
  id: string
  orderRef: string
  businessId: string
  businessName: string
  status: string
  /** Cómo se sirve. Ausente = domicilio (pedidos anteriores a esta función). */
  mode?: 'DELIVERY' | 'DINE_IN' | 'TAKEAWAY'
  tableLabel?: string
  subtotal: number
  promoDiscount?: number
  deliveryFee: number
  /** Cupón que paga ZIPA: ya está restado del total y no toca lo del local. */
  couponDiscount?: number
  total: number
  /** Primer nombre de quien pidió. */
  cliente?: string
  /** Lleva licor: el repartidor pide la cédula. */
  llevaLicor?: boolean
  /** «Nequi», «Llave Bre-B», «Efectivo»… lo redacta el servidor. */
  paymentLabel?: string
  /** Si el dinero lo recibe el repartidor en la puerta o ya está cobrado. */
  cobraElRepartidor?: boolean
  etaMinutes: number
  items: Array<{
    productName: string; quantity: number; unitPrice: number; subtotal: number
    /** Compuesto por el servidor desde el catálogo: es lo que se cobró. */
    optionsSummary?: string
    /** Lo que el cliente pidió de viva voz. */
    notes?: string
  }>
  deliveryAddress: string
  driverName?: string
  createdAt: string
  pickedUpAt?: string
  deliveredAt?: string
  pickupPhotoUrl?: string
  deliveryPhotoUrl?: string
  signatureUrl?: string
  signedByName?: string
  /** PIN que el negocio dicta al repartidor para entregarle el pedido. */
  pickupPin?: string
  prepMinutes?: number
  acceptedAt?: string
  readyAt?: string
}

export type AccionPedido = 'accept' | 'reject' | 'ready' | 'servido'

/** Lo que se imprime de un pedido. Lo arma UN sitio, para el tablero y el resto. */
export function tiqueteDe(o: ClientOrder, op: PerfilOperacion): DatosTiquete {
  return {
    titulo: op.tiquete,
    negocio: o.businessName,
    ref: o.orderRef,
    modo: o.mode,
    mesa: o.tableLabel,
    cliente: o.cliente,
    direccion: !o.mode || o.mode === 'DELIVERY' ? o.deliveryAddress : undefined,
    hora: o.createdAt,
    lineas: o.items.map((i) => ({
      cantidad: i.quantity, nombre: i.productName, opciones: i.optionsSummary, nota: i.notes, subtotal: i.subtotal,
    })),
    total: o.total,
    pago: o.paymentLabel && (o.cobraElRepartidor ? `Cobrar: ${o.paymentLabel}` : `Pagado: ${o.paymentLabel}`),
    llevaLicor: o.llevaLicor,
    casillas: op.preparar.casillas,
  }
}

// Las fotos llegan como ruta relativa en modo disco; con R2, absolutas.
const foto = (url: string) => (url.startsWith('http') ? url : `${BACKEND_URL}${url}`)

export const hora = (iso: string) =>
  new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(iso))

function destino(o: ClientOrder): { icono: React.ElementType; texto: string; detalle: string } {
  if (o.mode === 'DINE_IN') return { icono: Utensils, texto: `Mesa ${o.tableLabel ?? ''}`.trim(), detalle: 'Se paga en el local' }
  if (o.mode === 'TAKEAWAY') return { icono: ShoppingBag, texto: 'Para llevar', detalle: 'Recoge en el local' }
  return { icono: Truck, texto: 'Domicilio', detalle: o.deliveryAddress }
}

/** Qué falta para que salga, dicho en la palabra de este negocio. */
function estadoDe(o: ClientOrder, op: PerfilOperacion): { texto: string; clase: string } {
  switch (o.status) {
    case 'pending': return { texto: 'Nuevo', clase: ESTADO.nuevo }
    case 'atPickup': return { texto: 'Repartidor en el local', clase: ESTADO.nuevo }
    case 'inTransit': return { texto: 'En camino', clase: ESTADO.enCurso }
    case 'inIntercityTransit': return { texto: 'En el bus', clase: ESTADO.enCurso }
    case 'atDestinationHub': return { texto: 'En la taquilla', clase: ESTADO.enCurso }
    case 'delivered': return { texto: 'Entregado', clase: ESTADO.listo }
    case 'cancelled': return { texto: 'Cancelado', clase: ESTADO.problema }
  }
  if (o.status === 'driverToPickup') return { texto: 'Repartidor en camino', clase: ESTADO.enCurso }
  if (o.readyAt) return { texto: o.mode === 'TAKEAWAY' ? 'Listo' : 'Buscando repartidor', clase: ESTADO.enCurso }
  return { texto: op.preparar.haciendo, clase: ESTADO.enCurso }
}

function Lineas({ o }: { o: ClientOrder }) {
  return (
    <ul className="space-y-2">
      {o.items.map((i, n) => (
        <li key={n} className="flex gap-3 text-sm">
          <span className="grid h-6 min-w-6 shrink-0 place-items-center rounded-md bg-slate-100 px-1 text-sm font-bold text-slate-900">
            {i.quantity}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-medium leading-snug text-slate-900">{i.productName}</span>
            {i.optionsSummary && <span className="block text-xs text-slate-500">{i.optionsSummary}</span>}
            {i.notes && (
              <span className="mt-0.5 inline-block rounded-md bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                {i.notes}
              </span>
            )}
          </span>
          <span className="shrink-0 text-xs leading-6 text-slate-500">{formatCOP(i.subtotal)}</span>
        </li>
      ))}
    </ul>
  )
}

function Pago({ o }: { o: ClientOrder }) {
  return (
    <div className="flex items-end justify-between gap-3">
      <p className="text-xs text-slate-500">
        {o.paymentLabel && (
          <span className="block font-semibold text-slate-700">
            {o.cobraElRepartidor ? `Cobrar: ${o.paymentLabel}` : `Pagado · ${o.paymentLabel}`}
          </span>
        )}
        {o.deliveryFee > 0 && <>Incluye domicilio {formatCOP(o.deliveryFee)}</>}
        {(o.couponDiscount ?? 0) > 0 && <> · cupón de ZIPA −{formatCOP(o.couponDiscount ?? 0)}</>}
      </p>
      <p className="text-lg font-bold tabular-nums text-slate-900">{formatCOP(o.total)}</p>
    </div>
  )
}

/** Un pedido que todavía está en el local. */
export function TarjetaPedido({ order: o, op, token, ahora, onAccion, onImprimir }: {
  order: ClientOrder
  op: PerfilOperacion
  token: string
  ahora: number
  /** Devuelve el motivo si no se pudo, o null si quedó hecho. */
  onAccion: (o: ClientOrder, a: AccionPedido, prepMinutes?: number) => Promise<string | null>
  onImprimir: (o: ClientOrder) => void
}) {
  const [prep, setPrep] = useState('20')
  const [ocupado, setOcupado] = useState<AccionPedido | null>(null)
  const [error, setError] = useState<string | null>(null)
  const nuevo = o.status === 'pending'
  const enLocal = o.mode === 'DINE_IN' || o.mode === 'TAKEAWAY'
  const d = destino(o)
  const e = estadoDe(o, op)
  const min = Math.max(0, Math.floor((ahora - new Date(o.acceptedAt ?? o.createdAt).getTime()) / 60_000))
  const tarde = !o.readyAt && !nuevo && !!o.prepMinutes && min > o.prepMinutes

  async function hacer(a: AccionPedido) {
    setOcupado(a)
    setError(await onAccion(o, a, Number(prep)))
    setOcupado(null)
  }

  return (
    <article className={`${nuevo ? TARJETA_NUEVA : TARJETA} space-y-3 p-4`}>
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-700">
          <d.icono className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-base font-bold leading-tight text-slate-900">{d.texto}</p>
          <p className="truncate text-xs text-slate-500">
            #{o.orderRef}{o.cliente ? ` · ${o.cliente}` : ''}
          </p>
        </div>
        <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${
          tarde ? ESTADO.problema : ESTADO.listo
        }`}>
          <Clock className="h-3.5 w-3.5" /> {min} min
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${e.clase}`}>{e.texto}</span>
        {o.driverName && !enLocal && <span className="text-xs text-slate-500">{o.driverName}</span>}
        <span className="ml-auto text-xs text-slate-500">{hora(o.createdAt)}</span>
        {o.llevaLicor && (
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${ESTADO.nuevo}`}>+18 · piden la cédula</span>
        )}
      </div>

      {!enLocal && (
        <p className="flex items-start gap-1.5 text-xs text-slate-600">
          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" /> {o.deliveryAddress}
        </p>
      )}

      <Lineas o={o} />

      {/* El PIN se le dicta al repartidor al entregarle el pedido: solo hace
          falta mientras no se lo ha llevado, y nunca en la mesa. */}
      {o.pickupPin && !o.pickedUpAt && !enLocal && !nuevo && (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-emerald-50 px-3 py-2 ring-1 ring-emerald-200">
          <span className="text-xs text-emerald-800">Dile este PIN al repartidor al entregarle</span>
          <span className="font-mono text-xl font-bold tracking-[0.2em] text-emerald-900">{o.pickupPin}</span>
        </div>
      )}

      <div className="border-t border-slate-100 pt-3"><Pago o={o} /></div>

      {nuevo && (
        <div>
          <p className="mb-1.5 text-xs font-semibold text-slate-600">¿En cuánto está listo?</p>
          <div className="flex gap-1.5">
            {['10', '20', '30', '45'].map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={prep === m}
                onClick={() => setPrep(m)}
                className={`min-h-[44px] flex-1 rounded-xl border text-sm font-semibold transition-colors ${
                  prep === m ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-600'
                }`}
              >
                {m}
              </button>
            ))}
            <label className="flex items-center gap-1 text-xs text-slate-500">
              <input
                type="text"
                inputMode="numeric"
                aria-label="Otro tiempo, en minutos"
                value={prep}
                onChange={(ev) => setPrep(ev.target.value.replace(/\D/g, '').slice(0, 3))}
                className="h-11 w-14 rounded-xl border border-slate-200 text-center text-sm"
              />
              min
            </label>
          </div>
        </div>
      )}

      {error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}

      <div className="flex gap-2">
        {nuevo ? (
          <>
            <button
              type="button"
              onClick={() => void hacer('accept')}
              disabled={ocupado !== null || !(Number(prep) > 0)}
              className={`${BOTON.principal} flex-1`}
            >
              {ocupado === 'accept' ? 'Aceptando…' : 'Aceptar'}
            </button>
            <button type="button" onClick={() => void hacer('reject')} disabled={ocupado !== null} className={BOTON.peligro}>
              {ocupado === 'reject' ? '…' : 'Rechazar'}
            </button>
          </>
        ) : enLocal ? (
          <button type="button" onClick={() => void hacer('servido')} disabled={ocupado !== null} className={`${BOTON.principal} flex-1`}>
            {ocupado === 'servido' ? 'Marcando…' : o.mode === 'DINE_IN' ? 'Servido en la mesa' : 'Entregado al cliente'}
          </button>
        ) : o.status === 'preparing' && !o.readyAt ? (
          <button type="button" onClick={() => void hacer('ready')} disabled={ocupado !== null} className={`${BOTON.principal} flex-1`}>
            {ocupado === 'ready' ? 'Marcando…' : 'Listo para recoger'}
          </button>
        ) : (
          <Link href={`/negocio/${token}/pedido/${o.id}`} className={`${BOTON.secundario} flex-1`}>Ver detalle</Link>
        )}
        <button type="button" onClick={() => onImprimir(o)} aria-label={`Imprimir el tiquete ${o.orderRef}`} className={BOTON.icono}>
          <Printer className="h-4 w-4" />
        </button>
      </div>
    </article>
  )
}

function Prueba({ url, texto, firma = false }: { url: string; texto: string; firma?: boolean }) {
  return (
    <a href={foto(url)} target="_blank" rel="noreferrer" className="w-24">
      {/* Una firma recortada deja de servir como prueba: va entera. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={foto(url)}
        alt={texto}
        className={`h-16 w-full rounded-lg border border-slate-200 bg-white ${firma ? 'object-contain' : 'object-cover'}`}
      />
      <span className="mt-0.5 block truncate text-center text-[11px] text-slate-500">{texto}</span>
    </a>
  )
}

/** Un pedido que ya salió: una línea, y el resto al tocarla. */
export function FilaPedido({ order: o, op, token, onImprimir }: {
  order: ClientOrder
  op: PerfilOperacion
  token: string
  onImprimir: (o: ClientOrder) => void
}) {
  const [abierta, setAbierta] = useState(false)
  const d = destino(o)
  const e = estadoDe(o, op)
  return (
    <li>
      <button
        type="button"
        aria-expanded={abierta}
        onClick={() => setAbierta((v) => !v)}
        className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-slate-50"
      >
        <d.icono className="h-4 w-4 shrink-0 text-slate-400" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-slate-900">
            #{o.orderRef}
            <span className="font-normal text-slate-500">
              {' '}· {o.cliente ?? d.texto}
            </span>
          </span>
          <span className="block truncate text-xs text-slate-500">
            {hora(terminoEn(o))} · {o.items.map((i) => `${i.quantity} ${i.productName}`).join(', ')}
          </span>
        </span>
        <span className={`hidden shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold sm:inline ${e.clase}`}>{e.texto}</span>
        <span className="shrink-0 text-right">
          <span className="block text-sm font-bold tabular-nums text-slate-900">{formatCOP(o.total)}</span>
          <span className={`text-[11px] font-semibold sm:hidden ${o.status === 'cancelled' ? 'text-red-700' : 'text-slate-500'}`}>
            {e.texto}
          </span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${abierta ? 'rotate-180' : ''}`} />
      </button>
      {abierta && (
        <div className="space-y-3 border-t border-slate-100 bg-slate-50/60 px-4 py-4">
          <p className="text-xs text-slate-600">{d.detalle}{o.driverName ? ` · Lo lleva ${o.driverName}` : ''}</p>
          <Lineas o={o} />
          {(o.pickupPhotoUrl || o.deliveryPhotoUrl || o.signatureUrl) && (
            <div className="flex flex-wrap gap-2">
              {o.pickupPhotoUrl && <Prueba url={o.pickupPhotoUrl} texto="Recogida" />}
              {o.deliveryPhotoUrl && <Prueba url={o.deliveryPhotoUrl} texto="Entrega" />}
              {o.signatureUrl && <Prueba url={o.signatureUrl} texto={o.signedByName ? `Firmó ${o.signedByName}` : 'Firma'} firma />}
            </div>
          )}
          <Pago o={o} />
          <div className="flex gap-2">
            <button type="button" onClick={() => onImprimir(o)} className={BOTON.secundario}>
              <Printer className="h-4 w-4" /> Imprimir
            </button>
            <Link href={`/negocio/${token}/pedido/${o.id}`} className={BOTON.secundario}>Ver detalle</Link>
          </div>
        </div>
      )}
    </li>
  )
}
