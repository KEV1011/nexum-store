import type { Metadata } from 'next'
import { ZipaLogo } from '../../ZipaLogo'
import { appDe, enlaceDeTienda, origenLimpio, TIENDAS } from '../destino'

export const metadata: Metadata = {
  title: 'Descarga ZIPA',
  description: 'Pide taxi y domicilios en Pamplona. Disponible en iPhone y Android.',
}

/**
 * /descargar/elige: a donde manda /descargar cuando quien abre el enlace no
 * es un iPhone ni un Android (un computador, o un teléfono que no se
 * identifica). Enseña las dos tiendas.
 */
export default async function Descargar({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const q = await searchParams
  const app = appDe(q['app'])
  const origen = origenLimpio(q['src'])

  const t = TIENDAS[app]
  return (
    <main className="min-h-screen bg-white text-slate-900 flex items-center justify-center p-6">
      <div className="w-full max-w-sm text-center space-y-6">
        <div className="flex justify-center"><div className="rounded-2xl bg-emerald-600 p-3"><ZipaLogo size={56} /></div></div>
        <div>
          <h1 className="text-2xl font-extrabold">Descarga {t.nombre}</h1>
          <p className="text-slate-500 mt-1">Elige la tienda de tu teléfono.</p>
        </div>
        <div className="space-y-3">
          <a href={enlaceDeTienda(app, 'ios', origen)}
            className="block w-full rounded-xl bg-slate-900 text-white font-semibold py-3.5">
            App Store (iPhone)
          </a>
          <a href={enlaceDeTienda(app, 'android', origen)}
            className="block w-full rounded-xl bg-emerald-600 text-white font-semibold py-3.5">
            Google Play (Android)
          </a>
        </div>
      </div>
    </main>
  )
}
