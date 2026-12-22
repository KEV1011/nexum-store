// Reglas puras del buscador de lugares: qué dirección se propone para un punto,
// qué lugares conocidos hay cerca y cuándo una dirección escrita quedó resuelta
// de verdad. Sueltas y probadas porque aquí el fallo no da error: manda al
// conductor a otra calle.

export interface Punto { lat: number; lng: number }

export interface LugarCercano extends Punto {
  placeId: string;
  nombre: string;
  /** Tipo principal de Google («hospital», «restaurant»…), para el icono. */
  tipo: string | null;
}

export function metrosEntre(a: Punto, b: Punto): number {
  const rad = Math.PI / 180;
  const x = (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return 6_371_000 * Math.sqrt(x * x + y * y);
}

type Resultado = Record<string, unknown>;

function ubicacion(r: Resultado): Punto | null {
  const l = (r['geometry'] as { location?: Punto } | undefined)?.location;
  return l && Number.isFinite(l.lat) && Number.isFinite(l.lng) ? { lat: l.lat, lng: l.lng } : null;
}

const PUERTA = ['street_address', 'premise', 'subpremise'];
const esDe = (r: Resultado, tipos: string[]): boolean =>
  ((r['types'] as string[] | undefined) ?? []).some((t) => tipos.includes(t));

/** Más lejos que esto, el número de una casa es el de OTRA casa. */
const PUERTA_MAX_M = 45;

/**
 * La dirección que se propone para un punto del mapa.
 *
 * Google devuelve la puerta conocida más cercana aunque quede a una cuadra: en
 * Pamplona hay pocas numeradas, y media zona centro salía como «Pje. la Curia
 * #6». Con la puerta lejos es más honesto decir solo la calle: la persona pone
 * su número y no manda al conductor a la casa de otro.
 */
export function mejorDireccion(resultados: Resultado[], punto: Punto): string | null {
  const conDistancia = resultados
    .filter((r) => esDe(r, PUERTA))
    .map((r) => ({ r, d: ubicacion(r) ? metrosEntre(ubicacion(r)!, punto) : Infinity }))
    .sort((a, b) => a.d - b.d);
  const puerta = conDistancia[0];
  const elegido = puerta && puerta.d <= PUERTA_MAX_M
    ? puerta.r
    : resultados.find((r) => esDe(r, ['route']))
      ?? resultados.find((r) => esDe(r, ['intersection']))
      ?? resultados[0];
  return (elegido?.['formatted_address'] as string | undefined) ?? null;
}

/**
 * El punto de una dirección ESCRITA, solo si Google resolvió esa dirección.
 *
 * Cuando no la encuentra devuelve la calle entera o el centro del municipio sin
 * avisar; ofrecer eso como la dirección pondría el pin en el parque.
 */
export function puntoExacto(r: Resultado, cercaDe: Punto): Punto | null {
  const p = ubicacion(r);
  if (!p || !esDe(r, [...PUERTA, 'intersection'])) return null;
  return metrosEntre(p, cercaDe) <= 40_000 ? p : null;
}

// Una dirección resuelta por nosotros viaja por la app como una sugerencia más,
// y su id lleva el punto. Así las apps instaladas la entienden sin actualizar.
const PREFIJO = 'zipa_';

export function idDePunto(p: Punto): string {
  return `${PREFIJO}${p.lat.toFixed(6)}_${p.lng.toFixed(6)}`;
}

export function puntoDeId(id: string): Punto | null {
  const m = /^zipa_(-?\d+\.\d+)_(-?\d+\.\d+)$/.exec(id);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/** La celda de ~110 m que contiene el punto: la unidad en que se pregunta y se guarda. */
export function celdaDe(lat: number, lng: number): Punto & { clave: string } {
  const la = Number(lat.toFixed(3));
  const ln = Number(lng.toFixed(3));
  return { lat: la, lng: ln, clave: `${la.toFixed(3)},${ln.toFixed(3)}` };
}

export function lugaresDeGoogle(json: Record<string, unknown>): LugarCercano[] {
  const crudos = (json['places'] ?? []) as Array<Record<string, unknown>>;
  const lugares: LugarCercano[] = [];
  for (const c of crudos) {
    const nombre = (c['displayName'] as { text?: string } | undefined)?.text?.trim();
    const l = c['location'] as { latitude?: number; longitude?: number } | undefined;
    if (!nombre || typeof l?.latitude !== 'number' || typeof l.longitude !== 'number') continue;
    if (lugares.some((x) => x.nombre === nombre)) continue;
    lugares.push({
      placeId: String(c['id'] ?? ''),
      nombre,
      lat: l.latitude,
      lng: l.longitude,
      tipo: (c['primaryType'] as string | undefined) ?? null,
    });
  }
  return lugares;
}

export function masCercanos(
  lugares: LugarCercano[],
  punto: Punto,
  maximo = 6,
): Array<LugarCercano & { metros: number }> {
  return lugares
    .map((l) => ({ ...l, metros: Math.round(metrosEntre(l, punto)) }))
    .sort((a, b) => a.metros - b.metros)
    .slice(0, maximo);
}
