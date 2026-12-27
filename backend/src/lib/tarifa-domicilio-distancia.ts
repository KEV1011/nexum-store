// El domicilio según la DISTANCIA, el sector, la hora y el clima.
//
// Decisión del dueño (dic 2026), «opción C»: cobrar $4.000 fijos dejaba a un
// pedido a 5 km pagando lo mismo que uno a dos cuadras, y en Pamplona la
// periferia se cobra $8.000–9.000 y Cristo Rey $11.000–12.000. Los tramos
// pagan el mantenimiento y la gasolina del repartidor; el centro —donde viven
// la mayoría de los estudiantes— se queda en el precio más bajo.
//
// Ajuste (dic 2026): el centro —hasta 2,5 km— cuesta $5.000 para todos y
// $4.000 para los estudiantes de la UP que lo marquen al pedir y muestren el
// carnet al recibir (lo que se anuncia en redes).
//
// Todo es configurable por variable de entorno, sin desplegar código:
//   DOMICILIO_TRAMOS            «3:5000,4:6000,*:8000»
//   DOMICILIO_ESTUDIANTE_COP             (4000; 0 lo apaga)
//   DOMICILIO_ESTUDIANTE_HASTA_KM        (2.5)
//   DOMICILIO_SECTORES          JSON [{"nombre","lat","lng","radioM","minimo"}]
//   DOMICILIO_RECARGO_NOCHE_COP          (1000; de 21:00 a 05:59, hora Colombia)
//   DOMICILIO_RECARGO_DOMINGO_COP        (1000; domingos y festivos de Colombia)
//   DOMICILIO_RECARGO_LLUVIA_COP         (1500; solo con el modo lluvia encendido)
//   DOMICILIO_MAXIMO_COP                 (8000; «sin-tope» lo quita)
//
// Ajuste (dic 2026): las lomas a $11.000 espantaban clientes en trayectos de
// 2,5–3,5 km. El domicilio base nunca pasa de DOMICILIO_MAXIMO_COP (por
// defecto $8.000, el precio de Cristo Rey, Santa Marta y El Progreso), por
// alto que esté el mínimo de una zona o el último tramo. Los recargos de
// noche, domingo y lluvia van encima.
//
// La pantalla y la caja llaman a la MISMA función: lo que se muestra es lo que
// se cobra.

import { tarifasVigentes, valorTarifa } from './tarifas-ciudad';
import { enHoraColombia, esDomingoOFestivo } from './tarifa-decreto';

export interface Tramo {
  /** Límite superior en km; null = «más de» (el último tramo). */
  hastaKm: number | null;
  precio: number;
}

export interface Sector {
  nombre: string;
  lat: number;
  lng: number;
  radioM: number;
  /** Lo mínimo que cuesta un domicilio que termina en este sector. */
  minimo: number;
}

export interface Recargo {
  motivo: 'noche' | 'domingo' | 'lluvia';
  etiqueta: string;
  valor: number;
}

export interface PrecioDomicilio {
  total: number;
  /** Lo del tramo (o el mínimo del sector, si es mayor), sin recargos. */
  base: number;
  distanciaKm: number;
  sector: string | null;
  recargos: Recargo[];
  /** «Domicilio 4,2 km · incluye recargo nocturno», listo para enseñar. */
  detalle: string;
  /**
   * Lo que pagaría un estudiante UP con carnet, con los mismos recargos. Null
   * si no aplica: lejos del centro, en un sector con mínimo, o apagado.
   */
  totalEstudiante: number | null;
  /** Si este precio ya es el de estudiante (lo pidió y aplica). */
  tarifaEstudiante: boolean;
}

/** Tarifa de estudiante UP: precio y hasta dónde vale. Null = apagada. */
export function tarifaEstudiante(env: Record<string, string | undefined> = tarifasVigentes()): { precio: number; hastaKm: number } | null {
  const crudo = (env['DOMICILIO_ESTUDIANTE_COP'] ?? '').trim();
  const precio = crudo ? Number(crudo.replace(/[$.\s]/g, '')) : 4000;
  if (!precioSano(precio) || precio <= 0) return null;
  const km = Number((env['DOMICILIO_ESTUDIANTE_HASTA_KM'] ?? '').trim().replace(',', '.') || '2.5');
  return { precio, hastaKm: Number.isFinite(km) && km > 0 && km <= 20 ? km : 2.5 };
}

// Ajuste (dic 2026): hasta 3 km es el precio del centro; el máximo es $8.000.
export const TRAMOS_POR_DEFECTO: Tramo[] = [
  { hastaKm: 3, precio: 5000 },
  { hastaKm: 4, precio: 6000 },
  { hastaKm: null, precio: 8000 },
];

/**
 * Lo más que cuesta el domicilio base (sin recargos). Null = sin tope.
 * Exportada para probarla.
 */
export function domicilioMaximo(env: Record<string, string | undefined> = tarifasVigentes()): number | null {
  const crudo = (env['DOMICILIO_MAXIMO_COP'] ?? '').trim().toLowerCase();
  if (crudo === 'sin-tope') return null;
  const n = crudo ? Number(crudo.replace(/[$.\s]/g, '')) : 8000;
  return Number.isFinite(n) && n > 0 && n <= 60_000 ? n : 8000;
}

function conTope(precio: number): number {
  const tope = domicilioMaximo();
  return tope == null ? precio : Math.min(precio, tope);
}

/** Por encima de esto es un cero de más, no una tarifa. */
const PRECIO_MAXIMO = 60_000;

function precioSano(n: number): boolean {
  return Number.isFinite(n) && n >= 0 && n <= PRECIO_MAXIMO;
}

/**
 * «3:5000,4:6000,*:8000». Si algo no se entiende, se usan los
 * tramos por defecto completos: media tabla daría precios que nadie decidió.
 */
export function leerTramos(valor: string | undefined): Tramo[] {
  const v = (valor ?? '').trim();
  if (!v) return TRAMOS_POR_DEFECTO;
  const tramos: Tramo[] = [];
  for (const parte of v.split(',')) {
    const [km, precio] = parte.split(':').map((x) => x.trim());
    const p = Number((precio ?? '').replace(/[$.\s]/g, ''));
    if (!precioSano(p)) return TRAMOS_POR_DEFECTO;
    if (km === '*') { tramos.push({ hastaKm: null, precio: p }); continue; }
    const k = Number((km ?? '').replace(',', '.'));
    if (!Number.isFinite(k) || k <= 0) return TRAMOS_POR_DEFECTO;
    tramos.push({ hastaKm: k, precio: p });
  }
  const conLimite = tramos.filter((t) => t.hastaKm != null).sort((a, b) => a.hastaKm! - b.hastaKm!);
  const ultimo = tramos.find((t) => t.hastaKm == null);
  if (conLimite.length === 0 || !ultimo) return TRAMOS_POR_DEFECTO;
  return [...conLimite, ultimo];
}

/** JSON de sectores; uno mal escrito se descarta solo, sin tumbar los demás. */
export function leerSectores(valor: string | undefined): Sector[] {
  const v = (valor ?? '').trim();
  if (!v) return [];
  let crudo: unknown;
  try {
    crudo = JSON.parse(v);
  } catch {
    // Pegados uno detrás de otro («[{…}] , [{…}]»), que es como sale al
    // copiar cada sector por separado: se entienden como una sola lista en
    // vez de descartarlos todos en silencio.
    try { crudo = JSON.parse(`[${v}]`); } catch { return []; }
  }
  if (!Array.isArray(crudo)) crudo = [crudo];
  const lista = (crudo as unknown[]).flat();
  const sectores: Sector[] = [];
  for (const s of lista) {
    if (!s || typeof s !== 'object') continue;
    const o = s as Record<string, unknown>;
    const lat = Number(o['lat']); const lng = Number(o['lng']);
    // `precio` es el nombre natural en los sectores del taxi (la casilla del
    // decreto); `minimo` el de los domicilios. Valen igual.
    const radioM = Number(o['radioM']); const minimo = Number(o['minimo'] ?? o['precio']);
    const nombre = typeof o['nombre'] === 'string' ? o['nombre'].trim() : '';
    if (!nombre || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (!(radioM > 0 && radioM <= 10_000) || !precioSano(minimo)) continue;
    sectores.push({ nombre, lat, lng, radioM, minimo });
  }
  return sectores;
}

function sectorMasCaro(a: Sector | null, b: Sector | null): Sector | null {
  if (!a) return b;
  if (!b) return a;
  return b.minimo > a.minimo ? b : a;
}

/** El mínimo de la zona más cara que toque cualquiera de los dos puntos (0 si ninguna). */
export function minimoDeZona(
  puntos: Array<{ lat: number; lng: number } | null | undefined>,
  sectores: Sector[] = leerSectores(valorTarifa('DOMICILIO_SECTORES')),
): number {
  let m = 0;
  for (const p of puntos) {
    if (!p) continue;
    const s = sectorDe(p, sectores);
    if (s && s.minimo > m) m = s.minimo;
  }
  return conTope(m);
}

function metros(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function precioDelTramo(km: number, tramos: Tramo[]): number {
  for (const t of tramos) {
    if (t.hastaKm != null && km <= t.hastaKm) return t.precio;
  }
  return tramos[tramos.length - 1]!.precio;
}

/** El sector de mayor mínimo que contiene el punto (si se solapan, manda el más caro). */
export function sectorDe(punto: { lat: number; lng: number }, sectores: Sector[]): Sector | null {
  let mejor: Sector | null = null;
  for (const s of sectores) {
    if (metros(punto, s) <= s.radioM && (!mejor || s.minimo > mejor.minimo)) mejor = s;
  }
  return mejor;
}

function envNum(nombre: string, porDefecto: number): number {
  const v = (valorTarifa(nombre) ?? '').trim();
  if (!v) return porDefecto;
  const n = Number(v.replace(/[$.\s]/g, ''));
  return precioSano(n) ? n : porDefecto;
}

/** De 21:00 a 05:59 en Colombia: es nuestro precio, no una tarifa regulada. */
export function esHorarioNocturno(cuando: Date): boolean {
  const { hora } = enHoraColombia(cuando);
  return hora >= 21 || hora < 6;
}

export function recargosDe(cuando: Date, lluvia: boolean): Recargo[] {
  const r: Recargo[] = [];
  const noche = envNum('DOMICILIO_RECARGO_NOCHE_COP', 1000);
  const domingo = envNum('DOMICILIO_RECARGO_DOMINGO_COP', 1000);
  const agua = envNum('DOMICILIO_RECARGO_LLUVIA_COP', 1500);
  if (noche > 0 && esHorarioNocturno(cuando)) r.push({ motivo: 'noche', etiqueta: 'recargo nocturno', valor: noche });
  if (domingo > 0 && esDomingoOFestivo(cuando)) r.push({ motivo: 'domingo', etiqueta: 'recargo dominical/festivo', valor: domingo });
  if (agua > 0 && lluvia) r.push({ motivo: 'lluvia', etiqueta: 'recargo por lluvia', valor: agua });
  return r;
}

function kmLegible(km: number): string {
  return km.toFixed(1).replace('.', ',');
}

/**
 * El precio del domicilio. `entrega` es donde termina (decide el sector);
 * `distanciaKm` la mide quien llama, por las calles.
 */
export function precioDomicilio(input: {
  distanciaKm: number;
  entrega: { lat: number; lng: number } | null;
  cuando?: Date;
  lluvia?: boolean;
  tramos?: Tramo[];
  sectores?: Sector[];
  /** Piso propio del servicio (un mandado nunca baja de $6.000). */
  minimo?: number;
  /** Marcó «Soy estudiante UP»: se aplica la tarifa si le corresponde. */
  estudiante?: boolean;
  /**
   * Donde recoge, cuando también cuenta: en un mandado o un envío el
   * repartidor sube a la loma a recoger, no solo a entregar. En el pedido de
   * un comercio no se pasa (la recogida es el local).
   */
  recogida?: { lat: number; lng: number } | null;
}): PrecioDomicilio {
  const tramos = input.tramos ?? leerTramos(valorTarifa('DOMICILIO_TRAMOS'));
  const sectores = input.sectores ?? leerSectores(valorTarifa('DOMICILIO_SECTORES'));
  const km = Math.max(0, input.distanciaKm);
  const sector = sectorMasCaro(
    input.entrega ? sectorDe(input.entrega, sectores) : null,
    input.recogida ? sectorDe(input.recogida, sectores) : null,
  );
  // El tope baja el tramo y la zona, nunca el piso propio del servicio.
  const base = Math.max(
    conTope(Math.max(precioDelTramo(km, tramos), sector?.minimo ?? 0)),
    input.minimo ?? 0,
  );
  const recargos = recargosDe(input.cuando ?? new Date(), input.lluvia ?? false);
  const sumaRecargos = recargos.reduce((s, r) => s + r.valor, 0);
  // Estudiante: solo en el centro (sin sector con mínimo), sin bajar del piso
  // propio del servicio, y solo si de verdad es más barato.
  const est = tarifaEstudiante();
  const baseEstudiante = est && km <= est.hastaKm && !sector && (input.minimo ?? 0) <= est.precio && est.precio < base
    ? est.precio
    : null;
  const totalEstudiante = baseEstudiante == null ? null : baseEstudiante + sumaRecargos;
  const esEstudiante = input.estudiante === true && baseEstudiante != null;
  const baseFinal = esEstudiante ? baseEstudiante! : base;
  const total = baseFinal + sumaRecargos;
  const extras = recargos.map((r) => r.etiqueta);
  const detalle = `Domicilio ${kmLegible(km)} km` +
    (esEstudiante ? ' · tarifa estudiante UP' : '') +
    (extras.length ? ` · incluye ${extras.join(' y ')}` : '');
  return {
    total, base: baseFinal, distanciaKm: km, sector: sector?.nombre ?? null, recargos, detalle,
    totalEstudiante, tarifaEstudiante: esEstudiante,
  };
}

/** Lo que el cliente lee cuando falta el punto de entrega. */
export const MOTIVO_MARCAR_UBICACION =
  'Marca tu dirección de entrega en el mapa para calcular el domicilio.';
