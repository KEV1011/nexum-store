// Aviso a todos los usuarios desde el panel (por ejemplo «actualiza la app»).
//
// Es la única puerta para escribirle a TODA la base de una vez, así que las
// reglas están aquí, sueltas y probadas:
//   - Texto corto y obligatorio: el sistema corta lo que no cabe, y un aviso
//     cortado a la mitad se lee como un error.
//   - Un envío cada pocos minutos por público: un doble clic, o reintentar
//     porque «no pasó nada», no puede mandar dos avisos a toda la ciudad.

import { GRUPOS, type GrupoCliente } from './grupos-clientes';

export type PublicoAviso = 'pasajeros' | 'conductores' | 'todos' | GrupoCliente;

export const TITULO_MAX = 60;
export const CUERPO_MAX = 180;
export const PAUSA_ENTRE_ENVIOS_MS = 10 * 60_000;

/** Plantilla para pedir que actualicen. */
export const PLANTILLA_ACTUALIZAR = {
  titulo: 'Nueva versión de ZIPA',
  cuerpo: 'Actualiza la app en Play Store o App Store para usar lo último y que todo funcione bien.',
};

/** El texto sugerido lleva este hueco: enviado así, 900 personas leerían «[CÓDIGO]». */
export const HUECO_CODIGO = '[CÓDIGO]';

/** El código va en el título: es lo que se alcanza a leer sin abrir nada. */
export const PLANTILLAS_GRUPO: Record<GrupoCliente, { titulo: string; cuerpo: string }> = {
  nunca_pidio: {
    titulo: `Tu primer domicilio: usa ${HUECO_CODIGO}`,
    cuerpo: 'Pide lo que se te antoje y paga menos por el domicilio con ese código. Te lo llevamos a la puerta.',
  },
  sin_recibir: {
    titulo: `Vuelve a intentarlo: usa ${HUECO_CODIGO}`,
    cuerpo: 'Tu pedido anterior no se completó. Con ese código pagas menos por el domicilio del próximo.',
  },
  ya_clientes: {
    titulo: '¿Qué se te antoja hoy?',
    cuerpo: 'Gracias por pedir con ZIPA. Tus locales de siempre están a un toque.',
  },
};

export function esGrupo(p: PublicoAviso): p is GrupoCliente {
  return (GRUPOS as readonly string[]).includes(p);
}

export interface AvisoValido {
  publico: PublicoAviso;
  titulo: string;
  cuerpo: string;
}

export function publicoDe(v: unknown): PublicoAviso | null {
  return v === 'pasajeros' || v === 'conductores' || v === 'todos' || (GRUPOS as readonly unknown[]).includes(v)
    ? v as PublicoAviso : null;
}

/** Devuelve el aviso listo o el motivo, en palabras, de por qué no se envía. */
export function validarAviso(body: unknown): AvisoValido | string {
  const b = (body ?? {}) as Record<string, unknown>;
  const publico = publicoDe(b['publico']);
  if (!publico) return 'Elige a quién va: pasajeros, conductores, todos o un grupo.';
  const titulo = String(b['titulo'] ?? '').replace(/\s+/g, ' ').trim();
  const cuerpo = String(b['cuerpo'] ?? '').replace(/\s+/g, ' ').trim();
  if (!titulo) return 'Escribe el título del aviso.';
  if (!cuerpo) return 'Escribe el mensaje del aviso.';
  if (titulo.length > TITULO_MAX) return `El título es muy largo (máximo ${TITULO_MAX} letras).`;
  if (cuerpo.length > CUERPO_MAX) return `El mensaje es muy largo (máximo ${CUERPO_MAX} letras).`;
  if (`${titulo} ${cuerpo}`.toUpperCase().includes(HUECO_CODIGO)) {
    return `Cambia ${HUECO_CODIGO} por el cupón que creaste antes de enviarlo.`;
  }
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

/** ¿Alguna persona podría estar en los dos públicos? Los grupos no se cruzan. */
function seCruzan(a: PublicoAviso, b: PublicoAviso): boolean {
  if (a === b || a === 'todos' || b === 'todos') return true;
  if (a === 'conductores' || b === 'conductores') return false;
  return a === 'pasajeros' || b === 'pasajeros';
}

/** Minutos que faltan para poder escribirle otra vez a esa gente, o 0. */
export function minutosParaReenviar(
  publico: PublicoAviso,
  ultimos: Partial<Record<PublicoAviso, number>>,
  ahora: number,
): number {
  let espera = 0;
  for (const [p, t] of Object.entries(ultimos) as Array<[PublicoAviso, number]>) {
    if (seCruzan(publico, p)) espera = Math.max(espera, t + PAUSA_ENTRE_ENVIOS_MS - ahora);
  }
  return espera > 0 ? Math.ceil(espera / 60_000) : 0;
}
