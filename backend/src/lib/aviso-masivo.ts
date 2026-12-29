// Aviso a todos los usuarios desde el panel (por ejemplo «actualiza la app»).
//
// Es la única puerta para escribirle a TODA la base de una vez, así que las
// reglas están aquí, sueltas y probadas:
//   - Texto corto y obligatorio: el sistema corta lo que no cabe, y un aviso
//     cortado a la mitad se lee como un error.
//   - Un envío cada pocos minutos por público: un doble clic, o reintentar
//     porque «no pasó nada», no puede mandar dos avisos a toda la ciudad.

export type PublicoAviso = 'pasajeros' | 'conductores' | 'todos';

export const TITULO_MAX = 60;
export const CUERPO_MAX = 180;
export const PAUSA_ENTRE_ENVIOS_MS = 10 * 60_000;

/** Plantilla para pedir que actualicen. */
export const PLANTILLA_ACTUALIZAR = {
  titulo: 'Nueva versión de ZIPA',
  cuerpo: 'Actualiza la app en Play Store o App Store para usar lo último y que todo funcione bien.',
};

export interface AvisoValido {
  publico: PublicoAviso;
  titulo: string;
  cuerpo: string;
}

export function publicoDe(v: unknown): PublicoAviso | null {
  return v === 'pasajeros' || v === 'conductores' || v === 'todos' ? v : null;
}

/** Devuelve el aviso listo o el motivo, en palabras, de por qué no se envía. */
export function validarAviso(body: unknown): AvisoValido | string {
  const b = (body ?? {}) as Record<string, unknown>;
  const publico = publicoDe(b['publico']);
  if (!publico) return 'Elige a quién va: pasajeros, conductores o todos.';
  const titulo = String(b['titulo'] ?? '').replace(/\s+/g, ' ').trim();
  const cuerpo = String(b['cuerpo'] ?? '').replace(/\s+/g, ' ').trim();
  if (!titulo) return 'Escribe el título del aviso.';
  if (!cuerpo) return 'Escribe el mensaje del aviso.';
  if (titulo.length > TITULO_MAX) return `El título es muy largo (máximo ${TITULO_MAX} letras).`;
  if (cuerpo.length > CUERPO_MAX) return `El mensaje es muy largo (máximo ${CUERPO_MAX} letras).`;
  return { publico, titulo, cuerpo };
}

/** Cuántos días se queda en la app si no se dice nada. */
export const DIAS_EN_APP_POR_DEFECTO = 7;
const DIAS_EN_APP_MAX = 30;

/** Los días que el aviso se queda en la app; lo ilegible cae al valor por defecto. */
export function diasEnApp(v: unknown): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= DIAS_EN_APP_MAX ? n : DIAS_EN_APP_POR_DEFECTO;
}

/**
 * Minutos que faltan para poder enviar de nuevo a ese público, o 0 si ya se
 * puede. «Todos» choca con los dos públicos y viceversa.
 */
export function minutosParaReenviar(
  publico: PublicoAviso,
  ultimos: Partial<Record<'pasajeros' | 'conductores', number>>,
  ahora: number,
): number {
  const afectados: Array<'pasajeros' | 'conductores'> =
    publico === 'todos' ? ['pasajeros', 'conductores'] : [publico];
  let espera = 0;
  for (const p of afectados) {
    const t = ultimos[p];
    if (t !== undefined) espera = Math.max(espera, t + PAUSA_ENTRE_ENVIOS_MS - ahora);
  }
  return espera > 0 ? Math.ceil(espera / 60_000) : 0;
}
