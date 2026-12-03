// ── La voz que suena con cada notificación ───────────────────────────────────
//
// Los audios se generan UNA vez (workflow «Generar voces», tools/voces) y van
// dentro de las apps como sonido de la notificación: así suenan con la app
// cerrada y cada aviso cuesta cero. El servidor solo dice CUÁL suena.
//
// Si la app instalada todavía no trae esa voz, no se rompe nada: Android usa
// el canal por defecto y iOS el sonido normal, porque los dos ignoran un
// sonido que no tienen.

export const VOCES_AVISO = [
  'conductor_en_camino',
  'conductor_llego',
  'repartidor_llego',
  'pedido_en_camino',
  'mandado_en_camino',
  'mensaje_nuevo',
  'viaje_cancelado',
] as const;

export type VozAviso = (typeof VOCES_AVISO)[number];

/** Canal de Android de la voz: en Android 8+ el sonido es del CANAL. */
export function canalDeVoz(voz: VozAviso): string {
  return `zipa_voz_${voz}`;
}

/** Archivo de sonido en el paquete de iOS. */
export function sonidoIosDeVoz(voz: VozAviso): string {
  return `zipa_voz_${voz}.wav`;
}

// ── El canal por defecto de cada app, y cuándo se usa la voz ─────────────────
//
// Reportado: «las notificaciones solo suenan dentro de la app». Con la app
// abierta el aviso lo pinta la propia app, en su canal con sonido; con la app
// cerrada lo pinta el SISTEMA, en el canal que diga el mensaje. Y el mensaje
// no decía ninguno (o uno de voz que la app no tiene: ningún build trae los
// audios todavía), así que Android caía al canal de reserva de Firebase,
// que según el teléfono no suena ni se ve.
//
// Estos son los canales con sonido que cada app ya crea (los mismos de
// `_onForegroundMessage`). Mandarlos en el mensaje arregla también las apps
// YA instaladas: el canal existe desde el primer aviso que vieron abiertas.

export type AppDestino = 'conductor' | 'cliente';

export const CANAL_POR_DEFECTO: Record<AppDestino, string> = {
  conductor: 'nexum_trips',
  cliente: 'nexum_client',
};

/**
 * Si los avisos van con voz. Apagado hasta que las apps instaladas traigan
 * los audios (workflow «Generar voces» + un build nuevo): un canal de voz que
 * la app no tiene deja el aviso sin su canal, y eso es lo que lo dejaba mudo.
 */
export function vocesActivas(): boolean {
  return process.env['VOCES_AVISO_ACTIVAS'] === 'true';
}
