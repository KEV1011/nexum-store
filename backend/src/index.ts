import { isSmsConfigured } from './services/sms.service';
import { recordarCobroDeComision } from './services/cobro-comision.service';
import { sectoresTaxi } from './lib/sector-taxi';
import { leerSectores } from './lib/tarifa-domicilio-distancia';
import { domicilioPorDistancia, lluviaHastaCuando } from './services/domicilio-distancia.service';
import { modoTelefonoCliente } from './lib/acceso-telefono';
import { modoDomicilio } from './lib/tarifa-domicilio';
import 'dotenv/config';
// ANTES que cualquier fichero de rutas: parchea el Router para que un handler
// `async` que lance acabe en el manejador de errores global en vez de dejar la
// petición sin respuesta. Ver lib/async-routes.ts.
import './lib/async-routes';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import http from 'http';
import path from 'path';
import { WebSocketServer } from 'ws';
import pinoHttp from 'pino-http';

import { PORT, CORS_ORIGIN, INTERCITY_SIMULATE, PORTAL_BASE_URL } from './config/constants';
import { setupWebSocket } from './websocket/ws.handler';
import { scheduleDocumentExpiryChecks, docKillSwitchEnforced } from './services/document-expiry.service';
import { logger } from './lib/logger';
import { initSentry, captureError } from './lib/sentry';
import { intermunicipalAbierto } from './lib/intermunicipal-abierto';
import { globalLimiter, authLimiter } from './middleware/rate-limit.middleware';
import { prisma } from './lib/prisma';
import { pagoEnLineaDisponible } from './services/payment.service';
import { isSmsSenderConfigured } from './services/sms.service';
import { otpMode, otpEnRiesgo, demoRevisionActiva } from './services/otp.service';
import { configRecargos, sobreDelDecreto } from './lib/tarifa-decreto';
import { modoTarifaTaxi, tarifaServicioTaxi } from './lib/tarifa-categoria';
import { existsSync } from 'fs';

/// Marca que deja el arranque cuando `prisma migrate deploy` falla.
const MARCA_MIGRACIONES = '/tmp/nexum-migraciones-fallaron';
function migracionesFallaron(): boolean {
  try {
    return existsSync(MARCA_MIGRACIONES);
  } catch {
    return false;
  }
}
import { kycProviderName, kycEnforced, estadoPiloto } from './services/kyc.service';
import { pruneRateLimits } from './services/fraud.service';
import { pruneSafetyState, sweepOfflineDrivers } from './services/safety-alerts.service';
import { despacharProgramados } from './services/client.service';
import {
  activarReservas, liberarReservasIncumplidas, recordarReservas,
} from './services/reservas.service';
import { purgeOldTrackPoints, pruneTrackState } from './services/track.service';
import { rescatarDespacho, BARRIDO_MS } from './services/dispatch-recovery.service';
import { warmMunicipalities } from './services/municipality.service';
import { ocrProviderName } from './services/ocr.service';
import { modoCartaOcr } from './services/carta-ocr.service';
import { modoCartaIa } from './services/carta-ia.service';
import { backgroundProviderName } from './services/background-check.service';
import { legalConsentEnforced } from './services/legal.service';
import { exigirCodigoAbordaje } from './lib/codigo-abordaje';
import { contactoLegalConfigurado } from './lib/contacto';
import { exigirDocumentoDePasajero } from './lib/pasajeros-tiquete';
import { exigirRemitente, VERSION_LISTA_NO_ADMITIDA } from './lib/remitente';
import { whatsappMode } from './services/whatsapp.service';
import { purgarEnlacesMagicos } from './services/enlace-magico.service';
import { exigeMayoriaDeEdad } from './lib/alcohol';
import { modoPush } from './services/push.service';
import { modoMapas } from './services/geo.service';
import { purgarAvisosDeReserva } from './services/reservas.service';

import authRouter from './routes/auth.routes';
import driverRouter from './routes/driver.routes';
import tripsRouter from './routes/trips.routes';
import earningsRouter from './routes/earnings.routes';
import businessRouter from './routes/business.routes';
import clientRouter from './routes/client.routes';
import { modoAccesoSocial } from './services/acceso-social.service';
import webhooksRouter from './routes/webhooks.routes';
import paymentRouter from './routes/payment.routes';
import safetyRouter from './routes/safety.routes';
import adminRouter from './routes/admin.routes';
import operatorRouter from './routes/operator.routes';
import geoRouter from './routes/geo.routes';
import legalRouter from './routes/legal.routes';
import menuRouter from './routes/menu.routes';

// Crash reporting (no-op sin SENTRY_DSN).
initSentry();

// ─── Express App ──────────────────────────────────────────────────────────────

const app = express();

// Detrás del proxy de Render: confiar en el primer proxy para que req.ip (y por
// tanto el rate-limiting) use la IP real del cliente desde X-Forwarded-For.
app.set('trust proxy', 1);

// Logging estructurado de cada request (omite el health-check, muy ruidoso).
app.use(
  pinoHttp({
    logger,
    autoLogging: { ignore: (req) => req.url === '/health' },
  }),
);

// Headers de seguridad (X-Content-Type-Options, X-Frame-Options, HSTS, etc.).
// CSP apagado: el panel /admin es HTML embebido con scripts inline y los
// portales sirven imágenes de /uploads desde otros orígenes.
app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: CORS_ORIGIN }));
// Límite explícito de cuerpo. Sin él express.json() acepta 100 kB por defecto:
// nadie lo había notado, pero el número tiene que ser una decisión y no una
// casualidad de la librería. Ningún endpoint JSON de esta API necesita más de
// unos pocos kB — las fotos van por multipart con su propio límite (upload.ts).
//
// La excepción es la carga masiva del catálogo: el CSV viaja como texto dentro
// del JSON y un supermercado con miles de productos pasa del megabyte. Se le da
// su propio límite en vez de subir el de toda la API, que es lo que convierte
// un límite en un adorno.
// El webhook de WhatsApp necesita el cuerpo CRUDO: su firma se calcula sobre
// los bytes exactos que mandó Meta, y volver a serializar el JSON ya parseado
// daría otra firma (cambia un espacio, cambia el hash). Va montado ANTES del
// parser JSON global; express.json() se salta la petición al ver que el cuerpo
// ya fue leído.
app.use('/webhooks/whatsapp', express.raw({ type: 'application/json', limit: '256kb' }));

const CSV_CATALOGO = /^\/business\/[^/]+\/products\/csv-(preview|import)$/;
const jsonNormal = express.json({ limit: process.env['JSON_BODY_LIMIT'] ?? '64kb' });
const jsonCatalogo = express.json({ limit: process.env['JSON_CSV_LIMIT'] ?? '4mb' });
app.use((req, res, next) =>
  (CSV_CATALOGO.test(req.path) ? jsonCatalogo : jsonNormal)(req, res, next),
);

// ─── Health ───────────────────────────────────────────────────────────────────
// Registrado antes de los limitadores para que el health-check nunca se limite.

const startTime = Date.now();

// Raíz amigable: la gente abre la URL del backend en el navegador y un
// "Route not found" parece un servicio caído. Esto orienta sin exponer nada.
app.get('/', (_req, res) => {
  res.status(200).json({
    service: 'ZIPA API',
    status: 'ok',
    salud: '/health',
    panel: '/admin',
  });
});

app.get('/health', async (_req, res) => {
  let db = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    db = true;
  } catch {
    /* DB no disponible */
  }
  // commit + modo OTP: diagnóstico remoto de producción con una sola captura
  // (¿qué build corre Render? ¿qué código de login espera?). No expone secretos:
  // solo el MODO, nunca el valor del código.
  const modes = otpMode();
  const piloto = estadoPiloto();
  res.status(200).json({
    status: 'ok',
    db,
    uptime: Math.floor((Date.now() - startTime) / 1000),
    commit: (process.env['RENDER_GIT_COMMIT'] ?? '').slice(0, 7) || 'desconocido',
    otp: modes.users,
    otpAdmin: modes.admin,
    // true = el login de producción depende de UN código fijo que vale para
    // cualquier teléfono (modo piloto autorizado con ALLOW_FIXED_OTP).
    otpRiesgo: otpEnRiesgo(),
    // Cuenta de demostración para la revisión de App Store / Play: sin ella el
    // revisor no puede entrar (login solo por SMS a un número colombiano).
    demoRevision: demoRevisionActiva(),
    // 'wompi' = el pago en línea cobra de verdad; 'apagado' = las apps solo
    // ofrecen efectivo (un botón que no cobra es motivo de rechazo).
    pagos: pagoEnLineaDisponible() ? 'wompi' : 'apagado',
    // 'simulado' = las reservas intermunicipales las responde un conductor
    // inventado, no uno real. En producción es imposible (se ignora la
    // variable), pero conviene poder verlo de un vistazo.
    intercity: INTERCITY_SIMULATE ? 'simulado' : 'conductores-reales',
    // Si se puede PEDIR algo intermunicipal. Aplazado mientras se habilitan
    // las empresas de la región; se reabre con `INTERMUNICIPAL_ABIERTO=true`.
    intermunicipal: intermunicipalAbierto() ? 'abierto' : 'aplazado',
    // SOS: 'sms' = el botón de pánico avisa de verdad al contacto de confianza.
    // 'sin-canal' = solo se registra el evento y le queda el 123. Es el
    // diagnóstico que hay que mirar ANTES de que alguien lo necesite.
    sos: isSmsSenderConfigured() ? 'sms' : 'sin-canal',
    // Diagnóstico de infraestructura: una mirada dice si las fotos sobreviven
    // al redeploy y si los push llegan con la app cerrada.
    uploads: process.env['S3_BUCKET'] ? 's3-r2' : 'disco-efimero',
    // 'credenciales-invalidas' = la variable está puesta pero Firebase no
    // inicializó (el caso real: pegar el fragmento de código de ejemplo en vez
    // del JSON de la cuenta de servicio). El detalle está en /admin → Sondeos.
    push: modoPush(),
    // 'google-rechazado' = Google responde que no (llave o facturación): sin
    // trayectos por las calles, sin buscador de direcciones y con las distancias
    // estimadas en línea recta. El detalle, en /geo/health.
    mapas: modoMapas(),
    // Entrada por WhatsApp: 'cloud-api' = el pasajero puede escribir al número
    // y recibe el enlace para pedir. 'configuracion-incompleta' avisa del caso
    // más fácil de dejar a medias — poder mandar pero no poder recibir (o al
    // revés), que se ve como un canal muerto sin ningún error en los registros.
    whatsapp: whatsappMode(),
    // ¿Se aplicaron las migraciones al arrancar? 'fallaron' significa que el
    // servidor está corriendo con un esquema que NO coincide con el código: la
    // app pedirá columnas que no existen y el usuario verá errores de Prisma.
    // Lo marca el arranque (ver el CMD del Dockerfile).
    migraciones: migracionesFallaron() ? 'fallaron' : 'ok',
    // Tarifa del taxi: 'decreto-municipal' = se cargaron los valores oficiales
    // (banderazo, $/km, carrera mínima) y el taxi cobra por ellos. 'generica' =
    // aún se usa la fórmula de la plataforma. La distinción importa: al taxi,
    // por ser tarifa regulada, nunca se le aplica multiplicador por demanda.
    tarifaTaxi: modoTarifaTaxi(),
    // Qué recargos del decreto están cargados. Sin esto, un municipio que los
    // fijó y nadie configuró se ve idéntico a uno que no los tiene.
    recargosTaxi: (() => {
      const r = configRecargos();
      const partes: string[] = [];
      if (r.nocturnoValor > 0) partes.push(`nocturno-desde-${r.nocturnoDesdeHora}h`);
      if (r.dominicalValor > 0) partes.push('dominical-festivo');
      return partes.length > 0 ? partes.join('+') : 'sin-configurar';
    })(),
    // Los NÚMEROS de la tarifa del taxi, no solo el modo: con el modo solo se
    // sabía que había una tarifa cargada, no si era la de este año.
    tarifaTaxiValores: (() => {
      const s = sobreDelDecreto();
      const r = configRecargos();
      return {
        minima: s?.minimo ?? null,
        maxima: s?.maximo ?? null,
        escalones: s?.escalones ?? [],
        kmTope: s?.kmTope ?? null,
        recargoNocturno: r.nocturnoValor,
        recargoDominical: r.dominicalValor,
        tarifaServicio: tarifaServicioTaxi(),
      };
    })(),
    // KYC: qué proveedor de identidad corre y si el gating bloquea el "conectarse".
    kyc: kycProviderName(),
    kycEnforce: kycEnforced(),
    // Si un pedido con licor se rechaza sin la casilla de mayor de edad.
    alcoholExigeMayoria: exigeMayoriaDeEdad(),
    // Kill-switch documental: 'activo' = documentos vencidos bloquean el match.
    docKillSwitch: docKillSwitchEnforced() ? 'activo' : 'apagado',
    // OCR y antecedentes (env-gated): qué proveedor corre cada uno.
    ocr: ocrProviderName(),
    // Leer la carta de un restaurante de una foto es OTRA capacidad que se
    // contrata aparte del OCR de documentos: se publica por separado para que
    // no se crea que activar una activa la otra.
    cartaFoto: modoCartaOcr(),
    // El agente que revisa la carta leída: apagado | anthropic | anthropic-sin-llave | anthropic-rechazada.
    cartaIA: modoCartaIa(),
    // Domicilio de los pedidos a comercios: fijo de ZIPA o el de cada local.
    domicilio: domicilioPorDistancia() ? 'por-distancia' : modoDomicilio(),
    // Recargo por lluvia encendido desde el panel (se apaga solo).
    lluvia: lluviaHastaCuando() ? 'activa' : 'apagada',
    // Cuántos sectores del decreto tiene marcados el taxi (TAXI_SECTORES).
    sectoresTaxi: sectoresTaxi().length,
    // Barrios con precio mínimo del domicilio (DOMICILIO_SECTORES). Cero con
    // la variable puesta = el texto no se entendió.
    sectoresDomicilio: leerSectores(process.env['DOMICILIO_SECTORES']).length,
    // Cortar el conectarse por comisión vencida (COMISION_BLOQUEO).
    comisionBloqueo: process.env['COMISION_BLOQUEO'] === 'true' ? 'activo' : 'apagado',
    // Qué botones de acceso existen: «google+apple», «google» o «apagado».
    accesoSocial: modoAccesoSocial(),
    // ¿La app del pasajero ofrece entrar con número? (lib/acceso-telefono)
    telefonoCliente: modoTelefonoCliente(process.env['CLIENT_PHONE_LOGIN'], isSmsConfigured()),
    background: backgroundProviderName() === 'none' ? 'apagado' : backgroundProviderName(),
    // Clickwrap legal: 'activo' = el registro exige aceptar términos.
    legalConsent: legalConsentEnforced() ? 'activo' : 'apagado',
    // `exigido` = sin el código del pasajero no arranca ningún viaje.
    // `si-se-envia` = el código se comprueba cuando la app lo manda; las apps
    // viejas del conductor siguen pudiendo iniciar sin él.
    codigoAbordaje: exigirCodigoAbordaje() ? 'exigido' : 'si-se-envia',
    // Planilla del pasaje: 'activo' = no se reserva sin el documento de cada
    // pasajero. Se enciende cuando los APK nuevos estén repartidos; antes
    // dejaría sin reservar a quien no haya actualizado.
    pasajerosConDocumento: exigirDocumentoDePasajero() ? 'activo' : 'apagado',
    // Si se exige remitente identificado y declaración de contenido para
    // enviar. Se publica para que no se quede encendido —o apagado— sin
    // querer: desde fuera los dos casos se ven igual.
    envioConRemitente: exigirRemitente() ? 'activo' : 'apagado',
    listaNoAdmitida: VERSION_LISTA_NO_ADMITIDA,
    // Canal de atención al titular. 'sin-configurar' significa que la política
    // de privacidad publicada remite al soporte DENTRO de la app, y eso es
    // circular: quien la desinstaló no puede pedir que borremos sus datos.
    // Play lo exige accesible sin instalar y la Ley 1581 obliga a publicarlo.
    contactoLegal: contactoLegalConfigurado() ? 'publicado' : 'sin-configurar',
    // De aquí salen los enlaces que se le entregan a cada negocio. Va en
    // claro y no como «configurado/sin-configurar» porque el fallo típico no
    // es que falte: es que apunte a un portal que ya no se actualiza, y eso
    // solo se ve leyendo la URL.
    portal: PORTAL_BASE_URL,
    // Piloto: si está activo, el despacho ignora la verificación. Caduca solo
    // — la fecha y los días restantes van aquí para que no se olvide encendido.
    pilotSkipVerification: piloto.activo,
    pilotSkipVerificationUntil: piloto.hasta,
    pilotSkipVerificationDaysLeft: piloto.diasRestantes,
  });
});

// ─── Rate limiting ─────────────────────────────────────────────────────────────
// Estricto en autenticación/OTP; global (generoso) en el resto.

app.use(['/auth', '/client/auth', '/admin/auth', '/operator/auth', '/legal/takedown'], authLimiter);
app.use(globalLimiter);

// ─── Routes ───────────────────────────────────────────────────────────────────

app.use('/auth', authRouter);
app.use('/driver', driverRouter);
app.use('/trips', tripsRouter);
app.use('/earnings', earningsRouter);
app.use('/business', businessRouter);
app.use('/client', clientRouter);
app.use('/webhooks', webhooksRouter);
app.use('/payment', paymentRouter);
app.use('/safety', safetyRouter);
app.use('/admin', adminRouter);
app.use('/operator', operatorRouter);
app.use('/geo', geoRouter);
app.use('/legal', legalRouter);
// La carta pública del local: el QR de la mesa entra por aquí, sin cuenta.
app.use('/carta', menuRouter);

// Serve uploaded driver documents (protected path — no directory listing).
const uploadsDir = path.resolve(process.cwd(), 'uploads');
app.use('/uploads', express.static(uploadsDir, { index: false, dotfiles: 'deny' }));

// ─── 404 Catch-all ───────────────────────────────────────────────────────────

app.use((_req, res) => {
  res.status(404).json({ success: false, error: 'Route not found' });
});

// ─── Manejador de errores global (red de seguridad) ────────────────────────────

app.use(
  (
    err: Error,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ): void => {
    req.log.error({ err }, 'Unhandled request error');
    captureError(err);
    if (res.headersSent) {
      next(err);
      return;
    }
    res.status(500).json({ success: false, error: 'Internal server error' });
  },
);

// ─── Errores a nivel de proceso (no tumban el server en silencio) ──────────────

process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'Unhandled promise rejection');
  captureError(reason);
});
process.on('uncaughtException', (err) => {
  logger.error({ err }, 'Uncaught exception');
  captureError(err);
});

// ─── HTTP + WebSocket Server ──────────────────────────────────────────────────

const server = http.createServer(app);
// maxPayload: ningún mensaje legítimo de esta API pasa de unos pocos kB (el
// mayor es un fix GPS con metadatos). Sin tope, `ws` acepta 100 MB por trama y
// una sola conexión podría reservar esa memoria antes de que nadie la valide.
const wss = new WebSocketServer({ server, maxPayload: 32 * 1024 });
setupWebSocket(wss);

server.listen(PORT, () => {
  logger.info(
    { port: PORT, env: process.env['NODE_ENV'] ?? 'development' },
    'ZIPA API + WebSocket escuchando',
  );
  scheduleDocumentExpiryChecks();
  // Carga la tabla de municipios para que el cálculo de rutas no arranque frío.
  void warmMunicipalities();
  // Purga periódica del mapa en memoria del rate-limit por cliente (antifraude).
  setInterval(pruneRateLimits, 5 * 60 * 1000).unref();
  // A las 8 a. m. (hora Colombia) se le recuerda a quien deba comisión de días
  // anteriores que hoy de 8 a 10 toca pagarla. Corre cada 5 min; avisa una vez.
  setInterval(() => void recordarCobroDeComision().catch(() => undefined), 5 * 60 * 1000).unref();
  setInterval(pruneSafetyState, 10 * 60 * 1000).unref();
  setInterval(pruneTrackState, 30 * 60 * 1000).unref();
  // Retención del rastro GPS: la tabla crece con cada viaje, así que se poda
  // una vez al día (TRACK_RETENTION_DAYS). Se corre una vez al arrancar por si
  // el proceso se reinicia a diario y el timer nunca llega a cumplirse.
  void purgeOldTrackPoints();
  setInterval(() => void purgeOldTrackPoints(), 24 * 60 * 60 * 1000).unref();
  // Enlaces de WhatsApp ya vencidos: un código gastado no prueba nada que no
  // esté en el registro del mensaje, y la tabla crecería con cada «hola».
  setInterval(() => void purgarEnlacesMagicos(), 24 * 60 * 60 * 1000).unref();
  // El registro de a quién se avisó de cada reserva. Es operación, no historia.
  void purgarAvisosDeReserva();
  setInterval(() => void purgarAvisosDeReserva(), 24 * 60 * 60 * 1000).unref();
  // Conductor que desaparece con mercancía en curso. Es la ÚNICA alerta que no
  // puede nacer del heartbeat: aquí el problema es que el heartbeat dejó de
  // llegar, así que hace falta ir a buscarlo.
  setInterval(() => void sweepOfflineDrivers(), 60 * 1000).unref();
  // Viajes reservados: cada minuto se mira a cuáles les toca salir a buscar.
  // Es un barrido y no un temporizador por viaje porque un `setTimeout` se
  // pierde en cada despliegue, y el viaje de mañana a las 8 se quedaría
  // esperando para siempre.
  setInterval(() => void despacharProgramados(), 60 * 1000).unref();
  // Y su gemelo para las reservas que un conductor ya apartó: a esas no se les
  // busca a nadie, se le avisa al que se comprometió. El segundo barrido es la
  // red de seguridad — pasada la hora, el que no apareció pierde la reserva y
  // el viaje sale a buscar como uno normal, que es lo único honesto que se
  // puede hacer con un pasajero que se confió.
  setInterval(() => {
    // El recordatorio va PRIMERO: a media hora de la carrera se avisa a los
    // dos, que es lo que permite organizarse. La activación (quince minutos)
    // es otra cosa y dice «sal ya».
    void recordarReservas();
    void activarReservas();
    void liberarReservasIncumplidas();
  }, 60 * 1000).unref();
  // Rescate del despacho: los ciclos de oferta viven en memoria, así que un
  // redeploy los deja huérfanos y el cliente se queda mirando "buscando
  // conductor" para siempre. Se revisa al arrancar y se repite periódicamente
  // por si un ciclo se pierde sin que el proceso llegue a morir.
  void rescatarDespacho();
  setInterval(() => void rescatarDespacho(), BARRIDO_MS).unref();
});

// ─── Apagado ordenado ─────────────────────────────────────────────────────────
//
// Render manda SIGTERM y espera un poco antes de matar el proceso. Sin
// atenderlo, ese margen se desperdicia: las peticiones en vuelo se cortan a
// media respuesta y los sockets mueren sin decir nada — un `trip_status` que
// viajaba en ese instante se pierde y el viaje queda desincronizado.
//
// Aquí se aprovecha: se avisa a los sockets para que reconecten cuando vuelva
// el servicio, se deja terminar lo que ya estaba en curso y se suelta la base.

let apagando = false;

async function apagarOrdenadamente(senal: string): Promise<void> {
  if (apagando) return; // SIGTERM y SIGINT pueden llegar juntos.
  apagando = true;
  logger.info({ senal }, 'Apagando ordenadamente');

  // 1. Dejar de aceptar conexiones nuevas, sin cortar las que ya se atienden.
  server.close(() => logger.info('HTTP cerrado'));

  // 2. Avisar a los clientes conectados. Un cierre limpio con motivo hace que
  //    las apps reconecten enseguida en vez de esperar a que expire el socket.
  for (const ws of wss.clients) {
    try {
      ws.send(JSON.stringify({ type: 'server_restarting' }));
      ws.close(1012, 'server restart'); // 1012 = Service Restart
    } catch {
      /* el socket ya estaba roto */
    }
  }

  // 3. Margen para que salgan las respuestas en curso, y soltar la base.
  setTimeout(() => {
    void prisma.$disconnect().finally(() => process.exit(0));
  }, Number(process.env['SHUTDOWN_GRACE_MS'] ?? 5000)).unref();
}

process.on('SIGTERM', () => void apagarOrdenadamente('SIGTERM'));
process.on('SIGINT', () => void apagarOrdenadamente('SIGINT'));

export default app;
