import { NextResponse, type NextRequest } from 'next/server'
import { appDe, enlaceDeTienda, origenLimpio, plataformaDe } from './destino'

// Se decide en cada escaneo: depende del teléfono que lo abre.
export const dynamic = 'force-dynamic'

/**
 * /descargar?src=taxi[&app=conductor]
 *
 * Un QR para todos: en iPhone responde 307 a App Store y en Android a Google
 * Play, sin pasar por ninguna página (una página con redirección dentro
 * tarda un segundo más y a veces se queda en blanco en el lector de QR). En
 * un computador manda a /descargar/elige, que enseña las dos tiendas.
 */
export function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams
  const app = appDe(q.get('app') ?? undefined)
  const origen = origenLimpio(q.get('src') ?? undefined)
  const plataforma = plataformaDe(req.headers.get('user-agent'))
  const destino =
    plataforma === 'otro'
      ? new URL(`/descargar/elige?${q.toString()}`, req.nextUrl.origin)
      : enlaceDeTienda(app, plataforma, origen)
  const res = NextResponse.redirect(destino, 307)
  // Lo decide el teléfono: ninguna caché puede guardar la respuesta de otro.
  res.headers.set('Cache-Control', 'no-store')
  res.headers.set('Vary', 'User-Agent')
  return res
}
