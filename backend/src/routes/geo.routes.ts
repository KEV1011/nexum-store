import { Router, Request, Response, NextFunction } from 'express';
import { acortarDireccion } from '../lib/direccion-legible';
import { prisma } from '../lib/prisma';
import { listMunicipalities, nombreMunicipioSync, plazaDeCoordenadas, zonaDeCoordenadas } from '../services/municipality.service';
import jwt from 'jsonwebtoken';
import { JWT_SECRET } from '../config/constants';
import { emitirTilePase, verificarTilePase, TILE_TICKET_TTL_S } from '../lib/tile-ticket';
import { verifyClientToken } from '../services/client.service';
import {
  autocomplete,
  geocodeAddress,
  placeDetails,
  reverseGeocode,
  directions,
  geoHealth,
  fetchMapTile,
  teselaDeMuestra,
  VERSION_MAPA,
  isGeoConfigured,
  lugaresCercanos,
  GeoError,
} from '../services/geo.service';
import { ESTILOS_DE_MUESTRA, ZOOMS_DE_MUESTRA } from '../config/estilos-mapa-muestra';
import { normalizaDireccion } from '../lib/direccion-colombiana';
import { masCercanos } from '../lib/lugares';

const router = Router();

// GET /geo/health — diagnóstico del proxy de Google Maps. Público y sin PII:
// abre https://<api>/geo/health en el navegador para ver por qué fallan los
// mapas (key ausente, API no habilitada, billing, restricciones de la key…).
router.get('/health', async (_req: Request, res: Response) => {
  const health = await geoHealth();
  res.status(health.upstreamOk ? 200 : 503).json({ success: health.upstreamOk, data: health });
});

// GET /geo/municipios?q=texto — municipios a los que se puede viajar.
// Público y sin datos personales: la app lo usa para el buscador de origen y
// destino del intermunicipal, que antes era una lista fija de siete.
router.get('/municipios', async (req: Request, res: Response) => {
  const q = typeof req.query['q'] === 'string' ? (req.query['q'] as string) : undefined;
  try {
    res.json({ success: true, data: await listMunicipalities(q) });
  } catch (err) {
    handleGeoError(res, err);
  }
});

// GET /geo/zona?lat=&lng= — con qué nombre se presenta la marca ahí.
//
// Hoy devuelve siempre «ZIPA»: la zona de Pamplona («ZIPA/SANTURBÁN») se retiró
// y ninguna fila de `municipalities` tiene `zone`. La ruta NO es código muerto
// aunque la app nueva ya no la pinte — las instaladas guardan la última zona
// conocida en el teléfono y solo la olvidan cuando esta ruta les contesta que
// no hay ninguna. Quitarla dejaría «ZIPA/SANTURBÁN» pegado en esos teléfonos.
//
// Público y sin datos personales: son unas coordenadas a cambio de un nombre.
// Y sin geocodificador: se resuelve por el centroide más cercano de la tabla ya
// cacheada, así que funciona igual sin `GOOGLE_MAPS_API_KEY`.
router.get('/zona', async (req: Request, res: Response) => {
  const lat = Number(req.query['lat']);
  const lng = Number(req.query['lng']);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    res.status(400).json({ success: false, error: 'Faltan lat y lng.' });
    return;
  }
  try {
    res.json({ success: true, data: await zonaDeCoordenadas(lat, lng) });
  } catch (err) {
    handleGeoError(res, err);
  }
});

// Verifica un token de cliente O de conductor: ambos usan los servicios geo.
function isValidAnyToken(token: string): boolean {
  try {
    verifyClientToken(token);
    return true;
  } catch {
    // not a client token — try driver
  }
  try {
    jwt.verify(token, JWT_SECRET);
    return true;
  } catch {
    return false;
  }
}

// El portal del negocio no usa JWT sino su token de enlace mágico, así que no
// pasaba la validación de arriba y sus tiles morían en 401: el mapa salía gris.
// Una panorámica son decenas de tiles, así que el token validado se recuerda un
// rato en memoria en vez de consultar la base por cada imagen.
const businessTokenCache = new Map<string, number>();
const BUSINESS_TOKEN_TTL_MS = 10 * 60_000;

async function isValidBusinessToken(token: string): Promise<boolean> {
  const visto = businessTokenCache.get(token);
  if (visto != null && visto > Date.now()) return true;
  // La consulta va dentro del try: si la base falla, esto devuelve false y el
  // que llama responde 401. Sin el try, la promesa se rechazaba y —al llamarla
  // desde un middleware con `void`— la petición se quedaba SIN respuesta, que
  // en el teléfono se ve como una app congelada, no como un error.
  let biz: { isOpen: boolean } | null = null;
  try {
    biz = await prisma.business.findUnique({
      where: { token },
      select: { isOpen: true },
    });
  } catch (e) {
    console.error('[Geo] no se pudo validar el token del negocio:', e);
    return false;
  }
  if (!biz?.isOpen) return false;
  if (businessTokenCache.size > 500) {
    const ahora = Date.now();
    for (const [k, exp] of businessTokenCache) {
      if (exp <= ahora) businessTokenCache.delete(k);
    }
  }
  businessTokenCache.set(token, Date.now() + BUSINESS_TOKEN_TTL_MS);
  return true;
}

function handleGeoError(res: Response, err: unknown): void {
  if (err instanceof GeoError) {
    res.status(err.statusCode).json({ success: false, error: err.message });
    return;
  }
  res.status(502).json({ success: false, error: 'Geo service error' });
}

// GET /geo/tile-ticket — cambia una sesión (cliente, conductor o portal del
// negocio) por un pase de dos horas que SOLO sirve para pedir tiles.
//
// Existe porque una capa de tiles no puede poner cabeceras: el permiso viaja en
// la URL de cada imagen, y una panorámica son decenas. Antes ahí iba el JWT de
// sesión de 30 días, que acaba en los logs de Render, en cualquier proxy y en
// el historial. El pase, si se filtra, solo sirve para mirar mapas.
router.get('/tile-ticket', async (req: Request, res: Response) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
  const bizToken = req.headers['x-business-token'];
  const bizOk = typeof bizToken === 'string' && (await isValidBusinessToken(bizToken));

  if (!bizOk && (!token || !isValidAnyToken(token))) {
    res.status(401).json({ success: false, error: 'Sesión inválida o expirada' });
    return;
  }

  // Sin llave de Google no hay teselas que servir, así que NO se entrega pase.
  //
  // Parece un detalle y no lo es: el pase es lo que le dice a la app «hay mapa
  // de Google». Entregándolo siempre, la app pedía teselas que fallaban una a
  // una y flutter_map caía a OpenStreetMap por tesela —sin el filtro oscuro,
  // que solo se aplica cuando la app sabe que no hay Google—. Resultado: el
  // mapa salía CLARO en producción y el modo oscuro no se veía por ninguna
  // parte, aunque estuviera bien hecho. Diciendo la verdad desde aquí, la app
  // toma su rama de respaldo y la oscurece ella.
  if (!isGeoConfigured()) {
    res.json({ success: true, data: { ticket: null, expiresIn: 0 } });
    return;
  }

  res.json({
    success: true,
    data: { ticket: emitirTilePase(JWT_SECRET), expiresIn: TILE_TICKET_TTL_S, version: VERSION_MAPA },
  });
});

// GET /geo/muestra/:estilo/:z — cómo se ve el centro de Pamplona con cada estilo.
// Pública a propósito: es un trozo FIJO del mapa, sin datos de nadie, y con las
// combinaciones cerradas y guardadas no hay forma de gastar cuota con ella.
router.get('/muestra/:estilo/:z', async (req: Request, res: Response) => {
  const nombre = String(req.params['estilo']);
  const estilo = Object.keys(ESTILOS_DE_MUESTRA).includes(nombre) ? ESTILOS_DE_MUESTRA[nombre] : undefined;
  const z = Number(req.params['z']);
  if (!estilo || !(ZOOMS_DE_MUESTRA as readonly number[]).includes(z)) {
    res.status(404).json({
      success: false, error: `Estilos: ${Object.keys(ESTILOS_DE_MUESTRA).join(', ')}. Zooms: ${ZOOMS_DE_MUESTRA.join(', ')}.`,
    });
    return;
  }
  try {
    const t = await teselaDeMuestra(nombre, estilo, z);
    res.setHeader('Content-Type', t.contentType);
    res.setHeader('Cache-Control', 'no-store');
    res.send(t.body);
  } catch (err) {
    handleGeoError(res, err);
  }
});

// GET /geo/tile/:z/:x/:y — imagen REAL del mapa de Google (Map Tiles API),
// proxeada con la key server-side. Acepta el pase por query (`?t=`) —la única
// vía para una capa de tiles— o una sesión completa por cabecera, para quien sí
// pueda mandarla. Lo que ya NO se acepta es la sesión por query: era filtrar el
// token de 30 días en cada imagen.
// Se declara ANTES del middleware de header porque hace su propia validación.
router.get('/tile/:z/:x/:y', async (req: Request, res: Response) => {
  const authHeader = req.headers['authorization'];
  const headerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
  const pase = req.query['t'] as string | undefined;

  const autorizado =
    verificarTilePase(JWT_SECRET, pase) ||
    (!!headerToken && (isValidAnyToken(headerToken) || (await isValidBusinessToken(headerToken))));

  if (!autorizado) {
    res.status(401).json({ success: false, error: 'Pase de mapa inválido o expirado' });
    return;
  }
  const z = parseInt(req.params['z'] as string, 10);
  const x = parseInt(req.params['x'] as string, 10);
  const y = parseInt(req.params['y'] as string, 10);
  if ([z, x, y].some(Number.isNaN)) {
    res.status(400).json({ success: false, error: 'z, x, y requeridos' });
    return;
  }
  try {
    const tile = await fetchMapTile(z, x, y, req.query['hd'] === '1');
    res.setHeader('Content-Type', tile.contentType);
    // La imagen de una calle no cambia de un día para otro. Estaba en 1 día;
    // 30 y `immutable` para que ni el teléfono ni ningún proxy intermedio la
    // vuelvan a pedir. Es la mitad barata del problema: la otra mitad es que
    // el proveedor de teselas de flutter_map no guarda nada en disco, y por eso
    // la app además cachea por su cuenta.
    res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    res.send(tile.body);
  } catch (err) {
    handleGeoError(res, err);
  }
});

// Acepta token de cliente, de conductor, o el token de enlace del portal del
// negocio (por cabecera `x-business-token`, igual que el pase de tiles).
//
// El portal del negocio se quedaba fuera, y el resultado se veía en la pantalla
// de ajustes: el dueño de un restaurante tenía que encontrar su local
// arrastrando el mapa a ciegas, sin poder escribir su propia dirección, porque
// el buscador de direcciones respondía 401 a su token.
async function anyAuthMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers['authorization'];
  if (authHeader?.startsWith('Bearer ') && isValidAnyToken(authHeader.slice(7))) {
    next();
    return;
  }
  const bizToken = req.headers['x-business-token'];
  if (typeof bizToken === 'string' && (await isValidBusinessToken(bizToken))) {
    next();
    return;
  }
  res.status(401).json({ success: false, error: 'Invalid or expired token' });
}

router.use((req, res, next) => {
  anyAuthMiddleware(req, res, next).catch(() => {
    if (!res.headersSent) {
      res.status(401).json({ success: false, error: 'Invalid or expired token' });
    }
  });
});

// GET /geo/autocomplete?input=cra+5&lat=&lng=
router.get('/autocomplete', async (req, res) => {
  const input = (req.query['input'] as string | undefined)?.trim();
  if (!input || input.length < 3) {
    res.json({ success: true, data: [] });
    return;
  }
  const lat = req.query['lat'] ? parseFloat(req.query['lat'] as string) : undefined;
  const lng = req.query['lng'] ? parseFloat(req.query['lng'] as string) : undefined;
  try {
    const plaza = lat !== undefined && lng !== undefined ? await plazaDeCoordenadas(lat, lng) : null;
    const suggestions = await autocomplete(input, lat, lng, nombreMunicipioSync(plaza) ?? undefined);
    res.json({ success: true, data: suggestions });
  } catch (err) {
    handleGeoError(res, err);
  }
});

/**
 * GET /geo/geocode?address=&city= — resuelve una dirección ESCRITA.
 *
 * Es el respaldo del autocompletado, no un duplicado. Places predice sitios con
 * nombre y direcciones ya conocidas; la nomenclatura colombiana tal como está
 * en un recibo («carrera 4a#10-53») no la predice casi nunca, y el buscador del
 * portal respondía «no encontramos esa dirección» con una que sí existe.
 * Geocoding sí la resuelve, sobre todo en forma canónica — que es lo que hace
 * `normalizaDireccion` antes de preguntar.
 */
router.get('/geocode', async (req, res) => {
  const address = (req.query['address'] as string | undefined)?.trim();
  const city = (req.query['city'] as string | undefined)?.trim();
  if (!address || address.length < 5) {
    res.json({ success: true, data: null });
    return;
  }
  try {
    const punto = await geocodeAddress(address, city);
    res.json({
      success: true,
      data: punto
        // Se devuelve también la forma normalizada para poder ENSEÑÁRSELA al
        // dueño: es lo que deja claro qué entendió el buscador, en vez de mover
        // el mapa sin explicar por qué.
        ? { ...punto, normalizada: normalizaDireccion(address) }
        : null,
    });
  } catch (err) {
    handleGeoError(res, err);
  }
});

// GET /geo/place/:placeId — coordenadas + dirección formateada
router.get('/place/:placeId', async (req, res) => {
  try {
    const details = await placeDetails(req.params['placeId']!);
    res.json({ success: true, data: details });
  } catch (err) {
    handleGeoError(res, err);
  }
});

// GET /geo/reverse?lat=&lng= — dirección legible desde coordenadas GPS
router.get('/reverse', async (req, res) => {
  const lat = parseFloat(req.query['lat'] as string);
  const lng = parseFloat(req.query['lng'] as string);
  if (Number.isNaN(lat) || Number.isNaN(lng)) {
    res.status(400).json({ success: false, error: 'lat and lng are required' });
    return;
  }
  try {
    const address = await reverseGeocode(lat, lng);
    // Calle y ciudad: el departamento y el país solo alargan lo que ve el
    // conductor y lo que queda en el historial.
    res.json({ success: true, data: { address: address ? acortarDireccion(address) : address } });
  } catch (err) {
    handleGeoError(res, err);
  }
});

// GET /geo/nearby?lat=&lng= — lugares conocidos cerca del punto, del más
// cercano al más lejano. Es ayuda para ubicarse: sin ella el selector sigue.
router.get('/nearby', async (req, res) => {
  const lat = parseFloat(req.query['lat'] as string);
  const lng = parseFloat(req.query['lng'] as string);
  if (Number.isNaN(lat) || Number.isNaN(lng)) {
    res.status(400).json({ success: false, error: 'lat and lng are required' });
    return;
  }
  try {
    res.json({ success: true, data: masCercanos(await lugaresCercanos(lat, lng), { lat, lng }) });
  } catch (err) {
    handleGeoError(res, err);
  }
});

// GET /geo/directions?originLat=&originLng=&destLat=&destLng=
router.get('/directions', async (req, res) => {
  const originLat = parseFloat(req.query['originLat'] as string);
  const originLng = parseFloat(req.query['originLng'] as string);
  const destLat = parseFloat(req.query['destLat'] as string);
  const destLng = parseFloat(req.query['destLng'] as string);
  if ([originLat, originLng, destLat, destLng].some(Number.isNaN)) {
    res.status(400).json({ success: false, error: 'originLat, originLng, destLat and destLng are required' });
    return;
  }
  try {
    const route = await directions(originLat, originLng, destLat, destLng);
    res.json({ success: true, data: route });
  } catch (err) {
    handleGeoError(res, err);
  }
});

export default router;
