// ── Las tarifas de CADA ciudad ───────────────────────────────────────────────
//
// EL PROBLEMA. Las tarifas del taxi y del domicilio viven en variables de
// entorno, o sea que hay UNA para toda la plataforma: abrir Ocaña habría
// cobrado allá el decreto de Pamplona, sus lomas y el descuento de los
// estudiantes de su universidad.
//
// LA SALIDA. Una ciudad ABIERTA trae sus propios valores, con los MISMOS
// nombres que las variables. Todo el cálculo de precios lee con
// `valorTarifa()`, y quien cotiza dice de qué ciudad es con `conCiudad()`.
//
//   · Sin ciudad abierta de por medio (lo de siempre): las variables de Render.
//   · En una ciudad abierta: SOLO lo suyo. Lo que no se haya cargado NO cae a
//     las variables —son las de la ciudad base—, sino al valor general de cada
//     fórmula. Heredar en silencio el decreto de otra ciudad es justo el error
//     que esto viene a quitar.
//
// `conCiudad` es SÍNCRONA a propósito: los precios se calculan con funciones
// puras. Con un `await` dentro, dos peticiones a la vez se cruzarían las
// tarifas; por eso revienta si se le pasa algo asíncrono.

export type TarifasCiudad = Record<string, string>;

/** Las claves que dependen de la ciudad. Las demás son de toda la plataforma. */
export const CLAVES_DE_CIUDAD = [
  'TAXI_BANDERAZO_COP', 'TAXI_POR_KM_COP', 'TAXI_POR_MIN_COP',
  'TAXI_CARRERA_MINIMA_COP', 'TAXI_CARRERA_MAXIMA_COP', 'TAXI_TARIFAS_SECTOR_COP',
  'TAXI_KM_CARRERA_MAXIMA', 'TAXI_RECARGO_NOCTURNO_COP', 'TAXI_RECARGO_NOCTURNO_DESDE',
  'TAXI_RECARGO_DOMINICAL_COP', 'TAXI_SECTORES',
  'DOMICILIO_TRAMOS', 'DOMICILIO_MAXIMO_COP', 'DOMICILIO_SECTORES',
  'DOMICILIO_RECARGO_NOCHE_COP', 'DOMICILIO_RECARGO_DOMINGO_COP', 'DOMICILIO_RECARGO_LLUVIA_COP',
  'DOMICILIO_ESTUDIANTE_COP', 'DOMICILIO_ESTUDIANTE_HASTA_KM',
] as const;

const DE_CIUDAD: ReadonlySet<string> = new Set(CLAVES_DE_CIUDAD);

/** El descuento de estudiante es de una universidad concreta: fuera de la base nace apagado. */
const PROPIOS_POR_DEFECTO: TarifasCiudad = { DOMICILIO_ESTUDIANTE_COP: '0' };

/** Ciudades abiertas → sus tarifas. Lo llena el servicio de municipios. */
let abiertas: ReadonlyMap<string, TarifasCiudad> = new Map();
let vigente: TarifasCiudad | null = null;

export function registrarTarifasDeCiudades(m: ReadonlyMap<string, TarifasCiudad>): void {
  abiertas = m;
}

/** El valor de una tarifa en la ciudad que se está cotizando. */
export function valorTarifa(nombre: string): string | undefined {
  if (!vigente || !DE_CIUDAD.has(nombre)) return process.env[nombre];
  return vigente[nombre] ?? PROPIOS_POR_DEFECTO[nombre];
}

/** Lo mismo, con la forma de `process.env` para quien recibe el entorno entero. */
export function tarifasVigentes(): Record<string, string | undefined> {
  if (!vigente) return process.env;
  const r: Record<string, string | undefined> = {};
  for (const k of CLAVES_DE_CIUDAD) r[k] = valorTarifa(k);
  return r;
}

/** Calcula con las tarifas de esa ciudad. Una ciudad sin abrir calcula como siempre. */
export function conCiudad<T>(slug: string | null | undefined, calcular: () => T): T {
  const anterior = vigente;
  vigente = (slug ? abiertas.get(slug) : undefined) ?? null;
  try {
    const r = calcular();
    if (r instanceof Promise) throw new Error('conCiudad solo admite cálculos síncronos');
    return r;
  } finally {
    vigente = anterior;
  }
}

// ── Lo que escribe el administrador ──────────────────────────────────────────

const NUMERICAS: ReadonlySet<string> = new Set(
  CLAVES_DE_CIUDAD.filter((k) => /_COP$/.test(k) && k !== 'TAXI_TARIFAS_SECTOR_COP'),
);
/** Horas y kilómetros: números, pero no pesos. */
const PEQUENAS: Record<string, [number, number]> = {
  TAXI_KM_CARRERA_MAXIMA: [0.5, 60],
  TAXI_RECARGO_NOCTURNO_DESDE: [0, 23],
  DOMICILIO_ESTUDIANTE_HASTA_KM: [0.5, 20],
};
const TOPE_COP = 100_000;

/** «6.000», «$6000» → 6000. El punto es separador de miles. Null si no es un precio. */
function pesos(v: string): number | null {
  const limpio = v.replace(/[$\s.]/g, '');
  if (!/^\d+$/.test(limpio)) return null;
  const n = Number(limpio);
  return n <= TOPE_COP ? n : null;
}

/**
 * Deja las tarifas listas para guardar, o lanza diciendo QUÉ está mal.
 *
 * Se rechaza en vez de ignorar: una tarifa mal escrita que se descarta sola
 * deja la ciudad cobrando la fórmula general sin que nadie lo note.
 */
export function sanearTarifas(crudo: unknown): TarifasCiudad {
  if (!crudo || typeof crudo !== 'object' || Array.isArray(crudo)) return {};
  const r: TarifasCiudad = {};
  for (const [clave, valor] of Object.entries(crudo as Record<string, unknown>)) {
    if (!DE_CIUDAD.has(clave)) throw new Error(`Tarifa desconocida: ${clave}`);
    const v = String(valor ?? '').trim();
    if (!v) continue;
    if (NUMERICAS.has(clave)) {
      const n = pesos(v);
      if (n == null) throw new Error(`${NOMBRES[clave] ?? clave}: «${v}» no es un valor en pesos.`);
      r[clave] = String(n);
    } else if (PEQUENAS[clave]) {
      const n = Number(v.replace(',', '.'));
      const [min, max] = PEQUENAS[clave]!;
      if (!Number.isFinite(n) || n < min || n > max) {
        throw new Error(`${NOMBRES[clave] ?? clave}: escribe un número entre ${min} y ${max}.`);
      }
      r[clave] = String(n);
    } else if (clave === 'TAXI_TARIFAS_SECTOR_COP') {
      const valores = v.split(',').map((x) => pesos(x));
      if (valores.some((x) => x == null || x === 0)) {
        throw new Error('Precios de la tabla del taxi: sepáralos con coma, por ejemplo 6000,7000,8000.');
      }
      r[clave] = valores.join(',');
    } else {
      r[clave] = v; // tramos y sectores: los comprueba quien los sabe leer
    }
  }
  const min = Number(r['TAXI_CARRERA_MINIMA_COP'] ?? NaN);
  const max = Number(r['TAXI_CARRERA_MAXIMA_COP'] ?? NaN);
  if (min > max) throw new Error('La carrera mínima del taxi no puede ser mayor que la máxima.');
  return r;
}

const NOMBRES: Record<string, string> = {
  TAXI_CARRERA_MINIMA_COP: 'Carrera mínima del taxi',
  TAXI_CARRERA_MAXIMA_COP: 'Carrera máxima del taxi',
  TAXI_KM_CARRERA_MAXIMA: 'Kilómetros de la carrera más larga',
  TAXI_RECARGO_NOCTURNO_COP: 'Recargo nocturno del taxi',
  TAXI_RECARGO_NOCTURNO_DESDE: 'Hora del recargo nocturno',
  TAXI_RECARGO_DOMINICAL_COP: 'Recargo dominical del taxi',
  DOMICILIO_MAXIMO_COP: 'Domicilio máximo',
  DOMICILIO_RECARGO_NOCHE_COP: 'Recargo nocturno del domicilio',
  DOMICILIO_RECARGO_DOMINGO_COP: 'Recargo dominical del domicilio',
  DOMICILIO_RECARGO_LLUVIA_COP: 'Recargo por lluvia',
};
