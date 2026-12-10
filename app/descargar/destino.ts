// Un solo QR para iPhone y Android: el enlace de descarga decide a qué tienda
// mandar según el teléfono que lo abre.
//
// TypeScript puro (sin Next) para probarlo desde el backend, igual que
// `app/moneda.ts`.

export type AppZipa = 'pasajero' | 'conductor'

export const TIENDAS: Record<AppZipa, { appStore: string; paquete: string; nombre: string }> = {
  pasajero: {
    appStore: 'https://apps.apple.com/co/app/id6841711583',
    paquete: 'com.zipa.cliente',
    nombre: 'ZIPA',
  },
  conductor: {
    appStore: 'https://apps.apple.com/co/app/id6841714388',
    paquete: 'com.zipa.conductor',
    nombre: 'ZIPA Conductor',
  },
}

export type Plataforma = 'ios' | 'android' | 'otro'

/** iPhone, iPad (que se presenta como Mac con pantalla táctil) o Android. */
export function plataformaDe(userAgent: string | null | undefined): Plataforma {
  const ua = (userAgent ?? '').toLowerCase()
  if (ua.includes('android')) return 'android'
  if (/iphone|ipad|ipod/.test(ua)) return 'ios'
  return 'otro'
}

/**
 * De dónde vino el escaneo («taxi», «local-beto»…), para saber qué canal
 * trae gente. Solo letras, números y guiones: va dentro de una URL de tienda.
 */
export function origenLimpio(src: unknown): string {
  const s = String(src ?? '').toLowerCase().trim().replace(/[^a-z0-9-]/g, '').slice(0, 30)
  return s || 'qr'
}

export function appDe(valor: unknown): AppZipa {
  return valor === 'conductor' ? 'conductor' : 'pasajero'
}

/** El enlace de la tienda, con la campaña para medir cuántos llegan por cada QR. */
export function enlaceDeTienda(app: AppZipa, plataforma: 'ios' | 'android', origen: string): string {
  const t = TIENDAS[app]
  if (plataforma === 'ios') return `${t.appStore}?ct=${encodeURIComponent(origen)}`
  const referrer = encodeURIComponent(`utm_source=${origen}&utm_medium=qr&utm_campaign=descarga`)
  return `https://play.google.com/store/apps/details?id=${t.paquete}&referrer=${referrer}`
}
