// ── La venta de licor ────────────────────────────────────────────────────────
//
// QUÉ RESUELVE. La app va a tener licoreras, y además muchos restaurantes ya
// venden cerveza o cócteles en su carta. En Colombia está prohibido venderle
// alcohol a menores (Ley 124 de 1994) y las alcaldías decretan ley seca y
// horarios. Tres piezas:
//
//   1. Saber QUÉ producto es licor (`esAlcohol`).
//   2. Saber si AHORA se puede vender en esa ciudad (`motivoSinAlcohol`).
//   3. Que alguien mire la cédula. La casilla de la app es una declaración; el
//      control de verdad lo hace el repartidor en la puerta.
//
// UNA SOLA REGLA para la vitrina y la caja, como en `campanas.ts`: si cada una
// lo decidiera por su lado, la carta enseñaría una cerveza que al pagar no
// existe — o vendería en plena ley seca algo que la pantalla ya escondió.

/** Quita tildes y signos para comparar palabras enteras. */
function plano(t: string): string {
  return ` ${t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim()} `;
}

/** Palabras que por sí solas dicen que es una bebida con alcohol. */
const LICORES = [
  'cerveza', 'cervezas', 'aguardiente', 'aguardientes', 'guaro', 'ron', 'rones',
  'whisky', 'whiskey', 'vodka', 'tequila', 'ginebra', 'gin', 'brandy', 'conac',
  'champana', 'champagne', 'vino', 'vinos', 'sangria', 'mezcal', 'michelada',
  'micheladas', 'mojito', 'mojitos', 'pina colada', 'cuba libre', 'coctel',
  'cocteles', 'shot', 'shots', 'licor', 'licores', 'chirrinchi', 'aperol',
  'jagermeister', 'baileys', 'club colombia', 'heineken', 'budweiser', 'smirnoff',
];

/**
 * Nombres que también son otra cosa —la pizza Margarita, unas papas—: solo
 * cuentan si la SECCIÓN es de bebidas.
 */
const AMBIGUOS = ['margarita', 'corona', 'aguila', 'poker', 'costena', 'paloma'];
const SECCION_DE_BAR = [
  'bebidas', 'cervezas', 'cerveza', 'cocteles', 'coctel', 'licores', 'licor', 'tragos',
  'bar', 'shots', 'micheladas', 'vinos', 'con alcohol', 'cocteleria',
];

/**
 * Donde esas palabras NO son una bebida: el plato lleva licor en la salsa, la
 * cerveza no tiene alcohol, o «Margarita» y «Corona» son una pizza y una papa.
 */
const NO_ES_LICOR = [
  'sin alcohol', 'cero alcohol', '0 alcohol', 'cerveza de raiz', 'vinagre',
  'al vino', 'en vino', 'salsa', 'salsas', 'reduccion', 'al ron', 'al whisky', 'al tequila',
  'helado', 'torta', 'postre', 'pasas', 'pizza', 'pizzas', 'papas', 'hamburguesa',
  'hamburguesas', 'pollo', 'lomo', 'carne', 'costillas', 'camarones', 'pasta',
  'bombon', 'bombones', 'vaso', 'vasos', 'copas', 'destapador', 'rebozado', 'rebozados',
  'soda', 'gaseosa', 'bretana',
];

/**
 * Un «cóctel» de camarón es una entrada, no un trago. Medido en las cartas
 * reales: seis platos de mar salían con el +18 y se habrían escondido en ley
 * seca. Lo delata el nombre o, si solo dice «Cóctel del Caribe», la descripción.
 */
const DE_MAR = [
  'ceviche', 'ceviches', 'camaron', 'camarones', 'langostino', 'langostinos', 'pulpo',
  'calamar', 'frutos del mar', 'frutos de mar', 'mariscos', 'marisco', 'pescado', 'pez',
];
const LICOR_CLARO = LICORES.filter((l) => !l.startsWith('coctel'));

/** Lo que una licorera vende al lado de las botellas. */
const ACOMPANA = [
  'hielo', 'gaseosa', 'agua', 'jugo', 'papas', 'mani', 'chicle', 'chicles', 'dulces',
  'galletas', 'pasabocas', 'snack', 'snacks', 'vasos', 'copas', 'energizante',
  'coca cola', 'soda', 'ginger', 'limon', 'limones', 'encendedor', 'red bull',
  'gatorade', 'speed', 'vive 100', 'chocolate', 'chocolatina', 'tonica',
];

const contiene = (t: string, lista: readonly string[]) => lista.some((p) => t.includes(` ${p} `));

export interface ProductoParaAlcohol {
  /** Lo que marcó el dueño. `null` = no lo ha dicho; se deduce. */
  isAlcohol?: boolean | null | undefined;
  name: string;
  category?: string | null | undefined;
  description?: string | null | undefined;
}

/**
 * ¿Este producto es licor?
 *
 * Manda lo que diga el dueño. Sin su respuesta, se deduce del nombre y la
 * sección; y en una LICORERA la duda cae hacia «sí», porque ahí casi todo lo
 * es y no pedir la cédula es el error caro.
 */
export function esAlcohol(p: ProductoParaAlcohol, categoriaNegocio?: string | null): boolean {
  if (typeof p.isAlcohol === 'boolean') return p.isAlcohol;
  const nombre = plano(p.name);
  const seccion = plano(p.category ?? '');
  if (contiene(nombre, ['sin alcohol', 'cero alcohol', '0 alcohol'])) return false;
  if ((categoriaNegocio ?? '').toLowerCase() === 'liquor') {
    if (contiene(nombre, LICORES) && !contiene(nombre, ['vaso', 'vasos', 'copas', 'destapador'])) return true;
    return !contiene(nombre, ACOMPANA) && !contiene(seccion, ACOMPANA);
  }
  if (contiene(nombre, NO_ES_LICOR)) return false;
  // Una michelada de camarón sí lleva cerveza: ahí manda el nombre.
  if (!contiene(nombre, LICOR_CLARO) && contiene(`${nombre}${plano(p.description ?? '')}`, DE_MAR)) return false;
  if (contiene(nombre, LICORES)) {
    // «Margarita» en la sección PIZZAS es una pizza.
    return !contiene(seccion, NO_ES_LICOR);
  }
  if (contiene(nombre, AMBIGUOS)) return contiene(seccion, SECCION_DE_BAR);
  // La sección lo dice: «Cervezas · Artesanal rubia», «Cócteles · Pantera».
  // «Ceviches y cocteles» no lo dice: ahí el cóctel es el plato.
  return contiene(seccion, LICORES) && !contiene(seccion, DE_MAR) && !contiene(nombre, ACOMPANA);
}

/**
 * ¿Un mandado escrito a mano pide licor?
 *
 * Más estricto que el catálogo: en una frase, «vino» casi siempre es el verbo
 * («el que vino ayer») y «ron», «corona» o «águila» son otras cosas.
 */
const EN_UNA_FRASE = [
  'cerveza', 'cervezas', 'aguardiente', 'guaro', 'whisky', 'whiskey', 'vodka', 'tequila',
  'ginebra', 'botella de vino', 'botella de ron', 'botella de licor', 'licor', 'club colombia',
  'six pack', 'media de ron', 'media de guaro', 'champana',
];
export function mandadoPideAlcohol(descripcion: string): boolean {
  const t = plano(descripcion);
  return !contiene(t, ['sin alcohol', 'cero alcohol', 'cerveza de raiz']) && contiene(t, EN_UNA_FRASE);
}

// ─── Cuándo se puede vender ─────────────────────────────────────────────────

/** Lo que el admin fijó para una ciudad. Todo vacío = sin restricción. */
export interface ReglaAlcohol {
  /** Ley seca: no se vende licor hasta esta hora. Se levanta sola. */
  pausadoHasta: Date | null;
  motivo: string | null;
  /** Horario permitido para DOMICILIOS, «HH:MM». Puede cruzar la medianoche. */
  desde: string | null;
  hasta: string | null;
}

export const SIN_REGLA: ReglaAlcohol = { pausadoHasta: null, motivo: null, desde: null, hasta: null };

const HORA = /^([01]\d|2[0-3]):([0-5]\d)$/;
const COLOMBIA_MS = 5 * 3_600_000;

const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));

function horaColombia(d: Date): number {
  const c = new Date(d.getTime() - COLOMBIA_MS);
  return c.getUTCHours() * 60 + c.getUTCMinutes();
}

function fechaLegible(d: Date): string {
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota', weekday: 'long', day: 'numeric', month: 'long',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(d);
}

/**
 * Por qué NO se puede vender licor ahora, o `null` si se puede.
 *
 * En la mesa solo aplica la ley seca: a qué hora deja de servir un bar es
 * asunto de su licencia, no de nuestro horario de domicilios.
 */
export function motivoSinAlcohol(
  regla: ReglaAlcohol,
  ahora: Date = new Date(),
  canal: 'domicilio' | 'mesa' = 'domicilio',
): string | null {
  if (regla.pausadoHasta && regla.pausadoHasta.getTime() > ahora.getTime()) {
    return `Venta de licor suspendida${regla.motivo ? ` (${regla.motivo})` : ''} hasta el ${fechaLegible(regla.pausadoHasta)}`;
  }
  if (canal === 'mesa' || !regla.desde || !regla.hasta) return null;
  const a = minutos(regla.desde);
  const b = minutos(regla.hasta);
  const t = horaColombia(ahora);
  const abierto = a === b || (a < b ? t >= a && t < b : t >= a || t < b);
  return abierto ? null : `El licor se entrega de ${regla.desde} a ${regla.hasta}`;
}

// ─── Lo que escribe el admin ────────────────────────────────────────────────

export class AlcoholError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

/** Código con el que la app sabe que falta la casilla de «soy mayor de 18». */
export const CODIGO_MAYORIA_EDAD = 'confirmar_mayoria_edad';
export const PEDIR_CEDULA = 'Lleva licor: pide la cédula y entrégalo solo a un mayor de 18 años.';

/** Más de esto es un año mal escrito, no una ley seca. */
export const MAX_DIAS_LEY_SECA = 15;

/**
 * Valida lo que llega del panel. `pausadoHasta` es «AAAA-MM-DDTHH:MM» en hora
 * de Colombia, que es como lo escribe un `datetime-local`: leerlo como UTC
 * levantaría la ley seca cinco horas antes.
 */
export function saneaReglaAlcohol(
  e: { pausadoHasta?: unknown; motivo?: unknown; desde?: unknown; hasta?: unknown },
  ahora: Date = new Date(),
): ReglaAlcohol {
  const txt = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const hasta = txt(e.pausadoHasta);
  let pausadoHasta: Date | null = null;
  if (hasta) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(hasta)) throw new AlcoholError('No se entiende la fecha en que termina la ley seca.');
    pausadoHasta = new Date(`${hasta}:00.000-05:00`);
    if (Number.isNaN(pausadoHasta.getTime())) throw new AlcoholError('No se entiende la fecha en que termina la ley seca.');
    if (pausadoHasta <= ahora) throw new AlcoholError('Esa hora ya pasó: escribe cuándo termina la ley seca.');
    if (pausadoHasta.getTime() - ahora.getTime() > MAX_DIAS_LEY_SECA * 86_400_000) {
      throw new AlcoholError(`Una ley seca no dura más de ${MAX_DIAS_LEY_SECA} días: revisa la fecha.`);
    }
  }
  const d = txt(e.desde);
  const h = txt(e.hasta);
  if (!!d !== !!h) throw new AlcoholError('Escribe las dos horas del horario, o deja las dos vacías.');
  if (d && (!HORA.test(d) || !HORA.test(h))) throw new AlcoholError('Las horas van como 10:00 y 23:00.');
  return {
    pausadoHasta,
    motivo: pausadoHasta ? txt(e.motivo).slice(0, 60) || null : null,
    desde: d || null,
    hasta: h || null,
  };
}

/**
 * ¿Se RECHAZA un pedido con licor si no llega la casilla de mayor de edad?
 *
 * Apagado por defecto (patrón de `KYC_ENFORCE`): las apps ya instaladas no
 * mandan la casilla y se quedarían sin poder pedir una cerveza con el
 * almuerzo. La cédula en la puerta se pide siempre. Encender cuando la mayoría
 * tenga la versión nueva.
 */
export function exigeMayoriaDeEdad(): boolean {
  return process.env['ALCOHOL_EXIGIR_MAYORIA'] === 'true';
}

/** Corta el pedido con licor de quien no declaró ser mayor (si se exige). */
export function exigirMayoriaDeEdad(llevaAlcohol: boolean, declarado: boolean | undefined): void {
  if (llevaAlcohol && declarado !== true && exigeMayoriaDeEdad()) {
    throw new AlcoholError(
      'Tu pedido lleva licor: confirma que eres mayor de 18 años. Actualiza la app si no ves la casilla.',
      CODIGO_MAYORIA_EDAD,
    );
  }
}
