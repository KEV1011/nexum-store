// ─────────────────────────────────────────────────────────────────────────────
// Geo service — proxy server-side de las APIs de Google Maps.
//
// La API key (GOOGLE_MAPS_API_KEY) vive solo en el servidor: las apps llaman
// a /geo/* con su token de sesión y nunca ven la key. Las respuestas se
// reducen al mínimo que las apps necesitan (sin passthrough crudo).
//
// Usa las APIs nuevas (Places API New y Routes API): las legacy ya no se
// pueden habilitar en proyectos recientes de Google Cloud. Requiere billing
// habilitado en el proyecto (el crédito gratuito mensual cubre el uso).
//
// Sesgo regional: búsquedas centradas en Pamplona, Norte de Santander
// (Colombia), regionCode=CO.
// ─────────────────────────────────────────────────────────────────────────────

import { createHash } from 'crypto';
import { LruCache } from '../lib/lru-cache';
import { normalizaDireccion, pareceDireccion } from '../lib/direccion-colombiana';
import { celdaDe, idDePunto, lugaresDeGoogle, mejorDireccion, puntoDeId, puntoExacto, type LugarCercano } from '../lib/lugares';
import { ESTILO_MAPA_OSCURO } from '../config/estilo-mapa';
import { LIMITES, traerConLimite, motivoDeFallo } from '../lib/fetch-con-limite';

const GOOGLE_MAPS_API_KEY = process.env['GOOGLE_MAPS_API_KEY'] ?? '';

// Centro por defecto: Pamplona, Norte de Santander.
const DEFAULT_LAT = 7.3754;
const DEFAULT_LNG = -72.6486;
const BIAS_RADIUS_M = 30_000;

export class GeoError extends Error {
  constructor(message: string, public readonly statusCode: number = 502) {
    super(message);
  }
}

export function isGeoConfigured(): boolean {
  return GOOGLE_MAPS_API_KEY.length > 0;
}

export interface GeoHealth {
  /** GOOGLE_MAPS_API_KEY presente en el entorno del servidor. */
  keyConfigured: boolean;
  /** La llamada de prueba a Google respondió OK. */
  upstreamOk: boolean;
  /**
   * Causa del fallo upstream, tal como la reporta Google (sin exponer la key):
   * p. ej. "REQUEST_DENIED: This API project is not authorized…" (API no
   * habilitada / sin billing) o "API keys with referer restrictions cannot
   * be used with this API" (key restringida a Android/web — debe ser sin
   * restricción de aplicación para uso server-side).
   */
  upstreamError: string | null;
  /**
   * Estado por API: cada una debe habilitarse por separado en Google Cloud
   * (Geocoding, Places New, Routes). Un `upstreamOk:true` que solo probaba
   * Geocoding ocultaba que el autocompletado (Places) o las rutas (Routes)
   * estaban deshabilitados y fallaban en silencio.
   */
  apis: {
    geocoding: string; // 'ok' | mensaje de error de Google
    places: string;
    routes: string;
    mapTiles: string; // Map Tiles API (imágenes del mapa) — createSession
  };
}

/** Prueba UNA API de Google y devuelve 'ok' o el error exacto que reporta. */
async function _probeApi(
  label: string,
  run: () => Promise<{ status?: string; error?: string; httpOk: boolean; httpStatus: number }>,
): Promise<string> {
  try {
    const r = await run();
    if (r.status === 'OK' || r.status === 'ZERO_RESULTS' || (r.httpOk && !r.status && !r.error)) {
      return 'ok';
    }
    return `${r.status ?? `HTTP ${r.httpStatus}`}${r.error ? `: ${r.error}` : ''}`;
  } catch (err) {
    return err instanceof Error ? err.message : `Error de red (${label})`;
  }
}

/**
 * Diagnóstico del proxy geo: prueba LAS TRES APIs que usan las apps
 * (Geocoding, Places New, Routes) por separado. Pensado para abrirse en el
 * navegador cuando "los mapas no funcionan" y ver EXACTAMENTE cuál API falta
 * habilitar o está bloqueada por la restricción de la llave — sin leer logs.
 */
export async function geoHealth(): Promise<GeoHealth> {
  if (!isGeoConfigured()) {
    return {
      keyConfigured: false,
      upstreamOk: false,
      upstreamError: 'GOOGLE_MAPS_API_KEY no está definida en el servidor (Render → Environment).',
      apis: { geocoding: 'sin llave', places: 'sin llave', routes: 'sin llave', mapTiles: 'sin llave' },
    };
  }

  // Geocoding API (reverse geocode barato).
  const geocoding = await _probeApi('geocoding', async () => {
    const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
    url.searchParams.set('latlng', `${DEFAULT_LAT},${DEFAULT_LNG}`);
    url.searchParams.set('key', GOOGLE_MAPS_API_KEY);
    const res = await traerConLimite(url, {}, LIMITES.DIAGNOSTICO);
    const json = (await res.json()) as Record<string, unknown>;
    return {
      status: json['status'] as string | undefined,
      error: json['error_message'] as string | undefined,
      httpOk: res.ok,
      httpStatus: res.status,
    };
  });

  // Places API (New): autocompletado. REQUEST_DENIED aquí = Places no habilitada
  // o la key está restringida y no la permite.
  const places = await _probeApi('places', async () => {
    const res = await traerConLimite('https://places.googleapis.com/v1/places:autocomplete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': GOOGLE_MAPS_API_KEY,
      },
      body: JSON.stringify({ input: 'cra', languageCode: 'es', regionCode: 'CO' }),
    }, LIMITES.DIAGNOSTICO);
    const json = (await res.json()) as Record<string, unknown>;
    const err = (json['error'] as { message?: string } | undefined)?.message;
    return { error: err, httpOk: res.ok, httpStatus: res.status };
  });

  // Routes API: rutas por las calles.
  //
  // Pide EXACTAMENTE lo mismo que pide la app —incluida la polilínea— y
  // comprueba que venga. Antes solo pedía `routes.distanceMeters`, así que
  // podía responder "ok" mientras el trazado llegaba vacío: la app se quedaba
  // dibujando la línea recta y el diagnóstico decía que todo estaba bien. Un
  // diagnóstico que no prueba lo que se usa no sirve de nada.
  const routes = await _probeApi('routes', async () => {
    const res = await traerConLimite('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': GOOGLE_MAPS_API_KEY,
        'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: DEFAULT_LAT, longitude: DEFAULT_LNG } } },
        destination: { location: { latLng: { latitude: DEFAULT_LAT + 0.02, longitude: DEFAULT_LNG } } },
        travelMode: 'DRIVE',
        languageCode: 'es',
      }),
    }, LIMITES.DIAGNOSTICO);
    const json = (await res.json()) as Record<string, unknown>;
    const err = (json['error'] as { message?: string } | undefined)?.message;
    if (res.ok && !err) {
      const rutas = (json['routes'] ?? []) as Array<Record<string, unknown>>;
      const linea = (rutas[0]?.['polyline'] as { encodedPolyline?: string } | undefined)
        ?.encodedPolyline ?? '';
      if (!linea) {
        return {
          error: 'responde sin trazado (polyline vacía): el mapa dibujará la línea recta',
          httpOk: false,
          httpStatus: res.status,
        };
      }
      // Cuántos puntos trae: con dos o tres, la "ruta" es prácticamente una
      // recta y algo va mal aunque técnicamente responda.
      const puntos = linea.length;
      if (puntos < 20) {
        return {
          error: `trazado sospechosamente corto (${puntos} caracteres)`,
          httpOk: false,
          httpStatus: res.status,
        };
      }
    }
    return { error: err, httpOk: res.ok, httpStatus: res.status };
  });

  // Map Tiles API: imágenes del mapa de Google (createSession). REQUEST_DENIED /
  // 403 aquí = Map Tiles API no habilitada o key restringida.
  //
  // Se prueba con EL MISMO cuerpo que usa la sesión real, estilo oscuro
  // incluido. Con un cuerpo distinto, un error en el estilo tumbaría las
  // sesiones de verdad —todos los mapas caerían a OpenStreetMap— mientras el
  // diagnóstico seguía diciendo «ok», que es la peor combinación posible:
  // roto y sin forma de verlo.
  const mapTiles = await _probeApi('mapTiles', async () => {
    const res = await traerConLimite(
      `https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(GOOGLE_MAPS_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(_cuerpoSesionMapa()),
      },
      LIMITES.DIAGNOSTICO,
    );
    const json = (await res.json()) as Record<string, unknown>;
    const err = (json['error'] as { message?: string } | undefined)?.message;
    return { error: err, httpOk: res.ok, httpStatus: res.status };
  });

  const allOk =
    geocoding === 'ok' && places === 'ok' && routes === 'ok' && mapTiles === 'ok';
  const failing = [
    geocoding !== 'ok' ? `Geocoding (${geocoding})` : null,
    places !== 'ok' ? `Places New (${places})` : null,
    routes !== 'ok' ? `Routes (${routes})` : null,
    mapTiles !== 'ok' ? `Map Tiles (${mapTiles})` : null,
  ].filter(Boolean);

  return {
    keyConfigured: true,
    upstreamOk: allOk,
    upstreamError: allOk ? null : `Falta habilitar/permitir: ${failing.join(' · ')}`,
    apis: { geocoding, places, routes, mapTiles },
  };
}

/**
 * `limiteMs` es OBLIGATORIO a propósito: quien añada una llamada nueva tiene
 * que decidir cuánto puede esperar quien está al otro lado. Un valor por
 * defecto convertiría esa decisión en un olvido, que es exactamente como se
 * acumularon las trece llamadas sin límite que había antes.
 */
// ─── ¿Google nos está rechazando? ─────────────────────────────────────────────
//
// El 28 de diciembre Google apagó la cuenta por falta de facturación y nada lo
// decía: los mapas seguían saliendo (los teléfonos guardan las imágenes un mes)
// y lo único visible era que el trayecto no iba por las calles. Un rechazo no se
// arregla esperando, así que se anota y se enseña en /health y en el panel.
let _rechazoGoogle: { motivo: string; desde: Date } | null = null;

/** 401/403 y «falta facturación». Un corte de red o un 404 de una ruta no cuentan. */
export function esRechazoDeGoogle(status: number, mensaje = ''): boolean {
  return status === 401 || status === 403 || /billing/i.test(mensaje);
}

function _anotarGoogle(status: number, mensaje?: string): void {
  if (status < 400) { _rechazoGoogle = null; return; }
  if (!esRechazoDeGoogle(status, mensaje)) return;
  _rechazoGoogle = { motivo: mensaje ?? `HTTP ${status}`, desde: _rechazoGoogle?.desde ?? new Date() };
}

/** Para `/health`: `google-rechazado` quiere decir sin rutas, sin direcciones y sin mapas nuevos. */
export function modoMapas(): 'apagado' | 'google' | 'google-rechazado' {
  if (!isGeoConfigured()) return 'apagado';
  return _rechazoGoogle ? 'google-rechazado' : 'google';
}

async function _googleFetch(
  url: string,
  init: { method?: string; body?: unknown; fieldMask?: string; limiteMs: number },
): Promise<Record<string, unknown>> {
  if (!isGeoConfigured()) {
    throw new GeoError('Geo service not configured', 503);
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Goog-Api-Key': GOOGLE_MAPS_API_KEY,
  };
  if (init.fieldMask) headers['X-Goog-FieldMask'] = init.fieldMask;

  let res: Response;
  try {
    res = await traerConLimite(
      url,
      {
        method: init.method ?? 'GET',
        headers,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      },
      init.limiteMs,
    );
  } catch (err) {
    // El corte por tiempo entra por aquí. Se convierte en `GeoError` para que
    // los respaldos que ya existen —la línea recta del precio, el mapa de
    // OpenStreetMap— lo traten igual que a cualquier otro fallo del proveedor.
    throw new GeoError(motivoDeFallo(err, 'Google', init.limiteMs), 504);
  }
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const error = json['error'] as { message?: string } | undefined;
    _anotarGoogle(res.status, error?.message);
    // El mensaje upstream no contiene datos del usuario; sí ayuda a operar
    // (p. ej. "billing disabled").
    throw new GeoError(error?.message ?? `Upstream error (${res.status})`);
  }
  _anotarGoogle(res.status);
  return json;
}

// ─── Places Autocomplete (New) ────────────────────────────────────────────────

export interface PlaceSuggestion {
  placeId: string;
  description: string;
  mainText: string;
  secondaryText: string;
}

export async function autocomplete(
  input: string,
  lat?: number,
  lng?: number,
  ciudad?: string,
): Promise<PlaceSuggestion[]> {
  // «Calle 6 # 3-40» no la predice Places casi nunca: se resuelve aparte y va
  // de primera. Llega como una sugerencia más, así que sirve también a las
  // apps ya instaladas.
  const [exacta, json] = await Promise.all([
    pareceDireccion(input) && /\d\D+\d/.test(input)
      ? _direccionExacta(input, ciudad ?? 'Pamplona', lat ?? DEFAULT_LAT, lng ?? DEFAULT_LNG)
      : Promise.resolve(null),
    _googleFetch(
    'https://places.googleapis.com/v1/places:autocomplete',
    {
      method: 'POST',
      limiteMs: LIMITES.INTERACTIVO,
      body: {
        input,
        languageCode: 'es',
        regionCode: 'CO',
        locationBias: {
          circle: {
            center: {
              latitude: lat ?? DEFAULT_LAT,
              longitude: lng ?? DEFAULT_LNG,
            },
            radius: BIAS_RADIUS_M,
          },
        },
      },
    },
    ),
  ]);

  const suggestions = (json['suggestions'] ?? []) as Array<Record<string, unknown>>;
  const results: PlaceSuggestion[] = exacta ? [exacta] : [];
  for (const s of suggestions) {
    const p = s['placePrediction'] as Record<string, unknown> | undefined;
    if (!p) continue;
    const text = (p['text'] as { text?: string } | undefined)?.text ?? '';
    const fmt = p['structuredFormat'] as
      | { mainText?: { text?: string }; secondaryText?: { text?: string } }
      | undefined;
    results.push({
      placeId: p['placeId'] as string,
      description: text,
      mainText: fmt?.mainText?.text ?? text,
      secondaryText: fmt?.secondaryText?.text ?? '',
    });
  }
  return results;
}

async function _direccionExacta(
  texto: string,
  ciudad: string,
  lat: number,
  lng: number,
): Promise<PlaceSuggestion | null> {
  const r = await _geocodificar(texto, ciudad);
  const punto = r ? puntoExacto(r, { lat, lng }) : null;
  if (!punto) return null;
  const canonica = normalizaDireccion(texto);
  return {
    placeId: idDePunto(punto),
    description: `${canonica}, ${ciudad}`,
    mainText: canonica,
    secondaryText: ciudad,
  };
}

// ─── Lugares conocidos cerca de un punto (Places New, searchNearby) ──────────
//
// En un pueblo la gente se ubica por «el hospital» o «la plazuela Bolívar». La
// consulta se paga, así que se pregunta por CELDA (~110 m) y se guarda una
// semana: mover el pin dentro de la misma cuadra no vuelve a costar.
const _cercanosCache = new LruCache<LugarCercano[]>(2000, 7 * 24 * 60 * 60 * 1000);
const RADIO_CERCANOS_M = 220;

export async function lugaresCercanos(lat: number, lng: number): Promise<LugarCercano[]> {
  const celda = celdaDe(lat, lng);
  const guardados = _cercanosCache.get(celda.clave);
  if (guardados) return guardados;
  const json = await _googleFetch('https://places.googleapis.com/v1/places:searchNearby', {
    method: 'POST',
    limiteMs: LIMITES.INTERACTIVO,
    fieldMask: 'places.id,places.displayName,places.location,places.primaryType',
    body: {
      languageCode: 'es',
      regionCode: 'CO',
      maxResultCount: 15,
      rankPreference: 'POPULARITY',
      locationRestriction: {
        circle: {
          center: { latitude: celda.lat, longitude: celda.lng },
          radius: RADIO_CERCANOS_M,
        },
      },
    },
  });
  const lugares = lugaresDeGoogle(json);
  _cercanosCache.set(celda.clave, lugares);
  return lugares;
}

// ─── Place Details (New) ──────────────────────────────────────────────────────

export interface PlaceDetails {
  placeId: string;
  address: string;
  lat: number;
  lng: number;
}

export async function placeDetails(placeId: string): Promise<PlaceDetails> {
  // Una dirección que resolvimos nosotros: el punto ya viaja en el id.
  const propio = puntoDeId(placeId);
  if (propio) return { placeId, address: '', ...propio };
  const json = await _googleFetch(
    `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?languageCode=es`,
    { fieldMask: 'id,formattedAddress,location', limiteMs: LIMITES.INTERACTIVO },
  );
  const location = json['location'] as { latitude: number; longitude: number };
  return {
    placeId: json['id'] as string,
    address: json['formattedAddress'] as string,
    lat: location.latitude,
    lng: location.longitude,
  };
}

// ─── Reverse Geocoding ────────────────────────────────────────────────────────
// La Geocoding API clásica sigue vigente (no es legacy).

export async function reverseGeocode(lat: number, lng: number): Promise<string | null> {
  if (!isGeoConfigured()) {
    throw new GeoError('Geo service not configured', 503);
  }
  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
  url.searchParams.set('latlng', `${lat},${lng}`);
  url.searchParams.set('language', 'es');
  url.searchParams.set('result_type', 'street_address|premise|intersection|route|neighborhood');
  url.searchParams.set('key', GOOGLE_MAPS_API_KEY);

  let res: Response;
  try {
    res = await traerConLimite(url, {}, LIMITES.INTERACTIVO);
  } catch (err) {
    throw new GeoError(motivoDeFallo(err, 'Google Geocoding', LIMITES.INTERACTIVO), 504);
  }
  if (!res.ok) throw new GeoError(`Upstream error (${res.status})`);
  const json = (await res.json()) as Record<string, unknown>;
  const status = json['status'] as string;
  _anotarGoogle(status === 'REQUEST_DENIED' ? 403 : 200, json['error_message'] as string | undefined);
  if (status === 'ZERO_RESULTS') return null;
  if (status !== 'OK') throw new GeoError(`Reverse geocode failed: ${status}`);
  const results = json['results'] as Array<Record<string, unknown>>;
  return mejorDireccion(results, { lat, lng });
}

/**
 * Dirección en texto → coordenadas. Se usa al registrar un negocio, para que
 * el despacho de sus pedidos se ancle a su puerta y no al centro del pueblo.
 *
 * Devuelve null si no se puede resolver (o si no hay llave configurada): quien
 * llama debe seguir adelante sin coordenadas, nunca fallar por esto.
 */
export async function geocodeAddress(
  address: string,
  city?: string,
): Promise<{ lat: number; lng: number } | null> {
  const r = await _geocodificar(address, city);
  const loc = (r?.['geometry'] as Record<string, unknown> | undefined)?.['location'] as
    | { lat: number; lng: number }
    | undefined;
  return loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng) ? loc : null;
}

/** El primer resultado de Google para una dirección escrita, o null ante cualquier fallo. */
async function _geocodificar(
  address: string,
  city?: string,
): Promise<Record<string, unknown> | null> {
  if (!isGeoConfigured() || !address.trim()) return null;
  // La dirección va en forma canónica: el dueño la escribe como está en el
  // recibo («carrera 4a#10-53») y así Google la resuelve mucho peor.
  const normalizada = normalizaDireccion(address);
  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
  // La ciudad y el país acotan la búsqueda: "Cra 6 #5-20" existe en media
  // Colombia, y sin contexto Google devuelve cualquiera.
  url.searchParams.set(
    'address',
    city ? `${normalizada}, ${city}, Colombia` : `${normalizada}, Colombia`,
  );
  url.searchParams.set('language', 'es');
  url.searchParams.set('region', 'co');
  url.searchParams.set('key', GOOGLE_MAPS_API_KEY);

  try {
    // Ya devuelve `null` ante cualquier fallo, así que el corte por tiempo
    // entra por el mismo camino: quien llama sigue sin coordenadas.
    const res = await traerConLimite(url, {}, LIMITES.INTERACTIVO);
    if (!res.ok) return null;
    const json = (await res.json()) as Record<string, unknown>;
    _anotarGoogle(json['status'] === 'REQUEST_DENIED' ? 403 : 200, json['error_message'] as string | undefined);
    if (json['status'] !== 'OK') return null;
    return (json['results'] as Array<Record<string, unknown>>)[0] ?? null;
  } catch {
    return null;
  }
}

// ─── Routes API (ruta + ETA real) ─────────────────────────────────────────────

export interface RouteInfo {
  distanceKm: number;
  durationMinutes: number;
  /** Polyline codificada (formato Google) para dibujar la ruta en el mapa. */
  polyline: string;
}

/**
 * Rutas ya calculadas.
 *
 * En una ciudad las mismas parejas origen→destino se repiten muchísimo (del
 * centro al terminal, de la universidad a la plaza), y cada consulta a Google
 * es un viaje de ida y vuelta más el salto del teléfono hasta aquí: por eso el
 * trayecto tardaba en aparecer después de aceptar el viaje. Las calles no
 * cambian en una hora.
 *
 * La clave redondea a ~11 m (4 decimales): dos peticiones desde puntos
 * prácticamente iguales comparten la ruta en vez de pedir dos veces lo mismo.
 */
const _rutaCache = new LruCache<RouteInfo>(500, 60 * 60 * 1000);

/** La ruta con menos metros (con trazado). La primera si ninguna dice su distancia. */
export function rutaMasCorta(routes: Array<Record<string, unknown>>): Record<string, unknown> | undefined {
  let mejor: Record<string, unknown> | undefined;
  let mejorM = Infinity;
  for (const r of routes) {
    const m = Number(r['distanceMeters']);
    if (Number.isFinite(m) && m > 0 && m < mejorM) { mejor = r; mejorM = m; }
  }
  return mejor ?? routes[0];
}

export async function directions(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
): Promise<RouteInfo> {
  const clave =
    `${originLat.toFixed(4)},${originLng.toFixed(4)}` +
    `->${destLat.toFixed(4)},${destLng.toFixed(4)}`;
  const guardada = _rutaCache.get(clave);
  if (guardada) return guardada;

  const json = await _googleFetch(
    'https://routes.googleapis.com/directions/v2:computeRoutes',
    {
      method: 'POST',
      // Es la llamada que cotiza el viaje: al otro lado hay un dedo sobre el
      // botón «Pedir» y un respaldo (línea recta) que responde en el acto.
      limiteMs: LIMITES.COTIZACION,
      fieldMask: 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
      body: {
        origin: { location: { latLng: { latitude: originLat, longitude: originLng } } },
        destination: { location: { latLng: { latitude: destLat, longitude: destLng } } },
        travelMode: 'DRIVE',
        // Sin tráfico: la ruta «más rápida con tráfico» rodea por avenidas y
        // en un trayecto corto sale más larga. El precio se calcula con la
        // distancia, así que se quiere la ruta más corta por las calles.
        routingPreference: 'TRAFFIC_UNAWARE',
        computeAlternativeRoutes: true,
        languageCode: 'es',
      },
    },
  );

  const routes = (json['routes'] ?? []) as Array<Record<string, unknown>>;
  // De la ruta principal y sus alternativas, la MÁS CORTA: es la que se dibuja
  // y la que se cobra. Ver `rutaMasCorta`.
  const route = rutaMasCorta(routes);
  if (!route) throw new GeoError('No route found', 404);

  const distanceMeters = (route['distanceMeters'] as number | undefined) ?? 0;
  // duration viene como "123s"
  const durationStr = (route['duration'] as string | undefined) ?? '0s';
  const durationSeconds = parseInt(durationStr.replace('s', ''), 10) || 0;
  const polyline =
    ((route['polyline'] as { encodedPolyline?: string } | undefined)?.encodedPolyline) ?? '';

  const ruta: RouteInfo = {
    distanceKm: Math.round((distanceMeters / 1000) * 10) / 10,
    durationMinutes: Math.max(1, Math.round(durationSeconds / 60)),
    polyline,
  };
  // Solo se guarda si trae trazado: cachear una respuesta vacía dejaría el
  // mapa dibujando la recta durante una hora aunque el problema fuera pasajero.
  if (polyline) _rutaCache.set(clave, ruta);
  return ruta;
}

// ─── Map Tiles API (imágenes REALES del mapa de Google) ───────────────────────
// Las apps piden /geo/tile/{z}/{x}/{y} al backend y este trae el tile de Google
// con la key server-side (la app nunca ve la key). El aspecto es idéntico a
// maps.google.com. Requiere habilitar "Map Tiles API" en Google Cloud.
//
// Map Tiles API exige un token de sesión (createSession) reutilizable ~2 semanas;
// lo cacheamos en memoria y lo recreamos solo cuando expira o Google lo rechaza.

interface MapSession {
  token: string;
  /** epoch en segundos en que expira (según Google). */
  expiry: number;
}

/**
 * Dos sesiones: la normal (teselas de 256 px, la que piden las apps ya
 * instaladas) y la de ALTA DENSIDAD (512 px por la misma cuadrícula). Con la
 * segunda la app nueva pide UNA imagen nítida donde antes pedía cuatro del zoom
 * siguiente, que además traían los nombres a la mitad de tamaño.
 */
const _mapSessions = new Map<boolean, MapSession>();
const _mapSessionInFlight = new Map<boolean, Promise<string>>();

/**
 * Cuerpo de `createSession`. Uno solo, usado por la sesión real Y por el
 * diagnóstico de `/geo/health`.
 *
 * El estilo oscuro viaja AQUÍ, no en cada tesela: Map Tiles API lo fija al
 * abrir la sesión y todas las imágenes de esa sesión salen ya con él. Como la
 * sesión se cachea ~2 semanas en memoria, un cambio de estilo se ve tras el
 * siguiente redespliegue.
 */
export function _cuerpoSesionMapa(
  hd = false,
  estilo: ReadonlyArray<Record<string, unknown>> = ESTILO_MAPA_OSCURO,
): Record<string, unknown> {
  return {
    ...(hd ? { scale: 'scaleFactor2x', highDpi: true } : {}),
    mapType: 'roadmap',
    language: 'es-419',
    region: 'CO',
    styles: estilo,
  };
}

/**
 * La versión del dibujo, sacada del propio estilo: cambia sola con él. Viaja en
 * el pase y la app la usa para nombrar las teselas que guarda un mes en el
 * teléfono; escrita a mano en la app, corregir el mapa exigía publicar otra
 * versión en las tiendas.
 */
export const VERSION_MAPA = createHash('sha1')
  .update(JSON.stringify(_cuerpoSesionMapa(true))).digest('hex').slice(0, 8);

/** Una tesela del centro de Pamplona con uno de los estilos de muestra. */
const _muestras = new Map<string, Promise<MapTile>>();
export async function teselaDeMuestra(
  nombre: string, estilo: ReadonlyArray<Record<string, unknown>>, z: number,
): Promise<MapTile> {
  if (!isGeoConfigured()) throw new GeoError('Geo service not configured', 503);
  const clave = `${nombre}/${z}`;
  let t = _muestras.get(clave);
  if (!t) {
    t = (async () => {
      const key = encodeURIComponent(GOOGLE_MAPS_API_KEY);
      const s = await traerConLimite(`https://tile.googleapis.com/v1/createSession?key=${key}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(_cuerpoSesionMapa(true, estilo)),
      }, LIMITES.MAPA);
      const j = (await s.json()) as { session?: string; error?: { message?: string } };
      if (!s.ok || !j.session) throw new GeoError(j.error?.message ?? `createSession falló (${s.status})`);
      const n = 2 ** z;
      const rad = (DEFAULT_LAT * Math.PI) / 180;
      const x = Math.floor(((DEFAULT_LNG + 180) / 360) * n);
      const y = Math.floor(((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n);
      const r = await traerConLimite(
        `https://tile.googleapis.com/v1/2dtiles/${z}/${x}/${y}?session=${encodeURIComponent(j.session)}&key=${key}`,
        {}, LIMITES.MAPA,
      );
      if (!r.ok) throw new GeoError(`Tesela falló (${r.status})`);
      return { body: Buffer.from(await r.arrayBuffer()), contentType: r.headers.get('content-type') ?? 'image/png' };
    })();
    // Lo que falla no se guarda: la próxima vez se vuelve a pedir.
    t.catch(() => _muestras.delete(clave));
    _muestras.set(clave, t);
  }
  return t;
}

async function _createMapSession(hd: boolean): Promise<string> {
  // Esta llamada BLOQUEA todas las teselas: hay un `in-flight` compartido, así
  // que si se queda colgada no se dibuja un solo trozo de mapa en ninguna app.
  const res = await traerConLimite(
    `https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(GOOGLE_MAPS_API_KEY)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(_cuerpoSesionMapa(hd)),
    },
    LIMITES.MAPA,
  );
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const err = (json['error'] as { message?: string } | undefined)?.message;
    throw new GeoError(err ?? `createSession falló (${res.status})`);
  }
  const token = json['session'] as string;
  const expiry =
    parseInt((json['expiry'] as string | undefined) ?? '0', 10) ||
    Math.floor(Date.now() / 1000) + 3600;
  _mapSessions.set(hd, { token, expiry });
  return token;
}

async function _getMapSession(hd: boolean): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const viva = _mapSessions.get(hd);
  if (viva && viva.expiry - 60 > now) return viva.token;
  let pidiendo = _mapSessionInFlight.get(hd);
  if (!pidiendo) {
    pidiendo = _createMapSession(hd).finally(() => _mapSessionInFlight.delete(hd));
    _mapSessionInFlight.set(hd, pidiendo);
  }
  return pidiendo;
}

export interface MapTile {
  body: Buffer;
  contentType: string;
}

/** Descarga un tile del mapa de Google (proxeado, key server-side). */
/**
 * Caché de teselas en memoria.
 *
 * Una vista de mapa son 15-25 teselas, y las de un pueblo se repiten muchísimo:
 * todos los conductores y clientes miran el mismo centro. Sin caché, cada una de
 * esas peticiones viajaba otra vez hasta Google — el teléfono espera dos saltos
 * (a Render y de Render a Google) por cada cuadradito de imagen, y por eso el
 * mapa entra a trozos.
 *
 * 1500 teselas son unos 40 MB en el peor caso y cubren Pamplona entera a varios
 * zooms. La mecánica (tope y expulsión) vive en `lib/lru-cache`, con pruebas:
 * una caché que no expulsa es una fuga de memoria en la instancia de Render.
 */
const _tileCache = new LruCache<MapTile>(1500, 7 * 24 * 60 * 60 * 1000);

/** Diagnóstico: cuántas teselas hay calientes ahora mismo. */
export function tileCacheSize(): number {
  return _tileCache.size;
}

export async function fetchMapTile(z: number, x: number, y: number, hd = false): Promise<MapTile> {
  if (!isGeoConfigured()) throw new GeoError('Geo service not configured', 503);

  const clave = `${hd ? 'hd/' : ''}${z}/${x}/${y}`;
  const enCache = _tileCache.get(clave);
  if (enCache) return enCache;

  const doFetch = async (session: string): Promise<globalThis.Response> => {
    const url =
      `https://tile.googleapis.com/v1/2dtiles/${z}/${x}/${y}` +
      `?session=${encodeURIComponent(session)}&key=${encodeURIComponent(GOOGLE_MAPS_API_KEY)}`;
    return traerConLimite(url, {}, LIMITES.MAPA);
  };

  let session = await _getMapSession(hd);
  let res: Response;
  try {
    res = await doFetch(session);
    // Sesión expirada/invalidada por Google → recrear una vez.
    if (res.status === 401 || res.status === 403) {
      _mapSessions.delete(hd);
      session = await _getMapSession(hd);
      res = await doFetch(session);
    }
  } catch (err) {
    // Incluido el corte por tiempo. Se devuelve como error para que la app
    // caiga a OpenStreetMap, que es lo que ya hace ante cualquier tesela que
    // no llega: se ve peor, pero se ve.
    throw new GeoError(motivoDeFallo(err, 'Google Map Tiles', LIMITES.MAPA), 504);
  }
  if (!res.ok) {
    throw new GeoError(`tile upstream (${res.status})`, res.status === 404 ? 404 : 502);
  }
  const contentType = res.headers.get('content-type') ?? 'image/png';
  const arrayBuf = await res.arrayBuffer();
  const tile: MapTile = { body: Buffer.from(arrayBuf), contentType };
  _tileCache.set(clave, tile);
  return tile;
}
