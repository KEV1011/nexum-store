import { AlcoholError } from '../lib/alcohol';
import { metodoDeCompra } from '../lib/comercio-no-reclamado';
import { ContactoError, contactoParaCliente } from '../services/contacto-servicio.service';
import { ciudadesAbiertas, ciudadQueOpera } from '../services/municipality.service';
import { anotarCiudad, anotarCiudadSiHaySesion, clienteDeSesion } from '../services/uso-cliente.service';
import { CambioEntregaError, cambiarEntrega, cotizarCambioEntrega } from '../services/cambio-entrega.service';
import { isSmsConfigured } from '../services/sms.service';
import { telefonoClienteActivo } from '../lib/acceso-telefono';
import express, { Router, type RequestHandler } from 'express';
import { clientAuthMiddleware } from '../middleware/client-auth.middleware';
import { pedidosEnMesaDelCliente } from '../services/mesa.service';
import { clientRequestRateLimit } from '../middleware/client-rate-limit.middleware';
import { legalConsentEnforced, recordConsent, hasCurrentConsent } from '../services/legal.service';
import { OtpRateLimitError } from '../services/otp.service';
import { canjearEnlaceMagico, EnlaceMagicoError } from '../services/enlace-magico.service';
import {
  AccesoError,
  configAcceso,
  entrarConProveedor,
  proveedoresDe,
  vincularProveedor,
  type Proveedor,
} from '../services/acceso-social.service';
import {
  sendClientOtp,
  verifyClientOtp,
  getClientBusinesses,
  getClientBusinessById,
  cotizarEnvio,
  placeClientOrder,
  getClientOrders,
  getClientOrderById,
  cancelClientOrder,
  rateClientOrder,
  recalcularReputacionNegocio,
  rateClientTrip,
  requestClientTrip,
  getActiveClientTrip,
  getClientTripHistory,
  getClientTripRaw,
  getClientTripSnapshot,
  cancelClientTrip,
  getClientNameByPhone,
  getClientById,
  getClientProfile,
  updateClientProfile,
} from '../services/client.service';
import { documentUpload, fileToUrl } from '../lib/upload';
import {
  AccountDeletionError,
  borrarCuentaCliente,
  motivoBloqueoCliente,
} from '../services/account-deletion.service';
import { crearReporte, bloquear, desbloquear, listarBloqueos } from '../services/moderacion.service';
import { ReporteInvalido, motivosParaApps } from '../lib/reportes';
import {
  createFreightRequest,
  listClientFreights,
  cancelClientFreight,
  FreightError,
  CreateFreightDTO,
} from '../services/freight.service';
import { registerClientFcmToken } from '../services/push.service';
import {
  createRideRequest,
  getActiveClientRide,
  getRideById,
  getChatHistory,
  RideNegotiationError,
} from '../services/ride-negotiation.service';
import { getDriverPublicProfile } from '../services/driver-profile.service';
import { recogerEnTaquilla } from '../services/encomiendas.service';
import {
  comprarEnComercio, CompraError,
} from '../services/comercio-no-reclamado.service';
import { getMunicipality, plazaDeCoordenadas } from '../services/municipality.service';
import { avisosPara } from '../services/avisos-generales.service';
import { campanasVigentesParaCliente } from '../services/campana.service';
import { getCampaignShowcase } from '../services/business.service';
import {
  searchPooledTrips,
  getPooledTripById,
  tipoDeSalida,
  bookSeats,
  cancelSeatBooking,
  rateSeatBooking,
  cotizarCuponDePasaje,
  getClientBookings,
  buscarPuestosUrbanos,
  plazaDelPasajero,
  topeDelPuestoUrbano,
  publicarPuestoDePasajero,
  listarMisPuestosUrbanos,
  listarMisViajesDePuesto,
  cancelarMiPuestoUrbano,
  PooledTripError,
} from '../services/intercity-pool.service';
import {
  requestClientErrand, cotizarMandado,
  getActiveClientErrand,
  getClientErrandById,
  listClientErrands,
  cancelClientErrand,
  rateClientErrand,
  reabrirBusquedaMandado,
  anclaDeMandadoNuevo,
} from '../services/errand.service';
import {
  CobroCambioError, NoRecibidoError, cancelarConCobro, cancelarViajeConCobro, reportarPagoDeSaldo, saldoPendiente,
} from '../services/no-recibido.service';
import { sendPushToClient } from '../services/push.service';
import { clienteSinDeuda } from '../middleware/saldo-pendiente.middleware';
import { puntoValido } from '../lib/punto-mandado';
import { startErrandMatchingCycle, getNearbyDriverPositions, cancelSearchRetry } from '../services/matching.service';
import {
  requestIntercityBooking,
  confirmIntercityBooking,
  rejectIntercityOffer,
  cancelIntercityBooking,
  getActiveIntercityBooking,
  getIntercityBookingById,
  getIntercityHistory,
  rateIntercityBooking,
  IntercityError,
} from '../services/intercity.service';
import {
  getIntercityRoute,
  INTERCITY_REMOVE_CAP,
  INTERCITY_DUAL_MODEL,
  ERRAND_SERVICE_FEE,
} from '../config/constants';
import {
  createPaymentLink,
  getPaymentByReference,
  pagoEnLineaDisponible,
  reconcilePayment,
} from '../services/payment.service';
import { metodosDisponibles } from '../lib/metodos-pago';
import { motivoParaNoPedirIntermunicipal, motivoParaNoReservarPuesto } from '../lib/intermunicipal-abierto';
import { ELOGIOS_AL_CONDUCTOR, MAX_ELOGIOS_POR_VIAJE } from '../lib/elogios';
import { requestTripTip, requestOrderTip, TipError } from '../services/tip.service';
import {
  getClientPromoOverview,
  validatePromo,
  redeemPromo,
  canjearEnPedidoReciente,
  redeemReferral,
  PromoError,
} from '../services/promo.service';
import { getFareEstimate } from '../services/surge.service';
import { getTripOptions } from '../services/trip-options.service';
import { getTripChat, postTripChatPhoto, TripChatError } from '../services/trip-chat.service';
import {
  getClientKyc,
  setClientSelfie,
  submitClientKyc,
  ClientKycError,
} from '../services/client-kyc.service';
import {
  createTicket,
  listTicketsFor,
  getTicketDetail,
  addRequesterMessage,
  SupportError,
} from '../services/support.service';
import {
  RequestClientErrandDTO,
  RequestIntercityDTO,
  BookSeatsDTO,
  IntercityCity,
  PublishPassengerSeatDTO,
} from '../types';
import { registrarRespuestaPasajero } from '../services/safety-alerts.service';
const router = Router();

// ─── Auth ─────────────────────────────────────────────────────────────────────

router.post('/auth/send-otp', async (req, res) => {
  const { phone } = req.body as { phone?: string };
  if (!phone) { res.status(400).json({ success: false, error: 'phone is required' }); return; }
  try {
    await sendClientOtp(phone);
    res.json({ success: true, data: { success: true } });
  } catch (err) {
    const status = err instanceof OtpRateLimitError ? 429 : 400;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Error sending OTP' });
  }
});

router.post('/auth/verify-otp', async (req, res) => {
  const { phone, otp, acceptedTerms } = req.body as {
    phone?: string; otp?: string; acceptedTerms?: unknown;
  };
  if (!phone || !otp) { res.status(400).json({ success: false, error: 'phone and otp are required' }); return; }
  try {
    const result = await verifyClientOtp(phone, otp);
    // Clickwrap del cliente: verify-otp también CREA la cuenta. Con enforcement
    // activo se exige aceptación explícita salvo que ya conste la versión
    // vigente (login de un usuario que ya aceptó antes).
    if (legalConsentEnforced() && acceptedTerms !== true) {
      const already = await hasCurrentConsent('user', result.client.id);
      if (!already) {
        res.status(403).json({
          success: false,
          error: 'Debes aceptar los Términos y Condiciones y la Política de Privacidad para continuar.',
          code: 'legal_consent_required',
        });
        return;
      }
    }
    if (acceptedTerms === true) {
      void recordConsent('user', result.client.id, req.ip).catch(() => undefined);
    }
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(401).json({ success: false, error: err instanceof Error ? err.message : 'Verification failed' });
  }
});

/**
 * Canje del enlace que llegó por WhatsApp.
 *
 * El código NO es una sesión: es un vale de un solo uso y de quince minutos
 * que la app cambia aquí por el token de siempre. Por eso puede viajar en una
 * URL de un chat — y aun así va detrás del `#`, que no llega al servidor.
 *
 * Va bajo `/client/auth`, así que hereda el `authLimiter` que index.ts monta
 * sobre ese prefijo: probar códigos a lo bruto se corta ahí.
 */
// ── Entrar con Google o Apple ────────────────────────────────────────────────
// Ver acceso-social.service: se entra por el `sub` firmado por el proveedor,
// nunca por el correo. Todo bajo `/client/auth`, así que hereda el
// `authLimiter` de index.ts.

/** Qué botones mostrar. Sin configuración, ninguno: la app no los pinta. */
router.get('/auth/providers', (_req, res) => {
  const c = configAcceso();
  res.json({
    success: true,
    data: {
      google: c.google ? { clientId: c.google.clientId } : null,
      apple: c.apple ? { web: c.apple.web } : null,
      // Ver lib/acceso-telefono: sin Twilio el SMS no llega y la app lo esconde.
      telefono: telefonoClienteActivo(process.env['CLIENT_PHONE_LOGIN'], isSmsConfigured()),
    },
  });
});

async function _responderAcceso(
  req: express.Request,
  res: express.Response,
  proveedor: Proveedor,
  token: unknown,
  nombre: string | null,
): Promise<void> {
  try {
    const result = await entrarConProveedor(proveedor, String(token ?? ''), nombre);
    const acepto = (req.body as { acceptedTerms?: unknown }).acceptedTerms === true;
    // Mismo clickwrap que el login por código: entrar también CREA la cuenta.
    if (legalConsentEnforced() && !acepto && !(await hasCurrentConsent('user', result.client.id))) {
      res.status(403).json({
        success: false,
        error: 'Debes aceptar los Términos y Condiciones y la Política de Privacidad para continuar.',
        code: 'legal_consent_required',
      });
      return;
    }
    if (acepto) void recordConsent('user', result.client.id, req.ip).catch(() => undefined);
    res.json({ success: true, data: { token: result.token, client: result.client } });
  } catch (err) {
    const status = err instanceof AccesoError ? err.status : 500;
    if (status === 500) console.error('[AccesoSocial]', err);
    res.status(status).json({
      success: false,
      error: err instanceof AccesoError ? err.message : 'No pudimos iniciar sesión. Intenta de nuevo.',
    });
  }
}

router.post('/auth/google', async (req, res) => {
  const { idToken } = req.body as { idToken?: unknown };
  await _responderAcceso(req, res, 'google', idToken, null);
});

router.post('/auth/apple', async (req, res) => {
  const { identityToken, givenName, familyName } = req.body as {
    identityToken?: unknown; givenName?: unknown; familyName?: unknown;
  };
  // Apple da el nombre SOLO la primera vez y fuera del token; se usa
  // únicamente al crear la cuenta.
  const nombre = [givenName, familyName]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join(' ');
  await _responderAcceso(req, res, 'apple', identityToken, nombre || null);
});

/**
 * La vuelta de Apple en ANDROID. Allí no hay Apple nativo: la app abre la
 * página de Apple en una pestaña, Apple publica (form_post) el resultado AQUÍ,
 * y esto lo devuelve a la app con el esquema `signinwithapple://`, que el
 * paquete `sign_in_with_apple` escucha. No abre sesión ni toca la base: solo
 * reenvía. Quien verifica el token es `POST /auth/apple`.
 */
router.post('/auth/apple/callback', express.urlencoded({ extended: false, limit: '20kb' }), (req, res) => {
  const cuerpo = req.body as Record<string, unknown>;
  const params = new URLSearchParams();
  for (const k of ['code', 'id_token', 'state', 'user', 'error']) {
    const v = cuerpo[k];
    if (typeof v === 'string') params.set(k, v);
  }
  const paquete = (process.env['APP_ANDROID_PACKAGE'] ?? 'com.zipa.cliente').trim();
  res.redirect(303, `intent://callback?${params.toString()}#Intent;package=${paquete};scheme=signinwithapple;end`);
});

/** Con qué se puede entrar a ESTA cuenta (para la pantalla de Cuenta). */
router.get('/auth/linked', clientAuthMiddleware, async (req, res) => {
  res.json({ success: true, data: await proveedoresDe(req.clientId!) });
});

/** Vincular Google/Apple a la cuenta en la que ya se está. */
router.post('/auth/link/:proveedor', clientAuthMiddleware, async (req, res) => {
  const p = req.params['proveedor'];
  if (p !== 'google' && p !== 'apple') {
    res.status(404).json({ success: false, error: 'Proveedor desconocido' });
    return;
  }
  const b = req.body as { idToken?: unknown; identityToken?: unknown };
  try {
    await vincularProveedor(req.clientId!, p, String((p === 'google' ? b.idToken : b.identityToken) ?? ''));
    res.json({ success: true, data: await proveedoresDe(req.clientId!) });
  } catch (err) {
    const status = err instanceof AccesoError ? err.status : 500;
    if (status === 500) console.error('[AccesoSocial] vincular', err);
    res.status(status).json({
      success: false,
      error: err instanceof AccesoError ? err.message : 'No se pudo vincular. Intenta de nuevo.',
    });
  }
});

router.post('/auth/magic-link', async (req, res) => {
  const { code } = req.body as { code?: string };
  if (!code) {
    res.status(400).json({ success: false, error: 'Falta el código del enlace' });
    return;
  }
  try {
    const result = await canjearEnlaceMagico(code);
    res.json({ success: true, data: result });
  } catch (err) {
    const codigo = err instanceof EnlaceMagicoError ? err.codigo : 'enlace-inexistente';
    res.status(401).json({
      success: false,
      error: err instanceof Error ? err.message : 'Enlace no válido',
      code: codigo,
    });
  }
});

// ─── Perfil ───────────────────────────────────────────────────────────────────

// GET /client/config — qué puede ofrecer la app hoy. Público: no hay nada
// sensible y la app lo consulta antes de pintar el selector de pago.
//
// Existe por el pago en línea: sin llaves de Wompi el botón "Pagar en línea"
// llevaba a un checkout que no cobra nada. Un botón que no hace lo que dice es
// motivo de rechazo en la revisión de las tiendas, y una mentira al usuario.
router.get('/config', (_req, res) => {
  res.json({
    success: true,
    data: {
      pagoEnLinea: pagoEnLineaDisponible(),
      // Los métodos que la app debe mostrar, en orden, con su texto. Va el
      // texto y no solo el identificador para que la etiqueta viva en un solo
      // sitio: si la app trajera la suya, añadir un método aquí dejaría un
      // hueco en blanco en los teléfonos que no se hayan actualizado.
      //
      // `metodosPago` (solo los identificadores) se mantiene para las apps ya
      // instaladas, que es lo que leen.
      metodosPago: metodosDisponibles(pagoEnLineaDisponible()).map((m) => m.valor),
      metodosDePago: metodosDisponibles(pagoEnLineaDisponible()).map((m) => ({
        valor: m.valor,
        etiqueta: m.etiqueta,
        detalle: m.detalle,
        quienCobra: m.quienCobra,
      })),
      // Lo que el pasajero puede destacar del conductor al calificar. Viaja
      // desde aquí por lo mismo que los métodos de pago: la etiqueta vive en
      // un solo sitio, así que añadir un elogio no deja un chip sin nombre en
      // los teléfonos que no se hayan actualizado.
      elogios: ELOGIOS_AL_CONDUCTOR,
      maxElogios: MAX_ELOGIOS_POR_VIAJE,
    },
  });
});

router.get('/profile', clientAuthMiddleware, async (req, res) => {
  try {
    res.json({ success: true, data: await getClientProfile(req.clientId!) });
  } catch (err) {
    res.status(404).json({ success: false, error: err instanceof Error ? err.message : 'Usuario no encontrado' });
  }
});

router.put('/profile', clientAuthMiddleware, async (req, res) => {
  const { name, email, contactPhone } = req.body as { name?: string; email?: string; contactPhone?: string };
  try {
    res.json({ success: true, data: await updateClientProfile(req.clientId!, { name, email, contactPhone }) });
  } catch (err) {
    res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'No se pudo actualizar el perfil' });
  }
});

// ── Eliminar la cuenta ────────────────────────────────────────────────────────
// Exigido por App Store y Play: quien crea una cuenta desde la app tiene que
// poder borrarla desde la app. Ver account-deletion.service.ts para por qué se
// anonimiza en vez de borrarse (los viajes liquidados son contabilidad de
// terceros).

// GET /client/account/deletion — qué va a pasar y si se puede ahora mismo.
// La app lo consulta ANTES de mostrar el botón: enterarse de que no se puede
// después de teclear "ELIMINAR" es la peor forma de descubrirlo.
router.get('/account/deletion', clientAuthMiddleware, async (req, res) => {
  try {
    const bloqueo = await motivoBloqueoCliente(req.clientId!);
    res.json({ success: true, data: { puedeEliminar: bloqueo === null, motivo: bloqueo } });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// ─── Moderación: reportar y bloquear ─────────────────────────────────────────
//
// Apple 1.2 y la política de contenido de usuario de Play exigen las dos cosas
// en cualquier app donde la gente se escriba o publique. Ver `lib/reportes.ts`.

// GET /client/reports/reasons — el catálogo, para que la app no lo duplique.
// Si la lista viviera en las dos apps, cambiar un motivo obligaría a publicar
// versiones nuevas y durante semanas convivirían tres catálogos distintos.
router.get('/reports/reasons', clientAuthMiddleware, (_req, res) => {
  res.json({ success: true, data: motivosParaApps() });
});

// POST /client/reports — reportar un mensaje, un conductor, una reseña…
router.post('/reports', clientAuthMiddleware, async (req, res) => {
  try {
    res.json({ success: true, data: await crearReporte('client', req.clientId!, req.body ?? {}) });
  } catch (err) {
    const status = err instanceof ReporteInvalido ? 400 : 500;
    res.status(status).json({
      success: false,
      error: err instanceof Error ? err.message : 'No se pudo enviar el reporte',
    });
  }
});

// GET /client/blocks — a quién tengo bloqueado.
router.get('/blocks', clientAuthMiddleware, async (req, res) => {
  try {
    res.json({ success: true, data: await listarBloqueos('client', req.clientId!) });
  } catch {
    res.status(500).json({ success: false, error: 'No pudimos cargar tu lista.' });
  }
});

// POST /client/blocks — no volver a coincidir con este conductor.
router.post('/blocks', clientAuthMiddleware, async (req, res) => {
  try {
    await bloquear('client', req.clientId!, req.body ?? {});
    res.json({ success: true, data: { ok: true } });
  } catch (err) {
    const status = err instanceof ReporteInvalido ? 400 : 500;
    res.status(status).json({
      success: false,
      error: err instanceof Error ? err.message : 'No se pudo bloquear',
    });
  }
});

// DELETE /client/blocks/:id — desbloquear. Un bloqueo sin vuelta atrás es una
// trampa: la gente se arrepiente, y en un pueblo pequeño puede quedarse sin
// conductores por un malentendido.
router.delete('/blocks/:id', clientAuthMiddleware, async (req, res) => {
  try {
    await desbloquear('client', req.clientId!, String(req.params['id']));
    res.json({ success: true, data: { ok: true } });
  } catch {
    res.status(500).json({ success: false, error: 'No se pudo desbloquear.' });
  }
});

// DELETE /client/account — anonimiza la cuenta. Irreversible.
router.delete('/account', clientAuthMiddleware, async (req, res) => {
  try {
    res.json({ success: true, data: await borrarCuentaCliente(req.clientId!) });
  } catch (err) {
    const status = err instanceof AccountDeletionError ? 409 : 500;
    res.status(status).json({
      success: false,
      error: err instanceof Error ? err.message : 'No se pudo eliminar la cuenta',
    });
  }
});

// Sube el avatar del cliente (multipart 'file') y lo asigna al perfil.
router.post(
  '/profile/photo',
  clientAuthMiddleware,
  (req, res, next) => {
    documentUpload.single('file')(req, res, (err) => {
      if (err) {
        res.status(400).json({ success: false, error: err.message });
        return;
      }
      next();
    });
  },
  async (req, res) => {
    if (!req.file) {
      res.status(400).json({ success: false, error: 'No se recibió ninguna imagen.' });
      return;
    }
    if (!req.file.mimetype.startsWith('image/')) {
      res.status(400).json({ success: false, error: 'El avatar debe ser una imagen (JPG, PNG o WebP).' });
      return;
    }
    try {
      const updated = await updateClientProfile(req.clientId!, { avatarUrl: fileToUrl(req.file) });
      res.status(201).json({ success: true, data: updated });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error al guardar la foto de perfil';
      res.status(500).json({ success: false, error: message });
    }
  },
);

// ─── Fletes de carga (turbo/camión/mula) ──────────────────────────────────────

router.post('/freight/request', clientAuthMiddleware, clienteSinDeuda, clientRequestRateLimit, async (req, res) => {
  try {
    const freight = await createFreightRequest(req.clientId!, req.body as CreateFreightDTO);
    res.status(201).json({ success: true, data: freight });
  } catch (err) {
    const status = err instanceof FreightError ? 400 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'No se pudo publicar el flete' });
  }
});

router.get('/freight', clientAuthMiddleware, async (req, res) => {
  res.json({ success: true, data: await listClientFreights(req.clientId!) });
});

router.post('/freight/:id/cancel', clientAuthMiddleware, async (req, res) => {
  try {
    res.json({ success: true, data: await cancelClientFreight(req.clientId!, req.params['id']!) });
  } catch (err) {
    const status = err instanceof FreightError ? 400 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'No se pudo cancelar el flete' });
  }
});

// ─── Businesses ───────────────────────────────────────────────────────────────

// GET /client/servicios/:tipo/:id/contacto — a quién llamar, solo con el
// servicio en marcha. Ver `contacto-servicio.service`.
router.get('/servicios/:tipo/:id/contacto', clientAuthMiddleware, async (req, res) => {
  const tipo = req.params['tipo'];
  if (tipo !== 'trip' && tipo !== 'order' && tipo !== 'errand') {
    res.status(400).json({ success: false, error: 'Tipo de servicio desconocido.' });
    return;
  }
  try {
    res.json({ success: true, data: await contactoParaCliente(req.clientId!, tipo, req.params['id']!) });
  } catch (err) {
    const e = err instanceof ContactoError ? err : null;
    if (!e) console.error('[Contacto]', err);
    res.status(e?.status ?? 500).json({ success: false, error: e?.message ?? 'No pudimos buscar el teléfono.' });
  }
});

// GET /client/ciudades?lat&lng — dónde opera ZIPA y en cuál estás. La app solo
// enseña el selector si hay más de una.
router.get('/ciudades', async (req, res) => {
  const lat = _coordenada(req.query['lat']);
  const lng = _coordenada(req.query['lng']);
  void anotarCiudadSiHaySesion(req.headers['authorization'], lat, lng);
  const [ciudades, aqui] = await Promise.all([
    ciudadesAbiertas(),
    ciudadQueOpera(lat, lng),
  ]);
  res.json({
    success: true,
    data: {
      aqui,
      ciudades: ciudades.map((m) => ({
        slug: m.slug, name: m.name, department: m.department, lat: m.lat, lng: m.lng,
      })),
    },
  });
});

function _coordenada(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

// ?ciudad=ocana — solo los locales de esa ciudad. Sin ella (apps instaladas de
// antes) salen los de la ciudad principal.
router.get('/businesses', async (req, res) => {
  try {
    const pedida = typeof req.query['ciudad'] === 'string' ? req.query['ciudad'].trim().toLowerCase() : '';
    res.json({ success: true, data: await getClientBusinesses(pedida || null) });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

router.get('/businesses/:id', async (req, res) => {
  try {
    res.json({ success: true, data: await getClientBusinessById(req.params['id']!) });
  } catch {
    res.status(404).json({ success: false, error: 'Business not found' });
  }
});

// GET /client/avisos — lo que se mandó desde el panel y sigue vigente. No
// pide sesión, pero con ella salen además los de su grupo.
router.get('/avisos', async (req, res) => {
  try {
    res.json({ success: true, data: await avisosPara('pasajeros', new Date(), await clienteDeSesion(req.headers.authorization)) });
  } catch (err) {
    console.error('[Avisos]', err);
    res.status(500).json({ success: false, error: 'No pudimos cargar los avisos.' });
  }
});

// GET /client/campanas?lat=&lng= — las campañas que rigen AHORA en la plaza
// del cliente («Burger Show»), con al menos un producto que enseñar. La app
// las anuncia en el inicio; terminada la campaña, el anuncio se va solo.
router.get('/campanas', async (req, res) => {
  const lat = req.query['lat'] ? parseFloat(req.query['lat'] as string) : NaN;
  const lng = req.query['lng'] ? parseFloat(req.query['lng'] as string) : NaN;
  try {
    const plaza = Number.isFinite(lat) && Number.isFinite(lng)
      ? await plazaDeCoordenadas(lat, lng)
      : null;
    res.json({ success: true, data: await campanasVigentesParaCliente(plaza) });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /client/campanas/:id — los productos de la campaña de todos los locales.
// Terminada (o inexistente) responde 404: la sección deja de existir.
router.get('/campanas/:id', async (req, res) => {
  try {
    const items = await getCampaignShowcase(req.params['id']!);
    if (!items) {
      res.status(404).json({ success: false, error: 'Esta campaña ya terminó.' });
      return;
    }
    res.json({ success: true, data: items });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /client/businesses/:id/envio?lat=&lng=&lastMile=
//
// Cuánto cuesta mover el pedido a ESA dirección y cuándo llega, ANTES de
// confirmarlo. Llama a la MISMA función que cobra la caja (`cotizarEnvio`):
// sin esto la app tendría que recalcular el flete por su cuenta y acabaría
// enseñando un total y cobrando otro — el fallo que ya se pagó con la
// promoción de la tienda.
//
// Sin coordenadas responde la cotización local, que es lo que el servidor
// hará: un dato que falta no convierte el pedido en intermunicipal.
router.get('/businesses/:id/envio', async (req, res) => {
  const lat = req.query['lat'] ? parseFloat(req.query['lat'] as string) : undefined;
  const lng = req.query['lng'] ? parseFloat(req.query['lng'] as string) : undefined;
  const lastMile = req.query['lastMile'] === 'true';
  const estudiante = req.query['estudiante'] === 'true' || req.query['estudiante'] === '1';

  try {
    const biz = await getClientBusinessById(req.params['id']!);
    const envio = await cotizarEnvio(biz, {
      lat: Number.isFinite(lat) ? lat : null,
      lng: Number.isFinite(lng) ? lng : null,
      lastMile,
      estudiante,
    });
    const muni = envio.destCity ? await getMunicipality(envio.destCity) : null;
    res.json({
      success: true,
      data: {
        intercity: envio.intercity,
        destCity: envio.destCity,
        // El nombre legible lo resuelve el servidor: la app tendría que
        // adivinarlo del slug («san-jose-de-cucuta») y le saldría mal.
        destCityLabel: muni?.name ?? null,
        intercityFee: envio.intercityFee,
        deliveryFee: envio.deliveryFee,
        envioTotal: envio.envioTotal,
        lastMile: envio.lastMile,
        // Si la última milla se puede OFRECER, que no es lo mismo que si se
        // pidió: la app necesita saber si dibujar el interruptor.
        puedeUltimaMilla: envio.intercity && envio.ultimaMillaMotivo === null,
        etaMinutes: envio.etaMinutes,
        promisedAt: envio.promisedAt?.toISOString() ?? null,
        rechazo: envio.rechazo,
        // Por qué cuesta lo que cuesta: «Domicilio 4,2 km · incluye recargo
        // nocturno». Null con tarifa fija o en un envío a otra ciudad.
        domicilioDetalle: envio.domicilioDetalle ?? null,
        domicilioKm: envio.domicilioKm ?? null,
        // Tarifa de estudiante UP: lo que costaría con carnet (null = no
        // aplica a esta entrega y la app no ofrece la casilla).
        deliveryFeeEstudiante: envio.deliveryFeeEstudiante ?? null,
        tarifaEstudiante: envio.tarifaEstudiante === true,
        // El local no recibe pedidos directos (no es aliado, o no está al
        // día): el pedido sale como compra por mandado — va un repartidor de
        // ZIPA, compra en su mostrador y lo entrega. La app lo hace sola.
        comprarPorMandado: biz.claimed === false,
      },
    });
  } catch {
    res.status(404).json({ success: false, error: 'Business not found' });
  }
});

// ─── Orders (auth required) ───────────────────────────────────────────────────

router.post('/orders', clientAuthMiddleware, clienteSinDeuda, clientRequestRateLimit, async (req, res) => {
  const clientId = req.clientId!;
  // Puede faltar: las cuentas de Google/Apple nacen sin teléfono.
  const clientPhone = req.clientPhone ?? '';
  const dto = req.body as {
    businessId?: string;
    deliveryAddress?: string;
    items?: unknown[];
    // Opcionales: llegan cuando el cliente eligió la dirección de las
    // sugerencias o la marcó en el mapa. Sin ellas el pedido se crea igual.
    deliveryLat?: number;
    deliveryLng?: number;
    // Solo pesa en envíos a otra ciudad: pedir que se la lleven a la puerta en
    // destino. Sin él, el cliente la recoge en la taquilla y no se le cobra
    // domicilio.
    lastMile?: boolean;
    estudianteUP?: boolean;
    mayorDeEdad?: boolean;
    // Con qué paga. Se sanea contra el catálogo compartido dentro del
    // servicio: aquí solo se transporta.
    paymentMethod?: string;
    promoCode?: string;
  };

  if (!dto.businessId || !dto.deliveryAddress || !Array.isArray(dto.items) || dto.items.length === 0) {
    res.status(400).json({ success: false, error: 'businessId, deliveryAddress and items are required' });
    return;
  }

  try {
    const order = await placeClientOrder(clientId, clientPhone, {
      businessId: dto.businessId,
      deliveryAddress: dto.deliveryAddress,
      deliveryLat: typeof dto.deliveryLat === 'number' ? dto.deliveryLat : undefined,
      deliveryLng: typeof dto.deliveryLng === 'number' ? dto.deliveryLng : undefined,
      lastMile: dto.lastMile === true,
      estudianteUP: dto.estudianteUP === true,
      mayorDeEdad: dto.mayorDeEdad === true,
      ...(typeof dto.paymentMethod === 'string'
        ? { paymentMethod: dto.paymentMethod }
        : {}),
      ...(typeof dto.promoCode === 'string' ? { promoCode: dto.promoCode } : {}),
      // `optionIds` y `notes` viajan hasta el servicio: con los ids se
      // recalcula el precio contra el catálogo y se compone la comanda.
      items: dto.items as Array<{
        productId: string; quantity: number; unitPrice: number;
        optionIds?: string[]; optionsSummary?: string; notes?: string;
      }>,
    });
    res.status(201).json({ success: true, data: order });

    // El pedido nace PENDING: el despacho al repartidor ya NO es inmediato. Se
    // dispara cuando el restaurante ACEPTA y fija el tiempo de preparación
    // (acceptOrderByBusiness → startOrderMatchingCycle), para que el conductor
    // no espere en la puerta mientras se cocina.
  } catch (err) {
    // `code` le dice a la app que este local va por mandado de compra: la
    // app convierte el carrito sola en vez de enseñarle el rechazo al cliente.
    const code = (err as { code?: unknown }).code;
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : 'Failed to place order',
      ...(typeof code === 'string' ? { code } : {}),
    });
  }
});

router.get('/orders', clientAuthMiddleware, async (req, res) => {
  res.json({ success: true, data: await getClientOrders(req.clientId!) });
});

// GET /client/mesa/pedidos → lo que el cliente pidió en un local desde la app
// (mesa o para llevar), con el código de la carta para seguirlo y calificarlo.
// Aparte de /orders a propósito: allí viven los domicilios, con su repartidor.
router.get('/mesa/pedidos', clientAuthMiddleware, async (req, res) => {
  res.json({ success: true, data: await pedidosEnMesaDelCliente(req.clientId!) });
});

router.get('/orders/:id', clientAuthMiddleware, async (req, res) => {
  const order = await getClientOrderById(req.clientId!, req.params['id']!);
  if (!order) { res.status(404).json({ success: false, error: 'Order not found' }); return; }
  res.json({ success: true, data: order });
});

// Cancela un pedido: el primer minuto, o mientras nadie lo haya aceptado.
// `aceptaCobro`: lo que la app le enseñó que debería pagar por cancelar fuera de
// tiempo. Sin él, solo se cancela gratis.
async function _cancelar(
  tipo: 'order' | 'errand' | 'trip', clientId: string, id: string, body: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const b = (body ?? {}) as { aceptaCobro?: unknown };
  try {
    if (typeof b.aceptaCobro === 'number' && Number.isFinite(b.aceptaCobro)) {
      const r = tipo === 'trip'
        ? await cancelarViajeConCobro(clientId, id, b.aceptaCobro)
        : await cancelarConCobro(clientId, tipo, id, b.aceptaCobro);
      return { status: 200, json: { success: true, data: r } };
    }
    if (tipo === 'trip') return { status: 400, json: { success: false, error: 'aceptaCobro debe ser un número' } };
    const motivo = tipo === 'order' ? await cancelClientOrder(clientId, id) : await cancelClientErrand(clientId, id);
    return motivo
      ? { status: 400, json: { success: false, error: motivo } }
      : { status: 200, json: { success: true, data: { cobro: 0 } } };
  } catch (err) {
    if (err instanceof NoRecibidoError) {
      return {
        status: err.status,
        json: { success: false, error: err.message, ...(err instanceof CobroCambioError ? { cobro: err.cobro } : {}) },
      };
    }
    console.error('[Cancelar]', err);
    return { status: 500, json: { success: false, error: 'No pudimos cancelarlo. Inténtalo de nuevo.' } };
  }
}

router.post('/orders/:id/cancel', clientAuthMiddleware, async (req, res) => {
  const id = req.params['id']!;
  const r = await _cancelar('order', req.clientId!, id, req.body);
  // Las apps hasta la 1.0.6 pintan «cancelado» sin mirar la respuesta. A ellas
  // se les avisa por notificación que el pedido SIGUE; la nueva manda
  // `esperaRespuesta` y enseña el motivo en pantalla.
  if (r.status !== 200 && (req.body as { esperaRespuesta?: unknown } | undefined)?.esperaRespuesta !== true) {
    void sendPushToClient(req.clientId!, {
      title: 'Tu pedido NO se canceló', body: String(r.json['error']),
      data: { type: 'order_no_cancelado', orderId: id },
    });
  }
  res.status(r.status).json(r.json);
});

// GET /client/saldo-pendiente — lo que debe por servicios que pidió y no
// recibió. POST …/pago { referencia } — dice que ya pagó; ZIPA lo confirma.
router.get('/saldo-pendiente', clientAuthMiddleware, async (req, res) => {
  res.json({ success: true, data: await saldoPendiente(req.clientId!) });
});
router.post('/saldo-pendiente/pago', clientAuthMiddleware, async (req, res) => {
  try {
    const data = await reportarPagoDeSaldo(req.clientId!, (req.body as { referencia?: unknown }).referencia);
    res.json({ success: true, data });
  } catch (err) {
    const e = err instanceof NoRecibidoError ? err : null;
    if (!e) console.error('[NoRecibido]', err);
    res.status(e?.status ?? 500).json({ success: false, error: e?.message ?? 'No pudimos registrarlo.' });
  }
});

// POST /client/orders/:id/recoger-en-taquilla — el cliente va por su encomienda.
//
// La salida para quien pidió entrega a la puerta y no apareció repartidor en
// destino. Sin ella el pedido se quedaba en la taquilla sin forma de cerrarse,
// y el aviso le decía que el negocio podía entregarlo — está en otra ciudad.
router.post('/orders/:id/recoger-en-taquilla', clientAuthMiddleware, async (req, res) => {
  const r = await recogerEnTaquilla(req.clientId!, req.params['id']!);
  if (!r.ok) {
    res.status(400).json({ success: false, error: r.motivo });
    return;
  }
  res.json({ success: true });
});

// POST /client/trips/:id/rate { stars, comment, tags } — califica un viaje.
//
// La hoja de estrellas ya existía en la app; lo que no existía era esta ruta,
// así que la nota moría en el teléfono y el conductor seguía con el 5,0 de
// fábrica que nadie le dio.
router.post('/trips/:id/rate', clientAuthMiddleware, async (req, res) => {
  const { stars, comment, tags } = req.body as {
    stars?: unknown; comment?: unknown; tags?: unknown;
  };
  try {
    const data = await rateClientTrip(req.clientId!, req.params['id']!, stars, comment, tags);
    res.status(201).json({ success: true, data });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : 'No se pudo calificar el viaje',
    });
  }
});

// POST /client/orders/:id/rate { stars, comment } — califica un pedido entregado.
//
// La hoja de estrellas ya existía en la app; lo que no existía era esta ruta,
// así que la nota se quedaba en el teléfono y el negocio nunca la veía.
router.post('/orders/:id/rate', clientAuthMiddleware, async (req, res) => {
  const { stars, comment } = req.body as { stars?: unknown; comment?: unknown };
  try {
    const data = await rateClientOrder(req.clientId!, req.params['id']!, stars, comment);
    res.status(201).json({ success: true, data });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : 'No se pudo calificar el pedido',
    });
  }
});

// POST /client/orders/:id/tip { amount } — propina al repartidor (pago Wompi).
router.post('/orders/:id/tip', clientAuthMiddleware, async (req, res) => {
  const { amount } = req.body as { amount?: number };
  if (typeof amount !== 'number') { res.status(400).json({ success: false, error: 'amount (número) es requerido' }); return; }
  try {
    const payment = await requestOrderTip(req.clientId!, req.params['id']!, amount);
    res.status(201).json({ success: true, data: payment });
  } catch (err) {
    const status = err instanceof TipError ? 400 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// ─── Trips (auth required) ────────────────────────────────────────────────────

// Posiciones anónimas de conductores en línea cercanos, para el mapa del home.
router.get('/drivers/nearby', clientAuthMiddleware, async (req, res) => {
  const lat = Number(req.query['lat']);
  const lng = Number(req.query['lng']);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    res.status(400).json({ success: false, error: 'lat y lng son requeridos' });
    return;
  }
  void anotarCiudad(req.clientId!, lat, lng);
  res.json({ success: true, data: await getNearbyDriverPositions(lat, lng) });
});

// GET /client/trips/options?originLat&originLng&destLat&destLng
//
// Las categorías que puede pedir el pasajero, con su precio YA CALCULADO POR EL
// SERVIDOR y con cuántos vehículos de cada una hay cerca. Sustituye a que la
// app calculara el precio por su cuenta con tres fórmulas escritas en Dart.
//
// Se devuelven todas las categorías, incluidas las que ahora mismo no tienen
// vehículo cerca (`disponible: false`), para que la app las muestre apagadas:
// esconderlas haría que el selector cambiara de tamaño solo, y el pasajero no
// entendería por qué a veces hay taxi y a veces no.
router.get('/trips/options', clientAuthMiddleware, async (req, res) => {
  const originLat = Number(req.query['originLat']);
  const originLng = Number(req.query['originLng']);
  const destLat = Number(req.query['destLat']);
  const destLng = Number(req.query['destLng']);

  if ([originLat, originLng, destLat, destLng].some((n) => !Number.isFinite(n))) {
    res.status(400).json({
      success: false,
      error: 'Necesitamos el punto de recogida y el de destino para calcular el precio.',
    });
    return;
  }
  // Las paradas viajan como "lat,lng;lat,lng": es un GET y no puede llevar
  // cuerpo. Solo cuentan las que tienen punto — una escrita a mano no se puede
  // medir, y aquí solo se necesita para el precio.
  const paradas = String(req.query['stops'] ?? '')
    .split(';')
    .map((par) => par.split(',').map(Number))
    .filter((c) => c.length === 2 && c.every(Number.isFinite))
    .slice(0, 6)
    .map(([lat, lng]) => ({ lat, lng }));

  try {
    res.json({
      success: true,
      data: await getTripOptions(
        originLat, originLng, destLat, destLng, paradas, req.clientId ?? null,
      ),
    });
  } catch (err) {
    console.error('[Opciones] error calculando opciones de viaje:', err);
    res.status(502).json({ success: false, error: 'No pudimos calcular las tarifas. Intenta de nuevo.' });
  }
});

router.get('/trips/estimate', async (req, res) => {
  const lat = parseFloat(req.query['lat'] as string);
  const lng = parseFloat(req.query['lng'] as string);
  const distanceKm = parseFloat(req.query['distanceKm'] as string);
  const etaMinutes = parseFloat(req.query['etaMinutes'] as string);

  if (isNaN(lat) || isNaN(lng) || isNaN(distanceKm) || isNaN(etaMinutes)) {
    res.status(400).json({ success: false, error: 'lat, lng, distanceKm, etaMinutes are required numbers' });
    return;
  }

  try {
    const estimate = await getFareEstimate(lat, lng, distanceKm, etaMinutes);
    res.json({ success: true, data: estimate });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error computing estimate' });
  }
});

router.post('/trips/request', clientAuthMiddleware, clienteSinDeuda, clientRequestRateLimit, async (req, res) => {
  const dto = req.body as {
    serviceType?: string; originAddress?: string; destinationAddress?: string;
    estimatedFare?: number; distanceKm?: number; etaMinutes?: number;
    originLat?: number; originLng?: number; destLat?: number; destLng?: number;
    recipientName?: string; recipientPhone?: string; packageDescription?: string;
    remitente?: unknown; declaracion?: unknown;
    paymentMethod?: string;
    promoCode?: string;
    scheduledFor?: string;
    stops?: import('../types').TripStopDTO[];
    passengerNote?: string;
  };

  if (!dto.serviceType || !dto.originAddress || !dto.destinationAddress) {
    res.status(400).json({ success: false, error: 'serviceType, originAddress, destinationAddress required' });
    return;
  }

  try {
    const trip = await requestClientTrip(req.clientId!, {
      serviceType: dto.serviceType as import('../types').TransportServiceType,
      originAddress: dto.originAddress,
      destinationAddress: dto.destinationAddress,
      estimatedFare: dto.estimatedFare ?? 0,
      promoCode: dto.promoCode,
      scheduledFor: dto.scheduledFor,
      stops: dto.stops,
      passengerNote: dto.passengerNote,
      distanceKm: dto.distanceKm ?? 0,
      etaMinutes: dto.etaMinutes ?? 0,
      originLat: dto.originLat,
      originLng: dto.originLng,
      destLat: dto.destLat,
      destLng: dto.destLng,
      recipientName: dto.recipientName,
      recipientPhone: dto.recipientPhone,
      packageDescription: dto.packageDescription,
      remitente: dto.remitente,
      declaracion: dto.declaracion,
      paymentMethod: dto.paymentMethod,
    });
    res.status(201).json({ success: true, data: trip });
  } catch (err) {
    res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'Failed to request trip' });
  }
});

// POST /client/trips/:id/safety-check { ok } — la respuesta al «¿Todo bien?»
// que se le pregunta al pasajero tras una detención o un desvío. Queda en la
// alerta, a la vista de la Torre de Control. Pedir ayuda NO depende de esto:
// la app abre además el SOS, que avisa por su propio camino.
router.post('/trips/:id/safety-check', clientAuthMiddleware, async (req, res) => {
  const tripId = req.params['id']!;
  const raw = await getClientTripRaw(tripId);
  if (!raw || raw.clientId !== req.clientId) {
    res.status(404).json({ success: false, error: 'Viaje no encontrado' });
    return;
  }
  const ok = (req.body as { ok?: unknown })?.ok;
  if (typeof ok !== 'boolean') {
    res.status(400).json({ success: false, error: 'Falta la respuesta (ok: true o false).' });
    return;
  }
  const actualizadas = await registrarRespuestaPasajero(tripId, ok);
  res.json({ success: true, data: { registrada: actualizadas > 0 } });
});

router.get('/trips/active', clientAuthMiddleware, async (req, res) => {
  res.json({ success: true, data: await getActiveClientTrip(req.clientId!) });
});

// Historial de viajes finalizados (completados/cancelados), más reciente primero.
router.get('/trips/history', clientAuthMiddleware, async (req, res) => {
  res.json({ success: true, data: await getClientTripHistory(req.clientId!) });
});

// Snapshot de un viaje propio: fallback de seguimiento por polling cuando el
// WS no está disponible (p. ej. cliente web).
router.get('/trips/:id', clientAuthMiddleware, async (req, res) => {
  const tripId = req.params['id']!;
  const raw = await getClientTripRaw(tripId);
  if (!raw || raw.clientId !== req.clientId) {
    res.status(404).json({ success: false, error: 'Viaje no encontrado' });
    return;
  }
  // Propiedad ya verificada arriba: aquí el PIN del envío sí se entrega (es la
  // vía por la que el cliente lo recupera si perdió el estado local).
  res.json({ success: true, data: await getClientTripSnapshot(tripId, true) });
});

router.post('/trips/:id/cancel', clientAuthMiddleware, async (req, res) => {
  // `aceptaCobro` lo manda la app que ya enseña el reloj y el valor. Las de
  // antes no lo mandan y cancelan gratis: no se le puede cobrar a nadie algo que
  // su pantalla nunca le dijo.
  if ((req.body as { aceptaCobro?: unknown } | undefined)?.aceptaCobro !== undefined) {
    const r = await _cancelar('trip', req.clientId!, req.params['id']!, req.body);
    res.status(r.status).json(r.json);
    return;
  }
  const ok = await cancelClientTrip(req.clientId!, req.params['id']!);
  if (!ok) { res.status(400).json({ success: false, error: 'Trip not found or cannot be cancelled' }); return; }
  res.json({ success: true });
});

// POST /client/trips/:id/tip { amount } — propina al conductor (pago Wompi).
router.post('/trips/:id/tip', clientAuthMiddleware, async (req, res) => {
  const { amount } = req.body as { amount?: number };
  if (typeof amount !== 'number') { res.status(400).json({ success: false, error: 'amount (número) es requerido' }); return; }
  try {
    const payment = await requestTripTip(req.clientId!, req.params['id']!, amount);
    res.status(201).json({ success: true, data: payment });
  } catch (err) {
    const status = err instanceof TipError ? 400 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// ─── Push notifications ───────────────────────────────────────────────────────

// PUT /client/fcm-token { token } — registra el token del dispositivo para push
router.put('/fcm-token', clientAuthMiddleware, async (req, res) => {
  const token = (req.body as { token?: unknown }).token;
  if (typeof token !== 'string' || token.length === 0) {
    res.status(400).json({ success: false, error: 'token (string) is required' });
    return;
  }
  await registerClientFcmToken(req.clientId!, token);
  res.json({ success: true, data: { registered: true } });
});

// POST /client/comercios/:id/comprar — pedirle a un comercio que aún no es
// cliente nuestro.
//
// Su ficha la publicamos nosotros desde una foto de su carta, así que no hay
// portal al otro lado: el pedido se convierte en un MANDADO de compra y va un
// repartidor. El cliente autoriza un presupuesto y se le cobra lo que diga el
// recibo. Ver `lib/comercio-no-reclamado.ts`.
router.post(
  '/comercios/:id/comprar',
  clientAuthMiddleware,
  clienteSinDeuda,
  clientRequestRateLimit,
  async (req, res) => {
    const body = req.body as {
      items?: unknown; dropoffAddress?: unknown;
      dropoffLat?: unknown; dropoffLng?: unknown; notes?: unknown;
      paymentMethod?: unknown; estudianteUP?: unknown; mayorDeEdad?: unknown; promoCode?: unknown;
    };
    try {
      const r = await comprarEnComercio(req.clientId!, {
        businessId: req.params['id']!,
        items: Array.isArray(body.items) ? (body.items as never) : [],
        dropoffAddress: String(body.dropoffAddress ?? ''),
        ...(typeof body.dropoffLat === 'number' ? { dropoffLat: body.dropoffLat } : {}),
        ...(typeof body.dropoffLng === 'number' ? { dropoffLng: body.dropoffLng } : {}),
        ...(typeof body.notes === 'string' ? { notes: body.notes } : {}),
        ...(typeof body.paymentMethod === 'string' ? { paymentMethod: body.paymentMethod } : {}),
        ...(body.estudianteUP === true ? { estudianteUP: true } : {}),
        ...(body.mayorDeEdad === true ? { mayorDeEdad: true } : {}),
        ...(typeof body.promoCode === 'string' ? { promoCode: body.promoCode } : {}),
      });
      res.status(201).json({
        success: true,
        data: {
          ...r.errand,
          referencial: r.referencial,
          presupuesto: r.presupuesto,
        },
      });

      // El despacho se ancla al LOCAL, no al centro del pueblo: el repartidor
      // que tiene que ir a comprar ahí es el que esté cerca de ahí. Si el
      // punto del local no es de fiar, a su ciudad (`anclaDeCompra`).
      void startErrandMatchingCycle(r.errand.id, r.ancla.lat, r.ancla.lng);
    } catch (err) {
      const esperado = err instanceof CompraError || err instanceof AlcoholError || err instanceof PromoError;
      res.status(esperado ? 400 : 500).json({
        success: false,
        error: err instanceof Error ? err.message : 'No pudimos crear la compra.',
        ...(esperado && 'code' in err && err.code ? { code: err.code } : {}),
      });
    }
  },
);

// ─── Errands (Mandados) ───────────────────────────────────────────────────────

// POST /client/errands/cotizar — cuánto costará el mandado, antes de pedirlo.
// Recibe lo mismo que /errands/request y calcula con la MISMA función, así el
// precio que el cliente acepta es el que se cobra (antes la app decía
// «Desde $6.000» y el valor real aparecía después).
router.post('/errands/cotizar', clientAuthMiddleware, async (req, res) => {
  const dto = req.body as Partial<RequestClientErrandDTO>;
  if (!dto.pickupAddress || !dto.dropoffAddress) {
    res.status(400).json({ success: false, error: 'Falta la dirección de recogida o de entrega.' });
    return;
  }
  try {
    res.json({
      success: true,
      data: await cotizarMandado({
        pickupAddress: dto.pickupAddress, dropoffAddress: dto.dropoffAddress,
        pickupLat: dto.pickupLat, pickupLng: dto.pickupLng,
        dropoffLat: dto.dropoffLat, dropoffLng: dto.dropoffLng,
        clienteLat: dto.clienteLat, clienteLng: dto.clienteLng,
      }),
    });
  } catch (err) {
    res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'No se pudo cotizar' });
  }
});

router.post('/errands/request', clientAuthMiddleware, clienteSinDeuda, clientRequestRateLimit, async (req, res) => {
  const dto = req.body as Partial<RequestClientErrandDTO> & { pickupLat?: number; pickupLng?: number };
  if (!dto.category || !dto.description || !dto.pickupAddress || !dto.dropoffAddress) {
    res.status(400).json({ success: false, error: 'category, description, pickupAddress, dropoffAddress are required' });
    return;
  }
  const pago = metodoDeCompra((req.body as { paymentMethod?: unknown }).paymentMethod);
  if (pago.motivo) { res.status(400).json({ success: false, error: pago.motivo }); return; }
  try {
    // Las apps hasta la 1.0.3 enseñan «Desde $6.000» y nunca el valor por
    // distancia: a quien pide desde ellas se le cobra lo que vio. La app que
    // cotiza antes de pedir lo dice con `cotizado: true` y paga lo cotizado.
    const vioElPrecio = (req.body as { cotizado?: unknown }).cotizado === true;
    const errand = await requestClientErrand(req.clientId!, {
      category: dto.category, description: dto.description,
      pickupAddress: dto.pickupAddress, dropoffAddress: dto.dropoffAddress,
      pickupLat: dto.pickupLat, pickupLng: dto.pickupLng,
      dropoffLat: dto.dropoffLat, dropoffLng: dto.dropoffLng,
      clienteLat: dto.clienteLat, clienteLng: dto.clienteLng,
      purchaseBudget: dto.purchaseBudget, notes: dto.notes,
      ...(pago.metodo ? { paymentMethod: pago.metodo } : {}),
      ...(typeof dto.promoCode === 'string' ? { promoCode: dto.promoCode } : {}),
    }, {
      ...(vioElPrecio ? {} : { serviceFee: ERRAND_SERVICE_FEE }),
      mayorDeEdad: (req.body as { mayorDeEdad?: unknown }).mayorDeEdad === true,
    });
    res.status(201).json({ success: true, data: errand });

    // Matching real: ofrece el mandado a conductores cercanos en línea (mismo
    // motor geoespacial que los viajes). Se busca en la recogida, si no en la
    // entrega, si no donde está el cliente y solo al final en Pamplona.
    // Fire-and-forget para no demorar la respuesta HTTP.
    const ancla = await anclaDeMandadoNuevo(
      errand.id,
      puntoValido(dto.clienteLat, dto.clienteLng) ?? puntoValido(dto.pickupLat, dto.pickupLng),
    );
    void startErrandMatchingCycle(errand.id, ancla.lat, ancla.lng);
  } catch (err) {
    res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'Failed to request errand' });
  }
});

// GET /client/errands — historial de mandados del cliente («Mis pedidos»):
// ahí sale la compra a un local sin portal o sin pago, que se hace como mandado.
router.get('/errands', clientAuthMiddleware, async (req, res) => {
  res.json({ success: true, data: await listClientErrands(req.clientId!) });
});

router.get('/errands/active', clientAuthMiddleware, async (req, res) => {
  res.json({ success: true, data: await getActiveClientErrand(req.clientId!) });
});

router.get('/errands/:id', clientAuthMiddleware, async (req, res) => {
  const errand = await getClientErrandById(req.clientId!, req.params['id']!);
  if (!errand) { res.status(404).json({ success: false, error: 'Errand not found' }); return; }
  res.json({ success: true, data: errand });
});

// POST /client/{orders|errands}/:id/entrega[/cotizar] — corregir a dónde se
// lleva, viendo antes lo que cuesta. Ver `services/cambio-entrega.service`.
for (const [ruta, tipo] of [['orders', 'order'], ['errands', 'errand']] as const) {
  const responder = (hacer: typeof cambiarEntrega | typeof cotizarCambioEntrega): RequestHandler =>
    (req, res) => {
      hacer(tipo, String(req.params['id']), req.clientId!, (req.body ?? {}) as Record<string, never>)
        .then((data) => res.json({ success: true, data }))
        .catch((err: unknown) => {
          const e = err instanceof CambioEntregaError ? err : null;
          if (!e) console.error('[CambioEntrega]', err);
          res.status(e?.status ?? 500).json({
            success: false,
            error: e?.message ?? 'No pudimos cambiar la dirección. Inténtalo de nuevo.',
          });
        });
    };
  router.post(`/${ruta}/:id/entrega/cotizar`, clientAuthMiddleware, responder(cotizarCambioEntrega));
  router.post(`/${ruta}/:id/entrega`, clientAuthMiddleware, responder(cambiarEntrega));
}

// POST /client/errands/:id/reintentar — volver a buscar repartidor después de
// que la búsqueda se rindió. Sin esto, la única salida era cancelar.
router.post('/errands/:id/reintentar', clientAuthMiddleware, async (req, res) => {
  const id = req.params['id']!;
  const donde = await reabrirBusquedaMandado(req.clientId!, id);
  if (!donde) {
    res.status(409).json({
      success: false,
      error: 'Ese mandado ya no se puede reintentar: ya tiene repartidor, se canceló o seguimos buscando.',
    });
    return;
  }
  cancelSearchRetry(`errand:${id}`);
  res.json({ success: true, data: { reintentando: true } });
  void startErrandMatchingCycle(id, donde.lat, donde.lng, 0);
});

router.post('/errands/:id/cancel', clientAuthMiddleware, async (req, res) => {
  const r = await _cancelar('errand', req.clientId!, req.params['id']!, req.body);
  res.status(r.status).json(r.json);
});

// POST /client/errands/:id/rate { stars, comment } — califica la compra. La
// nota le llega al local.
router.post('/errands/:id/rate', clientAuthMiddleware, async (req, res) => {
  const b = (req.body ?? {}) as { stars?: unknown; comment?: unknown };
  try {
    const r = await rateClientErrand(req.clientId!, req.params['id']!, b.stars, b.comment);
    if (r.businessId) await recalcularReputacionNegocio(r.businessId);
    res.json({ success: true, data: { rating: r.rating } });
  } catch (err) {
    res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'No se pudo calificar' });
  }
});

// ─── Intercity ────────────────────────────────────────────────────────────────

router.get('/intercity/routes', (_req, res) => {
  const cities = ['pamplona', 'cucuta', 'bucaramanga', 'chitaga', 'malaga', 'ocana', 'bogota'] as const;
  type City = typeof cities[number];
  const routes: Record<string, unknown>[] = [];
  for (const origin of cities) {
    for (const dest of cities) {
      if (origin === dest) continue;
      const info = getIntercityRoute(origin as City, dest as City);
      if (info) routes.push({ origin, destination: dest, ...info });
    }
  }
  res.json({
    success: true,
    data: routes,
    // Legal model flags so the client can show the right copy / disclaimers.
    legal: {
      capEnforced: !INTERCITY_REMOVE_CAP,
      dualModel: INTERCITY_DUAL_MODEL,
    },
  });
});

router.post('/intercity/request', clientAuthMiddleware, clienteSinDeuda, clientRequestRateLimit, async (req, res) => {
  // APLAZADO. Las apps nuevas ya no ofrecen el botón, pero una app ya
  // instalada sigue teniendo la interfaz vieja: sin esta comprobación, quien
  // no actualice seguiría creando reservas que nadie va a despachar y se
  // quedaría esperando sin que nadie se enterara.
  const cerrado = motivoParaNoPedirIntermunicipal();
  if (cerrado) {
    res.status(422).json({ success: false, error: cerrado });
    return;
  }
  const dto = req.body as Partial<RequestIntercityDTO>;
  if (!dto.origin || !dto.destination || !dto.departureTime || !dto.seats || dto.offeredFare === undefined) {
    res.status(400).json({ success: false, error: 'origin, destination, departureTime, seats, offeredFare are required' });
    return;
  }
  try {
    const booking = await requestIntercityBooking(req.clientId!, {
      origin: dto.origin, destination: dto.destination, departureTime: dto.departureTime,
      seats: dto.seats, offeredFare: dto.offeredFare,
      pickupAddress: dto.pickupAddress, dropoffAddress: dto.dropoffAddress, notes: dto.notes,
      stops: dto.stops,
    });
    res.status(201).json({ success: true, data: booking });
  } catch (err) {
    const status = err instanceof IntercityError ? 422 : 400;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Failed to request intercity booking' });
  }
});

router.get('/intercity/active', clientAuthMiddleware, async (req, res) => {
  res.json({ success: true, data: await getActiveIntercityBooking(req.clientId!) });
});

// Nota: registrada antes de '/intercity/:id' para que 'history' no se
// interprete como un id de reserva.
router.get('/intercity/history', clientAuthMiddleware, async (req, res) => {
  res.json({ success: true, data: await getIntercityHistory(req.clientId!) });
});

router.post('/intercity/:id/rate', clientAuthMiddleware, async (req, res) => {
  const { rating, comment } = req.body as { rating?: number; comment?: string };
  if (rating === undefined) { res.status(400).json({ success: false, error: 'rating is required' }); return; }
  try {
    const booking = await rateIntercityBooking(req.clientId!, req.params['id']!, rating, comment);
    res.json({ success: true, data: booking });
  } catch (err) {
    const status = err instanceof IntercityError ? 400 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Failed to rate booking' });
  }
});

router.get('/intercity/:id', clientAuthMiddleware, async (req, res) => {
  const booking = await getIntercityBookingById(req.clientId!, req.params['id']!);
  if (!booking) { res.status(404).json({ success: false, error: 'Booking not found' }); return; }
  res.json({ success: true, data: booking });
});

router.post('/intercity/:id/confirm', clientAuthMiddleware, async (req, res) => {
  const booking = await confirmIntercityBooking(req.clientId!, req.params['id']!);
  if (!booking) { res.status(400).json({ success: false, error: 'Booking not found or not in driver_found state' }); return; }
  res.json({ success: true, data: booking });
});

router.post('/intercity/:id/reject-offer', clientAuthMiddleware, async (req, res) => {
  const ok = await rejectIntercityOffer(req.clientId!, req.params['id']!);
  if (!ok) { res.status(400).json({ success: false, error: 'No counter offer to reject' }); return; }
  res.json({ success: true });
});

router.post('/intercity/:id/cancel', clientAuthMiddleware, async (req, res) => {
  const ok = await cancelIntercityBooking(req.clientId!, req.params['id']!);
  if (!ok) { res.status(400).json({ success: false, error: 'Booking not found or cannot be cancelled' }); return; }
  res.json({ success: true });
});

// ─── Shared pooled rides ─────────────────────────────────────────────────────

router.get('/intercity/pool/search', clientAuthMiddleware, async (req, res) => {
  const trips = await searchPooledTrips({
    origin: req.query['origin'] as IntercityCity | undefined,
    destination: req.query['destination'] as IntercityCity | undefined,
    date: req.query['date'] as string | undefined,
  });
  res.json({ success: true, data: trips });
});

// GET /client/pool/urbano?ciudad=&horas= — puestos de taxi dentro de la ciudad.
//
// Va APARTE de `/intercity/pool/search` a propósito: la búsqueda
// intermunicipal abre sin filtro para que el pasajero vea toda la oferta, y
// mezclar aquí una ruta Terminal→Universidad no sería oferta, sería ruido.
router.get('/pool/urbano', clientAuthMiddleware, async (req, res) => {
  // La app manda su posición y el servidor resuelve la plaza con EL MISMO
  // criterio que sella el viaje y el conductor: si aquí se usara otro, la
  // pantalla diría que está en una ciudad y el despacho lo contaría en otra.
  const lat = Number(req.query['lat']);
  const lng = Number(req.query['lng']);
  let ciudad = String(req.query['ciudad'] ?? '').trim();
  let nombre = '';
  if (ciudad) {
    // La ciudad pedida a mano se VALIDA y se le saca su nombre de verdad.
    //
    // Sin esto el parámetro ya funcionaba, pero mal de dos maneras: un slug
    // inventado devolvía una lista vacía que se lee como «no hay ningún taxi
    // por puestos» en vez de «esa ciudad no existe», y el nombre que la
    // pantalla enseña salía del slug — «Saliendo pronto en villa-del-rosario».
    const muni = await getMunicipality(ciudad);
    if (!muni) {
      res.status(400).json({ success: false, error: 'No conocemos esa ciudad.' });
      return;
    }
    nombre = muni.name;
  } else if (Number.isFinite(lat) && Number.isFinite(lng)) {
    const plaza = await plazaDelPasajero(lat, lng);
    if (plaza) { ciudad = plaza.slug; nombre = plaza.nombre; }
  }
  if (!ciudad) {
    // Fuera de cobertura o sin ubicación: se dice, no se devuelve una lista
    // vacía que se leería como «no hay ningún taxi por puestos».
    res.json({ success: true, data: { city: null, cityName: null, trips: [] } });
    return;
  }
  const horas = Number(req.query['horas']);
  const trips = await buscarPuestosUrbanos({
    ciudad,
    ...(Number.isFinite(horas) && horas > 0 ? { horas } : {}),
  });
  res.json({ success: true, data: { city: ciudad, cityName: nombre || ciudad, trips } });
});

// GET /client/pool/urbano/tope — cuánto puede costar el puesto en ese trayecto.
//
// El pasajero no puede escribir un precio a ciegas: se le enseña qué cuesta la
// carrera sola, el máximo por puesto y el sugerido. El mismo cálculo que ya usa
// el conductor al publicar (`/driver/pool/urbano/tope`) — una segunda fórmula
// aquí acabaría dando otro número para el mismo trayecto.
router.get('/pool/urbano/tope', clientAuthMiddleware, async (req, res) => {
  const ciudad = String(req.query['ciudad'] ?? '').trim().toLowerCase();
  const origen = String(req.query['origen'] ?? '').trim();
  const destino = String(req.query['destino'] ?? '').trim();
  const puestos = Number(req.query['puestos'] ?? 0);
  if (!ciudad || !origen || !destino || !Number.isFinite(puestos) || puestos < 1) {
    res.status(400).json({ success: false, error: 'Faltan ciudad, origen, destino o puestos' });
    return;
  }
  try {
    res.json({
      success: true,
      data: await topeDelPuestoUrbano({
        ciudad, origenTexto: origen, destinoTexto: destino, puestos,
      }),
    });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : 'No pudimos calcular el precio',
    });
  }
});

// POST /client/pool/urbano/publish — el PASAJERO arma el viaje por puestos.
//
// El caso que faltaba: no siempre lo publica el taxista o la empresa. Alguien
// que tiene que ir a un sitio arma el viaje, otros se le suman y un taxista lo
// toma del tablero.
router.post(
  '/pool/urbano/publish',
  clientAuthMiddleware,
  clienteSinDeuda,
  clientRequestRateLimit,
  async (req, res) => {
    const b = req.body as Partial<PublishPassengerSeatDTO>;
    if (
      typeof b.city !== 'string' ||
      typeof b.originLabel !== 'string' ||
      typeof b.destLabel !== 'string' ||
      typeof b.departureTime !== 'string' ||
      typeof b.totalSeats !== 'number' ||
      typeof b.seatsForMe !== 'number'
      // `farePerSeat` ya no se exige ni se usa: el precio lo pone la
      // plataforma. Una app instalada que lo siga mandando sigue funcionando.
    ) {
      res.status(400).json({ success: false, error: 'Faltan datos del viaje' });
      return;
    }
    try {
      const trip = await publicarPuestoDePasajero(req.clientId!, {
        city: b.city,
        originLabel: b.originLabel,
        destLabel: b.destLabel,
        departureTime: b.departureTime,
        totalSeats: b.totalSeats,
        seatsForMe: b.seatsForMe,
        ...(typeof b.originLat === 'number' && { originLat: b.originLat }),
        ...(typeof b.originLng === 'number' && { originLng: b.originLng }),
        ...(typeof b.destLat === 'number' && { destLat: b.destLat }),
        ...(typeof b.destLng === 'number' && { destLng: b.destLng }),
        ...(typeof b.routeName === 'string' && { routeName: b.routeName }),
        ...(typeof b.notes === 'string' && { notes: b.notes }),
        ...(typeof b.paymentMethod === 'string' && { paymentMethod: b.paymentMethod }),
      });
      res.status(201).json({ success: true, data: trip });
    } catch (err) {
      res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : 'No pudimos publicar el viaje',
      });
    }
  },
);

// GET /client/pool/urbano/mios — los puestos que el pasajero publicó y su estado.
//
// Resuelve «publiqué mi viaje y no sé qué pasó»: cada uno dice si un taxista lo
// tomó y cuántos pasajeros se sumaron. Va antes que cualquier `/:id` para que
// no lo capture una ruta con parámetro.
router.get('/pool/urbano/mios', clientAuthMiddleware, async (req, res) => {
  try {
    const trips = await listarMisPuestosUrbanos(req.clientId!);
    res.json({ success: true, data: trips });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : 'No pudimos cargar tus viajes publicados',
    });
  }
});

// GET /client/pool/urbano/viajes[/:id] — los viajes por puestos del pasajero:
// los que publicó Y en los que reservó, con su reserva y dónde va el taxi.
// Ver `listarMisViajesDePuesto`: la lista de «publicados» se queda para las
// apps instaladas, pero solo traía los activos y el viaje desaparecía al
// terminar.
router.get('/pool/urbano/viajes', clientAuthMiddleware, async (req, res) => {
  try {
    res.json({ success: true, data: await listarMisViajesDePuesto(req.clientId!) });
  } catch {
    res.status(500).json({ success: false, error: 'No pudimos cargar tus viajes por puestos' });
  }
});

router.get('/pool/urbano/viajes/:id', clientAuthMiddleware, async (req, res) => {
  try {
    const [viaje] = await listarMisViajesDePuesto(req.clientId!, req.params['id']!);
    if (!viaje) {
      res.status(404).json({ success: false, error: 'No tienes una reserva en ese viaje.' });
      return;
    }
    res.json({ success: true, data: viaje });
  } catch {
    res.status(500).json({ success: false, error: 'No pudimos cargar el viaje' });
  }
});

// POST /client/pool/urbano/:id/cancel — el pasajero cancela el puesto que publicó.
router.post('/pool/urbano/:id/cancel', clientAuthMiddleware, async (req, res) => {
  try {
    const trip = await cancelarMiPuestoUrbano(req.clientId!, req.params['id']!);
    if (!trip) {
      res.status(404).json({
        success: false,
        error: 'No encontramos ese viaje tuyo, o ya salió y no se puede cancelar.',
      });
      return;
    }
    res.json({ success: true, data: trip });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : 'No pudimos cancelar el viaje',
    });
  }
});

router.get('/intercity/pool/bookings', clientAuthMiddleware, async (req, res) => {
  res.json({ success: true, data: await getClientBookings(req.clientId!) });
});

router.get('/intercity/pool/:id', clientAuthMiddleware, async (req, res) => {
  const trip = await getPooledTripById(req.params['id']!, false);
  if (!trip) { res.status(404).json({ success: false, error: 'Trip not found' }); return; }
  res.json({ success: true, data: trip });
});

router.post('/intercity/pool/:id/book', clientAuthMiddleware, clienteSinDeuda, async (req, res) => {
  // Igual que arriba, pero SOLO para salidas intermunicipales: el puesto de
  // taxi URBANO se reserva por esta misma ruta, y cortarla entera le decía
  // «el servicio intermunicipal abre pronto» a quien iba al centro.
  const cerradoPool = motivoParaNoReservarPuesto(await tipoDeSalida(req.params['id']!));
  if (cerradoPool) {
    res.status(422).json({ success: false, error: cerradoPool });
    return;
  }
  const dto = req.body as Partial<BookSeatsDTO>;
  if (dto.seatsBooked === undefined) { res.status(400).json({ success: false, error: 'seatsBooked is required' }); return; }
  const passengerName = (await getClientById(req.clientId!))?.name ?? 'Pasajero ZIPA';
  try {
    const result = await bookSeats(req.clientId!, passengerName, req.clientPhone ?? '', req.params['id']!, {
      seatsBooked: dto.seatsBooked, pickupAddress: dto.pickupAddress, notes: dto.notes,
      ...(dto.seats ? { seats: dto.seats } : {}),
      ...(dto.boardingPointId ? { boardingPointId: dto.boardingPointId } : {}),
      ...(dto.promoCode ? { promoCode: dto.promoCode } : {}),
      ...(dto.passengers ? { passengers: dto.passengers } : {}),
      // Puesto urbano: la recogida en el mapa y cómo paga. El servicio decide
      // si son obligatorios (lo son para el urbano).
      ...(typeof dto.pickupLat === 'number' && { pickupLat: dto.pickupLat }),
      ...(typeof dto.pickupLng === 'number' && { pickupLng: dto.pickupLng }),
      ...(typeof dto.paymentMethod === 'string' && { paymentMethod: dto.paymentMethod }),
    });
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    const status = err instanceof PooledTripError ? 400 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Failed to book seats' });
  }
});

router.post('/intercity/pool/bookings/:bookingId/cancel', clientAuthMiddleware, async (req, res) => {
  try {
    const trip = await cancelSeatBooking(req.clientId!, req.params['bookingId']!);
    if (!trip) { res.status(404).json({ success: false, error: 'Booking not found' }); return; }
    res.json({ success: true, data: trip });
  } catch (err) {
    const status = err instanceof PooledTripError ? 400 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Failed to cancel booking' });
  }
});

// POST /client/intercity/pool/:id/promo — cuánto descontaría un código aquí.
//
// Previsualización: la validación de verdad vuelve a correr dentro de la
// transacción de la reserva, porque entre mirar y comprar el cupón puede
// agotarse.
router.post('/intercity/pool/:id/promo', clientAuthMiddleware, async (req, res) => {
  const b = req.body as { code?: unknown; seats?: unknown };
  if (typeof b.code !== 'string') {
    res.status(400).json({ success: false, error: 'Ingresa un código' });
    return;
  }
  try {
    const data = await cotizarCuponDePasaje(
      req.clientId!,
      req.params['id']!,
      b.code,
      typeof b.seats === 'number' ? b.seats : 1,
    );
    res.json({ success: true, data });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : 'No se pudo aplicar el código',
    });
  }
});

// POST /client/intercity/pool/bookings/:bookingId/rate — calificar la salida.
//
// Las estrellas son para la EMPRESA que la prestó (y para el conductor). Es
// corregible: quien se equivoca de estrella prefiere cambiarla a dejar una
// nota falsa publicada para siempre.
router.post('/intercity/pool/bookings/:bookingId/rate', clientAuthMiddleware, async (req, res) => {
  const b = req.body as { rating?: unknown; comment?: unknown };
  try {
    const booking = await rateSeatBooking(
      req.clientId!,
      req.params['bookingId']!,
      b.rating,
      b.comment,
    );
    res.json({ success: true, data: booking });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : 'No se pudo calificar',
    });
  }
});

// ─── Ride negotiation ─────────────────────────────────────────────────────────

router.post('/rides/request', clientAuthMiddleware, async (req, res) => {
  const dto = req.body as Record<string, unknown>;
  const required = ['serviceType', 'originAddress', 'destinationAddress', 'offeredFare', 'distanceKm', 'etaMinutes'];
  for (const f of required) {
    if (dto[f] === undefined) { res.status(400).json({ success: false, error: `${f} is required` }); return; }
  }
  const client = await getClientById(req.clientId!);
  const clientName = client?.name ?? (req.clientPhone ? await getClientNameByPhone(req.clientPhone) : null) ?? 'Pasajero';
  try {
    const ride = await createRideRequest(req.clientId!, clientName, req.clientPhone ?? '', {
      serviceType: dto['serviceType'] as never,
      originAddress: String(dto['originAddress']),
      destinationAddress: String(dto['destinationAddress']),
      originLat: dto['originLat'] as number | undefined,
      originLng: dto['originLng'] as number | undefined,
      destinationLat: dto['destinationLat'] as number | undefined,
      destinationLng: dto['destinationLng'] as number | undefined,
      offeredFare: Number(dto['offeredFare']),
      distanceKm: Number(dto['distanceKm']),
      etaMinutes: Number(dto['etaMinutes']),
      notes: dto['notes'] as string | undefined,
    });
    res.status(201).json({ success: true, data: ride });
  } catch (err) {
    const status = err instanceof RideNegotiationError ? 400 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Failed to create ride' });
  }
});

router.get('/rides/active', clientAuthMiddleware, (req, res) => {
  res.json({ success: true, data: getActiveClientRide(req.clientId!) });
});

router.get('/rides/:id', clientAuthMiddleware, (req, res) => {
  const ride = getRideById(req.params['id']!);
  if (!ride || ride.clientId !== req.clientId) {
    res.status(404).json({ success: false, error: 'Ride not found' }); return;
  }
  res.json({ success: true, data: ride });
});

router.get('/rides/:id/chat', clientAuthMiddleware, (req, res) => {
  res.json({ success: true, data: getChatHistory(req.params['id']!) });
});

router.get('/drivers/:id/profile', clientAuthMiddleware, async (req, res) => {
  const profile = await getDriverPublicProfile(req.params['id']!);
  if (!profile) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
  res.json({ success: true, data: profile });
});

// ─── Payments ─────────────────────────────────────────────────────────────────

router.post('/payments/init', clientAuthMiddleware, async (req, res) => {
  const { amount, description, orderId, tripId, customerEmail } = req.body as {
    amount?: number; description?: string; orderId?: string; tripId?: string; customerEmail?: string;
  };
  if (!amount || !description) { res.status(400).json({ success: false, error: 'amount and description are required' }); return; }
  try {
    const result = await createPaymentLink(req.clientId!, { amount, description, orderId, tripId, customerEmail });
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'Failed to create payment' });
  }
});

// ─── Promociones y referidos ─────────────────────────────────────────────────

// GET /client/promos — código de referido propio + cupones personales vigentes.
router.get('/promos', clientAuthMiddleware, async (req, res) => {
  try {
    const overview = await getClientPromoOverview(req.clientId!);
    res.json({ success: true, data: overview });
  } catch (err) {
    res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /client/promos/validate { code, amount, context } — previsualiza el descuento.
router.post('/promos/validate', clientAuthMiddleware, async (req, res) => {
  const { code, amount, context, domicilio } = req.body as {
    code?: string; amount?: number; context?: string; domicilio?: number;
  };
  if (!code || typeof amount !== 'number' || amount <= 0) {
    res.status(400).json({ success: false, error: 'code y amount son requeridos' });
    return;
  }
  const ctx: 'trip' | 'order' = context === 'trip' ? 'trip' : 'order';
  try {
    const quote = await validatePromo(
      req.clientId!, code, amount, ctx, typeof domicilio === 'number' ? domicilio : undefined,
    );
    res.json({ success: true, data: quote });
  } catch (err) {
    const status = err instanceof PromoError ? 400 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /client/promos/redeem { code, amount, context } — canjea (registra la redención).
router.post('/promos/redeem', clientAuthMiddleware, async (req, res) => {
  const { code, amount, context } = req.body as { code?: string; amount?: number; context?: string };
  if (!code || typeof amount !== 'number' || amount <= 0) {
    res.status(400).json({ success: false, error: 'code y amount son requeridos' });
    return;
  }
  const ctx: 'trip' | 'order' = context === 'trip' ? 'trip' : 'order';
  try {
    // En un pedido se aplica al que acaba de crear (solo lo llaman las apps de
    // antes: la nueva manda el código al crear).
    const quote = ctx === 'order'
      ? await canjearEnPedidoReciente(req.clientId!, code)
      : await redeemPromo(req.clientId!, code, amount, ctx);
    res.json({ success: true, data: quote });
  } catch (err) {
    const status = err instanceof PromoError ? 400 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /client/promos/redeem-referral { code } — canjea un código de referido.
router.post('/promos/redeem-referral', clientAuthMiddleware, async (req, res) => {
  const { code } = req.body as { code?: string };
  if (!code) { res.status(400).json({ success: false, error: 'code es requerido' }); return; }
  try {
    const result = await redeemReferral(req.clientId!, code);
    res.json({ success: true, data: result });
  } catch (err) {
    const status = err instanceof PromoError ? 400 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /client/payments/:ref — estado del pago (la app hace poll tras abrir el
// checkout). Reconcilia contra Wompi si sigue pendiente, por si el webhook
// se perdió.
router.get('/payments/:ref', clientAuthMiddleware, async (req, res) => {
  const ref = req.params['ref']!;
  await reconcilePayment(ref);
  const payment = await getPaymentByReference(ref);
  if (!payment || payment.clientId !== req.clientId) {
    res.status(404).json({ success: false, error: 'Payment not found' });
    return;
  }
  res.json({
    success: true,
    data: {
      referenceCode: payment.referenceCode,
      status: payment.status,
      amount: payment.amount,
      orderId: payment.orderId ?? null,
      tripId: payment.tripId ?? null,
    },
  });
});

// ─── Chat del viaje (pasajero ↔ conductor) ─────────────────────────────────────

// GET /client/trips/:id/chat — historial del chat del viaje.
router.get('/trips/:id/chat', clientAuthMiddleware, async (req, res) => {
  try {
    const data = await getTripChat(req.params['id']!, req.clientId!);
    res.json({ success: true, data });
  } catch (err) {
    const status = err instanceof TripChatError ? 403 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /client/trips/:id/chat/photo — envía una foto en el chat del viaje.
router.post(
  '/trips/:id/chat/photo',
  clientAuthMiddleware,
  (req, res, next) => {
    documentUpload.single('file')(req, res, (err) => {
      if (err) { res.status(400).json({ success: false, error: err.message }); return; }
      next();
    });
  },
  async (req, res) => {
    if (!req.file) { res.status(400).json({ success: false, error: 'No se recibió ninguna imagen.' }); return; }
    if (!req.file.mimetype.startsWith('image/')) {
      res.status(400).json({ success: false, error: 'El archivo debe ser una imagen.' }); return;
    }
    try {
      const data = await postTripChatPhoto(req.params['id']!, 'client', req.clientId!, fileToUrl(req.file));
      res.status(201).json({ success: true, data });
    } catch (err) {
      const status = err instanceof TripChatError ? 403 : 500;
      res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
    }
  },
);

// ─── Verificación de identidad del pasajero (KYC cliente) ──────────────────────

router.get('/kyc', clientAuthMiddleware, async (req, res) => {
  try {
    res.json({ success: true, data: await getClientKyc(req.clientId!) });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

router.post(
  '/kyc/selfie',
  clientAuthMiddleware,
  (req, res, next) => {
    documentUpload.single('file')(req, res, (err) => {
      if (err) { res.status(400).json({ success: false, error: err.message }); return; }
      next();
    });
  },
  async (req, res) => {
    if (!req.file) { res.status(400).json({ success: false, error: 'No se recibió ninguna imagen.' }); return; }
    if (!req.file.mimetype.startsWith('image/')) {
      res.status(400).json({ success: false, error: 'La selfie debe ser una imagen.' }); return;
    }
    try {
      await setClientSelfie(req.clientId!, fileToUrl(req.file));
      res.status(201).json({ success: true, data: await getClientKyc(req.clientId!) });
    } catch (err) {
      res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
    }
  },
);

router.post('/kyc/submit', clientAuthMiddleware, async (req, res) => {
  try {
    res.json({ success: true, data: await submitClientKyc(req.clientId!) });
  } catch (err) {
    const status = err instanceof ClientKycError ? 422 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// ─── Soporte con tickets ────────────────────────────────────────────────────────

// GET /client/support/tickets — mis tickets.
router.get('/support/tickets', clientAuthMiddleware, async (req, res) => {
  try {
    res.json({ success: true, data: await listTicketsFor('client', req.clientId!) });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /client/support/tickets { subject, body, category? } — abre un ticket.
router.post('/support/tickets', clientAuthMiddleware, async (req, res) => {
  const { subject, body, category } = req.body as { subject?: string; body?: string; category?: string };
  if (!subject || !body) { res.status(400).json({ success: false, error: 'subject y body son requeridos' }); return; }
  try {
    const client = await getClientById(req.clientId!).catch(() => null);
    const ticket = await createTicket('client', req.clientId!, {
      subject, body, category, requesterName: client?.name ?? null,
    });
    res.status(201).json({ success: true, data: ticket });
  } catch (err) {
    const status = err instanceof SupportError ? 400 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /client/support/tickets/:id — detalle con mensajes.
router.get('/support/tickets/:id', clientAuthMiddleware, async (req, res) => {
  try {
    res.json({ success: true, data: await getTicketDetail(req.params['id']!, 'client', req.clientId!) });
  } catch (err) {
    const status = err instanceof SupportError ? 404 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /client/support/tickets/:id/messages { body } — responde en el ticket.
router.post('/support/tickets/:id/messages', clientAuthMiddleware, async (req, res) => {
  const { body } = req.body as { body?: string };
  if (!body) { res.status(400).json({ success: false, error: 'body es requerido' }); return; }
  try {
    res.json({ success: true, data: await addRequesterMessage(req.params['id']!, 'client', req.clientId!, body) });
  } catch (err) {
    const status = err instanceof SupportError ? 400 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

export default router;
