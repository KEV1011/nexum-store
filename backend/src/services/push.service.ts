import { prisma } from '../lib/prisma';
import {
  CANAL_POR_DEFECTO,
  canalDeVoz,
  sonidoIosDeVoz,
  vocesActivas,
  type AppDestino,
  type VozAviso,
} from '../lib/voces-aviso';
import { veredictoPush } from '../lib/veredicto-push';
import { tokenMuerto } from '../lib/token-muerto';
import { esGrupo, minutosParaReenviar, type AvisoValido, type PublicoAviso } from '../lib/aviso-masivo';
import { clientesPorGrupo } from './historial-clientes.service';

// ─────────────────────────────────────────────────────────────────────────────
// Push notification service (Firebase Cloud Messaging).
//
// Activación por configuración: si la variable de entorno
// FIREBASE_SERVICE_ACCOUNT contiene el JSON de la cuenta de servicio (texto
// plano o base64), se inicializa firebase-admin y los push son reales. Sin
// ella el servicio opera en modo mock (log sin datos sensibles) para que el
// resto del backend no necesite condicionar nada.
//
// Privacidad: nunca se loguean tokens FCM, teléfonos ni nombres — solo IDs
// internos y el tipo de notificación.
// ─────────────────────────────────────────────────────────────────────────────

export interface PushPayload {
  title: string;
  body: string;
  /** Datos extra que la app usa para abrir la pantalla correcta. */
  data?: Record<string, string>;
  /**
   * La frase hablada que suena con el aviso (ver `lib/voces-aviso`). Sin ella,
   * el sonido de siempre.
   */
  voz?: VozAviso;
}

type Messaging = {
  send(message: {
    token: string;
    notification: { title: string; body: string };
    data?: Record<string, string>;
    android: {
      priority: 'high' | 'normal';
      notification?: { channelId: string; sound: string };
    };
    apns: {
      headers: Record<string, string>;
      payload: { aps: { contentAvailable: boolean; sound: string } };
    };
  }): Promise<string>;
};

// ── Lo que iOS necesita y Android no ─────────────────────────────────────────
//
// Aquí solo iba `android: { priority: 'high' }`. En iOS eso deja el envío en la
// prioridad por defecto (5), que el sistema puede retrasar o agrupar para
// ahorrar batería — con una oferta de viaje que caduca en 15 segundos, llegar
// tarde es no llegar.
//
// `contentAvailable` es la otra mitad: sin él iOS muestra el aviso pero NO
// despierta la app, así que el `onBackgroundMessage` que ambas apps registran
// no se ejecuta nunca. Necesita además `UIBackgroundModes: remote-notification`
// en los dos Info.plist, que ya está.
const APNS = {
  headers: { 'apns-priority': '10', 'apns-push-type': 'alert' },
  payload: { aps: { contentAvailable: true, sound: 'default' } },
};

/**
 * Lo que cambia cuando el aviso lleva voz: en Android el CANAL (desde Android 8
 * el sonido es del canal y no del mensaje; el canal lo crea la app) y en iOS el
 * archivo del paquete. Exportada para probarla sin Firebase.
 */
export function entregaConVoz(
  voz: VozAviso | undefined,
  app: AppDestino,
): Pick<Parameters<Messaging['send']>[0], 'android' | 'apns'> {
  if (!voz || !vocesActivas()) {
    return {
      android: {
        priority: 'high',
        // Sin canal en el mensaje, con la app cerrada Android lo pinta en el
        // canal de reserva de Firebase, que en muchos teléfonos es mudo.
        notification: { channelId: CANAL_POR_DEFECTO[app], sound: 'default' },
      },
      apns: APNS,
    };
  }
  return {
    android: {
      priority: 'high',
      notification: { channelId: canalDeVoz(voz), sound: canalDeVoz(voz) },
    },
    apns: {
      headers: APNS.headers,
      payload: { aps: { ...APNS.payload.aps, sound: sonidoIosDeVoz(voz) } },
    },
  };
}

let _messaging: Messaging | null = null;
let _initAttempted = false;

// ── Por qué NO inicializó ────────────────────────────────────────────────────
//
// «Firebase apagado» tiene dos causas que se arreglan de forma distinta: la
// variable no está puesta, o está puesta con un contenido que no es el JSON de
// la cuenta de servicio (pegar el fragmento de código de ejemplo de la consola
// de Firebase en vez del archivo es el error real y frecuente). El diagnóstico
// culpaba siempre a la primera, así que quien SÍ había puesto la variable leía
// que no la había puesto y no tenía por dónde seguir.
let _motivoInactivo: string | null = null;

function _getMessaging(): Messaging | null {
  if (_initAttempted) return _messaging;
  _initAttempted = true;

  const raw = process.env['FIREBASE_SERVICE_ACCOUNT'];
  if (!raw) {
    _motivoInactivo = null;
    console.log('[Push] FIREBASE_SERVICE_ACCOUNT not set — running in mock mode');
    return null;
  }

  try {
    const json = raw.trim().startsWith('{')
      ? raw
      : Buffer.from(raw, 'base64').toString('utf8');
    const credentials = JSON.parse(json) as Record<string, unknown>;

    // Import dinámico para que el backend arranque aunque firebase-admin no
    // esté instalado en entornos donde el push está deshabilitado.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const adminApp = require('firebase-admin/app') as typeof import('firebase-admin/app');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const adminMessaging = require('firebase-admin/messaging') as typeof import('firebase-admin/messaging');
    const app = adminApp.getApps()[0]
      ?? adminApp.initializeApp({ credential: adminApp.cert(credentials as never) });
    _messaging = adminMessaging.getMessaging(app);
    console.log('[Push] Firebase Admin initialized — push notifications enabled');
  } catch (err) {
    _motivoInactivo = err instanceof Error ? err.message : 'error desconocido';
    console.error('[Push] Failed to initialize Firebase Admin:', _motivoInactivo);
    _messaging = null;
  }
  return _messaging;
}

/**
 * El modo REAL del push, para `/health`.
 *
 * Antes ese campo era `FIREBASE_SERVICE_ACCOUNT ? 'firebase' : 'apagado'`, o sea
 * que decía «firebase» con solo existir la variable — aunque su contenido no
 * fuera el JSON de la cuenta de servicio y no llegara un solo aviso. Un
 * diagnóstico que afirma que algo funciona cuando no funciona es peor que no
 * tenerlo: se deja de buscar ahí. Ahora se pregunta al que lo sabe.
 */
export function modoPush(): 'firebase' | 'credenciales-invalidas' | 'apagado' {
  if (_getMessaging() != null) return 'firebase';
  return _motivoInactivo ? 'credenciales-invalidas' : 'apagado';
}

// ── Contabilidad de envíos ────────────────────────────────────────────────────
//
// El push falla EN SILENCIO de dos formas y ninguna deja rastro útil: sin token
// registrado la función simplemente vuelve, y un fallo de envío es un
// `console.warn` en un log que nadie lee. Con Firebase perfectamente
// configurado y cero tokens, el sistema entero está muerto sin una sola pista.
//
// Esto no es telemetría: es lo mínimo para poder responder «¿están llegando?».
// Vive en memoria y se pierde al reiniciar, que basta para diagnosticar.
const _cuentas = { enviados: 0, sinToken: 0, fallidos: 0 };
let _ultimoError: string | null = null;
let _ultimoEnvio: string | null = null;
/** Por app: «al conductor le llega y al pasajero no» solo se ve separado. */
const _porApp: Record<AppDestino, { enviados: number; fallidos: number; ultimoError: string | null }> = {
  conductor: { enviados: 0, fallidos: 0, ultimoError: null },
  cliente: { enviados: 0, fallidos: 0, ultimoError: null },
};

export function estadisticasPush(): {
  enviados: number; sinToken: number; fallidos: number;
  ultimoError: string | null; ultimoEnvio: string | null;
} {
  return { ..._cuentas, ultimoError: _ultimoError, ultimoEnvio: _ultimoEnvio };
}

/** Un destinatario sin token: no es un error, pero hay que poder contarlo. */
function _anotarSinToken(logRef: string): void {
  _cuentas.sinToken++;
  console.log(`[Push] Sin token registrado: ${logRef}`);
}

/**
 * Resultado del envío, para que quien conoce al destinatario pueda limpiar.
 *
 * `muerto` = el token ya no sirve y hay que borrarlo de la fila. Sin esto se
 * reintentaba para siempre: en producción, un usuario con la app desinstalada
 * dejaba un `Send failed … NotRegistered` cada cinco minutos.
 */
type ResultadoEnvio = 'ok' | 'fallo' | 'muerto' | 'mock';

async function _sendToToken(
  token: string,
  payload: PushPayload,
  logRef: string,
  app: AppDestino,
): Promise<ResultadoEnvio> {
  const messaging = _getMessaging();
  if (!messaging) {
    console.log(`[Push:mock] ${logRef} — "${payload.title}"`);
    return 'mock';
  }
  try {
    await messaging.send({
      token,
      notification: { title: payload.title, body: payload.body },
      data: payload.data,
      ...entregaConVoz(payload.voz, app),
    });
    _cuentas.enviados++;
    _porApp[app].enviados++;
    _ultimoEnvio = new Date().toISOString();
    console.log(`[Push] Sent ${logRef}`);
    return 'ok';
  } catch (err) {
    // Token inválido/expirado es esperable (app desinstalada); no es fatal.
    _cuentas.fallidos++;
    _ultimoError = err instanceof Error ? err.message : 'error desconocido';
    _porApp[app].fallidos++;
    _porApp[app].ultimoError = _ultimoError;
    console.warn(`[Push] Send failed ${logRef}:`, _ultimoError);
    return tokenMuerto(err) ? 'muerto' : 'fallo';
  }
}

// ─── Token registration ───────────────────────────────────────────────────────

export async function registerDriverFcmToken(driverId: string, token: string): Promise<void> {
  await prisma.driver.update({ where: { id: driverId }, data: { fcmToken: token } });
}

export async function registerClientFcmToken(userId: string, token: string): Promise<void> {
  await prisma.user.update({ where: { id: userId }, data: { fcmToken: token } });
}

// ─── Senders ──────────────────────────────────────────────────────────────────

export async function sendPushToDriver(driverId: string, payload: PushPayload): Promise<void> {
  const driver = await prisma.driver.findUnique({
    where: { id: driverId },
    select: { fcmToken: true },
  });
  if (!driver?.fcmToken) { _anotarSinToken(`driver=${driverId}`); return; }
  const r = await _sendToToken(
    driver.fcmToken, payload, `driver=${driverId} type=${payload.data?.['type'] ?? 'generic'}`, 'conductor',
  );
  if (r === 'muerto') await _olvidarToken('driver', driverId, driver.fcmToken);
}

export async function sendPushToClient(userId: string, payload: PushPayload): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { fcmToken: true },
  });
  if (!user?.fcmToken) { _anotarSinToken(`user=${userId}`); return; }
  const r = await _sendToToken(
    user.fcmToken, payload, `user=${userId} type=${payload.data?.['type'] ?? 'generic'}`, 'cliente',
  );
  if (r === 'muerto') await _olvidarToken('user', userId, user.fcmToken);
}

/**
 * Borra un token que Google declaró inservible.
 *
 * El `fcmToken` va en el WHERE, no solo el id: entre el envío fallido y este
 * borrado la persona pudo reabrir la app y registrar uno nuevo, y borrarlo a
 * ciegas la dejaría sin avisos justo después de haberlos recuperado.
 *
 * Es best-effort: un fallo aquí no puede tumbar el aviso que lo provocó.
 */
async function _olvidarToken(
  quien: 'driver' | 'user',
  id: string,
  token: string,
): Promise<void> {
  try {
    const where = { id, fcmToken: token };
    const r = quien === 'driver'
      ? await prisma.driver.updateMany({ where, data: { fcmToken: null } })
      : await prisma.user.updateMany({ where, data: { fcmToken: null } });
    if (r.count > 0) {
      console.log(`[Push] Token inservible borrado ${quien}=${id} (se vuelve a registrar al abrir la app)`);
    }
  } catch (e) {
    console.warn(`[Push] No se pudo borrar el token de ${quien}=${id}:`, (e as Error).message);
  }
}

// ── Diagnóstico real del push ─────────────────────────────────────────────────
//
// `/health` solo mira si hay credenciales de Firebase: con ellas perfectamente
// puestas y CERO tokens registrados, el resultado es el mismo que no tener push
// —nadie recibe nada— y no hay forma de notarlo. La cobertura de tokens es el
// dato que falta.

export interface PushProbe {
  /** 'firebase' | 'apagado' — el modo configurado. */
  mode: string;
  /** Conductores con token registrado, sobre el total. */
  conductores: string;
  /** Clientes con token, sobre el total. */
  clientes: string;
  /** Envíos desde el último reinicio. */
  envios: string;
  /** Último error de envío, si lo hubo. */
  ultimoError: string | null;
  /** Envíos separados por app: conductor y pasajero. */
  porApp: string;
  /** Resumen accionable en español. */
  veredicto: string;
}

export async function probePush(): Promise<PushProbe> {
  const stats = estadisticasPush();
  const [condTotal, condConToken, cliTotal, cliConToken] = await Promise.all([
    prisma.driver.count(),
    prisma.driver.count({ where: { fcmToken: { not: null } } }),
    prisma.user.count({ where: { deletedAt: null } }),
    prisma.user.count({ where: { fcmToken: { not: null }, deletedAt: null } }),
  ]);

  const activo = _getMessaging() != null;
  const envios =
    `${stats.enviados} enviados · ${stats.sinToken} sin token · ${stats.fallidos} fallidos`;

  const veredicto = veredictoPush({
    activo,
    motivoInactivo: _motivoInactivo,
    conductoresTotal: condTotal,
    conductoresConToken: condConToken,
    enviados: stats.enviados,
    fallidos: stats.fallidos,
    ultimoError: _porApp.conductor.ultimoError ?? stats.ultimoError,
    clientesTotal: cliTotal,
    clientesConToken: cliConToken,
    ultimoErrorCliente: _porApp.cliente.ultimoError,
  });
  const linea = (a: AppDestino) =>
    `${_porApp[a].enviados} enviados · ${_porApp[a].fallidos} fallidos`
    + (_porApp[a].ultimoError ? ` (último: ${_porApp[a].ultimoError})` : '');

  return {
    mode: activo ? 'firebase' : 'apagado',
    conductores: `${condConToken}/${condTotal}`,
    clientes: `${cliConToken}/${cliTotal}`,
    envios,
    ultimoError: stats.ultimoError,
    porApp: `Conductor: ${linea('conductor')} · Pasajero: ${linea('cliente')}`,
    veredicto,
  };
}

/**
 * Envío de prueba a un PASAJERO, desde el panel: el mismo cierre de ciclo que
 * el del conductor, por el canal de la app cliente.
 */
export async function enviarPushDePruebaACliente(userId: string): Promise<{ enviado: boolean; motivo: string }> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { fcmToken: true, name: true, deletedAt: true },
  });
  if (!user || user.deletedAt) return { enviado: false, motivo: 'Cliente no encontrado.' };
  const nombre = user.name ?? 'El pasajero';
  if (!user.fcmToken) {
    return {
      enviado: false,
      motivo: `${nombre} no tiene token registrado. Que abra la app cliente con sesión iniciada y acepte las notificaciones.`,
    };
  }
  if (!_getMessaging()) {
    return { enviado: false, motivo: 'Firebase no está configurado: no saldría nada.' };
  }
  const antes = _porApp.cliente.fallidos;
  await _sendToToken(user.fcmToken, {
    title: 'Prueba de ZIPA',
    body: 'Si ves esto, las notificaciones te están llegando bien.',
    data: { type: 'prueba' },
  }, `user=${userId} type=prueba`, 'cliente');
  return _porApp.cliente.fallidos > antes
    ? { enviado: false, motivo: _porApp.cliente.ultimoError ?? 'Falló el envío.' }
    : { enviado: true, motivo: `Enviado a ${nombre}. Mira su teléfono.` };
}

/**
 * Envío de prueba a un conductor concreto, desde el panel.
 *
 * Cierra el ciclo que ninguna sonda puede cerrar sola: que el aviso SALGA no
 * prueba que ENTRE. Esto se manda y el admin mira el teléfono.
 */
export async function enviarPushDePrueba(driverId: string): Promise<{ enviado: boolean; motivo: string }> {
  const driver = await prisma.driver.findUnique({
    where: { id: driverId },
    select: { fcmToken: true, name: true },
  });
  if (!driver) return { enviado: false, motivo: 'Conductor no encontrado.' };
  if (!driver.fcmToken) {
    return {
      enviado: false,
      motivo: `${driver.name} no tiene token registrado. Que abra la app con sesión iniciada y acepte las notificaciones.`,
    };
  }
  if (!_getMessaging()) {
    return { enviado: false, motivo: 'Firebase no está configurado: no saldría nada.' };
  }
  const antes = estadisticasPush().fallidos;
  await _sendToToken(driver.fcmToken, {
    title: 'Prueba de ZIPA',
    body: 'Si ves esto, las notificaciones te están llegando bien.',
    data: { type: 'prueba' },
  }, `driver=${driverId} type=prueba`, 'conductor');
  const fallo = estadisticasPush().fallidos > antes;
  return fallo
    ? { enviado: false, motivo: estadisticasPush().ultimoError ?? 'Falló el envío.' }
    : { enviado: true, motivo: `Enviado a ${driver.name}. Mira su teléfono.` };
}

// ── Aviso a todos (panel) ─────────────────────────────────────────────────────

const _ultimoAvisoMasivo: Partial<Record<PublicoAviso, number>> = {};

/** Cuántas personas recibirían el aviso: cuentas vivas con token registrado. */
export async function alcanceAvisoMasivo(): Promise<{ pasajeros: number; conductores: number }> {
  const [pasajeros, conductores] = await Promise.all([
    prisma.user.count({ where: { deletedAt: null, fcmToken: { not: null } } }),
    prisma.driver.count({ where: { deletedAt: null, fcmToken: { not: null } } }),
  ]);
  return { pasajeros, conductores };
}

export interface ResultadoAvisoMasivo {
  intentados: number;
  enviados: number;
  fallidos: number;
}

/**
 * Manda el aviso a todas las cuentas vivas con token del público elegido, de
 * 20 en 20 para no saturar Firebase. Un token que Google declara inservible se
 * borra, como en cualquier envío. `null` con minutos = hay que esperar.
 */
export async function enviarAvisoMasivo(
  aviso: AvisoValido,
  ahora = Date.now(),
): Promise<ResultadoAvisoMasivo | { esperarMin: number }> {
  const esperarMin = minutosParaReenviar(aviso.publico, _ultimoAvisoMasivo, ahora);
  if (esperarMin > 0) return { esperarMin };
  _ultimoAvisoMasivo[aviso.publico] = ahora;

  const destinos: Array<{ quien: 'driver' | 'user'; id: string; token: string }> = [];
  if (esGrupo(aviso.publico)) {
    for (const u of (await clientesPorGrupo())[aviso.publico]) {
      if (u.fcmToken) destinos.push({ quien: 'user', id: u.id, token: u.fcmToken });
    }
  } else if (aviso.publico !== 'conductores') {
    const us = await prisma.user.findMany({
      where: { deletedAt: null, fcmToken: { not: null } },
      select: { id: true, fcmToken: true },
    });
    for (const u of us) destinos.push({ quien: 'user', id: u.id, token: u.fcmToken! });
  }
  if (aviso.publico === 'conductores' || aviso.publico === 'todos') {
    const ds = await prisma.driver.findMany({
      where: { deletedAt: null, fcmToken: { not: null } },
      select: { id: true, fcmToken: true },
    });
    for (const d of ds) destinos.push({ quien: 'driver', id: d.id, token: d.fcmToken! });
  }

  const payload: PushPayload = {
    title: aviso.titulo,
    body: aviso.cuerpo,
    data: { type: 'aviso_general' },
  };
  let enviados = 0;
  let fallidos = 0;
  for (let i = 0; i < destinos.length; i += 20) {
    const lote = destinos.slice(i, i + 20);
    const rs = await Promise.all(lote.map(async (d) => {
      const r = await _sendToToken(
        d.token, payload, `${d.quien}=${d.id} type=aviso_general`,
        d.quien === 'driver' ? 'conductor' : 'cliente',
      );
      if (r === 'muerto') await _olvidarToken(d.quien, d.id, d.token);
      return r;
    }));
    for (const r of rs) {
      if (r === 'ok' || r === 'mock') enviados++; else fallidos++;
    }
  }
  console.log(`[Push] Aviso masivo (${aviso.publico}): ${enviados} enviados, ${fallidos} fallidos de ${destinos.length}`);
  return { intentados: destinos.length, enviados, fallidos };
}
