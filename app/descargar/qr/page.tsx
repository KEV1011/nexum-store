'use client'

// Afiche para imprimir con el QR de descarga: uno para los taxis, otro para
// cada local. El QR lleva a /descargar, que manda a App Store o a Google Play
// según el teléfono, y su «src» dice de dónde vino cada descarga.

import { useEffect, useMemo, useRef, useState } from 'react'
import { ZipaLogo } from '../../ZipaLogo'
import { dibujarQr, useLibreriaQr } from '../../carta/qr'
import { origenLimpio, type AppZipa } from '../destino'

const TEXTOS: Record<AppZipa, { titulo: string; sub: string }> = {
  pasajero: { titulo: 'Pide tu taxi y tus domicilios', sub: 'Descarga ZIPA gratis' },
  conductor: { titulo: '¿Manejas? Gana con ZIPA', sub: 'Descarga ZIPA Conductor' },
}

export default function AficheQr() {
  const [app, setApp] = useState<AppZipa>('pasajero')
  const [origen, setOrigen] = useState('taxi')
  const listo = useLibreriaQr()
  const ref = useRef<HTMLDivElement>(null)
  const [base, setBase] = useState('')
  useEffect(() => { setBase(window.location.origin) }, [])

  const enlace = useMemo(() => {
    const src = origenLimpio(origen)
    return `${base}/descargar?src=${src}${app === 'conductor' ? '&app=conductor' : ''}`
  }, [base, origen, app])

  useEffect(() => {
    if (listo && base && ref.current) dibujarQr(ref.current, enlace, 520)
  }, [listo, base, enlace])

  const t = TEXTOS[app]
  return (
    <main className="min-h-screen bg-slate-100 py-6 px-4 print:bg-white print:p-0">
      <div className="max-w-xl mx-auto space-y-4">
        <section className="print:hidden bg-white rounded-xl p-4 space-y-3 shadow-sm">
          <h1 className="font-bold text-slate-900">Afiche con QR de descarga</h1>
          <p className="text-sm text-slate-500">
            Un solo QR para iPhone y Android: cada teléfono abre su tienda. Usa un «origen» distinto por
            canal (taxi, local-beto, universidad…) para saber de dónde vienen las descargas.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs font-semibold text-slate-500">App
              <select value={app} onChange={(e) => setApp(e.target.value as AppZipa)}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-900 bg-white">
                <option value="pasajero">ZIPA (pasajeros)</option>
                <option value="conductor">ZIPA Conductor</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-500">Origen
              <input value={origen} onChange={(e) => setOrigen(e.target.value)} placeholder="taxi"
                className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-900" />
            </label>
          </div>
          <p className="text-xs text-slate-500 break-all">Enlace: {enlace}</p>
          <button onClick={() => window.print()}
            className="w-full py-2.5 bg-emerald-600 text-white rounded-lg text-sm font-semibold">
            Imprimir / guardar PDF
          </button>
        </section>

        {/* El afiche: lo único que sale en la impresión. */}
        <section className="bg-white rounded-2xl shadow-sm print:shadow-none p-8 text-center space-y-5">
          <div className="flex items-center justify-center gap-3">
            <div className="rounded-2xl bg-emerald-600 p-2.5"><ZipaLogo size={48} /></div>
            <span className="text-4xl font-extrabold tracking-tight text-slate-900">ZIPA</span>
          </div>
          <h2 className="text-3xl font-extrabold text-slate-900 leading-tight">{t.titulo}</h2>
          <div className="flex justify-center">
            <div className="rounded-2xl border-4 border-slate-900 p-4 bg-white">
              <div ref={ref} className="[&_img]:w-[260px] [&_img]:h-[260px] [&_canvas]:w-[260px] [&_canvas]:h-[260px]" />
            </div>
          </div>
          <p className="text-xl font-bold text-emerald-700">Escanea con la cámara · {t.sub}</p>
          <p className="text-sm font-semibold text-slate-500">Disponible en iPhone y Android</p>
        </section>
      </div>
    </main>
  )
}
