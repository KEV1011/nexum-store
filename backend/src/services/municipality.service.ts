import { prisma } from '../lib/prisma';
import { INTERCITY_CITY_COORDS, registerMunicipalityCoords } from '../config/constants';
import { saneaTasa } from '../lib/comision';
import { registrarTarifasDeCiudades, sanearTarifas, type TarifasCiudad } from '../lib/tarifas-ciudad';
import { leerSectores, leerTramos, TRAMOS_POR_DEFECTO } from '../lib/tarifa-domicilio-distancia';

// ─────────────────────────────────────────────────────────────────────────────
// Municipios a los que se puede viajar.
//
// Antes eran siete valores en un enum del esquema: cada pueblo nuevo exigía una
// migración y un despliegue, y las empresas de transporte mueven a todos los
// pueblos. Ahora viven en una tabla y agregar uno es insertar una fila.
// ─────────────────────────────────────────────────────────────────────────────

export interface MunicipalityDTO {
  slug: string;
  name: string;
  department: string;
  lat: number;
  lng: number;
  /** Zona con la que la marca se presenta ahí, o null para usar solo «ZIPA». */
  zone: string | null;
  /** Comisión de la plataforma en ese municipio, o null para la global. */
  commissionRate: number | null;
  /** Ciudad abierta: opera con sus propios locales y tarifas. */
  open: boolean;
}

/**
 * Caché en memoria de todos los municipios activos.
 *
 * Son cuarenta y pico de filas que no cambian casi nunca, y se consultan en
 * cada matching y en cada DTO: leerlas de la base cada vez sería gasto puro.
 * Se refresca sola cada 10 minutos y al agregar o cambiar un municipio.
 */
const CACHE_TTL_MS = 10 * 60_000;
/**
 * La ciudad donde nació la operación. Sus tarifas son las variables de Render y
 * a ella pertenece todo lo que no sea de otra ciudad ABIERTA.
 */
export const CIUDAD_BASE = (process.env['CIUDAD_BASE'] ?? 'pamplona').trim().toLowerCase();

function _tarifasGuardadas(v: unknown): TarifasCiudad {
  try {
    return sanearTarifas(v);
  } catch (e) {
    console.error('[Ciudades] tarifas ilegibles, se usan las generales:', (e as Error).message);
    return {};
  }
}

let _cache: Map<string, MunicipalityDTO> | null = null;
let _cacheAt = 0;

async function _cargar(): Promise<Map<string, MunicipalityDTO>> {
  if (_cache && Date.now() - _cacheAt < CACHE_TTL_MS) return _cache;
  const filas = await prisma.municipality.findMany({
    where: { isActive: true },
    orderBy: { name: 'asc' },
  });
  _cache = new Map(
    filas.map((m) => [
      m.slug,
      {
        slug: m.slug,
        name: m.name,
        department: m.department,
        lat: m.lat,
        lng: m.lng,
        zone: m.zone,
        commissionRate: m.commissionRate,
        open: m.openedAt != null || m.slug === CIUDAD_BASE,
      },
    ]),
  );
  registrarTarifasDeCiudades(new Map(
    filas
      // La base cobra con las variables de Render, como siempre.
      .filter((m) => m.openedAt != null && m.slug !== CIUDAD_BASE)
      .map((m) => [m.slug, _tarifasGuardadas(m.tariffs)]),
  ));
  _cacheAt = Date.now();
  return _cache;
}

export function invalidarCacheMunicipios(): void {
  _cache = null;
}

export async function listMunicipalities(query?: string): Promise<MunicipalityDTO[]> {
  const todos = [...(await _cargar()).values()];
  const q = query?.trim().toLowerCase();
  if (!q) return todos;
  // Sin tildes: quien escribe "cucuta" debe encontrar "Cúcuta", y quien escribe
  // "chitaga" debe encontrar "Chitagá". Es la mitad de las búsquedas reales.
  const limpio = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const objetivo = limpio(q);
  return todos.filter(
    (m) => limpio(m.name).includes(objetivo) || m.slug.includes(objetivo),
  );
}

export async function getMunicipality(slug: string): Promise<MunicipalityDTO | null> {
  return (await _cargar()).get(slug) ?? null;
}

/**
 * Coordenadas del municipio, para el matching y los mapas.
 *
 * Cae a la lista fija de siempre si la tabla aún no está sembrada (por ejemplo
 * entre el despliegue del código y el de la migración): así el intermunicipal
 * nunca se queda sin poder calcular una distancia.
 */
export async function coordsOf(
  slug: string,
): Promise<{ lat: number; lng: number } | null> {
  const m = await getMunicipality(slug);
  if (m) return { lat: m.lat, lng: m.lng };
  const fijo = (INTERCITY_CITY_COORDS as Record<string, { lat: number; lng: number }>)[slug];
  return fijo ?? null;
}

/**
 * Coordenadas sin esperar. `getIntercityRoute` calcula distancias de forma
 * síncrona y no puede volverse asíncrona sin arrastrar medio servicio, así que
 * lee la caché ya cargada. Devuelve la lista fija si aún está fría — por eso
 * `warmMunicipalities()` se llama al arrancar.
 */
export function coordsOfSync(slug: string): { lat: number; lng: number } | null {
  const m = _cache?.get(slug);
  if (m) return { lat: m.lat, lng: m.lng };
  const fijo = (INTERCITY_CITY_COORDS as Record<string, { lat: number; lng: number }>)[slug];
  return fijo ?? null;
}

/**
 * El nombre legible del municipio, sin esperar a la base.
 *
 * Existe para los textos que se arman dentro de un mapeador síncrono (la
 * línea de tiempo del pedido nombra la ciudad de destino). Con la caché fría
 * devuelve `null` en vez de inventar un nombre a partir del slug:
 * «san-jose-de-cucuta» pasado a mayúsculas no es el nombre de nada, y el
 * texto que lo usa ya tiene su forma de decirlo sin ciudad.
 */
export function nombreMunicipioSync(slug: string | null | undefined): string | null {
  if (!slug) return null;
  return _cache?.get(slug)?.name ?? null;
}

/** Carga la caché al arrancar para que `coordsOfSync` nunca esté fría. */
export async function warmMunicipalities(): Promise<void> {
  try {
    await _cargar();
  } catch {
    // Sin base todavía: se usará la lista fija hasta el primer acceso con éxito.
  }
}

/** Alta o corrección de un municipio desde el panel, sin desplegar nada. */
export async function upsertMunicipality(dto: {
  slug: string;
  name: string;
  department: string;
  lat: number;
  lng: number;
  isActive?: boolean;
  /** Null explícito para quitarla; omitido para dejarla como está. */
  zone?: string | null;
  /** Comisión de la plaza (0–1). Null para heredar la global. */
  commissionRate?: number | null;
}): Promise<MunicipalityDTO> {
  const slug = dto.slug
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  if (!slug) throw new Error('El identificador del municipio no puede quedar vacío.');
  if (!Number.isFinite(dto.lat) || !Number.isFinite(dto.lng)) {
    throw new Error('Coordenadas inválidas.');
  }
  const m = await prisma.municipality.upsert({
    where: { slug },
    create: {
      slug,
      name: dto.name.trim(),
      department: dto.department.trim(),
      lat: dto.lat,
      lng: dto.lng,
      isActive: dto.isActive ?? true,
      zone: dto.zone ?? null,
      commissionRate: dto.commissionRate ?? null,
    },
    update: {
      name: dto.name.trim(),
      department: dto.department.trim(),
      lat: dto.lat,
      lng: dto.lng,
      ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      ...(dto.zone !== undefined && { zone: dto.zone }),
      ...(dto.commissionRate !== undefined && { commissionRate: dto.commissionRate }),
    },
  });
  invalidarCacheMunicipios();
  return {
    slug: m.slug,
    name: m.name,
    department: m.department,
    lat: m.lat,
    lng: m.lng,
    zone: m.zone,
    commissionRate: m.commissionRate,
    open: m.openedAt != null || m.slug === CIUDAD_BASE,
  };
}

// ─── Ciudades abiertas ───────────────────────────────────────────────────────

/** Las ciudades donde ZIPA opera, la base primero. */
export async function ciudadesAbiertas(): Promise<MunicipalityDTO[]> {
  return [...(await _cargar()).values()]
    .filter((m) => m.open)
    .sort((a, b) => Number(b.slug === CIUDAD_BASE) - Number(a.slug === CIUDAD_BASE)
      || a.name.localeCompare(b.name, 'es'));
}

/**
 * La ciudad que OPERA en ese punto: la abierta más cercana, o null.
 *
 * No es `plazaDeCoordenadas`, que dice en qué municipio estás: desde un pueblo
 * vecino sin abrir se pide a la ciudad abierta de al lado, con sus tarifas.
 * NUNCA lanza: sin ciudad se calcula como siempre.
 */
export async function ciudadQueOpera(
  lat: number | null | undefined,
  lng: number | null | undefined,
): Promise<string | null> {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  try {
    let mejor: string | null = null;
    let mejorKm = ZONA_MAX_KM;
    for (const m of await ciudadesAbiertas()) {
      const km = _kmEntre(lat, lng, m.lat, m.lng);
      if (km <= mejorKm) { mejorKm = km; mejor = m.slug; }
    }
    return mejor;
  } catch {
    return null;
  }
}

/**
 * ¿Ese comercio se enseña a quien está en `ciudad`? Un local cuya ciudad no
 * esté abierta (o no se sepa) es de la base: así ninguno desaparece por tener
 * el punto mal puesto en el mapa.
 */
export async function filtroDeCiudad(ciudad: string): Promise<(citySlug: string | null) => boolean> {
  const abiertas = new Set((await ciudadesAbiertas()).map((m) => m.slug));
  return (citySlug) => (citySlug && abiertas.has(citySlug) ? citySlug : CIUDAD_BASE) === ciudad;
}

export async function tarifasDeCiudad(slug: string): Promise<{ open: boolean; tariffs: TarifasCiudad }> {
  const m = await prisma.municipality.findUnique({
    where: { slug }, select: { openedAt: true, tariffs: true },
  });
  if (!m) throw new Error('Municipio no encontrado');
  return { open: m.openedAt != null || slug === CIUDAD_BASE, tariffs: _tarifasGuardadas(m.tariffs) };
}

/** Abre o cierra una ciudad y guarda sus tarifas. */
export async function configurarCiudad(
  slug: string,
  dto: { open?: unknown; tariffs?: unknown },
): Promise<{ open: boolean; tariffs: TarifasCiudad }> {
  if (slug === CIUDAD_BASE) {
    throw new Error('Esta es la ciudad principal: sus tarifas se cambian en las variables de Render.');
  }
  const actual = await prisma.municipality.findUnique({ where: { slug }, select: { openedAt: true } });
  if (!actual) throw new Error('Municipio no encontrado');
  let tarifas: TarifasCiudad | undefined;
  if (dto.tariffs !== undefined) {
    tarifas = sanearTarifas(dto.tariffs);
    // Los lectores caen a su valor por defecto si no entienden algo. Aquí se
    // avisa antes: quien escribió la tabla cree que la guardó.
    if (tarifas['DOMICILIO_TRAMOS'] && leerTramos(tarifas['DOMICILIO_TRAMOS']) === TRAMOS_POR_DEFECTO) {
      throw new Error('Precios del domicilio: escríbelos así: 3:5000,4:6000,*:8000');
    }
    for (const k of ['TAXI_SECTORES', 'DOMICILIO_SECTORES']) {
      if (tarifas[k] && leerSectores(tarifas[k]).length === 0) {
        throw new Error('No se entendieron los sectores. Revisa nombre, lat, lng, radioM y precio.');
      }
    }
  }
  await prisma.municipality.update({
    where: { slug },
    data: {
      ...(typeof dto.open === 'boolean' && {
        openedAt: dto.open ? (actual.openedAt ?? new Date()) : null,
      }),
      ...(tarifas !== undefined && { tariffs: tarifas }),
    },
  });
  invalidarCacheMunicipios();
  await _cargar();
  return tarifasDeCiudad(slug);
}

/**
 * Fija (o quita) la comisión de una plaza.
 *
 * Es el precio de entrada de una ciudad nueva: se abre con una comisión más
 * baja que la de la plaza consolidada y se sube cuando hay masa crítica. Solo
 * afecta a lo que se liquide DESPUÉS — lo ya cerrado guardó su comisión.
 */
export async function setMunicipalityCommission(
  slug: string,
  valor: unknown,
): Promise<number | null> {
  const tasa = saneaTasa(valor);
  const existe = await prisma.municipality.findUnique({
    where: { slug },
    select: { slug: true },
  });
  if (!existe) throw new Error('Municipio no encontrado');
  await prisma.municipality.update({ where: { slug }, data: { commissionRate: tasa } });
  invalidarCacheMunicipios();
  return tasa;
}

// ─── Zona de marca según dónde está el usuario ───────────────────────────────

/**
 * Hasta qué distancia se acepta que alguien "está" en un municipio.
 *
 * Se compara contra el CENTROIDE del casco urbano, no contra el límite real,
 * así que hace falta holgura: 40 km cubre de sobra el área de cualquier
 * municipio de la región y sigue siendo poco para atribuirle una zona a quien
 * está a doscientos kilómetros. Fuera de eso no se afirma nada — la marca se
 * queda en «ZIPA» a secas, que es la verdad.
 */
const ZONA_MAX_KM = Number(process.env['ZONA_MAX_KM'] ?? 40);

export interface ZonaDeMarca {
  /** Municipio más cercano, o null si ninguno está lo bastante cerca. */
  municipio: string | null;
  departamento: string | null;
  /** Zona configurada para ese municipio, si tiene. */
  zona: string | null;
  /** Lo que la app pinta. Hoy siempre «ZIPA»: ya no hay zonas configuradas. */
  etiqueta: string;
}

function _kmEntre(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const la1 = (aLat * Math.PI) / 180;
  const la2 = (bLat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.sin(dLng / 2) ** 2 * Math.cos(la1) * Math.cos(la2);
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Con qué nombre se presenta la marca donde está el usuario.
 *
 * Resuelve el municipio por el centroide más cercano, no por geocodificación:
 * son cuarenta y pico de filas ya cacheadas y el cálculo es local, así que
 * funciona igual sin `GOOGLE_MAPS_API_KEY` y sin gastar una llamada. Para
 * decidir cómo se llama la app en tu ciudad no hace falta más precisión.
 */
export async function municipioDeCoordenadas(
  lat: number,
  lng: number,
): Promise<MunicipalityDTO | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  let mejor: MunicipalityDTO | null = null;
  let mejorKm = Infinity;
  for (const m of (await _cargar()).values()) {
    const km = _kmEntre(lat, lng, m.lat, m.lng);
    if (km < mejorKm) {
      mejorKm = km;
      mejor = m;
    }
  }
  return mejor && mejorKm <= ZONA_MAX_KM ? mejor : null;
}

/**
 * La plaza a la que pertenece un punto, para sellarla en el servicio.
 *
 * Mismo criterio que usa la app para saber en qué municipio estás: si el panel
 * contara las ciudades de otra forma, la operación y el tablero dirían cosas
 * distintas del mismo viaje. Devuelve null lejos de toda plaza — eso se cuenta
 * aparte, no se atribuye a nadie.
 */
export async function plazaDeCoordenadas(
  lat: number | null | undefined,
  lng: number | null | undefined,
): Promise<string | null> {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  try {
    return (await municipioDeCoordenadas(lat, lng))?.slug ?? null;
  } catch {
    // NUNCA lanza: esto se llama desde el latido del GPS y desde la creación
    // del viaje. Si un fallo al leer la tabla de municipios se propagara, el
    // conductor se quedaría sin escribir su posición —y a los 120 s fuera del
    // despacho— por no poder ponerle una etiqueta al viaje. Sin plaza el
    // sistema entero ya sabe funcionar: `null` es «no se sabe».
    return null;
  }
}

export async function zonaDeCoordenadas(lat: number, lng: number): Promise<ZonaDeMarca> {
  const m = await municipioDeCoordenadas(lat, lng);
  if (!m) {
    return { municipio: null, departamento: null, zona: null, etiqueta: MARCA };
  }
  return {
    municipio: m.name,
    departamento: m.department,
    zona: m.zone,
    etiqueta: etiquetaDeZona(m.zone),
  };
}

/** Nombre de la marca a secas, cuando no hay zona que añadir. */
export const MARCA = 'ZIPA';

/**
 * El nombre con el que se presenta la marca.
 *
 * Se añadía la zona del municipio en mayúsculas («ZIPA/SANTURBÁN» en Pamplona).
 * Ese sufijo se retiró y ninguna fila tiene `zone`, así que hoy esto devuelve
 * siempre `MARCA`. Se conserva el mecanismo —columna y función— porque es lo
 * que hace que las apps ya instaladas dejen de pintar la zona vieja, y porque
 * el día que una plaza quiera su nombre basta con escribir una fila.
 */
export function etiquetaDeZona(zona: string | null | undefined): string {
  const z = zona?.trim();
  return z ? `${MARCA}/${z.toUpperCase()}` : MARCA;
}

// Al cargar el módulo, la configuración de rutas empieza a resolver
// coordenadas contra la tabla: así un par de municipios recién agregados
// calcula distancia y precio sugerido sin tocar código.
registerMunicipalityCoords(coordsOfSync);
