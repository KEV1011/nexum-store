import { getMetricasServicios } from '../services/metricas-servicios.service';
import { listarComerciosMalUbicados } from '../services/ubicacion-comercio.service';
import {
  listarPagosComision, listarDeudores, revisarPagoComision, registrarPagoAdmin, pedirPagoAhora, modoDeCobro, CobroError,
} from '../services/cobro-comision.service';
import { domicilioPorDistancia, fijarLluvia, lluviaHastaCuando } from '../services/domicilio-distancia.service';
import { leerTramos, leerSectores } from '../lib/tarifa-domicilio-distancia';
import { conCiudad, valorTarifa } from '../lib/tarifas-ciudad';
import {
  CampanaError,
  actualizarCampana,
  crearCampana,
  encenderCampana,
  listarCampanasAdmin,
} from '../services/campana.service';
import { listarReportesCarta, reporteCartaCompleto } from '../services/carta-reporte.service';
import { Router, Request, Response, NextFunction } from 'express';
import { esTipoAtascado } from '../lib/servicio-atascado';
import {
  NoRecibidoError, cerrarSaldo, cobrarAlCliente, contarNoRecibidosPorRevisar, listarNoRecibidos,
  noReconocerAlRepartidor, reconocerAlRepartidor,
} from '../services/no-recibido.service';
import { esTipoEnCurso } from '../lib/servicio-en-curso-admin';
import {
  AdminServicioError,
  cancelarServicioAdmin,
  liberarServicioAdmin,
  listarServiciosEnCurso,
} from '../services/admin-servicios.service';
import { DocumentStatus, PayoutStatus } from '@prisma/client';
import { avisosDeReserva } from '../services/reservas.service';
import {
  requireAdmin,
  isAdminPhone,
  getAdminPhones,
  signAdminToken,
  plazaDeLaPeticion,
} from '../middleware/admin.middleware';
import {
  listDocumentsForAdmin,
  adminReviewDocument,
} from '../services/driver-profile.service';
import {
  requestAdminOtp,
  validateAdminOtp,
  OtpRateLimitError,
  OtpConfigError,
} from '../services/otp.service';
import { probeUploads } from '../lib/upload';
import { PORTAL_BASE_URL } from '../config/constants';
import { probeSms } from '../services/sms.service';
import {
  getActiveLegalDoc,
  publishLegalDoc,
  versionDelDia,
} from '../services/legal.service';
import { contactoLegalConfigurado, contactos } from '../lib/contacto';
import { probePush, enviarPushDePrueba, enviarPushDePruebaACliente, alcanceAvisoMasivo } from '../services/push.service';
import { listarAvisosAdmin, publicarAviso, quitarAviso } from '../services/avisos-generales.service';
import { PLANTILLA_ACTUALIZAR, PLANTILLAS_GRUPO, diasEnApp, validarAviso } from '../lib/aviso-masivo';
import { alcancePorGrupo } from '../services/historial-clientes.service';
import {
  getAdminMetrics,
  getMetricasNegocio,
  getMetricasReservas,
  setOperatorCommission,
  listDriversForAdmin,
  contarArchivosHuerfanos,
  // (kill-switch documental: desbloqueo manual vive en document-expiry.service)
  listSosForAdmin,
  listOperatorsForAdmin,
  setOperatorStatus,
  listOperatorRoutesForAdmin,
  setOperatorRouteAuthorized,
  setDriverVerified,
  releaseDriver,
  listarServiciosAtascados,
  cancelarServicioAtascado,
  diagnoseMatching,
  diagnosePedido,
  diagnoseMandado,
  type TipoDiagnostico,
  listClientsForKyc,
  listBusinessesForAdmin,
  abrirFichaDeComercio,
  entregarFichaAlDueno,
  setBusinessActive,
  setBusinessUnpaid,
  listOperatorDocumentsForAdmin,
  reviewOperatorDocument,
} from '../services/admin.service';
import { setClientKycStatus, ClientKycError } from '../services/client-kyc.service';
import { OperatorStatus } from '@prisma/client';
import { setDriverKycStatus, KycError } from '../services/kyc.service';
import { motivoParaNoConectar } from '../services/driver-online-guard';
import { adminClearCompliance } from '../services/document-expiry.service';
import { listarReportes, resolverReporte } from '../services/moderacion.service';
import { listSafetyAlerts } from '../services/safety-alerts.service';
import { checkDriverBackground, BackgroundCheckError } from '../services/background-check.service';
import { listTakedowns, resolveTakedown } from '../services/legal.service';
import {
  listAllTickets,
  getTicketForAdmin,
  adminReply,
  setTicketStatus,
  SupportError,
} from '../services/support.service';
import { SupportStatus } from '@prisma/client';
import { adminCreatePromo, adminListPromos, adminTogglePromo, PromoError } from '../services/promo.service';
import { listPayoutsForAdmin, adminUpdatePayout } from '../services/payout.service';
import { updateBusinessSettings } from '../services/business.service';
import { fijarReglaAlcohol, listarReglasAlcohol } from '../services/alcohol.service';
import { configurarCiudad, listMunicipalities, setMunicipalityCommission, tarifasDeCiudad } from '../services/municipality.service';
import { metricasACsv } from '../lib/piloto-csv';

import { restablecerClavesPorTelefono } from '../services/clave-personal.service';
import {
  BorradoAdminError,
  buscarClientesAdmin,
  eliminarClienteAdmin,
  eliminarConductorAdmin,
  eliminarNegocioAdmin,
  eliminarVehiculoAdmin,
  listarVehiculosDeConductor,
} from '../services/admin-borrado.service';
import { fichaDeCliente, fichaDeConductor, listarRegistrados } from '../services/admin-registrados.service';
import { listarCancelados } from '../services/cancelados.service';
import { marcarDePrueba } from '../services/cuentas-prueba.service';
import { usoDeClientes } from '../services/uso-cliente.service';
const router = Router();

// ─── Auth del panel (OTP → JWT de admin) ─────────────────────────────────────

// POST /admin/auth/send-otp { phone } — solo teléfonos en ADMIN_PHONES.
router.post('/auth/send-otp', async (req: Request, res: Response): Promise<void> => {
  const { phone } = req.body as { phone?: string };
  if (!phone || typeof phone !== 'string') {
    res.status(400).json({ success: false, error: 'phone es requerido' });
    return;
  }
  if (getAdminPhones().size === 0) {
    res.status(503).json({ success: false, error: 'Panel no configurado (ADMIN_PHONES vacío).' });
    return;
  }
  // Mismo mensaje para no-admin que para éxito: no revelar la lista blanca.
  if (!isAdminPhone(phone)) {
    res.json({ success: true, data: { success: true } });
    return;
  }
  try {
    await requestAdminOtp(phone.trim());
    res.json({ success: true, data: { success: true } });
  } catch (err) {
    const status =
      err instanceof OtpRateLimitError ? 429 :
      err instanceof OtpConfigError ? 503 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /admin/auth/verify-otp { phone, otp } → { token }
router.post('/auth/verify-otp', async (req: Request, res: Response): Promise<void> => {
  const { phone, otp } = req.body as { phone?: string; otp?: string };
  if (!phone || !otp) {
    res.status(400).json({ success: false, error: 'phone y otp son requeridos' });
    return;
  }
  if (!isAdminPhone(phone)) {
    res.status(401).json({ success: false, error: 'Código inválido' });
    return;
  }
  try {
    await validateAdminOtp(phone.trim(), otp.trim());
    res.json({ success: true, data: { token: signAdminToken(phone.trim()) } });
  } catch (err) {
    // Mensaje específico (rate limit / panel cerrado / inválido): con el panel
    // en producción y sin acceso a los logs, el texto exacto ES el diagnóstico.
    const status =
      err instanceof OtpRateLimitError ? 429 :
      err instanceof OtpConfigError ? 503 : 401;
    res.status(status).json({
      success: false,
      error: err instanceof Error ? err.message : 'Código inválido',
    });
  }
});

// ─── API del panel (requiere JWT de admin) ───────────────────────────────────

/**
 * De aquí para abajo, TODO exige sesión de administrador.
 *
 * Antes esto era una lista de rutas a proteger, y eso hace que cada ruta nueva
 * nazca ABIERTA: hay que acordarse de apuntarla. No nos acordamos dos veces —
 * `POST /municipalities/:slug/commission` dejaba a cualquiera fijar la comisión
 * de una plaza sin identificarse, y `/diagnostics` decía en su propio
 * comentario que estaba protegida sin estarlo.
 *
 * Invertido: la lista es de EXCEPCIONES y se falla cerrado. Lo único público es
 * el login (que tiene su propio límite de intentos) y el HTML del panel, que no
 * lleva datos dentro — los pide después con el token.
 *
 * Las dos rutas de `/auth` van declaradas ARRIBA, así que ni llegan aquí; se
 * listan igual para que reordenar el fichero no las cierre por sorpresa.
 */
const RUTAS_PUBLICAS = new Set(['/', '/auth/send-otp', '/auth/verify-otp']);

router.use((req: Request, res: Response, next: NextFunction): void => {
  if (RUTAS_PUBLICAS.has(req.path)) { next(); return; }
  requireAdmin(req, res, next);
});

/** Al aliado (externo) no se le manda la foto de la cara de nadie. */
function _paraAliado<T extends object>(req: Request, filas: T[]): T[] {
  return req.adminAliado ? filas.map((f) => ({ ...f, selfieUrl: null, hasSelfie: false })) : filas;
}

// GET /admin/matching/diagnose?lat=&lng=&tipo=trip|errand|order — radiografía
// del despacho: por conductor, qué filtro del matching pasa/falla contra ese
// punto. Con ?pedido=NX-1234 ancla en el comercio de ESE pedido y mira el
// interruptor de encargos, que es lo que de verdad decide si le llega.
router.get('/matching/diagnose', async (req: Request, res: Response): Promise<void> => {
  try {
    const mandado = String(req.query['mandado'] ?? '').trim();
    if (mandado) {
      const r = await diagnoseMandado(mandado);
      if (!r) {
        res.status(404).json({ success: false, error: `No encontramos el mandado «${mandado}».` });
        return;
      }
      res.json({
        success: true,
        data: { ...r, tipo: 'errand', radiusMeters: 5000, freshnessSeconds: 120 },
      });
      return;
    }
    const pedido = String(req.query['pedido'] ?? '').trim();
    if (pedido) {
      const r = await diagnosePedido(pedido);
      if (!r) {
        res.status(404).json({ success: false, error: `No encontramos el pedido «${pedido}».` });
        return;
      }
      res.json({
        success: true,
        data: { ...r, tipo: 'order', radiusMeters: 5000, freshnessSeconds: 120 },
      });
      return;
    }
    const lat = Number(req.query['lat'] ?? 7.3754);
    const lng = Number(req.query['lng'] ?? -72.6486);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      res.status(400).json({ success: false, error: 'lat/lng inválidos' });
      return;
    }
    const t = String(req.query['tipo'] ?? 'trip');
    const tipo: TipoDiagnostico = t === 'order' || t === 'errand' ? t : 'trip';
    const drivers = await diagnoseMatching(lat, lng, tipo);
    res.json({
      success: true,
      data: { lat, lng, tipo, radiusMeters: 5000, freshnessSeconds: 120, drivers },
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /admin/metrics
router.get('/metrics', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await getAdminMetrics(plazaDeLaPeticion(req)) });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /admin/metrics/servicios?dias=1|7|30|90 — TODO lo que se trabaja en las
// dos apps, servicio por servicio (viajes, domicilios, mesa, mandados,
// intermunicipal, puestos, fletes): pedidos, completados, éxito, sin
// conductor, valor movido e ingreso de ZIPA. Ver `lib/metricas-servicios.ts`.
router.get('/metrics/servicios', async (req: Request, res: Response): Promise<void> => {
  const dias = Number(req.query['dias'] ?? 7);
  try {
    res.json({ success: true, data: await getMetricasServicios(dias, plazaDeLaPeticion(req)) });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /admin/metrics/negocio?dias=30 — las tres cifras con las que se juzga el
// piloto: viajes por día, tasa de emparejamiento y retención semanal.
//
// Aparte de /metrics a propósito: éstas hacen series y cohortes, y no deben
// retrasar los números operativos que el administrador mira de un vistazo.
router.get('/metrics/negocio', async (req: Request, res: Response): Promise<void> => {
  const dias = Number(req.query['dias'] ?? 30);
  try {
    res.json({ success: true, data: await getMetricasNegocio(dias, plazaDeLaPeticion(req)) });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /admin/metrics/reservas?dias=30 — si el tablero de reservas funciona.
//
// La pregunta que hasta ahora no tenía respuesta: de lo que se pide con
// antelación, cuánto encuentra conductor, en cuánto tiempo, y cuánto se cae.
router.get('/metrics/reservas', async (req: Request, res: Response): Promise<void> => {
  const dias = Number(req.query['dias'] ?? 30);
  try {
    res.json({ success: true, data: await getMetricasReservas(dias, plazaDeLaPeticion(req)) });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /admin/reservas/:tripId/avisos — a quién se le avisó de esa reserva.
//
// Existe para responder «a mí no me llegó»: o se ve su fila con el motivo
// («documentos vencidos»), o no está y entonces ni fue candidato.
router.get('/reservas/:tripId/avisos', async (req: Request, res: Response): Promise<void> => {
  const { tripId } = req.params as { tripId: string };
  try {
    res.json({ success: true, data: await avisosDeReserva(tripId) });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /admin/metrics/negocio.csv?dias=30 — las mismas cifras, para guardar.
//
// Un piloto de un mes se juzga comparando: la semana tres contra la uno, esta
// ciudad contra la otra. Eso no se hace mirando una pantalla que solo sabe del
// presente.
router.get('/metrics/negocio.csv', async (req: Request, res: Response): Promise<void> => {
  const dias = Number(req.query['dias'] ?? 30);
  const plaza = plazaDeLaPeticion(req);
  try {
    const m = await getMetricasNegocio(dias, plaza);
    const nombre = `piloto-${plaza ?? 'todo'}-${m.desde}_${m.hasta}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    // BOM: sin él, Excel abre el archivo en Latin-1 y «Retención» sale rota.
    res.send('\ufeff' + metricasACsv(m, plaza));
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /admin/diagnostics — comprobación REAL de las integraciones.
// /health solo mira si las variables existen; esto las EJERCITA: escribe y lee
// un objeto en el bucket y consulta el Verify Service de Twilio (sin enviar
// SMS). Protegido por requireAdmin porque hace llamadas con efectos.
router.get('/diagnostics', async (_req: Request, res: Response): Promise<void> => {
  try {
    const [uploads, sms, push, huerfanos] = await Promise.all([
      probeUploads(), probeSms(), probePush(), contarArchivosHuerfanos(),
    ]);
    res.json({ success: true, data: { uploads, sms, push, huerfanos } });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /admin/drivers
// POST /admin/drivers/:id/push-prueba — manda un aviso real a ese conductor.
//
// Que la sonda diga «configurado» no prueba que el aviso ENTRE en el teléfono.
// Esto lo manda y el admin mira la pantalla.
router.post('/drivers/:id/push-prueba', async (req: Request, res: Response): Promise<void> => {
  const r = await enviarPushDePrueba(req.params['id']!);
  res.status(r.enviado ? 200 : 400).json(
    r.enviado ? { success: true, data: r } : { success: false, error: r.motivo },
  );
});

// GET /admin/aviso-masivo/alcance · POST /admin/aviso-masivo — notificación a
// todos los pasajeros, a todos los conductores o a los dos (p. ej. «actualiza
// la app»). Las reglas viven en lib/aviso-masivo.
router.get('/aviso-masivo/alcance', async (_req: Request, res: Response): Promise<void> => {
  try {
    const [alcance, grupos] = await Promise.all([alcanceAvisoMasivo(), alcancePorGrupo()]);
    res.json({ success: true, data: { ...alcance, grupos, plantilla: PLANTILLA_ACTUALIZAR, plantillas: PLANTILLAS_GRUPO } });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

router.post('/aviso-masivo', async (req: Request, res: Response): Promise<void> => {
  const aviso = validarAviso(req.body);
  if (typeof aviso === 'string') { res.status(400).json({ success: false, error: aviso }); return; }
  try {
    const body = req.body as Record<string, unknown>;
    const r = await publicarAviso(aviso, {
      dias: diasEnApp(body['dias']),
      notificar: body['notificar'] !== false,
    });
    if ('esperarMin' in r) {
      res.status(429).json({
        success: false,
        error: `Ya se envió un aviso a ese público hace poco. Espera ${r.esperarMin} min para no repetirlo.`,
      });
      return;
    }
    res.json({ success: true, data: r });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /admin/avisos · POST /admin/avisos/:id/quitar — los que se ven en las apps.
router.get('/avisos', async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await listarAvisosAdmin() });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

router.post('/avisos/:id/quitar', async (req: Request, res: Response): Promise<void> => {
  try {
    const ok = await quitarAviso(req.params['id']!);
    if (!ok) { res.status(404).json({ success: false, error: 'Ese aviso ya no estaba en la app.' }); return; }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /admin/clients/:id/push-prueba — lo mismo, a la app del pasajero.
router.post('/clients/:id/push-prueba', async (req: Request, res: Response): Promise<void> => {
  const r = await enviarPushDePruebaACliente(req.params['id']!);
  res.status(r.enviado ? 200 : 400).json(
    r.enviado ? { success: true, data: r } : { success: false, error: r.motivo },
  );
});

router.get('/drivers', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: _paraAliado(req, await listDriversForAdmin(plazaDeLaPeticion(req))) });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /admin/drivers/:id/verify · /:id/unverify — atajo de piloto.
router.post('/drivers/:id/verify', async (req: Request, res: Response): Promise<void> => {
  const ok = await setDriverVerified(req.params['id']!, true);
  if (!ok) { res.status(404).json({ success: false, error: 'Conductor no encontrado' }); return; }
  res.json({ success: true });
});

router.post('/drivers/:id/unverify', async (req: Request, res: Response): Promise<void> => {
  const ok = await setDriverVerified(req.params['id']!, false);
  if (!ok) { res.status(404).json({ success: false, error: 'Conductor no encontrado' }); return; }
  res.json({ success: true });
});

// POST /admin/drivers/:id/release — des-atasca al conductor: cancela TODOS sus
// servicios activos (viaje, mandado, pedido, intermunicipal), devuelve sus
// fletes al tablero y lo deja ONLINE. Libera también a los clientes colgados.
router.post('/drivers/:id/release', async (req: Request, res: Response): Promise<void> => {
  const result = await releaseDriver(req.params['id']!);
  if (!result.ok) { res.status(404).json({ success: false, error: 'Conductor no encontrado' }); return; }
  res.json({ success: true, data: result });
});

// GET /admin/stuck — los servicios colgados sin conductor, uno a uno.
//
// El panel ya los CONTABA («3 servicios sin conductor desde hace más de 30
// minutos») y no había forma de actuar sobre ninguno: `releaseDriver` trabaja
// a través del conductor, y estos no tienen.
router.get('/stuck', async (_req: Request, res: Response): Promise<void> => {
  res.json({ success: true, data: await listarServiciosAtascados() });
});

// POST /admin/stuck/:tipo/:id/cancel — cancela uno y libera a quien esperaba.
router.post('/stuck/:tipo/:id/cancel', async (req: Request, res: Response): Promise<void> => {
  const tipo = req.params['tipo'];
  if (!esTipoAtascado(tipo)) {
    res.status(400).json({ success: false, error: 'Tipo de servicio desconocido' });
    return;
  }
  const r = await cancelarServicioAtascado(tipo, req.params['id']!);
  if (!r.ok) { res.status(400).json({ success: false, error: r.motivo ?? 'No se pudo cancelar' }); return; }
  res.json({ success: true, data: r });
});

// GET /admin/servicios-en-curso?q= — viajes, envíos, pedidos y mandados con
// conductor, uno a uno, con los códigos que el conductor necesita para
// avanzar. «Liberar conductor» cancela TODO lo que lleva; esto actúa sobre uno.
router.get('/servicios-en-curso', async (req: Request, res: Response): Promise<void> => {
  const q = typeof req.query['q'] === 'string' ? req.query['q'].slice(0, 80) : undefined;
  res.json({ success: true, data: await listarServiciosEnCurso(q) });
});

// POST /admin/servicios-en-curso/:tipo/:id/liberar — se lo quita a su conductor
// y busca otro. POST …/cancelar — lo cierra y avisa a todos.
router.post('/servicios-en-curso/:tipo/:id/:accion', async (req: Request, res: Response): Promise<void> => {
  const { tipo, id, accion } = req.params as { tipo: string; id: string; accion: string };
  if (!esTipoEnCurso(tipo)) {
    res.status(400).json({ success: false, error: 'Tipo de servicio desconocido' });
    return;
  }
  if (accion !== 'liberar' && accion !== 'cancelar') {
    res.status(404).json({ success: false, error: 'Acción desconocida' });
    return;
  }
  try {
    if (accion === 'liberar') await liberarServicioAdmin(tipo, id);
    else await cancelarServicioAdmin(tipo, id);
    res.json({ success: true });
  } catch (e) {
    if (e instanceof AdminServicioError) {
      res.status(e.status).json({ success: false, error: e.message });
      return;
    }
    // Express 4 no atrapa el rechazo de un manejador async: sin esto la
    // petición se quedaba colgada y el panel sin respuesta.
    console.error(`[Admin] ${accion} ${tipo} ${id} falló:`, e);
    res.status(500).json({ success: false, error: 'No se pudo completar la acción. Intenta de nuevo.' });
  }
});

// GET /admin/no-recibidos?ver=abiertos|todos — pedidos y mandados que el
// cliente pidió y no recibió. POST …/:id/:accion { monto? }: cobrar (el cliente
// queda debiendo), pagado, perdonar, reconocer y no-reconocer (al repartidor).
router.get('/no-recibidos', async (req: Request, res: Response): Promise<void> => {
  const [casos, porRevisar] = await Promise.all([
    listarNoRecibidos(req.query['ver'] === 'todos' ? 'todos' : 'abiertos'), contarNoRecibidosPorRevisar(),
  ]);
  res.json({ success: true, data: { casos, porRevisar } });
});
router.post('/no-recibidos/:id/:accion', async (req: Request, res: Response): Promise<void> => {
  const id = req.params['id']!;
  const monto = (req.body as { monto?: unknown } | undefined)?.monto;
  const admin = req.adminPhone ?? 'admin';
  try {
    switch (req.params['accion']) {
      case 'cobrar': await cobrarAlCliente(id, monto, admin); break;
      case 'pagado': await cerrarSaldo(id, 'pagado', admin); break;
      case 'perdonar': await cerrarSaldo(id, 'perdonado', admin); break;
      case 'reconocer': await reconocerAlRepartidor(id, monto, admin); break;
      case 'no-reconocer': await noReconocerAlRepartidor(id, admin); break;
      default: res.status(404).json({ success: false, error: 'Acción desconocida' }); return;
    }
    res.json({ success: true });
  } catch (e) {
    if (e instanceof NoRecibidoError) { res.status(e.status).json({ success: false, error: e.message }); return; }
    console.error('[Admin] no-recibidos falló:', e);
    res.status(500).json({ success: false, error: 'No se pudo completar la acción. Intenta de nuevo.' });
  }
});

// POST /admin/drivers/:id/compliance/clear — desbloqueo manual del kill-switch
// documental. OJO: si el documento sigue vencido en BD, el barrido diario
// vuelve a bloquear; corrige también el documento (fecha o re-aprobación).
router.post('/drivers/:id/compliance/clear', async (req: Request, res: Response): Promise<void> => {
  try {
    await adminClearCompliance(req.params['id']!);
    res.json({ success: true });
  } catch {
    res.status(404).json({ success: false, error: 'Conductor no encontrado' });
  }
});

// POST /admin/drivers/:id/background — (re)consulta antecedentes a demanda.
// Con BACKGROUND_CHECK_PROVIDER=none devuelve el estado actual sin tocar nada.
router.post('/drivers/:id/background', async (req: Request, res: Response): Promise<void> => {
  try {
    const data = await checkDriverBackground(req.params['id']!);
    res.json({ success: true, data });
  } catch (err) {
    if (err instanceof BackgroundCheckError) {
      res.status(400).json({ success: false, error: err.message });
      return;
    }
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /admin/drivers/:id/kyc { status: 'VERIFIED'|'REJECTED'|'IN_REVIEW', reference? }
// Decisión manual de identidad del conductor (revisión de selfie + documento).
const KYC_DECISIONS = new Set(['VERIFIED', 'REJECTED', 'IN_REVIEW']);
// POST /admin/drivers/:id/habilitar — deja al conductor listo para trabajar.
//
// Con los dos gates encendidos hacen falta DOS acciones en sitios distintos
// (aprobar documentos y marcar la identidad), y olvidarse de la segunda deja al
// conductor sin poder conectarse sin que nadie entienda por qué. Esto hace las
// dos y devuelve si quedó desbloqueado de verdad.
//
// No sustituye a revisar los papeles: es el botón que se pulsa DESPUÉS de
// mirarlos, y por eso el panel pide confirmación.
router.post('/drivers/:id/habilitar', async (req: Request, res: Response): Promise<void> => {
  const id = req.params['id']!;
  try {
    const existe = await setDriverVerified(id, true);
    if (!existe) {
      res.status(404).json({ success: false, error: 'Conductor no encontrado' });
      return;
    }
    await setDriverKycStatus(id, 'VERIFIED');
    // La verdad no es «hice dos updates», es «¿ya puede conectarse?». Puede que
    // no: un documento vencido lo sigue bloqueando, y el admin tiene que verlo.
    const motivo = await motivoParaNoConectar(id);
    res.json({
      success: true,
      data: { habilitado: motivo === null, motivo: motivo?.error ?? null },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'No se pudo habilitar';
    res.status(err instanceof KycError ? 404 : 400).json({ success: false, error: msg });
  }
});

// POST /admin/clave-personal/reset { phone } — borra la clave personal de toda
// cuenta con ese teléfono. Ver `lib/clave-personal`.
router.post('/clave-personal/reset', async (req: Request, res: Response): Promise<void> => {
  const phone = (req.body as { phone?: unknown })?.phone;
  if (typeof phone !== 'string' || phone.replace(/\D/g, '').length < 10) {
    res.status(400).json({ success: false, error: 'Escribe un teléfono válido.' });
    return;
  }
  const r = await restablecerClavesPorTelefono(phone);
  console.log(`[ADMIN] ${req.adminPhone} restableció la clave personal de ${phone}:`, r);
  res.json({ success: true, data: r });
});

router.post('/drivers/:id/kyc', async (req: Request, res: Response): Promise<void> => {
  const { status, reference } = req.body as { status?: string; reference?: string };
  if (!status || !KYC_DECISIONS.has(status)) {
    res.status(400).json({ success: false, error: 'status debe ser VERIFIED, REJECTED o IN_REVIEW' });
    return;
  }
  try {
    const data = await setDriverKycStatus(
      req.params['id']!,
      status as 'VERIFIED' | 'REJECTED' | 'IN_REVIEW',
      reference,
    );
    res.json({ success: true, data });
  } catch (err) {
    if (err instanceof KycError) {
      res.status(404).json({ success: false, error: err.message });
      return;
    }
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /admin/alerts — alertas de seguridad en vivo (geocerca/detención/desvío)
// de TODA la plataforma, para la pestaña SOS del panel.
router.get('/alerts', async (_req: Request, res: Response): Promise<void> => {
  res.json({ success: true, data: await listSafetyAlerts() });
});

// GET /admin/legal — qué versión está publicada y si hay canal de contacto.
// POST /admin/legal/:kind/publish — publica una versión nueva. Es una acción
// EXPLÍCITA y no algo que pase al desplegar: obliga a todos los usuarios a
// volver a aceptar, porque el consentimiento se guarda por versión.
router.get('/legal', async (_req: Request, res: Response): Promise<void> => {
  const [terms, privacy] = await Promise.all([
    getActiveLegalDoc('TERMS'),
    getActiveLegalDoc('PRIVACY'),
  ]);
  res.json({
    success: true,
    data: {
      terms: { version: terms.version, publishedAt: terms.publishedAt },
      privacy: { version: privacy.version, publishedAt: privacy.publishedAt },
      versionDelDia: versionDelDia(),
      contactoConfigurado: contactoLegalConfigurado(),
      contactos: contactos(),
    },
  });
});

router.post('/legal/:kind/publish', async (req: Request, res: Response): Promise<void> => {
  const kind = String(req.params['kind'] ?? '').toUpperCase();
  if (kind !== 'TERMS' && kind !== 'PRIVACY') {
    res.status(400).json({ success: false, error: 'Documento desconocido.' });
    return;
  }
  const { version, body, title } = req.body as {
    version?: string; body?: string; title?: string;
  };
  try {
    const r = await publishLegalDoc(kind, { version, body, title });
    res.json({ success: true, data: r });
  } catch (e) {
    res.status(400).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
  }
});

// GET /admin/takedowns — solicitudes de retiro DMCA. POST .../:id/resolve
// { action: 'REMOVED'|'REJECTED' } — el admin retira el contenido a mano
// (borrar el archivo/producto) y deja constancia aquí.
router.get('/takedowns', async (_req: Request, res: Response): Promise<void> => {
  res.json({ success: true, data: await listTakedowns() });
});
router.post('/takedowns/:id/resolve', async (req: Request, res: Response): Promise<void> => {
  const action = (req.body as { action?: string }).action;
  if (action !== 'REMOVED' && action !== 'REJECTED') {
    res.status(400).json({ success: false, error: "action debe ser 'REMOVED' o 'REJECTED'" });
    return;
  }
  const data = await resolveTakedown(req.params['id']!, action, req.adminPhone ?? 'admin');
  if (!data) { res.status(404).json({ success: false, error: 'Solicitud no encontrada' }); return; }
  res.json({ success: true, data });
});

// ─── Moderación de contenido de usuario ─────────────────────────────────────
//
// La cuarta pieza que exigen Apple 1.2 y Play: además de poder reportar y
// bloquear, alguien tiene que MIRAR lo reportado. Un buzón que nadie abre no
// es un sistema de moderación.
router.get('/reports', async (req: Request, res: Response): Promise<void> => {
  const estado = String(req.query['status'] ?? 'PENDING');
  res.json({ success: true, data: await listarReportes(estado) });
});

router.post('/reports/:id/resolve', async (req: Request, res: Response): Promise<void> => {
  const { action, nota } = req.body as { action?: string; nota?: string };
  if (action !== 'ACTIONED' && action !== 'DISMISSED') {
    res.status(400).json({ success: false, error: "action debe ser 'ACTIONED' o 'DISMISSED'" });
    return;
  }
  try {
    await resolverReporte(req.params['id']!, action, req.adminPhone ?? 'admin', nota);
    res.json({ success: true, data: { ok: true } });
  } catch (err) {
    res.status(409).json({
      success: false,
      error: err instanceof Error ? err.message : 'No se pudo resolver',
    });
  }
});

// ─── Soporte con tickets ────────────────────────────────────────────────────────

const SUPPORT_STATUSES = new Set<string>(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']);

// GET /admin/support?status=OPEN — lista de tickets.
router.get('/support', async (req: Request, res: Response): Promise<void> => {
  const status = typeof req.query['status'] === 'string' ? req.query['status'] : undefined;
  try {
    const filter = status && SUPPORT_STATUSES.has(status) ? (status as SupportStatus) : undefined;
    res.json({ success: true, data: await listAllTickets(filter) });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /admin/support/:id — detalle con mensajes.
router.get('/support/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await getTicketForAdmin(req.params['id']!) });
  } catch (err) {
    const status = err instanceof SupportError ? 404 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /admin/support/:id/reply { body } — responde el ticket.
router.post('/support/:id/reply', async (req: Request, res: Response): Promise<void> => {
  const { body } = req.body as { body?: string };
  if (!body) { res.status(400).json({ success: false, error: 'body es requerido' }); return; }
  try {
    res.json({ success: true, data: await adminReply(req.params['id']!, body) });
  } catch (err) {
    const status = err instanceof SupportError ? 400 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /admin/support/:id/status { status } — cambia el estado.
router.post('/support/:id/status', async (req: Request, res: Response): Promise<void> => {
  const { status } = req.body as { status?: string };
  if (!status || !SUPPORT_STATUSES.has(status)) {
    res.status(400).json({ success: false, error: 'status inválido' }); return;
  }
  try {
    res.json({ success: true, data: await setTicketStatus(req.params['id']!, status as SupportStatus) });
  } catch (err) {
    const st = err instanceof SupportError ? 404 : 500;
    res.status(st).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// ─── Verificación de identidad de clientes (KYC pasajero) ─────────────────────

// GET /admin/clients — clientes que iniciaron verificación.
router.get('/clients', async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await listClientsForKyc() });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// ─── Borrar desde el panel ───────────────────────────────────────────────────
// Las cuentas se borran por el MISMO camino que «Eliminar mi cuenta» (se
// anonimiza y se conserva lo liquidado); lo que tiene historial se desactiva
// en vez de arrancarse. Ver admin-borrado.service.ts.
function responderBorrado(res: Response, err: unknown): void {
  if (err instanceof BorradoAdminError) {
    res.status(err.status).json({ success: false, error: err.message });
    return;
  }
  res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
}

// GET /admin/registrados?tipo=cliente|conductor&q=&pagina= — todas las cuentas.
router.get('/registrados', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({
      success: true,
      data: await listarRegistrados({
        tipo: req.query['tipo'] === 'conductor' ? 'conductor' : 'cliente',
        q: String(req.query['q'] ?? ''),
        pagina: Number(req.query['pagina'] ?? 1),
        ciudad: plazaDeLaPeticion(req),
      }),
    });
  } catch (err) { responderBorrado(res, err); }
});

// GET /admin/uso-clientes — cuántos abren la app, piden y reciben, y en qué
// ciudad están. Es de toda la plataforma: quien administra una sola no lo ve.
router.get('/uso-clientes', async (req: Request, res: Response): Promise<void> => {
  if (req.adminCity) { res.status(403).json({ success: false, error: 'Solo para quien administra todas las ciudades.' }); return; }
  try {
    res.json({ success: true, data: await usoDeClientes() });
  } catch (err) { responderBorrado(res, err); }
});

// POST /admin/clients/:id/prueba { esPrueba } — una cuenta del equipo sigue
// funcionando igual, pero deja de contar en las métricas.
router.post('/clients/:id/prueba', async (req: Request, res: Response): Promise<void> => {
  try {
    const ok = await marcarDePrueba(req.params['id']!, (req.body as { esPrueba?: unknown } | undefined)?.esPrueba === true);
    if (!ok) { res.status(404).json({ success: false, error: 'Esa cuenta no existe o fue eliminada.' }); return; }
    res.json({ success: true });
  } catch (err) { responderBorrado(res, err); }
});

// GET /admin/cancelados?dias=1|7|30|90 — cada servicio que se cayó, por qué
// (probablemente) y a quién llamar. Ver `lib/cancelados`.
router.get('/cancelados', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await listarCancelados(Number(req.query['dias'] ?? 7), plazaDeLaPeticion(req)) });
  } catch (err) { responderBorrado(res, err); }
});

// GET /admin/registrados/:tipo/:id — la ficha completa de una persona.
router.get('/registrados/:tipo/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params['id']!;
    // La plaza se exige solo a quien administra UNA ciudad: a los demás el
    // selector les filtra la lista, no les cierra una ficha que ya encontraron.
    const ficha = req.params['tipo'] === 'conductor'
      ? await fichaDeConductor(id, req.adminCity ?? null)
      : await fichaDeCliente(id);
    if (!ficha) {
      res.status(404).json({ success: false, error: 'Esa cuenta no existe o fue eliminada.' });
      return;
    }
    res.json({ success: true, data: ficha });
  } catch (err) { responderBorrado(res, err); }
});

// GET /admin/clients/buscar?q= — cualquier cliente, no solo los de KYC.
router.get('/clients/buscar', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await buscarClientesAdmin(String(req.query['q'] ?? '')) });
  } catch (err) { responderBorrado(res, err); }
});

// POST /admin/clients/:id/delete
router.post('/clients/:id/delete', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await eliminarClienteAdmin(req.params['id']!) });
  } catch (err) { responderBorrado(res, err); }
});

// POST /admin/drivers/:id/delete
router.post('/drivers/:id/delete', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await eliminarConductorAdmin(req.params['id']!) });
  } catch (err) { responderBorrado(res, err); }
});

// GET /admin/drivers/:id/vehicles
router.get('/drivers/:id/vehicles', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await listarVehiculosDeConductor(req.params['id']!) });
  } catch (err) { responderBorrado(res, err); }
});

// POST /admin/vehicles/:id/delete — sin historial se borra; con historial se desactiva.
router.post('/vehicles/:id/delete', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await eliminarVehiculoAdmin(req.params['id']!) });
  } catch (err) { responderBorrado(res, err); }
});

// POST /admin/businesses/:id/delete — solo un negocio sin pedidos ni plata.
router.post('/businesses/:id/delete', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await eliminarNegocioAdmin(req.params['id']!) });
  } catch (err) { responderBorrado(res, err); }
});

// POST /admin/clients/:id/kyc { status } — decisión manual de identidad del cliente.
router.post('/clients/:id/kyc', async (req: Request, res: Response): Promise<void> => {
  const { status } = req.body as { status?: string };
  if (!status || !KYC_DECISIONS.has(status)) {
    res.status(400).json({ success: false, error: 'status debe ser VERIFIED, REJECTED o IN_REVIEW' });
    return;
  }
  try {
    const data = await setClientKycStatus(req.params['id']!, status as 'VERIFIED' | 'REJECTED' | 'IN_REVIEW');
    res.json({ success: true, data });
  } catch (err) {
    const st = err instanceof ClientKycError ? 404 : 500;
    res.status(st).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// ─── Negocios (comercios) ─────────────────────────────────────────────────────

// GET /admin/businesses?q=texto
router.get('/businesses', async (req: Request, res: Response): Promise<void> => {
  try {
    const q = typeof req.query['q'] === 'string' ? (req.query['q'] as string) : undefined;
    res.json({ success: true, data: await listBusinessesForAdmin(q, plazaDeLaPeticion(req)) });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /admin/businesses/listado { name, address, category, phone?, city? }
//
// Abre la ficha de un comercio con el que todavía no se ha hablado. Nace sin
// reclamar: sus precios se enseñan como referencia y sus pedidos salen como
// mandados de compra. Devuelve el enlace del portal, que es con el que se le
// carga la carta desde una foto — y el mismo que se le entrega el día que
// diga que sí.
// GET /admin/businesses/ubicacion-dudosa — comercios cuya ubicación no sirve
// para despachar: sin punto, sin plaza, o con el punto lejos de su ciudad.
// Hasta que alguien fija el punto en su portal, sus compras se buscan en el
// centro de su ciudad (o en la entrega del cliente), no en el local.
router.get('/businesses/ubicacion-dudosa', async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await listarComerciosMalUbicados() });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /admin/carta-reportes — cartas que un dueño marcó como «se leyó mal».
// GET /admin/carta-reportes/:id/prueba.json — la carta lista para volverla una
// prueba: la respuesta del OCR (la misma forma que lee `palabrasDeRespuestaVision`),
// lo que salió y lo que dijo el dueño.
router.get('/carta-reportes', async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await listarReportesCarta() });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

router.get('/carta-reportes/:id/prueba.json', async (req: Request, res: Response): Promise<void> => {
  try {
    const r = await reporteCartaCompleto(String(req.params['id']));
    if (!r) {
      res.status(404).json({ success: false, error: 'Ese reporte no existe.' });
      return;
    }
    res.setHeader('Content-Disposition', `attachment; filename="carta-${r.id}.json"`);
    res.json({
      success: true,
      data: {
        negocio: r.business.name,
        fecha: r.createdAt.toISOString(),
        foto: r.photoUrl,
        comentario: r.comentario,
        respuestaOcr: r.ocrRaw,
        lectura: r.lectura,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

router.post('/businesses/listado', async (req: Request, res: Response): Promise<void> => {
  const b = req.body as Record<string, unknown>;
  try {
    const ficha = await abrirFichaDeComercio({
      name: String(b['name'] ?? ''),
      address: String(b['address'] ?? ''),
      category: String(b['category'] ?? ''),
      ...(typeof b['phone'] === 'string' ? { phone: b['phone'] } : {}),
      // Quien está atado a una ciudad solo abre fichas en la suya.
      ...(req.adminCity
        ? { city: req.adminCity }
        : typeof b['city'] === 'string' ? { city: b['city'] } : {}),
    });
    res.status(201).json({ success: true, data: ficha });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : 'No se pudo abrir la ficha',
    });
  }
});

// POST /admin/businesses/:id/category { category } — corrige el rubro del local.
router.post('/businesses/:id/category', async (req: Request, res: Response): Promise<void> => {
  try {
    await updateBusinessSettings(req.params['id']!, { category: String(req.body?.['category'] ?? '') });
    res.json({ success: true, data: { ok: true } });
  } catch (err) {
    res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /admin/businesses/:id/entregar — el dueño se queda con su ficha.
router.post('/businesses/:id/entregar', async (req: Request, res: Response): Promise<void> => {
  try {
    await entregarFichaAlDueno(req.params['id']!);
    res.json({ success: true });
  } catch {
    res.status(404).json({ success: false, error: 'Negocio no encontrado' });
  }
});

// POST /admin/businesses/:id/activate · /deactivate · /unpaid · /paid
//
// `unpaid` NO es desactivar: el local sigue en la vitrina con su carta y sus
// pedidos a domicilio salen como mandados de ZIPA. Desactivar lo esconde.
router.post('/businesses/:id/:action', async (req: Request, res: Response): Promise<void> => {
  const action = req.params['action'];
  if (action !== 'activate' && action !== 'deactivate' && action !== 'unpaid' && action !== 'paid') {
    res.status(400).json({ success: false, error: 'Acción inválida' });
    return;
  }
  try {
    if (action === 'unpaid' || action === 'paid') {
      await setBusinessUnpaid(req.params['id']!, action === 'unpaid');
      res.json({ success: true });
      return;
    }
    await setBusinessActive(req.params['id']!, action === 'activate');
    res.json({ success: true });
  } catch {
    res.status(404).json({ success: false, error: 'Negocio no encontrado' });
  }
});

// ─── Empresas de transporte (operadores) ──────────────────────────────────────

const OPERATOR_STATUSES = new Set<string>(['PENDING', 'ACTIVE', 'SUSPENDED']);

// GET /admin/operators?status=PENDING|ACTIVE|SUSPENDED
router.get('/operators', async (req: Request, res: Response): Promise<void> => {
  const raw = (req.query['status'] as string | undefined)?.toUpperCase();
  const status = raw && OPERATOR_STATUSES.has(raw) ? (raw as OperatorStatus) : undefined;
  try {
    res.json({ success: true, data: await listOperatorsForAdmin(status) });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /admin/operators/:id/verify — aprueba la habilitación (ACTIVE + verificada).
router.post('/operators/:id/verify', async (req: Request, res: Response): Promise<void> => {
  const ok = await setOperatorStatus(req.params['id']!, 'ACTIVE');
  if (!ok) { res.status(404).json({ success: false, error: 'Empresa no encontrada' }); return; }
  res.json({ success: true });
});

// POST /admin/operators/:id/commission { rate } — comisión negociada con la flota.
//
// `rate` vacío la quita y la empresa vuelve a pagar la de su ciudad (o la
// global). Solo afecta a lo que se liquide después: lo ya cerrado guardó su
// comisión y no se recalcula.
router.post('/operators/:id/commission', async (req: Request, res: Response): Promise<void> => {
  try {
    const tasa = await setOperatorCommission(req.params['id']!, req.body?.['rate']);
    res.json({ success: true, data: { commissionRate: tasa } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Error';
    res.status(msg.includes('no encontrada') ? 404 : 400).json({ success: false, error: msg });
  }
});

// GET /admin/me — quién soy y qué alcance tengo.
//
// El panel la necesita al arrancar: si el admin está atado a una plaza, el
// selector de ciudad se bloquea en la suya. La restricción REAL no vive aquí
// sino en `plazaDeLaPeticion` — esto solo evita ofrecerle un desplegable que
// el servidor le va a ignorar.
router.get('/me', (req: Request, res: Response): void => {
  res.json({ success: true, data: { phone: req.adminPhone ?? null, city: req.adminCity ?? null, aliado: req.adminAliado === true } });
});

// GET/POST /admin/municipalities/:slug/config { open?, tariffs? } — abrir una
// ciudad y ponerle sus tarifas. Mientras no se abra, nada cambia allí.
router.get('/municipalities/:slug/config', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await tarifasDeCiudad(req.params['slug']!) });
  } catch (err) {
    res.status(404).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});
router.post('/municipalities/:slug/config', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await configurarCiudad(req.params['slug']!, req.body ?? {}) });
  } catch (err) {
    res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /admin/municipalities — las plazas y su comisión.
router.get('/municipalities', async (_req: Request, res: Response): Promise<void> => {
  res.json({ success: true, data: await listMunicipalities() });
});

// GET  /admin/alcohol                → ciudades con ley seca u horario de licor.
// POST /admin/municipalities/:slug/alcohol { pausadoHasta?, motivo?, desde?, hasta? }
//      Reemplaza la regla entera; todo vacío la quita. Rige en la carta y en la caja.
router.get('/alcohol', async (_req: Request, res: Response): Promise<void> => {
  res.json({ success: true, data: await listarReglasAlcohol() });
});
router.post('/municipalities/:slug/alcohol', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await fijarReglaAlcohol(req.params['slug']!, req.body ?? {}) });
  } catch (err) {
    res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /admin/municipalities/:slug/commission { rate } — comisión de la plaza.
//
// Es el precio de entrada de una ciudad nueva. Vacío la quita y se vuelve a la
// global. Solo afecta a lo que se liquide después.
router.post('/municipalities/:slug/commission', async (req: Request, res: Response): Promise<void> => {
  try {
    const tasa = await setMunicipalityCommission(req.params['slug']!, req.body?.['rate']);
    res.json({ success: true, data: { commissionRate: tasa } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Error';
    res.status(msg.includes('no encontrado') ? 404 : 400).json({ success: false, error: msg });
  }
});

// ─── Campañas de temporada («Burger Show») ───────────────────────────────────
//
// El admin crea la campaña (nombre, ciudad, fechas); cada local inscribe sus
// productos desde su portal y la app la anuncia mientras rige.

router.get('/campanas', async (_req: Request, res: Response): Promise<void> => {
  res.json({ success: true, data: await listarCampanasAdmin() });
});

function _errorDeCampana(res: Response, err: unknown): void {
  if (err instanceof CampanaError) {
    res.status(400).json({ success: false, error: err.message });
    return;
  }
  res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
}

// GET /admin/domicilio/tarifa — tramos, sectores, recargos y modo lluvia.
router.get('/domicilio/tarifa', (req: Request, res: Response): void => {
  const plaza = plazaDeLaPeticion(req);
  res.json({
    success: true,
    data: {
      porDistancia: domicilioPorDistancia(),
      tramos: conCiudad(plaza, () => leerTramos(valorTarifa('DOMICILIO_TRAMOS'))),
      sectores: conCiudad(plaza, () => leerSectores(valorTarifa('DOMICILIO_SECTORES'))),
      recargos: {
        noche: conCiudad(plaza, () => Number(valorTarifa('DOMICILIO_RECARGO_NOCHE_COP') ?? 1000)),
        domingo: conCiudad(plaza, () => Number(valorTarifa('DOMICILIO_RECARGO_DOMINGO_COP') ?? 1000)),
        lluvia: conCiudad(plaza, () => Number(valorTarifa('DOMICILIO_RECARGO_LLUVIA_COP') ?? 1500)),
      },
      lluviaHasta: lluviaHastaCuando(plaza)?.toISOString() ?? null,
    },
  });
});

// POST /admin/domicilio/lluvia { activa, horas? } — enciende o apaga el
// recargo por lluvia; se apaga solo pasadas las horas (2 por defecto).
router.post('/domicilio/lluvia', (req: Request, res: Response): void => {
  const b = (req.body ?? {}) as { activa?: unknown; horas?: unknown };
  const hasta = fijarLluvia(b.activa === true, Number(b.horas ?? 2), new Date(), plazaDeLaPeticion(req));
  res.json({ success: true, data: { lluviaHasta: hasta?.toISOString() ?? null } });
});

// POST /admin/campanas { title, subtitle?, citySlug?, desde, hasta, icon?, color? }
router.post('/campanas', async (req: Request, res: Response): Promise<void> => {
  try {
    res.status(201).json({ success: true, data: await crearCampana(req.body ?? {}) });
  } catch (err) {
    _errorDeCampana(res, err);
  }
});

// POST /admin/campanas/:id — reemplaza todos los datos de la campaña.
router.post('/campanas/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await actualizarCampana(req.params['id']!, req.body ?? {}) });
  } catch (err) {
    _errorDeCampana(res, err);
  }
});

// POST /admin/campanas/:id/activar { active } — encender/apagar sin borrar.
router.post('/campanas/:id/activar', async (req: Request, res: Response): Promise<void> => {
  try {
    const active = req.body?.['active'] === true;
    res.json({ success: true, data: await encenderCampana(req.params['id']!, active) });
  } catch (err) {
    _errorDeCampana(res, err);
  }
});

// POST /admin/operators/:id/suspend
router.post('/operators/:id/suspend', async (req: Request, res: Response): Promise<void> => {
  const ok = await setOperatorStatus(req.params['id']!, 'SUSPENDED');
  if (!ok) { res.status(404).json({ success: false, error: 'Empresa no encontrada' }); return; }
  res.json({ success: true });
});

// GET /admin/operators/:id/documents — habilitación, RUT, cámara de comercio…
router.get('/operators/:id/documents', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await listOperatorDocumentsForAdmin(req.params['id']!) });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /admin/operator-documents/:docId/:action (approve|reject)
router.post('/operator-documents/:docId/:action', async (req: Request, res: Response): Promise<void> => {
  const action = req.params['action'];
  if (action !== 'approve' && action !== 'reject') {
    res.status(400).json({ success: false, error: 'Acción inválida' });
    return;
  }
  const { reason } = (req.body ?? {}) as { reason?: string };
  const ok = await reviewOperatorDocument(
    req.params['docId']!,
    action === 'approve',
    reason,
    req.adminPhone,
  );
  if (!ok) { res.status(404).json({ success: false, error: 'Documento no encontrado' }); return; }
  res.json({ success: true });
});

// GET /admin/operators/:id/routes — rutas troncales declaradas por la empresa.
router.get('/operators/:id/routes', async (req: Request, res: Response): Promise<void> => {
  res.json({ success: true, data: await listOperatorRoutesForAdmin(req.params['id']!) });
});

// POST /admin/routes/:id/authorize · /admin/routes/:id/revoke
router.post('/routes/:id/authorize', async (req: Request, res: Response): Promise<void> => {
  const ok = await setOperatorRouteAuthorized(req.params['id']!, true);
  if (!ok) { res.status(404).json({ success: false, error: 'Ruta no encontrada' }); return; }
  res.json({ success: true });
});

router.post('/routes/:id/revoke', async (req: Request, res: Response): Promise<void> => {
  const ok = await setOperatorRouteAuthorized(req.params['id']!, false);
  if (!ok) { res.status(404).json({ success: false, error: 'Ruta no encontrada' }); return; }
  res.json({ success: true });
});

// GET /admin/sos
router.get('/sos', async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await listSosForAdmin() });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// GET /admin/promos · POST /admin/promos · POST /admin/promos/:id/toggle
router.get('/promos', async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await adminListPromos() });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

router.post('/promos', async (req: Request, res: Response): Promise<void> => {
  const b = req.body as Record<string, unknown>;
  if (typeof b['code'] !== 'string' || typeof b['value'] !== 'number'
      || (b['type'] !== 'PERCENT' && b['type'] !== 'FIXED')) {
    res.status(400).json({ success: false, error: 'code, type (PERCENT|FIXED) y value son requeridos' });
    return;
  }
  try {
    const promo = await adminCreatePromo({
      code: b['code'],
      description: typeof b['description'] === 'string' ? b['description'] : undefined,
      type: b['type'],
      value: b['value'],
      scope: b['scope'] === 'TRIPS' || b['scope'] === 'ORDERS' ? b['scope'] : 'ALL',
      minAmount: typeof b['minAmount'] === 'number' ? b['minAmount'] : undefined,
      maxDiscount: typeof b['maxDiscount'] === 'number' ? b['maxDiscount'] : undefined,
      maxRedemptions: typeof b['maxRedemptions'] === 'number' ? b['maxRedemptions'] : undefined,
      perUserLimit: typeof b['perUserLimit'] === 'number' ? b['perUserLimit'] : undefined,
      expiresAt: typeof b['expiresAt'] === 'string' && b['expiresAt'] ? b['expiresAt'] : undefined,
      createdBy: req.adminPhone!,
    });
    res.status(201).json({ success: true, data: promo });
  } catch (err) {
    const status = err instanceof PromoError ? 400 : 500;
    res.status(status).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

router.post('/promos/:id/toggle', async (req: Request, res: Response): Promise<void> => {
  const { active } = req.body as { active?: boolean };
  try {
    await adminTogglePromo(req.params['id']!, Boolean(active));
    res.json({ success: true });
  } catch {
    res.status(404).json({ success: false, error: 'Promo no encontrada' });
  }
});

// ─── Payouts (retiros) ───────────────────────────────────────────────────────

const PAYOUT_STATUSES = new Set<string>(['REQUESTED', 'PROCESSING', 'PAID', 'REJECTED']);

// GET /admin/payouts?status=REQUESTED|PROCESSING|PAID|REJECTED
// ── Comisiones que pagan los conductores (Bre-B / Nequi de ZIPA) ────────────
// GET /admin/comision/pagos?estado=REPORTED|APPROVED|REJECTED
router.get('/comision/pagos', async (req: Request, res: Response): Promise<void> => {
  const e = String(req.query['estado'] ?? 'REPORTED');
  const estado = e === 'APPROVED' || e === 'REJECTED' ? e : 'REPORTED';
  res.json({ success: true, data: await listarPagosComision(estado) });
});

// GET /admin/comision/deudores — quién debe y cuánto toca hoy.
router.get('/comision/deudores', async (_req: Request, res: Response): Promise<void> => {
  res.json({ success: true, data: await listarDeudores(), modo: modoDeCobro() });
});

// POST /admin/comision/conductores/:driverId/pago { amount, method, nota? }
// method: efectivo | breb | nequi | condonado (perdonar).
router.post('/comision/conductores/:driverId/pago', async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await registrarPagoAdmin(req.params['driverId']!, (req.body ?? {}) as Record<string, unknown>, req.adminPhone ?? 'admin');
    res.json({ success: true, data: p });
  } catch (err) {
    if (!(err instanceof CobroError)) console.error('[Comisión] pago admin:', err);
    res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /admin/comision/conductores/:driverId/cobrar — aviso para que pague ya.
router.post('/comision/conductores/:driverId/cobrar', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: { monto: await pedirPagoAhora(req.params['driverId']!) } });
  } catch (err) {
    if (!(err instanceof CobroError)) console.error('[Comisión] cobrar:', err);
    res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /admin/comision/pagos/:id/(aprobar|rechazar) { motivo? }
router.post('/comision/pagos/:id/:accion', async (req: Request, res: Response): Promise<void> => {
  const accion = req.params['accion'];
  if (accion !== 'aprobar' && accion !== 'rechazar') {
    res.status(404).json({ success: false, error: 'Acción desconocida' });
    return;
  }
  try {
    const ok = await revisarPagoComision(
      req.params['id']!, accion === 'aprobar', req.adminPhone ?? 'admin',
      typeof req.body?.motivo === 'string' ? req.body.motivo : undefined,
    );
    if (!ok) { res.status(409).json({ success: false, error: 'Ese pago ya fue revisado.' }); return; }
    res.json({ success: true, data: { ok: true } });
  } catch (err) {
    res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

router.get('/payouts', async (req: Request, res: Response): Promise<void> => {
  const raw = (req.query['status'] as string | undefined)?.toUpperCase();
  const status = raw && PAYOUT_STATUSES.has(raw) ? (raw as PayoutStatus) : undefined;
  try {
    res.json({ success: true, data: await listPayoutsForAdmin(status) });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// POST /admin/payouts/:id { status, reference?, notes? } — actualiza un retiro.
router.post('/payouts/:id', async (req: Request, res: Response): Promise<void> => {
  const b = req.body as { status?: string; reference?: string; notes?: string };
  if (!b.status || !PAYOUT_STATUSES.has(b.status)) {
    res.status(400).json({ success: false, error: 'status válido es requerido (REQUESTED|PROCESSING|PAID|REJECTED)' });
    return;
  }
  try {
    const updated = await adminUpdatePayout(req.params['id']!, b.status as PayoutStatus, {
      processedBy: req.adminPhone!,
      reference: typeof b.reference === 'string' ? b.reference : undefined,
      notes: typeof b.notes === 'string' ? b.notes : undefined,
    });
    if (!updated) { res.status(404).json({ success: false, error: 'Retiro no encontrado' }); return; }
    res.json({ success: true, data: updated });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Error' });
  }
});

// ─── Verificación de documentos (existente) ──────────────────────────────────

// GET /admin/verifications?status=PENDING|APPROVED|REJECTED
router.get('/verifications', async (req: Request, res: Response): Promise<void> => {
  const rawStatus = (req.query['status'] as string | undefined)?.toUpperCase();
  const validStatuses = new Set<string>(['PENDING', 'APPROVED', 'REJECTED']);
  const status = rawStatus && validStatuses.has(rawStatus)
    ? (rawStatus as DocumentStatus)
    : undefined;

  try {
    const docs = await listDocumentsForAdmin(status);
    res.json({ success: true, data: docs });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error al listar documentos';
    res.status(500).json({ success: false, error: message });
  }
});

// POST /admin/verifications/:docId/approve
router.post('/verifications/:docId/approve', async (req: Request, res: Response): Promise<void> => {
  const { docId } = req.params as { docId: string };
  try {
    const profile = await adminReviewDocument(docId, true, req.adminPhone!);
    if (!profile) { res.status(404).json({ success: false, error: 'Documento no encontrado' }); return; }
    res.json({ success: true, data: profile });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error al aprobar';
    res.status(500).json({ success: false, error: message });
  }
});

// POST /admin/verifications/:docId/reject
router.post('/verifications/:docId/reject', async (req: Request, res: Response): Promise<void> => {
  const { docId } = req.params as { docId: string };
  const { rejectionReason } = req.body as { rejectionReason?: string };
  try {
    const profile = await adminReviewDocument(docId, false, req.adminPhone!, rejectionReason);
    if (!profile) { res.status(404).json({ success: false, error: 'Documento no encontrado' }); return; }
    res.json({ success: true, data: profile });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error al rechazar';
    res.status(500).json({ success: false, error: message });
  }
});

// ─── HTML del panel ──────────────────────────────────────────────────────────

const PANEL_HTML = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>ZIPA — Panel de Operación</title>
  <style>
    /* Un solo sistema: slate de base y esmeralda como único acento, igual que
       el portal de empresas. Las tablas pasan a TARJETAS en el celular (ver
       etiquetarTablas al final del script): con 15 columnas, una tabla de
       escritorio en un teléfono es una tira que nadie puede leer. */
    :root {
      --fondo: #f1f5f9; --superficie: #fff; --borde: #e2e8f0; --borde-fuerte: #cbd5e1;
      --texto: #0f172a; --suave: #64748b; --marca: #059669; --marca-oscura: #047857;
      --marca-tenue: #ecfdf5; --peligro: #dc2626; --radio: 12px;
      --sombra: 0 1px 2px rgba(15,23,42,.06), 0 1px 8px rgba(15,23,42,.05);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html { -webkit-text-size-adjust: 100%; }
    body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--fondo); color: var(--texto); line-height: 1.45; }
    header { position: sticky; top: 0; z-index: 30; background: #0f172a; color: #fff; padding: 12px 20px; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; border-bottom: 3px solid var(--marca); }
    header h1 { font-size: 1.05rem; flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    header h1 svg { flex: 0 0 auto; }
    header select { width: auto; max-width: 220px; margin: 0; padding: 7px 10px; font-size: .85rem; }
    header button { width: auto; background: rgba(255,255,255,.12); padding: 7px 14px; font-size: .8rem; }
    .card { max-width: 380px; margin: 60px auto; background: var(--superficie); padding: 32px; border-radius: 16px; box-shadow: 0 2px 14px rgba(15,23,42,.12); border-top: 4px solid var(--marca); }
    .card h2 { margin-bottom: 18px; font-size: 1rem; text-align: center; }
    /* 16 px en los campos: con menos, Safari en iPhone acerca la página entera
       al tocar uno y el panel queda descolocado. */
    input, select, textarea { width: 100%; border: 1px solid var(--borde-fuerte); border-radius: 10px; padding: 10px 12px; font-size: 16px; margin-bottom: 12px; background: #fff; color: var(--texto); font-family: inherit; }
    input:focus, select:focus, textarea:focus { outline: 2px solid #05966955; border-color: var(--marca); }
    button { width: 100%; background: var(--marca); color: #fff; border: none; border-radius: 10px; padding: 11px; font-size: .92rem; cursor: pointer; font-weight: 600; font-family: inherit; }
    button:hover { filter: brightness(1.08); }
    button:disabled { opacity: .55; cursor: default; }
    #app { display: none; }
    #app > div { padding: 16px 20px 40px; max-width: 1240px; margin: 0 auto; }
    nav.tabs { display: flex; gap: 6px; margin: 0 -20px 18px; padding: 10px 20px; overflow-x: auto; scrollbar-width: none; position: sticky; top: var(--alto-cab, 59px); z-index: 20; background: var(--fondo); }
    nav.tabs::-webkit-scrollbar { display: none; }
    nav.tabs button { width: auto; flex: 0 0 auto; padding: 8px 16px; background: var(--superficie); color: var(--marca-oscura); border: 1px solid var(--borde-fuerte); font-size: .85rem; border-radius: 999px; white-space: nowrap; }
    nav.tabs button.active { background: var(--marca); color: #fff; border-color: var(--marca); }
    section h3 { font-size: 1rem; margin: 24px 0 8px; }
    .filtros-tabla { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 8px 0; }
    .filtros-tabla .filtro-q { flex: 1 1 220px; min-width: 0; }
    .filtros-tabla select { max-width: 220px; }
    .filtros-tabla .filtro-limpiar { width: auto; flex: 0 0 auto; padding: 10px 14px; background: transparent; color: var(--texto-2, #475569); border: 1px solid var(--borde); }
    .filtros-tabla .filtro-cuenta { font-size: 13px; color: var(--texto-2, #64748b); }
    .tabla { overflow-x: auto; border-radius: var(--radio); box-shadow: var(--sombra); background: var(--superficie); margin-bottom: 4px; }
    table { width: 100%; background: var(--superficie); border-radius: var(--radio); border-collapse: collapse; }
    .tabla table { box-shadow: none; }
    th { background: var(--marca-tenue); color: var(--marca-oscura); padding: 11px 13px; text-align: left; font-size: .72rem; text-transform: uppercase; letter-spacing: .02em; white-space: nowrap; }
    .angosta th { white-space: normal; padding: 9px 7px; font-size: .66rem; } .angosta td { padding: 11px 7px; }
    td { padding: 10px 13px; border-top: 1px solid #f1f5f9; font-size: .87rem; vertical-align: middle; }
    tr:hover td { background: #fafcff; }
    td .btn-sm, td a.btn-sm { margin: 2px 4px 2px 0; }
    /* Con ocho botones en una columna estrecha cada fila medía 220 px de alto:
       mejor que la tabla se desplace de lado dentro de su caja. */
    td.acciones { min-width: 300px; }
    .badge { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: .72rem; font-weight: 600; white-space: nowrap; }
    .badge-PENDING { background: #fff8e1; color: #b45309; }
    .badge-APPROVED, .badge-ONLINE, .badge-ok, .badge-approve { background: #e8f5e9; color: #2e7d32; }
    .badge-REJECTED, .badge-PANIC, .badge-reject { background: #fce4ec; color: #c62828; }
    .badge-OFFLINE { background: #eceff1; color: #546e7a; }
    .badge-ON_TRIP { background: #d1fae5; color: #047857; }
    .badge-REQUESTED { background: #fff8e1; color: #b45309; }
    .badge-PROCESSING { background: #d1fae5; color: #047857; }
    .badge-PAID { background: #e8f5e9; color: #2e7d32; }
    .btn-sm { display: inline-block; width: auto; padding: 6px 12px; border-radius: 8px; font-size: .78rem; margin-right: 4px; line-height: 1.3; }
    .btn-approve { background: #2e7d32; }
    .btn-reject { background: #c62828; }
    .btn-borrar { background: #fff; color: var(--peligro); border: 1px solid #fecaca; }
    .btn-borrar:hover { background: #fef2f2; filter: none; }
    .btn-gris { background: #f1f5f9; color: #334155; }
    a { color: var(--marca-oscura); }
    .muted { color: var(--suave); }
    /* El mensaje flota abajo: arriba se perdía cuando se actuaba sobre una
       fila al final de una tabla larga, y parecía que el botón no hacía nada. */
    #msg { position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); z-index: 50; max-width: min(560px, calc(100vw - 32px)); padding: 12px 18px; border-radius: 12px; display: none; box-shadow: 0 8px 24px rgba(15,23,42,.18); font-size: .9rem; }
    #msg.ok { background: #065f46; color: #fff; }
    #msg.err { background: #991b1b; color: #fff; }
    .empty { padding: 36px; text-align: center; color: #94a3b8; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 18px; }
    .metric { background: var(--superficie); border-radius: var(--radio); padding: 16px; box-shadow: var(--sombra); border: 1px solid var(--borde); }
    .metric .v { font-size: 1.5rem; font-weight: 700; color: var(--marca); }
    .metric .l { font-size: .76rem; color: var(--suave); margin-top: 4px; }
    form.inline, .inline { background: var(--superficie); padding: 16px; border-radius: var(--radio); margin-bottom: 16px; box-shadow: var(--sombra); display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; align-items: end; }
    form.inline label, .inline label { font-size: .72rem; color: var(--suave); display: block; margin-bottom: 4px; }
    form.inline input, form.inline select, .inline select { margin-bottom: 0; }
    .panel { margin-top: 18px; padding: 16px; background: #fafbfd; border: 1px solid var(--borde); border-radius: var(--radio); }
    .campos { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 10px; }
    body.aliado .solo-equipo, body.aliado td button { display: none !important; }
    .panel-cab { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 10px; }
    /* Avisos sobre fondo CLARO: los cajones café y vino oscuros se leían como
       un fallo del panel, no como una alerta. */
    .aviso { display: none; margin-bottom: 16px; padding: 14px 16px; border-radius: var(--radio); font-size: .87rem; line-height: 1.5; border: 1px solid; }
    .aviso-ambar { background: #fffbeb; border-color: #fcd34d; color: #78350f; }
    .aviso-rojo { background: #fef2f2; border-color: #fca5a5; color: #7f1d1d; }
    .aviso .btn-sm { margin-top: 2px; }
    .aviso table { margin-top: 10px; }
    @media (max-width: 720px) {
      header { padding: 10px 14px; gap: 8px; flex-wrap: nowrap; }
      header h1 { font-size: .95rem; }
      header h1 .resto { display: none; }
      header select { max-width: 132px; padding: 7px 8px; }
      header button { padding: 7px 10px; }
      #app > div { padding: 12px 14px 90px; }
      nav.tabs { margin: 0 -14px 14px; padding: 8px 14px; }
      .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
      .metric { padding: 12px; }
      .metric .v { font-size: 1.2rem; }
      .card { margin: 24px 16px; padding: 24px; }
      /* Tabla → tarjetas. Cada celda lleva su encabezado delante (data-label,
         lo pone etiquetarTablas), así una fila de 15 columnas se lee de arriba
         abajo en vez de exigir desplazarse de lado. */
      .tabla { overflow: visible; box-shadow: none; background: transparent; }
      .tabla table, .tabla tbody, .tabla tr, .tabla td { display: block; width: 100%; }
      .tabla table { background: transparent; }
      .tabla thead, .tabla tr.cabecera { display: none; }
      .tabla tr { background: var(--superficie); border: 1px solid var(--borde); border-radius: var(--radio); margin-bottom: 10px; padding: 6px 12px; box-shadow: var(--sombra); }
      .tabla tr:hover td { background: transparent; }
      /* Bloque con el rótulo FLOTANDO a la izquierda (no flex): una celda con
         dos piezas —«Kia Picanto» y «Amarillo · 2020»— se partía en columnas. */
      .tabla td { border: 0; padding: 8px 0; text-align: right; overflow: hidden; overflow-wrap: anywhere; }
      .tabla td + td { border-top: 1px solid #f1f5f9; }
      .tabla td[data-label]::before { content: attr(data-label); float: left; max-width: 46%; margin-right: 12px; text-align: left; font-size: .72rem; font-weight: 600; color: var(--suave); text-transform: uppercase; line-height: 1.9; }
      .tabla td.acciones, .tabla td:not([data-label]) { display: block; text-align: left; min-width: 0; }
      .tabla td.empty { text-align: center; }
      .aviso table td { color: var(--texto); }
    }
  </style>
</head>
<body>

<div id="login" class="card">
  <div style="display:flex;justify-content:center;margin-bottom:14px">
    <svg width="64" height="64" viewBox="0 0 64 64" aria-label="ZIPA">
      <g stroke-width="9" stroke-linecap="round" fill="none">
        <path d="M17 20 H47" stroke="#10b981"/>
        <path d="M45 22 L19 42" stroke="#34d399"/>
        <path d="M17 44 H47" stroke="#6ee7b7"/>
      </g>
      <path d="M21 14.5 L26 7 L32 12.5 L38 7 L43 14.5 Z" fill="#F2C75C"/>
      <circle cx="32" cy="10" r="1.6" fill="#FFF6DC"/>
    </svg>
  </div>
  <h2>Panel de operación ZIPA</h2>
  <div id="step-phone">
    <input id="phone" type="tel" autocomplete="tel" placeholder="+573001234567" />
    <button onclick="sendOtp()">Enviarme el código</button>
  </div>
  <div id="step-otp" style="display:none">
    <input id="otp" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="Código (6 dígitos)" />
    <button onclick="verifyOtp()">Entrar</button>
  </div>
  <p id="login-err" style="color:#c00;font-size:.8rem;margin-top:8px;"></p>
  <div id="riesgos" style="display:none;margin-top:14px;padding:10px 12px;border:1px solid #7f1d1d;background:#450a0a;border-radius:8px;color:#fecaca;font-size:.72rem;line-height:1.45;text-align:left"></div>
  <p id="diag" style="color:#94a3b8;font-size:.7rem;margin-top:14px;"></p>
</div>

<div id="app">
  <header>
    <h1><svg width="26" height="26" viewBox="0 0 64 64" aria-hidden="true"><g stroke-width="9" stroke-linecap="round" fill="none"><path d="M17 20 H47" stroke="#10b981"/><path d="M45 22 L19 42" stroke="#34d399"/><path d="M17 44 H47" stroke="#6ee7b7"/></g></svg><span>Panel<span class="resto"> de operación</span></span></h1>
    <select id="plaza" style="width:auto;margin-right:8px" onchange="cambiarPlaza()" title="Plaza"></select>
    <button onclick="logout()" style="width:auto">Salir</button>
  </header>
  <div>
    <div id="msg"></div>
    <div id="aviso-mapas" style="display:none;margin:0 0 14px;padding:12px 14px;border:1px solid #fecaca;background:#fef2f2;border-radius:10px;color:#991b1b;font-size:.85rem;line-height:1.45"></div>
    <nav class="tabs">
      <button data-tab="metrics" class="active" onclick="show('metrics')">Métricas</button>
      <button class="solo-equipo" data-tab="encurso" onclick="show('encurso')">En curso</button>
      <button id="btn-norecibidos" class="solo-equipo" data-tab="norecibidos" onclick="show('norecibidos')">No recibidos</button>
      <button class="solo-equipo" data-tab="cancelados" onclick="show('cancelados')">Cancelados</button>
      <button class="solo-equipo" data-tab="registrados" onclick="show('registrados')">Registrados</button>
      <button class="solo-equipo" data-tab="docs" onclick="show('docs')">Verificaciones</button>
      <button data-tab="drivers" onclick="show('drivers')">Conductores</button>
      <button class="solo-equipo" data-tab="clients" onclick="show('clients')">Clientes</button>
      <button class="solo-equipo" data-tab="operators" onclick="show('operators')">Empresas</button>
      <button data-tab="businesses" onclick="show('businesses')">Negocios</button>
      <button class="solo-equipo" data-tab="ciudades" onclick="show('ciudades')">Ciudades</button>
      <button class="solo-equipo" data-tab="sos" onclick="show('sos')">SOS</button>
      <button class="solo-equipo" data-tab="promos" onclick="show('promos')">Promos</button>
      <button class="solo-equipo" data-tab="payouts" onclick="show('payouts')">Retiros y comisiones</button>
      <button class="solo-equipo" data-tab="reports" onclick="show('reports')">Moderación</button>
      <button class="solo-equipo" data-tab="support" onclick="show('support')">Soporte</button>
    </nav>

    <section id="tab-metrics">
      <div id="stuck-warn" class="aviso aviso-ambar"></div>
      <div id="pilot-warn" class="aviso aviso-rojo"></div>
      <div class="grid" id="metrics-grid"><div class="empty">Cargando…</div></div>

      <h3 style="margin:22px 0 4px">Todo lo que trabajamos, por servicio</h3>
      <p style="color:#94a3b8;font-size:13px;margin:0 0 10px">
        Viajes, domicilios, pedidos en mesa, mandados, intermunicipal, puestos y fletes: lo pedido en el período y
        cómo terminó. «Pedidos» cuenta cada solicitud, aunque la misma persona insista; «Personas», cuántas distintas.
        «Sin conductor» incluye a quien se cansó de esperar y canceló.
        <select id="srv-dias" onchange="loadServicios()" style="width:auto;display:inline-block;margin-left:8px">
          <option value="1">Hoy</option>
          <option value="7" selected>7 días</option>
          <option value="30">30 días</option>
          <option value="90">90 días</option>
        </select>
      </p>
      <div class="grid" id="srv-total"></div>
      <div id="srv-serie" style="margin:10px 0"></div>
      <table data-sin-filtros class="angosta"><thead><tr><th>Servicio</th><th>Pedidos</th><th>Personas</th><th>Le salió a un conductor</th><th>Aceptados</th><th>Completados</th><th>Éxito</th><th>Sin conductor</th><th>Cancelados</th><th>En curso ahora</th><th>Valor movido</th><th>Ingreso ZIPA</th><th>Ticket promedio</th></tr></thead>
      <tbody id="srv-body"><tr><td colspan="13" class="empty">Cargando…</td></tr></tbody></table>
      <p id="srv-nota" class="muted" style="font-size:12px;margin:8px 0 0"></p>

      <h3 style="margin:22px 0 4px">El piloto en tres cifras (viajes de pasajeros)</h3>
      <p style="color:#94a3b8;font-size:13px;margin:0 0 10px">
        Lo de arriba es la operación del día. Esto es con lo que se decide si el negocio
        existe: si crece, si hay conductores suficientes y si la gente vuelve.
        <select id="neg-dias" onchange="loadNegocio()" style="width:auto;display:inline-block;margin-left:8px">
          <option value="7">7 días</option>
          <option value="30" selected>30 días</option>
          <option value="90">90 días</option>
        </select>
        <button class="btn-sm" style="background:#e0f2f1;color:#00695c;margin-left:8px" onclick="bajarNegocioCsv()">Descargar CSV</button>
      </p>
      <div id="negocio"><div class="empty">Cargando…</div></div>
      <h3 style="margin-top:1.2rem">Tablero de reservas</h3>
      <div id="reservas-metricas"><div class="empty">Cargando…</div></div>

      <div class="solo-equipo">
      <h3 style="margin:22px 0 10px">Estado de las integraciones</h3>
      <p style="color:#94a3b8;font-size:13px;margin:0 0 10px">
        Comprobación REAL: escribe y lee un archivo de prueba en el bucket y consulta Twilio
        (sin enviar SMS). Distinto de /health, que solo mira si las variables existen.
      </p>
      <button class="btn-sm" onclick="loadDiagnostics()">Probar ahora</button>
      <div id="diagnostics" style="margin-top:12px"></div>
      </div>
    </section>

    <section id="tab-encurso" style="display:none">
      <p style="color:#64748b;font-size:13px;margin:0 0 10px">
        Viajes, envíos, pedidos y mandados que tienen conductor y todavía no terminan.
        Si el cliente o el negocio no contesta, aquí está el <strong>código</strong> que el
        conductor necesita para avanzar. <strong>Liberar</strong> se lo quita a ese conductor y
        busca otro (solo antes de recoger); <strong>Cancelar</strong> lo cierra y avisa a todos.
      </p>
      <form class="inline" onsubmit="event.preventDefault(); loadEnCurso()">
        <div><label>Buscar por referencia, cliente o conductor</label><input id="encurso-q" placeholder="Ej: NX-7754, Ana, 3001112233…" /></div>
        <div><button type="submit" style="width:auto">Buscar</button></div>
      </form>
      <table><thead><tr><th>Servicio</th><th>Estado</th><th>Conductor</th><th>Cliente</th><th>Qué es</th><th>Códigos</th><th>Acciones</th></tr></thead>
      <tbody id="encurso-body"><tr><td colspan="7" class="empty">Cargando…</td></tr></tbody></table>
    </section>

    <section id="tab-norecibidos" style="display:none">
      <p style="color:#64748b;font-size:13px;margin:0 0 10px">
        Pedidos y mandados que el cliente pidió y no recibió, o canceló fuera de tiempo. <strong>Cobrar al cliente</strong> le deja un
        saldo y no puede pedir domicilios ni mandados hasta pagarlo. <strong>Reconocerle</strong> al repartidor
        descuenta lo que puso de su comisión, la de hoy y la que venga.
        Llama a los dos antes de decidir.
      </p>
      <select id="norecibidos-ver" style="width:auto;margin-bottom:12px" onchange="loadNoRecibidos()">
        <option value="abiertos">Por resolver</option><option value="todos">Todos</option>
      </select>
      <table><thead><tr><th>Servicio</th><th>Qué pasó</th><th>Cliente</th><th>Repartidor</th><th>Plata</th><th>Cobro al cliente</th><th>Al repartidor</th></tr></thead>
      <tbody id="norecibidos-body"><tr><td colspan="7" class="empty">Cargando…</td></tr></tbody></table>
    </section>

    <section id="tab-cancelados" style="display:none">
      <p style="color:#64748b;font-size:13px;margin:0 0 10px">
        Servicios que se pidieron y se cayeron. El motivo es el <strong>probable</strong>: se saca de cuánto esperó
        el cliente y de si alguien lo había aceptado. Llámalo para confirmarlo; ya quiso comprar una vez.
      </p>
      <select id="cancelados-dias" style="width:auto;margin-bottom:12px" onchange="loadCancelados()">
        <option value="1">Hoy</option><option value="7" selected>7 días</option><option value="30">30 días</option><option value="90">90 días</option>
      </select>
      <div class="grid" id="cancelados-cifras" style="margin-bottom:14px"></div>
      <table><thead><tr><th>Servicio</th><th>Cuándo pidió</th><th>Por qué se cayó</th><th>Esperó</th><th>¿Le salió a alguien?</th><th>Cliente</th><th>Acciones</th></tr></thead>
      <tbody id="cancelados-body"><tr><td colspan="7" class="empty">Cargando…</td></tr></tbody></table>
    </section>

    <section id="tab-docs" style="display:none">
      <div style="display:flex;gap:8px;margin-bottom:14px">
        <select id="status-filter" style="width:auto" onchange="loadDocs()">
          <option value="PENDING">Pendientes</option>
          <option value="APPROVED">Aprobados</option>
          <option value="REJECTED">Rechazados</option>
          <option value="">Todos</option>
        </select>
      </div>
      <table><thead><tr><th>Conductor</th><th>Documento</th><th>Archivo</th><th>Estado</th><th>Subido</th><th>Acciones</th></tr></thead>
      <tbody id="docs-body"><tr><td colspan="6" class="empty">Cargando…</td></tr></tbody></table>
    </section>

    <section id="tab-drivers" style="display:none">
      <form class="inline solo-equipo" onsubmit="runDiag(event)">
        <div><label>Código de pedido (opcional)</label><input id="diag-pedido" placeholder="NX-7754" /></div>
        <div><label>o de mandado / compra</label><input id="diag-mandado" placeholder="MD-1234" /></div>
        <div><label>o Lat del punto de recogida</label><input id="diag-lat" value="7.3754" /></div>
        <div><label>Lng</label><input id="diag-lng" value="-72.6486" /></div>
        <div><label>Servicio</label><select id="diag-tipo"><option value="trip">Viaje</option><option value="order">Pedido</option><option value="errand">Mandado</option></select></div>
        <div><button type="submit" style="width:auto">Diagnóstico de despacho</button></div>
      </form>
      <div id="diag-wrap" style="display:none;margin-bottom:16px">
        <p id="diag-contexto" style="font-size:.82rem;color:#0f172a;margin-bottom:6px"></p>
        <p style="font-size:.78rem;color:#64748b;margin-bottom:8px">Para recibir la oferta, el conductor debe estar ONLINE, verificado, con el servicio encendido en sus preferencias, con GPS fresco (≤120 s) y a ≤5 km del punto. La última columna dice el primer filtro que falla.</p>
        <table><thead><tr><th>Conductor</th><th>Estado</th><th>Verif.</th><th>GPS hace</th><th>Distancia</th><th>Radio 5 km</th><th>GPS fresco</th><th>¿Recibiría oferta?</th></tr></thead>
        <tbody id="diag-body"></tbody></table>
      </div>
      <form class="inline solo-equipo" onsubmit="resetClave(event)" style="margin-bottom:16px">
        <div><label>Teléfono de la cuenta</label><input id="clave-phone" placeholder="+573001112233" /></div>
        <div><button type="submit" style="width:auto">Restablecer clave personal</button></div>
      </form>
      <p class="solo-equipo" style="font-size:.72rem;color:#64748b;margin:-8px 0 14px">Borra la clave de toda cuenta con ese teléfono (conductor, empresa, negocio). Úsalo cuando alguien la olvidó o denuncia que otra persona entró primero y se la puso. Al volver a entrar, la app le pide crear una nueva.</p>
      <table><thead><tr><th>Nombre</th><th>Teléfono</th><th>Vehículo</th><th>¿Puede trabajar?</th><th>Estado</th><th>Verificado</th><th>Intercity</th><th>KYC</th><th>Docs</th><th>Fraude</th><th>Rating</th><th>Viajes</th><th title="Reservas que apartó y no cumplió">Incumple</th><th>Última conexión</th><th>Acciones</th></tr></thead>
      <tbody id="drivers-body"><tr><td colspan="14" class="empty">Cargando…</td></tr></tbody></table>
      <div id="vehiculos-panel" class="panel" style="display:none">
        <div class="panel-cab">
          <strong id="vehiculos-titulo">Vehículos</strong>
          <button class="btn-sm btn-gris" onclick="document.getElementById('vehiculos-panel').style.display='none'">Cerrar</button>
        </div>
        <p class="muted" style="font-size:.78rem;margin-bottom:10px">Un vehículo sin viajes se borra. Con historial se desactiva: deja de usarse para despachar y los viajes viejos siguen diciendo en qué carro fueron.</p>
        <table><thead><tr><th>Vehículo</th><th>Placa</th><th>Tipo</th><th>Viajes</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody id="vehiculos-body"></tbody></table>
      </div>
    </section>

    <section id="tab-registrados" style="display:none">
      <p style="font-size:.78rem;color:#64748b;margin-bottom:10px">
        Todas las personas con cuenta en ZIPA. Toca «Ver ficha» para ver sus datos, sus servicios y con quién fueron.
      </p>
      <form class="inline" onsubmit="buscarRegistrados(event)">
        <div><label>Ver</label><select id="reg-tipo" onchange="buscarRegistrados()">
          <option value="cliente">Clientes</option>
          <option value="conductor">Conductores</option>
        </select></div>
        <div><label>Buscar por nombre, teléfono, correo, cédula o placa</label><input id="reg-q" placeholder="Ej: Ana, 3001112233, ABC123…" /></div>
        <div><button type="submit" style="width:auto">Buscar</button></div>
      </form>
      <div class="grid" id="reg-cifras" style="margin-bottom:14px"></div>
      <div id="reg-uso" style="margin-bottom:18px"></div>
      <div id="reg-ficha" style="display:none;margin-bottom:18px;padding:16px;background:#fff;border:1px solid #e2e8f0;border-radius:14px"></div>
      <table data-sin-filtros><thead id="reg-head"></thead>
      <tbody id="reg-body"><tr><td colspan="8" class="empty">Cargando…</td></tr></tbody></table>
      <div id="reg-paginas" style="display:flex;gap:10px;align-items:center;margin-top:12px"></div>
    </section>

    <section id="tab-clients" style="display:none">
      <form class="inline" onsubmit="buscarClientes(event)">
        <div><label>Buscar cliente por nombre, teléfono o correo</label><input id="cli-q" placeholder="Ej: Ana, 3001112233…" /></div>
        <div><button type="submit" style="width:auto">Buscar</button></div>
      </form>
      <div id="clientes-buscados" style="display:none;margin-bottom:18px">
        <table><thead><tr><th>Nombre</th><th>Teléfono</th><th>Correo</th><th>Viajes</th><th>Registrado</th><th>Acciones</th></tr></thead>
        <tbody id="clientes-buscados-body"></tbody></table>
      </div>
      <h3 style="margin-top:6px">Verificación de identidad</h3>
      <p style="font-size:.78rem;color:#64748b;margin-bottom:10px">Pasajeros que iniciaron la verificación (anti-robo). Aprueba tras revisar la selfie.</p>
      <table><thead><tr><th>Nombre</th><th>Teléfono</th><th>Selfie</th><th>Estado KYC</th><th>Registrado</th><th>Acciones</th></tr></thead>
      <tbody id="clients-body"><tr><td colspan="6" class="empty">Cargando…</td></tr></tbody></table>
    </section>

    <section id="tab-businesses" style="display:none">
      <p style="font-size:.78rem;color:#64748b;margin-bottom:10px">
        Comercios registrados por autoservicio. El portal del dueño es un enlace sin contraseña:
        si lo pierde, «Abrir portal» es el enlace que hay que reenviarle (también puede recuperarlo
        solo desde /negocio con su teléfono).
      </p>
      <form class="inline" onsubmit="searchBusinesses(event)">
        <div><label>Buscar por nombre, dueño, teléfono o dirección</label><input id="biz-q" placeholder="Ej: Sabor, 3001112233…" /></div>
        <div><button type="submit" style="width:auto">Buscar</button></div>
      </form>
      <table><thead><tr><th>Negocio</th><th>Categoría</th><th>Dueño</th><th>Teléfono</th><th>Prod./Ped.</th><th>Vitrina</th><th>Estado</th><th>Registrado</th><th>Acciones</th></tr></thead>
      <tbody id="businesses-body"><tr><td colspan="9" class="empty">Cargando…</td></tr></tbody></table>

      <div style="margin-top:22px;padding:16px;background:#fafafe;border:1px solid #e4e4ef;border-radius:12px">
        <h3 style="margin:0 0 6px;font-size:.95rem">Abrir la ficha de un comercio que todavía no es cliente</h3>
        <p style="font-size:.78rem;color:#64748b;margin:0 0 12px">
          Para los locales con los que aún no se ha hablado. Su carta se carga desde una FOTO en
          el portal que sale aquí abajo, sus precios se enseñan al cliente como REFERENCIA y sus
          pedidos no van a ningún portal: salen como mandados de compra y va un repartidor de
          ZIPA. El día que el dueño diga que sí, «Entregar al dueño» convierte la ficha en suya
          con el catálogo ya cargado.
        </p>
        <form id="ficha-form" class="inline" onsubmit="abrirFicha(event)">
          <div><label>Nombre del local</label><input id="ficha-nombre" placeholder="Ej: Asadero El Buen Sabor" required /></div>
          <div><label>Dirección</label><input id="ficha-direccion" placeholder="Calle 5 # 3-40" required /></div>
          <div><label>Categoría</label><select id="ficha-categoria">
            <option value="restaurant">Restaurante</option>
            <option value="supermarket">Supermercado</option>
            <option value="pharmacy">Droguería</option>
            <option value="store">Tienda</option>
            <option value="liquor">Licores</option>
            <option value="butcher">Carnes y charcutería</option>
            <option value="other">Comercio</option>
          </select></div>
          <div><label>Ciudad</label><select id="ficha-ciudad" required><option value="">Cargando…</option></select></div>
          <div><label>Teléfono (opcional)</label><input id="ficha-telefono" placeholder="3001112233" /></div>
          <div><button type="submit" style="width:auto">Abrir ficha</button></div>
        </form>
        <div id="ficha-resultado" style="margin-top:10px;font-size:.82rem"></div>
      </div>

      <div class="solo-equipo" style="margin-top:22px;padding:16px;background:#fafafe;border:1px solid #e4e4ef;border-radius:12px">
        <h3 style="margin:0 0 6px;font-size:.95rem">Venta de licor</h3>
        <p style="font-size:.78rem;color:#64748b;margin:0 0 12px">
          Con ley seca, el licor desaparece de la app en esa ciudad y las licoreras salen cerradas
          con el motivo; se levanta sola a la hora que pongas. El horario solo limita los
          domicilios de licor, no lo que se sirve en la mesa.
        </p>
        <form class="inline" onsubmit="event.preventDefault(); guardarAlcohol()">
          <div><label>Ciudad</label><select id="licor-ciudad"></select></div>
          <div><label>Ley seca hasta</label><input id="licor-hasta" type="datetime-local" /></div>
          <div><label>Motivo</label><input id="licor-motivo" placeholder="Ej: elecciones" maxlength="60" /></div>
          <div><label>Domicilios desde</label><input id="licor-h1" type="time" /></div>
          <div><label>Hasta</label><input id="licor-h2" type="time" /></div>
          <div><button type="submit" style="width:auto">Guardar</button></div>
        </form>
        <table style="margin-top:10px"><thead><tr><th>Ciudad</th><th>Horario de domicilios</th><th>Ahora</th><th>Acción</th></tr></thead>
        <tbody id="licor-body"><tr><td colspan="4" class="empty">Cargando…</td></tr></tbody></table>
      </div>

      <div class="solo-equipo" style="margin-top:22px;padding:16px;background:#fffaf0;border:1px solid #f5d9a8;border-radius:12px">
        <h3 style="margin:0 0 6px;font-size:.95rem">Ubicación dudosa</h3>
        <p style="font-size:.78rem;color:#64748b;margin:0 0 10px">
          Comercios sin punto en el mapa, sin ciudad, o con el punto lejos de su ciudad. Mientras
          no se corrija, sus compras se buscan en el centro de su ciudad y no en el local. Abre su
          portal → Ajustes y fija el punto en el mapa. Nada se corrige solo.
        </p>
        <table><thead><tr><th>Negocio</th><th>Ciudad</th><th>Qué pasa</th><th>Acción</th></tr></thead>
        <tbody id="ubicacion-body"><tr><td colspan="4" class="empty">Cargando…</td></tr></tbody></table>
      </div>

      <div class="solo-equipo" style="margin-top:22px;padding:16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px">
        <h3 style="margin:0 0 6px;font-size:.95rem">Cartas que se leyeron mal</h3>
        <p style="font-size:.78rem;color:#64748b;margin:0 0 10px">
          Lo que un dueño marcó con «Se leyó mal» al subir su carta. «Descargar prueba» trae la
          respuesta del lector tal cual, para volverla una prueba y que esa carta no se vuelva a romper.
        </p>
        <table><thead><tr><th>Negocio</th><th>Fecha</th><th>Qué dice el dueño</th><th>Acción</th></tr></thead>
        <tbody id="carta-reportes-body"><tr><td colspan="4" class="empty">Cargando…</td></tr></tbody></table>
      </div>
    </section>

    <section id="tab-operators" style="display:none">
      <div style="display:flex;gap:8px;margin-bottom:14px">
        <select id="operator-filter" style="width:auto" onchange="loadOperators()">
          <option value="">Todas</option>
          <option value="PENDING">Pendientes</option>
          <option value="ACTIVE">Activas</option>
          <option value="SUSPENDED">Suspendidas</option>
        </select>
      </div>
      <table><thead><tr><th>Empresa</th><th>Tipo</th><th>Ciudad</th><th>Veh/Cond</th><th>Comisión</th><th>Habilitación</th><th>Estado</th><th>Creada</th><th>Acciones</th></tr></thead>
      <tbody id="operators-body"><tr><td colspan="9" class="empty">Cargando…</td></tr></tbody></table>
      <div id="opdocs-panel" style="display:none;margin-top:18px;padding:16px;background:#fafafe;border:1px solid #e4e4ef;border-radius:12px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <strong id="opdocs-title" style="color:#00695c">Documentos de la empresa</strong>
          <button class="btn-sm" style="background:#eee;color:#555" onclick="document.getElementById('opdocs-panel').style.display='none'">Cerrar</button>
        </div>
        <p style="font-size:.78rem;color:#64748b;margin-bottom:10px">
          La habilitación del Ministerio de Transporte es lo que legalmente sostiene el
          intermunicipal. Ábrela, compruébala y solo entonces verifica la empresa.
        </p>
        <table><thead><tr><th>Documento</th><th>Archivo</th><th>Vence</th><th>Estado</th><th>Subido</th><th>Acciones</th></tr></thead>
        <tbody id="opdocs-body"></tbody></table>
      </div>
      <div id="routes-panel" style="display:none;margin-top:18px;padding:16px;background:#fafafe;border:1px solid #e4e4ef;border-radius:12px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <strong id="routes-title" style="color:#3949ab">Rutas troncales</strong>
          <button class="btn-sm" style="background:#eee;color:#555" onclick="document.getElementById('routes-panel').style.display='none'">Cerrar</button>
        </div>
        <table><thead><tr><th>Ruta</th><th>Estado</th><th>Declarada</th><th>Acciones</th></tr></thead>
        <tbody id="routes-body"><tr><td colspan="4" class="empty">Cargando…</td></tr></tbody></table>
      </div>
      <div style="margin-top:18px;padding:16px;background:#fafafe;border:1px solid #e4e4ef;border-radius:12px">
        <strong style="color:#00695c">Comisión por ciudad</strong>
        <p style="font-size:.78rem;color:#64748b;margin:6px 0 10px">
          El precio de entrada de una plaza: una ciudad nueva se abre con una comisión más
          baja que la consolidada. La de una flota, si la tiene, manda sobre esta. Solo
          afecta a lo que se liquide de aquí en adelante — lo ya cerrado guardó su comisión.
        </p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px">
          <select id="city-com-slug" style="width:auto;min-width:200px"></select>
          <input id="city-com-rate" style="width:120px" placeholder="% (ej. 12)" inputmode="decimal">
          <button class="btn-sm btn-approve" onclick="saveCityCommission()">Guardar</button>
          <button class="btn-sm" style="background:#eee;color:#555" onclick="saveCityCommission(true)">Quitar</button>
        </div>
        <table><thead><tr><th>Ciudad</th><th>Departamento</th><th>Comisión</th><th></th></tr></thead>
        <tbody id="city-com-body"><tr><td colspan="4" class="empty">Cargando…</td></tr></tbody></table>
      </div>
    </section>

    <section id="tab-ciudades" style="display:none">
      <div class="panel">
        <h2>Ciudades</h2>
        <p class="muted" style="margin:0 0 8px">Al abrir una ciudad, la app muestra allí solo sus locales y cobra estos precios. Mientras esté cerrada, nada cambia. La ciudad principal cobra con las variables de Render.</p>
        <p>Abiertas: <span id="ciudades-abiertas">Cargando…</span></p>
        <select id="ciudad-slug" aria-label="Ciudad" onchange="verCiudad()"></select>
        <div id="ciudad-form" style="display:none;margin-top:14px">
          <p><strong id="ciudad-estado"></strong></p>
          <h3>Taxi (decreto de la ciudad)</h3>
          <div class="campos">
          <div><label for="c-TAXI_CARRERA_MINIMA_COP">Carrera mínima</label><input id="c-TAXI_CARRERA_MINIMA_COP" placeholder="6000" /></div>
          <div><label for="c-TAXI_CARRERA_MAXIMA_COP">Carrera máxima</label><input id="c-TAXI_CARRERA_MAXIMA_COP" placeholder="12000" /></div>
          <div><label for="c-TAXI_TARIFAS_SECTOR_COP">Precios de la tabla</label><input id="c-TAXI_TARIFAS_SECTOR_COP" placeholder="6000,7000,8000" /></div>
          <div><label for="c-TAXI_KM_CARRERA_MAXIMA">Km de la carrera más larga</label><input id="c-TAXI_KM_CARRERA_MAXIMA" placeholder="7" /></div>
          <div><label for="c-TAXI_RECARGO_NOCTURNO_COP">Recargo nocturno</label><input id="c-TAXI_RECARGO_NOCTURNO_COP" placeholder="1000" /></div>
          <div><label for="c-TAXI_RECARGO_DOMINICAL_COP">Recargo domingo y festivo</label><input id="c-TAXI_RECARGO_DOMINICAL_COP" placeholder="1000" /></div>
          </div>
          <h3>Domicilios y mandados</h3>
          <div class="campos">
          <div><label for="c-DOMICILIO_TRAMOS">Precio por kilómetros</label><input id="c-DOMICILIO_TRAMOS" placeholder="3:5000,4:6000,*:8000" /></div>
          <div><label for="c-DOMICILIO_MAXIMO_COP">Domicilio máximo</label><input id="c-DOMICILIO_MAXIMO_COP" placeholder="8000" /></div>
          <div><label for="c-DOMICILIO_RECARGO_NOCHE_COP">Recargo nocturno</label><input id="c-DOMICILIO_RECARGO_NOCHE_COP" placeholder="1000" /></div>
          <div><label for="c-DOMICILIO_RECARGO_DOMINGO_COP">Recargo domingo y festivo</label><input id="c-DOMICILIO_RECARGO_DOMINGO_COP" placeholder="1000" /></div>
          <div><label for="c-DOMICILIO_RECARGO_LLUVIA_COP">Recargo por lluvia</label><input id="c-DOMICILIO_RECARGO_LLUVIA_COP" placeholder="1500" /></div>
          </div>
          <details style="margin:10px 0"><summary>Sectores con precio propio (opcional)</summary>
            <label for="c-TAXI_SECTORES">Sectores del taxi</label>
            <textarea id="c-TAXI_SECTORES" rows="3" placeholder='[{"nombre":"El Bambo","lat":8.24,"lng":-73.35,"radioM":500,"precio":9000}]'></textarea>
            <label for="c-DOMICILIO_SECTORES">Sectores del domicilio</label>
            <textarea id="c-DOMICILIO_SECTORES" rows="3"></textarea>
          </details>
          <div class="row-actions" style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn-sm btn-approve" onclick="guardarCiudad(false)">Guardar precios</button>
            <button class="btn-sm" id="ciudad-abrir" onclick="guardarCiudad(true)">Abrir ciudad</button>
          </div>
        </div>
      </div>
    </section>

    <section id="tab-sos" style="display:none">
      <table><thead><tr><th>Fecha</th><th>Tipo</th><th>Quién</th><th>Teléfono</th><th>Viaje</th><th>Ubicación</th></tr></thead>
      <tbody id="sos-body"><tr><td colspan="6" class="empty">Cargando…</td></tr></tbody></table>
      <h3 style="margin-top:22px;color:#0f172a">Documentos legales</h3>
      <p style="font-size:.8rem;color:#64748b;margin:4px 0 10px">Publicar una versión nueva obliga a TODOS los usuarios a volver a aceptar. Hazlo cuando cambie el texto o el canal de contacto, no por rutina.</p>
      <div id="legal-box" class="empty">Cargando…</div>
      <h3 style="margin-top:22px;color:#0f172a">Retiros DMCA</h3>
      <table><thead><tr><th>Fecha</th><th>Reportante</th><th>Contenido</th><th>Motivo</th><th>Estado</th><th>Acciones</th></tr></thead>
      <tbody id="takedowns-body"><tr><td colspan="6" class="empty">Cargando…</td></tr></tbody></table>
      <h3 style="margin-top:22px;color:#0f172a">Alertas de ruta (en vivo)</h3>
      <p style="font-size:.8rem;color:#64748b;margin:4px 0 10px">Geocerca de destino, detenciones prolongadas y desvíos del corredor de la ruta en servicios EN CURSO. Se reinician con el redeploy.</p>
      <table><thead><tr><th>Fecha</th><th>Tipo</th><th>Conductor</th><th>Servicio</th><th>Detalle</th><th title="Lo que contestó al «¿Todo bien?»">Pasajero</th></tr></thead>
      <tbody id="alerts-body"><tr><td colspan="6" class="empty">Cargando…</td></tr></tbody></table>
    </section>

    <section id="tab-reports" style="display:none">
      <p style="font-size:.8rem;color:#64748b;margin:0 0 12px">Contenido reportado por pasajeros y conductores: mensajes del chat, reseñas, perfiles y productos. Apple y Play exigen que alguien lo revise; esta es esa cola.</p>
      <div class="inline" style="margin-bottom:12px">
        <div><label>Estado</label>
          <select id="rep-status" onchange="loadReports()">
            <option value="PENDING">Por revisar</option>
            <option value="ACTIONED">Con acción</option>
            <option value="DISMISSED">Desestimados</option>
            <option value="ALL">Todos</option>
          </select>
        </div>
      </div>
      <table><thead><tr><th>Fecha</th><th>Quién reporta</th><th>Qué</th><th>Motivo</th><th>Detalle</th><th>Acciones</th></tr></thead>
      <tbody id="reports-body"><tr><td colspan="6" class="empty">Cargando…</td></tr></tbody></table>
    </section>

    <section id="tab-promos" style="display:none">
      <h3 style="margin:4px 0 2px">Enviar un aviso</h3>
      <p class="muted" style="margin:0 0 8px">Manda una notificación al teléfono de todos, o solo a un grupo de clientes. También queda guardado dentro de la app para que lo vuelvan a leer.</p>
      <div class="filtros" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:6px">
        <select id="aviso-publico" onchange="pintarAvisoAlcance()"><option value="todos">Todos</option><option value="pasajeros">Todos los pasajeros</option><option value="conductores">Todos los conductores</option>
          <optgroup label="Un grupo de clientes"><option value="nunca_pidio">Nunca han pedido</option><option value="sin_recibir">Pidieron y no recibieron</option><option value="ya_clientes">Ya son clientes</option></optgroup></select>
        <button class="btn-sm btn-gris" id="aviso-sugerido" style="display:none" onclick="plantillaGrupo()">Usar texto sugerido</button>
        <button class="btn-sm btn-gris" id="aviso-actualizar" onclick="plantillaActualizar()">Usar plantilla «Actualiza la app»</button>
      </div>
      <p id="aviso-alcance" class="muted" style="font-size:.85rem;margin:0 0 8px"></p>
      <input id="aviso-titulo" maxlength="60" placeholder="Título (máx. 60)" style="width:100%;margin-bottom:6px">
      <textarea id="aviso-cuerpo" maxlength="180" rows="2" placeholder="Mensaje (máx. 180)" style="width:100%;margin-bottom:6px"></textarea>
      <div class="filtros" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:8px">
        <label for="aviso-dias">Se queda en la app</label>
        <select id="aviso-dias"><option value="1">1 día</option><option value="3">3 días</option><option value="7" selected>7 días</option><option value="30">30 días</option></select>
        <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="aviso-sin-push" style="width:auto;margin:0"> Solo dejarlo en la app, sin notificar</label>
      </div>
      <button onclick="enviarAvisoMasivo()">Enviar aviso</button>
      <h4 style="margin:14px 0 6px">Avisos que se ven en la app</h4>
      <table><thead><tr><th>Aviso</th><th>Para</th><th>Hasta</th><th></th></tr></thead>
      <tbody id="avisos-body"><tr><td colspan="4" class="empty">Cargando…</td></tr></tbody></table>
      <hr style="margin:18px 0;border:none;border-top:1px solid var(--borde, #e2e8f0)">
      <h3 style="margin:4px 0 2px">Tarifa de domicilios</h3>
      <p class="muted" style="margin:0 0 8px">Domicilios, compras y mandados se cobran por distancia (tramos), con mínimo por sector y recargos de noche y domingo/festivo. Se cambian en Render: <code>DOMICILIO_TRAMOS</code>, <code>DOMICILIO_SECTORES</code>, <code>DOMICILIO_RECARGO_*_COP</code>.</p>
      <div id="tarifa-dom" class="muted">Cargando…</div>
      <div style="margin:8px 0 18px">
        <button class="btn-sm" onclick="setLluvia(true)">🌧️ Está lloviendo (2 h)</button>
        <button class="btn-sm" onclick="setLluvia(false)">Ya no llueve</button>
      </div>
      <h3 style="margin:4px 0 2px">Campañas de temporada</h3>
      <p class="muted" style="margin:0 0 8px">Una sección propia en el inicio de la app (por ejemplo «Burger Show»). Cada local inscribe sus productos desde su portal; los especiales solo existen entre estas fechas y se van solos al terminar.</p>
      <form class="inline" id="camp-form" onsubmit="guardarCampana(event)">
        <div><label>Nombre</label><input id="c-title" placeholder="Burger Show" maxlength="40" required /></div>
        <div><label>Frase (opcional)</label><input id="c-sub" placeholder="Hamburguesas especiales del 27 al 3" maxlength="90" /></div>
        <div><label>Ciudad</label><select id="c-city"><option value="">Todas</option></select></div>
        <div><label>Desde</label><input id="c-desde" type="date" required /></div>
        <div><label>Hasta</label><input id="c-hasta" type="date" required /></div>
        <div><label>Dibujo</label><select id="c-icon">
          <option value="hamburguesas">Hamburguesa</option><option value="pizza">Pizza</option><option value="pollo">Pollo</option>
          <option value="perros">Perro caliente</option><option value="salchipapas">Salchipapa</option><option value="asados">Asado</option>
          <option value="mexicana">Mexicana</option><option value="sushi">Sushi</option><option value="postres">Postre</option>
          <option value="helados">Helado</option><option value="cafe">Café</option><option value="arepas">Arepa</option>
        </select></div>
        <div><label>Color</label><input id="c-color" type="color" value="#e53935" /></div>
        <div><button class="btn-sm" id="c-guardar" type="submit" style="padding:10px">Crear campaña</button>
          <button class="btn-sm" id="c-cancelar" type="button" style="padding:10px;display:none" onclick="limpiarCampana()">Cancelar</button></div>
      </form>
      <table><thead><tr><th>Campaña</th><th>Ciudad</th><th>Fechas</th><th>Inscritos</th><th>Estado</th><th></th></tr></thead>
      <tbody id="campanas-body"><tr><td colspan="6" class="empty">Cargando…</td></tr></tbody></table>

      <h3 style="margin:22px 0 8px">Cupones</h3>
      <form class="inline" onsubmit="createPromo(event)">
        <div><label>Código</label><input id="p-code" placeholder="BIENVENIDO20" required /></div>
        <div><label>Tipo</label><select id="p-type"><option value="PERCENT">% Porcentaje</option><option value="FIXED">$ Fijo (COP)</option></select></div>
        <div><label>Valor</label><input id="p-value" type="number" min="1" required /></div>
        <div><label>Aplica a</label><select id="p-scope"><option value="ALL">Todo</option><option value="TRIPS">Viajes</option><option value="ORDERS">Pedidos</option></select></div>
        <div><label>Usos totales (vacío = ∞)</label><input id="p-max" type="number" min="1" /></div>
        <div><label>Vence</label><input id="p-exp" type="date" /></div>
        <div><button class="btn-sm" type="submit" style="padding:10px">Crear cupón</button></div>
      </form>
      <table><thead><tr><th>Código</th><th>Tipo</th><th>Valor</th><th>Aplica</th><th>Canjes</th><th>Vence</th><th>Estado</th><th></th></tr></thead>
      <tbody id="promos-body"><tr><td colspan="8" class="empty">Cargando…</td></tr></tbody></table>
    </section>

    <section id="tab-payouts" style="display:none">
      <h3 style="margin:4px 0 2px">Comisiones reportadas</h3>
      <p class="muted" style="margin:0 0 8px">Lo que los conductores dicen haber pagado (Bre-B / Nequi de ZIPA). Confírmalo contra el extracto: solo lo aprobado descuenta su deuda.</p>
      <table><thead><tr><th>Conductor</th><th>Monto</th><th>Medio</th><th>Referencia</th><th>Debe en total</th><th>Reportado</th><th>Acciones</th></tr></thead>
      <tbody id="comision-pagos-body"><tr><td colspan="7" class="empty">Cargando…</td></tr></tbody></table>
      <h3 style="margin:18px 0 2px">Quién debe comisión</h3>
      <p class="muted" style="margin:0 0 8px">Cobro manual: nadie recibe recordatorios automáticos. «Cobrar» le avisa a ese conductor que pague; «Registrar pago» anota lo que te pagó en efectivo o por transferencia; «Perdonar» le borra la comisión para motivarlo (queda en el historial como perdonada, sin plata).</p>
      <table><thead><tr><th>Conductor</th><th>Teléfono</th><th>Toca pagar hoy</th><th>Debe en total</th><th>En revisión</th><th>Estado</th><th>Acciones</th></tr></thead>
      <tbody id="comision-deudores-body"><tr><td colspan="7" class="empty">Cargando…</td></tr></tbody></table>
      <h3 style="margin:18px 0 8px">Retiros</h3>
      <div style="display:flex;gap:8px;margin-bottom:14px">
        <select id="payout-filter" style="width:auto" onchange="loadPayouts()">
          <option value="REQUESTED">Solicitados</option>
          <option value="PROCESSING">En proceso</option>
          <option value="PAID">Pagados</option>
          <option value="REJECTED">Rechazados</option>
          <option value="">Todos</option>
        </select>
      </div>
      <table><thead><tr><th>Conductor</th><th>Teléfono</th><th>Monto</th><th>Destino</th><th>Estado</th><th>Solicitado</th><th>Acciones</th></tr></thead>
      <tbody id="payouts-body"><tr><td colspan="7" class="empty">Cargando…</td></tr></tbody></table>
    </section>

    <section id="tab-support" style="display:none">
      <div style="display:flex;gap:8px;margin-bottom:14px">
        <select id="support-filter" style="width:auto" onchange="loadSupport()">
          <option value="OPEN">Abiertos</option>
          <option value="IN_PROGRESS">En proceso</option>
          <option value="RESOLVED">Resueltos</option>
          <option value="CLOSED">Cerrados</option>
          <option value="">Todos</option>
        </select>
      </div>
      <table><thead><tr><th>De</th><th>Asunto</th><th>Categoría</th><th>Estado</th><th>Último mensaje</th><th>Actualizado</th><th>Acciones</th></tr></thead>
      <tbody id="support-body"><tr><td colspan="7" class="empty">Cargando…</td></tr></tbody></table>
      <div id="support-detail" style="display:none;margin-top:16px;background:#fff;padding:16px;border-radius:10px;box-shadow:0 1px 6px rgba(0,0,0,.08)"></div>
    </section>
  </div>
</div>

<script>
let TOKEN = sessionStorage.getItem('nx_admin_token') || '';
let PHONE = '';

if (TOKEN) { boot(); }

// Pie de diagnóstico del login: build + modo OTP desde /health. Permite saber
// con una sola mirada qué commit corre Render y qué código espera el panel.
fetch('/health').then((r) => r.json()).then((h) => {
  document.getElementById('diag').textContent =
    'build ' + (h.commit || '?') + ' · OTP usuarios: ' + (h.otp || '?') +
    ' · OTP admin: ' + (h.otpAdmin || '?') + ' · BD: ' + (h.db ? 'ok' : 'sin conexión') +
    ' · fotos: ' + (h.uploads || '?') + ' · push: ' + (h.push || '?') +
    (h.migraciones === 'fallaron' ? ' · ⚠ MIGRACIONES FALLARON' : '');
  window.NX_HEALTH = h;
  pintarRiesgos(h);
  pintarMapas(h);
}).catch(() => {});

// Riesgos de operación en la propia pantalla de acceso: si el login depende de
// un código fijo, o el piloto sin verificación sigue encendido, quien abre el
// panel lo ve antes de entrar. Un riesgo que solo vive en una variable de
// entorno se olvida; en rojo sobre el login, no.
function pintarRiesgos(h) {
  const avisos = [];
  if (h.otpRiesgo) {
    avisos.push('El login usa un CÓDIGO FIJO: una sola clave abre la sesión de cualquier ' +
      'teléfono. Configura Twilio Verify antes de abrir a usuarios reales.');
  }
  if (h.pilotSkipVerification) {
    const d = h.pilotSkipVerificationDaysLeft;
    avisos.push('Piloto sin verificación ACTIVO: los conductores despachan sin documentos ' +
      'aprobados' + (typeof d === 'number' ? ' (caduca en ' + d + ' día' + (d === 1 ? '' : 's') + ')' : '') + '.');
  }
  if (!avisos.length) return;
  const box = document.getElementById('riesgos');
  if (!box) return;
  box.style.display = 'block';
  box.innerHTML = avisos.map((t) => '<div>⚠ ' + esc(t) + '</div>').join('');
}

// Google dejó de responder (llave o facturación). Va DENTRO del panel, en todas
// las pestañas: los mapas siguen saliendo un mes desde la memoria del teléfono,
// así que sin este aviso solo se nota en que el trayecto no va por las calles.
function pintarMapas(h) {
  const box = document.getElementById('aviso-mapas');
  if (!box) return;
  const mal = !!h && h.mapas === 'google-rechazado';
  box.style.display = mal ? 'block' : 'none';
  if (mal) {
    box.innerHTML = '<strong>⚠ Google Maps está rechazando a ZIPA.</strong> No hay trayecto por las ' +
      'calles ni buscador de direcciones, y los precios salen con la distancia estimada. ' +
      'Casi siempre es la facturación de Google Cloud: ' +
      '<a href="https://console.cloud.google.com/project/_/billing/enable" target="_blank" rel="noopener">activarla</a>' +
      ' · <a href="/geo/health" target="_blank" rel="noopener">ver el detalle</a>.';
  }
}

function api(path, opts = {}) {
  return fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TOKEN, ...(opts.headers || {}) },
  }).then(async (r) => {
    if (r.status === 401) { logout(); throw new Error('Sesión expirada'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.success === false) throw new Error(j.error || 'Error');
    return j.data;
  });
}

function sendOtp() {
  PHONE = document.getElementById('phone').value.trim();
  if (!PHONE) return;
  fetch('/admin/auth/send-otp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: PHONE }) })
    .then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { document.getElementById('login-err').textContent = j.error || 'Error enviando código'; return; }
      document.getElementById('step-phone').style.display = 'none';
      document.getElementById('step-otp').style.display = 'block';
      document.getElementById('login-err').textContent = '';
      document.getElementById('otp').focus();
    });
}

function verifyOtp() {
  const otp = document.getElementById('otp').value.trim();
  fetch('/admin/auth/verify-otp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: PHONE, otp }) })
    .then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.data?.token) { document.getElementById('login-err').textContent = j.error || 'Código inválido'; return; }
      TOKEN = j.data.token;
      sessionStorage.setItem('nx_admin_token', TOKEN);
      boot();
    });
}

function logout() {
  sessionStorage.removeItem('nx_admin_token');
  TOKEN = '';
  location.reload();
}

function boot() {
  document.getElementById('login').style.display = 'none';
  document.getElementById('app').style.display = 'block';
  setTimeout(medirCabecera, 0);
  // El alcance se pregunta al servidor en cada arranque, no se guarda: si a
  // alguien le cambian la ciudad, su panel lo refleja al recargar.
  api('/admin/me')
    .then((yo) => {
      ADMIN_CITY = (yo && yo.city) || '';
      ALIADO = !!(yo && yo.aliado);
      document.body.classList.toggle('aliado', ALIADO);
    })
    .catch(() => { ADMIN_CITY = ''; })
    .then(cargarPlazas)
    .then(() => show('metrics'))
    .then(() => ALIADO ? null : api('/admin/no-recibidos').then((r) => marcarNoRecibidos(r && r.porRevisar)).catch(() => undefined));
}

function show(tab) {
  for (const s of document.querySelectorAll('section[id^="tab-"]')) s.style.display = 'none';
  const sec = document.getElementById('tab-' + tab);
  if (sec) sec.style.display = 'block';
  for (const b of document.querySelectorAll('nav.tabs button')) b.classList.toggle('active', b.dataset.tab === tab);
  const cargar = ({ metrics: loadMetrics, encurso: loadEnCurso, norecibidos: loadNoRecibidos, cancelados: loadCancelados, registrados: loadRegistrados, docs: loadDocs, drivers: loadDrivers, clients: loadClients, operators: loadOperatorsTab, businesses: loadBusinesses, ciudades: loadCiudades, sos: loadSos, promos: loadPromos, payouts: loadPayouts, support: loadSupport, reports: loadReports })[tab];
  // Sin la guarda, añadir una pestaña y olvidar su cargador reventaba show()
  // ENTERO: no se abría ninguna sección y no aparecía ningún mensaje. Ahora
  // la pestaña se abre y dice qué falta.
  if (!cargar) { showMsg('La pestaña "' + tab + '" no tiene cargador de datos.', true); return; }
  cargar();
}

const money = (v) => (Number(v) < 0 ? '-$' : '$') + Math.abs(Number(v || 0)).toLocaleString('es-CO');

// null es «no se sabe» y se escribe «—». Cero es un dato: dice que no pasó
// nada. Confundirlos aquí haría que filtrar por una ciudad la hiciera parecer
// muerta cuando lo único cierto es que ese número no sabe de plazas.
const oGuion = (v, fmt) => (v === null || v === undefined) ? '—' : (fmt ? fmt(v) : String(v));

// Plaza seleccionada, o '' = toda la plataforma. Si el admin está atado a una
// ciudad, el servidor la impone: aquí solo se refleja.
let PLAZA = '';
let ADMIN_CITY = '';
// Aliado: ve las cifras, conductores y locales de su ciudad, sin acciones.
let ALIADO = false;
const qPlaza = (sep) => PLAZA ? sep + 'ciudad=' + encodeURIComponent(PLAZA) : '';

function cambiarPlaza() {
  PLAZA = document.getElementById('plaza').value;
  try { localStorage.setItem('nx_plaza', PLAZA); } catch (e) { /* modo privado */ }
  const activa = document.querySelector('nav.tabs button.active');
  show(activa ? activa.dataset.tab : 'metrics');
}

// Llena el selector de plazas. Si el admin está atado a una, se queda esa sola
// y bloqueada: el filtro no es una comodidad suya, es su alcance.
// Devuelve la promesa a propósito: si el panel pintara antes de saber qué
// plaza está seleccionada, la primera carga saldría sin filtro y el
// administrador vería los números de toda la plataforma creyendo que son los
// de su ciudad.
function cargarPlazas() {
  const sel = document.getElementById('plaza');
  return api('/admin/municipalities').then((rows) => {
    if (ADMIN_CITY) {
      const suya = rows.filter((m) => m.slug === ADMIN_CITY);
      sel.innerHTML = suya.length
        ? '<option value="' + esc(ADMIN_CITY) + '">' + esc(suya[0].name) + '</option>'
        : '<option value="' + esc(ADMIN_CITY) + '">' + esc(ADMIN_CITY) + '</option>';
      sel.disabled = true;
      PLAZA = ADMIN_CITY;
      return;
    }
    sel.innerHTML = '<option value="">Toda la plataforma</option>' +
      rows.map((m) => '<option value="' + esc(m.slug) + '">' + esc(m.name) + '</option>').join('');
    let guardada = '';
    try { guardada = localStorage.getItem('nx_plaza') || ''; } catch (e) { guardada = ''; }
    if (guardada && rows.some((m) => m.slug === guardada)) {
      PLAZA = guardada;
      sel.value = guardada;
    }
  }).catch(() => { sel.innerHTML = '<option value="">Toda la plataforma</option>'; });
}
const when = (iso) => iso ? new Date(iso).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' }) : '—';

function loadMetrics() {
  api('/admin/metrics' + qPlaza('?')).then((m) => {
    document.getElementById('metrics-grid').innerHTML = [
      [m.trips.todayRequested, 'Viajes pedidos hoy'],
      [m.trips.todayCompleted, 'Completados hoy'],
      [m.trips.activeNow, 'Viajes activos ahora'],
      [m.trips.last7dCompleted, 'Completados 7 días'],
      [money(m.money.todayGmv), 'Viajes: valor hoy'],
      [money(m.money.todayCommission), 'Viajes: comisión hoy'],
      [oGuion(m.money.paymentsApprovedToday, money), 'Pagos Wompi hoy'],
      [m.drivers.onlineNow + ' / ' + m.drivers.total, 'Conductores en línea'],
      [m.drivers.verified, 'Verificados'],
      [m.drivers.pendingDocuments, 'Docs pendientes'],
      [m.users.total + ' (+' + m.users.newToday + ' hoy)',
        m.users.porViajes ? 'Pasajeros con viajes aquí' : 'Usuarios'],
      [oGuion(m.safety.sosLast24h), 'SOS últimas 24 h'],
    ].map(([v, l]) => '<div class="metric"><div class="v">' + v + '</div><div class="l">' + l + '</div></div>').join('');
    pintarPiloto(m);
    pintarAtascados(m);
  }).then(loadServicios).then(loadNegocio).catch((e) => showMsg(e.message, true));
}

// Todo lo que se trabaja, servicio por servicio. Sin solicitudes no hay
// porcentaje («—»); una fila que no se puede atribuir a la ciudad elegida lo
// dice en vez de mostrar ceros.
function loadServicios() {
  const sel = document.getElementById('srv-dias');
  const dias = sel ? sel.value : '7';
  return api('/admin/metrics/servicios?dias=' + encodeURIComponent(dias) + qPlaza('&')).then((r) => {
    const pct = (v) => (v === null || v === undefined ? '—' : String(v).replace('.', ',') + ' %');
    const t = r.total;
    // «—» mientras no haya nada pedido desde que se guarda a quién le sale.
    const salio = (f) => f.sinReparto || !f.medibles ? '—' : f.ofrecidos + ' de ' + f.medibles;
    const nota = document.getElementById('srv-nota');
    if (nota) {
      nota.textContent = (r.ofertasDesde ? '«Le salió a un conductor» se guarda desde ' + when(r.ofertasDesde) + ': lo pedido antes no se incluye ahí. ' : '') +
        (r.cuentasDePrueba ? 'No se cuentan ' + r.cuentasDePrueba + ' cuentas de prueba.' : 'Si has hecho pruebas, marca esas cuentas en «Registrados» para que no se cuenten.');
    }
    const tot = document.getElementById('srv-total');
    if (tot) {
      tot.innerHTML = [
        [t.solicitados, 'Pedidos de ' + t.personas + (t.personas === 1 ? ' persona' : ' personas')],
        [salio(t), 'Le salieron a un conductor'],
        [t.aceptados, 'Aceptados'],
        [t.completados, 'Completados'],
        [pct(t.exito), 'Éxito'],
        [t.sinConductor, 'Sin conductor'],
        [money(t.valorMovido), 'Valor movido'],
        [money(t.ingresoZipa), 'Ingreso ZIPA'],
      ].map(([v, l]) => '<div class="metric"><div class="v">' + v + '</div><div class="l">' + l + '</div></div>').join('');
    }
    const serie = document.getElementById('srv-serie');
    if (serie) {
      const max = Math.max(1, ...r.serie.map((d) => d.solicitados));
      serie.innerHTML = r.serie.length <= 1 ? '' :
        '<div style="display:flex;gap:3px;align-items:flex-end;height:64px;background:var(--superficie);border-radius:var(--radio);padding:8px">' +
        r.serie.map((d) => {
          const alto = Math.round((d.solicitados / max) * 48);
          const hecho = d.solicitados ? Math.round((d.completados / max) * 48) : 0;
          return '<div title="' + esc(d.dia) + ': ' + d.solicitados + ' pedidos, ' + d.completados + ' completados"' +
            ' style="flex:1;min-width:3px;display:flex;flex-direction:column;justify-content:flex-end;height:48px;position:relative">' +
            '<div style="height:' + Math.max(alto, 1) + 'px;background:#cbd5e1;border-radius:3px 3px 0 0;position:relative">' +
            '<div style="position:absolute;bottom:0;left:0;right:0;height:' + hecho + 'px;background:#10b981;border-radius:3px 3px 0 0"></div></div></div>';
        }).join('') + '</div>' +
        '<div class="muted" style="font-size:12px;margin-top:4px">Gris: pedidos · Verde: completados (por día, todos los servicios)</div>';
    }
    const tb = document.getElementById('srv-body');
    if (!tb) return;
    const fila = (f, fuerte) => {
      if (f.sinPlaza) {
        return '<tr><td>' + esc(f.etiqueta) + '</td><td colspan="12" class="muted">No se puede filtrar por ciudad (este servicio no guarda plaza). Míralo en «Toda la plataforma».</td></tr>';
      }
      const b = (x) => (fuerte ? '<strong>' + x + '</strong>' : x);
      return '<tr><td>' + b(esc(f.etiqueta)) + '</td><td>' + b(f.solicitados) +
        '</td><td>' + b(f.personas) + '</td><td>' + b(salio(f)) + '</td><td>' + b(f.sinReparto ? '—' : f.aceptados) + '</td><td>' + b(f.completados) + '</td><td>' + b(pct(f.exito)) + '</td><td>' + b(f.sinConductor) +
        '</td><td>' + b(f.cancelados) + '</td><td>' + b(f.enCurso) + '</td><td>' + b(money(f.valorMovido)) +
        '</td><td>' + b(money(f.ingresoZipa)) + '</td><td>' + b(f.ticket === null ? '—' : money(f.ticket)) + '</td></tr>';
    };
    const conAlgo = (f) => f.sinPlaza || f.solicitados || f.enCurso;
    const quietos = r.filas.filter((f) => !conAlgo(f)).map((f) => esc(f.etiqueta));
    tb.innerHTML = r.filas.filter(conAlgo).map((f) => fila(f, false)).join('') + fila(t, true) +
      (quietos.length ? '<tr><td colspan="13" class="muted">Sin solicitudes en este período: ' + quietos.join(', ') + '.</td></tr>' : '');
  }).catch((e) => showMsg(e.message, true));
}

// Las tres cifras del piloto. Van en su propia petición porque hacen series y
// cohortes: si tardan, que tarden ellas y no los números operativos.
function loadNegocio() {
  const dias = document.getElementById('neg-dias').value;
  api('/admin/metrics/negocio?dias=' + encodeURIComponent(dias) + qPlaza('&')).then((n) => {
    document.getElementById('negocio').innerHTML = pintarNegocio(n);
  }).catch((e) => showMsg(e.message, true));
  loadReservasMetricas(dias);
}

// Si el tablero de reservas sirve o no. Antes esto no se podía saber: no había
// una sola cifra sobre reservas en todo el panel.
function loadReservasMetricas(dias) {
  api('/admin/metrics/reservas?dias=' + encodeURIComponent(dias) + qPlaza('&')).then((r) => {
    document.getElementById('reservas-metricas').innerHTML = pintarReservas(r);
  }).catch((e) => {
    // Falló la petición ≠ no hay reservas. Son tres estados distintos y se
    // distinguen, como en los paneles del portal.
    document.getElementById('reservas-metricas').innerHTML =
      '<div class="empty">No pudimos cargar las cifras de reservas.</div>';
    showMsg(e.message, true);
  });
}

// Una tasa se enseña con su muestra al lado, y cuando no da para afirmar nada
// se dice —«sobre 3»— en vez de un porcentaje redondo que se lee como una
// conclusión. Es la misma regla de las cifras del piloto.
function tasaTxt(t) {
  if (!t || !t.total) return '<span class="muted">Sin datos</span>';
  if (t.pct === null) return t.parte + ' de ' + t.total + ' <span class="muted">(muy pocas)</span>';
  return t.pct + ' % <span class="muted">(' + t.parte + ' de ' + t.total + ')</span>';
}

function pintarReservas(r) {
  if (!r.creadas) {
    return '<div class="empty">Nadie ha reservado en este período.</div>';
  }
  const filas = [
    ['Reservas pedidas', r.creadas],
    ['Las apartó un conductor', tasaTxt(r.tasaApartado)],
    ['Se cumplieron', tasaTxt(r.tasaCumplimiento)],
    ['Se cayeron', tasaTxt(r.tasaIncumplimiento)],
    ['— porque no apareció', r.incumplidasSinSenal],
    ['— por documentos vencidos', r.incumplidasDocumentos],
    ['Canceladas', r.canceladas],
    ['Tarda en apartarse (mediana)',
      r.medianaMinutosHastaApartar === null
        ? '<span class="muted">Ninguna se apartó</span>'
        : r.medianaMinutosHastaApartar + ' min'],
  ];
  return '<table><tbody>' + filas.map((f) =>
    '<tr><td>' + esc(f[0]) + '</td><td><strong>' + f[1] + '</strong></td></tr>').join('')
    + '</tbody></table>';
}

// La descarga no puede ser un enlace normal: la ruta va con Authorization y
// un <a href> no lleva cabeceras. Se pide con fetch y se guarda el blob.
function bajarNegocioCsv() {
  const dias = document.getElementById('neg-dias').value;
  fetch('/admin/metrics/negocio.csv?dias=' + encodeURIComponent(dias) + qPlaza('&'), {
    headers: { Authorization: 'Bearer ' + TOKEN },
  })
    .then((r) => {
      if (!r.ok) throw new Error('No se pudo generar el archivo.');
      return r.blob();
    })
    .then((blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'piloto-' + (PLAZA || 'todo') + '-' + dias + 'd.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    })
    .catch((e) => showMsg(e.message, true));
}

// Dibuja las tres cifras del piloto.
//
// Regla de toda esta función: cuando el dato no da para afirmar algo, se dice
// —"sin datos", "sobre N"— en vez de enseñar un número redondo que se lee como
// una conclusión. Un 0 % de emparejamiento en un día sin viajes acusa al
// despacho de algo que no hizo.
function pintarNegocio(n) {
  const e = n.emparejamiento || {};
  const r = n.retencion || {};
  const serie = n.serie || [];

  const pct = (v) => (v === null || v === undefined) ? '—' : v + ' %';

  // Barras por día. Se dibujan TODOS los días, también los de cero: si los
  // vacíos desaparecieran, una semana con dos días muertos parecería entera.
  const tope = Math.max(1, ...serie.map((d) => d.solicitados));
  const barras = serie.map((d) => {
    const alto = Math.round((d.solicitados / tope) * 46);
    const dia = esc(d.dia.slice(5));
    return '<div title="' + dia + ': ' + d.solicitados + ' pedidos, ' + d.completados + ' completados"' +
      ' style="flex:1;min-width:3px;display:flex;flex-direction:column;justify-content:flex-end;height:50px">' +
      '<div style="height:' + Math.max(alto, 2) + 'px;background:' +
      (d.solicitados ? '#10b981' : '#334155') + ';border-radius:2px 2px 0 0"></div></div>';
  }).join('');

  const totalPedidos = serie.reduce((a, d) => a + d.solicitados, 0);
  const totalHechos = serie.reduce((a, d) => a + d.completados, 0);
  const porDia = serie.length ? (totalPedidos / serie.length).toFixed(1) : '0';

  const tarjeta = (titulo, valor, pie) =>
    '<div style="flex:1;min-width:210px;padding:14px 16px;border:1px solid #1e293b;background:#0b1220;border-radius:10px">' +
    '<div style="color:#94a3b8;font-size:12px;margin-bottom:6px">' + titulo + '</div>' +
    '<div style="font-size:1.6rem;font-weight:700;color:#e2e8f0">' + valor + '</div>' +
    '<div style="color:#64748b;font-size:11.5px;margin-top:4px">' + pie + '</div></div>';

  // La retención sobre una base diminuta no es una métrica, es una anécdota:
  // el backend lo marca y aquí se enseña la fracción en crudo en vez del %.
  const retValor = !r.base ? 'Sin datos'
    : (r.fiable ? pct(r.pct) : r.volvieron + ' de ' + r.base);
  const retPie = !r.base
    ? 'Nadie pidió nada la semana pasada'
    : (r.fiable
        ? 'De ' + r.base + ' pasajeros de la semana pasada, volvieron ' + r.volvieron
        : 'Base muy pequeña para un porcentaje (hacen falta 10)');

  return '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:14px">' +
    tarjeta('Viajes pedidos por día',
            esc(String(porDia)),
            esc(String(totalPedidos)) + ' pedidos y ' + esc(String(totalHechos)) +
            ' completados entre ' + esc(n.desde) + ' y ' + esc(n.hasta)) +
    tarjeta('Encuentran conductor',
            pct(e.tasa),
            e.solicitados
              ? esc(String(e.conConductor)) + ' de ' + esc(String(e.solicitados)) +
                ' · ' + esc(String(e.sinConductor)) + ' cerrados por falta de conductor'
              : 'No hubo solicitudes en el período') +
    tarjeta('Vuelven a la semana siguiente',
            esc(retValor),
            esc(retPie)) +
    tarjeta('Pasajeros activos',
            esc(String(n.pasajerosActivos || 0)),
            'Personas distintas que pidieron algo en el período') +
    '</div>' +
    '<div style="display:flex;gap:2px;align-items:flex-end;padding:10px 12px;border:1px solid #1e293b;background:#0b1220;border-radius:10px">' +
    barras + '</div>';
}

// Servicios que llevan demasiado tiempo pidiendo conductor. Lo normal es cero:
// el despacho insiste diez minutos y luego avisa a las partes. Un número aquí
// es alguien esperando de quien nadie se ha enterado — y hasta ahora la única
// forma de saberlo era que llamara enfadado.
function pintarAtascados(m) {
  const box = document.getElementById('stuck-warn');
  const s = m.stuck || {};
  const h = m.orphaned || {};
  // Viajes que arrancaron y se quedaron sin cierre. El conductor ya se liberó
  // solo; lo que queda es un viaje abierto que solo un humano puede resolver,
  // porque cerrarlo paga y cancelarlo niega un servicio quizá prestado.
  const huerfanos = h.total
    ? '<div style="margin-top:8px;padding-top:8px;border-top:1px solid rgba(0,0,0,.1)">' +
      '<strong>🚧 ' + esc(String(h.total)) + ' viaje' + (h.total === 1 ? '' : 's') +
      ' en curso sin noticias del conductor</strong> desde hace más de ' +
      esc(String(h.desdeMin)) + ' minutos. Los conductores ya se liberaron para ' +
      'seguir trabajando; decide tú qué hacer con el viaje (Conductores → Liberar).</div>'
    : '';
  if (!s.total) {
    box.style.display = huerfanos ? 'block' : 'none';
    if (huerfanos) box.innerHTML = huerfanos;
    return;
  }
  const partes = [];
  if (s.viaje) partes.push(s.viaje + ' viaje' + (s.viaje === 1 ? '' : 's'));
  if (s.mandado) partes.push(s.mandado + ' mandado' + (s.mandado === 1 ? '' : 's'));
  if (s.pedido) partes.push(s.pedido + ' pedido' + (s.pedido === 1 ? '' : 's'));
  if (s.intermunicipal) partes.push(s.intermunicipal + ' intermunicipal' + (s.intermunicipal === 1 ? '' : 'es'));
  box.style.display = 'block';
  box.innerHTML = '<strong>⏳ El despacho tiene ' + s.total + ' servicio' +
    (s.total === 1 ? '' : 's') + ' sin conductor</strong> desde hace más de ' +
    esc(String(s.desdeMin)) + ' minutos: ' + esc(partes.join(' · ')) +
    '.<div style="margin-top:6px">Alguien está esperando. Mira si hay conductores en línea en la zona ' +
    '(pestaña Conductores → Diagnóstico de despacho); el sistema reintenta solo, ' +
    'pero si no hay nadie conectado no va a aparecer de la nada.</div>' +
    '<div style="margin-top:8px"><button class="btn-sm" onclick="verAtascados()">' +
    'Ver y liberar uno a uno</button></div>' +
    '<div id="atascados-lista"></div>' + huerfanos;
}

// La lista de los colgados, con su botón.
//
// POR QUÉ. El aviso de arriba CONTABA los servicios y mandaba a mirar un
// diagnóstico, sin ofrecer nada que hacer: la única acción que existía
// —«Liberar conductor»— trabaja a través del conductor, y estos no tienen
// ninguno. Quien espera se quedaba esperando.
function verAtascados() {
  const caja = document.getElementById('atascados-lista');
  caja.innerHTML = '<p class="muted" style="margin-top:8px">Cargando…</p>';
  api('/admin/stuck').then(function (r) {
    // api() ya devuelve el arreglo (j.data). Leer r.data aquí daba SIEMPRE una
    // lista vacía: el aviso decía «12 servicios sin conductor» y la lista
    // contestaba «Ya no queda ninguno», con los doce esperando.
    const filas = Array.isArray(r) ? r : [];
    if (!filas.length) {
      caja.innerHTML = '<p class="muted" style="margin-top:8px">Ya no queda ninguno.</p>';
      // El conteo de arriba es de hace un rato: se refresca para que el aviso
      // no siga diciendo que hay servicios cuando la lista dice que no.
      loadMetrics();
      return;
    }
    caja.innerHTML = '<table style="margin-top:8px"><tr><th>Tipo</th><th>Ref</th>' +
      '<th>Quién espera</th><th>Qué pidió</th><th>Esperando</th><th></th></tr>' +
      filas.map(function (f) {
        return '<tr><td>' + esc(f.tipo) + '</td><td>' + esc(f.ref) + '</td><td>' +
          esc(f.cliente) + '<br><span class="muted">' + esc(f.telefono) + '</span></td><td>' +
          esc(f.detalle) + '</td><td>' + esc(minutosLegibles(f.minutos)) + '</td>' +
          '<td><button class="btn-sm" style="background:#dc2626;color:#fff" ' +
          'onclick="cancelarAtascado(\\'' + f.tipo + '\\',\\'' + f.id + '\\')">Cancelar</button></td></tr>';
      }).join('') + '</table>';
  }).catch(function (e) {
    caja.innerHTML = '<p style="margin-top:8px;color:#b91c1c">No se pudo cargar la lista: ' + esc(e.message) + '</p>';
  });
}

// 1.500 minutos no dice nada a nadie; «1 día 1 h» sí.
function minutosLegibles(m) {
  m = Math.max(0, Math.round(Number(m) || 0));
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60);
  if (h < 24) return h + ' h ' + (m % 60) + ' min';
  const d = Math.floor(h / 24);
  return d + ' día' + (d === 1 ? '' : 's') + ' ' + (h % 24) + ' h';
}

function cancelarAtascado(tipo, id) {
  // Se avisa de las dos cosas que pasan, porque las dos son irreversibles de
  // hecho: al usuario le llega una notificación y el servicio queda cerrado.
  if (!confirm('¿Cancelar este ' + tipo + '? Se le avisa al usuario de que nadie lo tomó ' +
               'y de que no se le cobró. Queda cancelado, no borrado: el registro se conserva.')) return;
  api('/admin/stuck/' + tipo + '/' + id + '/cancel', { method: 'POST' })
    .then(function () { verAtascados(); loadMetrics(); })
    .catch(function (e) { alert(e.message || 'No se pudo cancelar'); });
}

// El piloto sin verificación, con cara y números. "PILOT_SKIP_VERIFICATION
// está en true" no le dice nada a nadie; "9 conductores transportando
// pasajeros ahora mismo sin documentos revisados, caduca en 4 días" sí.
function pintarPiloto(m) {
  const box = document.getElementById('pilot-warn');
  const p = m.pilot || {};
  const sinVerificar = m.drivers.unverifiedOperatingNow || 0;
  if (!p.active && !p.expired) { box.style.display = 'none'; return; }
  box.style.display = 'block';
  if (p.expired) {
    box.className = 'aviso aviso-ambar';
    box.innerHTML = '<strong>El piloto sin verificación venció</strong> el ' +
      esc(String(p.until || '').slice(0, 10)) + '. La verificación vuelve a exigirse: los ' +
      'conductores sin documentos aprobados ya no reciben servicios. Apruébalos en la ' +
      'pestaña Verificaciones o quita PILOT_SKIP_VERIFICATION en Render.';
    return;
  }
  box.className = 'aviso aviso-rojo';
  box.innerHTML = '<strong>⚠ Piloto sin verificación ACTIVO</strong> — caduca el ' +
    esc(String(p.until || '').slice(0, 10)) +
    (typeof p.daysLeft === 'number' ? ' (en ' + p.daysLeft + ' día' + (p.daysLeft === 1 ? '' : 's') + ')' : '') +
    '.<div style="margin-top:6px">Ahora mismo hay <strong>' + sinVerificar + '</strong> conductor' +
    (sinVerificar === 1 ? '' : 'es') + ' en línea o en viaje <strong>sin documentos revisados</strong>. ' +
    'Aprueba sus papeles en Verificaciones antes de que caduque, o se quedarán sin recibir servicios.</div>';
}

// Diagnóstico real de integraciones (fotos y SMS). Sin argumentos en el
// onclick: nada de comillas escapadas dentro del template del panel.
function loadDiagnostics() {
  const box = document.getElementById('diagnostics');
  box.innerHTML = '<div class="empty">Probando…</div>';
  api('/admin/diagnostics').then((d) => {
    const row = (titulo, estado, detalle, veredicto, config) =>
      '<div style="border:1px solid #1e293b;border-radius:8px;padding:12px;margin-bottom:10px">' +
      '<strong>' + titulo + '</strong> — <span class="badge">' + esc(estado) + '</span>' +
      '<div style="color:#94a3b8;font-size:13px;margin-top:6px">' + esc(detalle) + '</div>' +
      (config ? '<div style="color:#64748b;font-size:12px;margin-top:4px">' + esc(config) + '</div>' : '') +
      '<div style="margin-top:6px">' + esc(veredicto) + '</div></div>';
    box.innerHTML =
      row('Fotos y documentos', d.uploads.mode,
          'escritura: ' + d.uploads.write + ' · lectura pública: ' + d.uploads.publicRead,
          d.uploads.veredicto, d.uploads.config) +
      // Los archivos anteriores a R2: el enlace existe y el fichero no.
      (d.huerfanos && d.huerfanos.total > 0
        ? row('Archivos perdidos', d.huerfanos.total + ' en disco efímero', '',
              d.huerfanos.detalle, '')
        : '') +
      row('Códigos SMS (OTP)', d.sms.mode, 'comprobación: ' + d.sms.check, d.sms.veredicto, '') +
      // La cobertura de tokens es el dato que /health no puede ver: Firebase
      // perfecto y cero tokens da el mismo resultado que no tener push.
      row('Notificaciones (push)', d.push.mode,
          'conductores con token: ' + d.push.conductores + ' · clientes: ' + d.push.clientes +
          ' · ' + d.push.envios + (d.push.porApp ? ' · ' + d.push.porApp : ''),
          d.push.veredicto,
          d.push.ultimoError ? 'último error: ' + d.push.ultimoError : '');
  }).catch((e) => { box.innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; });
}

function loadDocs() {
  const status = document.getElementById('status-filter').value;
  api('/admin/verifications' + (status ? '?status=' + status : '')).then((docs) => {
    const tb = document.getElementById('docs-body');
    if (!docs.length) { tb.innerHTML = '<tr><td colspan="6" class="empty">Sin documentos.</td></tr>'; return; }
    tb.innerHTML = docs.map((d) => {
      var ocr = '';
      if (d.ocrFields) {
        try {
          var f = JSON.parse(d.ocrFields);
          var bits = [];
          if (f.documentNumber) bits.push('N° ' + esc(f.documentNumber));
          if (f.fullName) bits.push(esc(f.fullName));
          if (f.expiresAt) bits.push('vence ' + esc(f.expiresAt));
          if (f.plate) bits.push('placa ' + esc(f.plate));
          if (bits.length) ocr = '<div style="font-size:.7rem;color:#0369a1;margin-top:2px">🔎 OCR: ' + bits.join(' · ') +
            (d.ocrConfidence != null ? ' (' + Math.round(d.ocrConfidence * 100) + '%)' : '') + '</div>';
        } catch (_) {}
      }
      var vence = d.expiresAt ? '<div style="font-size:.7rem;color:#92400e">Vence: ' + esc(d.expiresAt) + '</div>' : '';
      return '<tr><td><strong>' + esc(d.driverName) + '</strong></td><td>' + esc(d.label) +
      '</td><td><a href="' + esc(d.fileUrl) + '" target="_blank">Ver archivo</a>' + ocr + vence + '</td><td><span class="badge badge-' + d.status + '">' + d.status +
      '</span></td><td>' + when(d.uploadedAt) + '</td><td>' +
      (d.status !== 'APPROVED' ? '<button class="btn-sm btn-approve" onclick="reviewDoc(\\'' + d.docId + '\\', true)">Aprobar</button>' : '') +
      (d.status !== 'REJECTED' ? '<button class="btn-sm btn-reject" onclick="reviewDoc(\\'' + d.docId + '\\', false)">Rechazar</button>' : '') +
      '</td></tr>';
    }).join('');
  }).catch((e) => showMsg(e.message, true));
}

function reviewDoc(id, approve) {
  const body = approve ? {} : { rejectionReason: prompt('Motivo de rechazo (opcional):') || '' };
  api('/admin/verifications/' + id + (approve ? '/approve' : '/reject'), { method: 'POST', body: JSON.stringify(body) })
    .then(() => { showMsg(approve ? 'Documento aprobado.' : 'Documento rechazado.', false); loadDocs(); })
    .catch((e) => showMsg(e.message, true));
}

var KYC_LABEL = { PENDING: 'Pendiente', IN_REVIEW: 'En revisión', VERIFIED: 'Verificado', REJECTED: 'Rechazado' };
function loadDrivers() {
  api('/admin/drivers' + qPlaza('?')).then((rows) => {
    const tb = document.getElementById('drivers-body');
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="15" class="empty">Sin conductores.</td></tr>'; return; }
    tb.innerHTML = rows.map((d) => {
      var kycCell = '<span style="font-size:.72rem">' + (KYC_LABEL[d.kycStatus] || d.kycStatus) + '</span>';
      if (d.hasSelfie && d.selfieUrl) kycCell += ' <a href="' + esc(d.selfieUrl) + '" target="_blank" style="color:#059669">selfie</a>';
      var BG_LABEL = { UNCHECKED: '', PENDING: '<div style="font-size:.68rem;color:#92400e">Antec: pendiente</div>', CLEAR: '<div style="font-size:.68rem;color:#059669">Antec: ✓</div>', HIT: '<div style="font-size:.68rem;color:#dc2626;font-weight:700">Antec: ⚠ HALLAZGO</div>' };
      kycCell += BG_LABEL[d.backgroundStatus] || '';
      var kycBtns = '';
      if (d.kycStatus !== 'VERIFIED') kycBtns += '<button class="btn-sm btn-approve" onclick="setDriverKyc(\\'' + d.id + '\\', \\'VERIFIED\\')">KYC ✓</button> ';
      if (d.kycStatus !== 'REJECTED') kycBtns += '<button class="btn-sm btn-reject" onclick="setDriverKyc(\\'' + d.id + '\\', \\'REJECTED\\')">KYC ✕</button>';
      var fraud = d.fraudFlags > 0 ? '<span class="badge badge-reject">⚠ ' + d.fraudFlags + '</span>' : '—';
      var compliance = d.complianceStatus === 'BLOCKED'
        ? '<span class="badge badge-reject" title="' + esc(d.blockedReason || '') + '">⛔ Vencidos</span>'
        : d.complianceStatus === 'EXPIRING'
          ? '<span class="badge" style="background:#fef3c7;color:#92400e">⏳ Por vencer</span>'
          : '✅';
      // La respuesta directa a «¿por qué este no recibe viajes?». Cruzar
      // isVerified + KYC + cumplimiento a ojo es justo donde se pierde el rato.
      // Reservas apartadas y no cumplidas. Se separa «no apareció» de «se le
      // vencieron los papeles» porque son dos conversaciones distintas con él;
      // y no bloquea nada solo — igual que los antecedentes, marca para que un
      // humano decida si le baja el tope o lo suspende.
      var incumple = '—';
      if (d.noShows > 0) {
        var faltas = d.noShowsSinSenal;
        var papeles = d.noShows - faltas;
        var detalle = [];
        if (faltas > 0) detalle.push(faltas + ' sin aparecer');
        if (papeles > 0) detalle.push(papeles + ' por documentos');
        incumple = '<span class="badge ' + (faltas > 0 ? 'badge-reject' : '')
          + '" title="' + esc(detalle.join(' · ')) + '">' + d.noShows + '</span>';
      }
      var trabaja = d.motivoBloqueo
        ? '<span class="badge badge-reject" title="' + esc(d.motivoBloqueo) + '">⛔ No</span>'
        : '<span class="badge badge-approve">✅ Sí</span>';
      return '<tr><td><strong>' + esc(d.name) + '</strong></td><td>' + esc(d.phone) + '</td><td>' + esc(d.vehicle || '—') +
      '</td><td>' + trabaja +
      '</td><td><span class="badge badge-' + d.status + '">' + d.status + '</span></td><td>' + (d.isVerified ? '✅' : '—') +
      '</td><td>' + (d.intercityEnabled ? '🛣️' : '—') +
      '</td><td>' + kycCell + '</td><td>' + compliance + '</td><td>' + fraud +
      '</td><td>' + (d.rating == null ? '<span class="muted">Nuevo</span>' : d.rating.toFixed(2)) +
      '</td><td>' + d.totalTrips + '</td><td>' + incumple + '</td><td>' + when(d.lastSeenAt) + '</td><td>' +
      (d.isVerified
        ? '<button class="btn-sm btn-reject" onclick="setDriverVerified(\\'' + d.id + '\\', \\'unverify\\')">Quitar verif.</button>'
        : '<button class="btn-sm btn-approve" onclick="setDriverVerified(\\'' + d.id + '\\', \\'verify\\')">Verificar</button>') +
      ' ' + kycBtns +
      (d.motivoBloqueo ? ' <button class="btn-sm" style="background:#7c3aed;color:#fff" onclick="habilitar(\\'' + d.id + '\\')">Habilitar</button>' : '') +
      ' <button class="btn-sm" style="background:#0f766e;color:#fff" onclick="pushPrueba(\\'' + d.id + '\\')" title="Manda un aviso real a su teléfono">🔔</button>' +
      (d.complianceStatus === 'BLOCKED' ? ' <button class="btn-sm" style="background:#0ea5e9;color:#fff" onclick="clearCompliance(\\'' + d.id + '\\')">Desbloquear docs</button>' : '') +
      (d.status === 'ON_TRIP' ? ' <button class="btn-sm" style="background:#f59e0b;color:#fff" onclick="releaseDriver(\\'' + d.id + '\\')">Liberar</button>' : '') +
      ' <button class="btn-sm btn-gris" data-nombre="' + esc(d.name) + '" onclick="verVehiculos(\\'' + d.id + '\\', this.dataset.nombre)">Vehículos</button>' +
      ' <button class="btn-sm btn-borrar" data-nombre="' + esc(d.name) + '" onclick="eliminarConductor(\\'' + d.id + '\\', this.dataset.nombre)">Eliminar</button>' +
      '</td></tr>';
    }).join('');
  }).catch((e) => showMsg(e.message, true));
}
function pushPruebaCliente(id) {
  api('/admin/clients/' + id + '/push-prueba', { method: 'POST' })
    .then((r) => showMsg(r.motivo, false))
    .catch((e) => showMsg(e.message, true));
}
function pushPrueba(id) {
  api('/admin/drivers/' + id + '/push-prueba', { method: 'POST' })
    .then((r) => showMsg(r.motivo, false))
    .catch((e) => showMsg(e.message, true));
}
function habilitar(id) {
  if (!confirm('Vas a aprobar sus documentos y su identidad de una vez. Hazlo solo si ya revisaste los papeles. ¿Continuar?')) return;
  api('/admin/drivers/' + id + '/habilitar', { method: 'POST' })
    .then((r) => {
      // Puede quedar bloqueado igual (un documento vencido, por ejemplo). Se
      // dice, en vez de cantar victoria y dejar al admin creyendo que ya está.
      showMsg(r.habilitado ? 'Listo: ya puede conectarse.' : 'Aprobado, pero sigue bloqueado: ' + r.motivo, !r.habilitado);
      loadDrivers();
    })
    .catch((e) => showMsg(e.message, true));
}
function setDriverKyc(id, status) {
  api('/admin/drivers/' + id + '/kyc', { method: 'POST', body: JSON.stringify({ status: status }) })
    .then(() => { showMsg('KYC actualizado.', false); loadDrivers(); })
    .catch((e) => showMsg(e.message, true));
}
function clearCompliance(id) {
  if (!confirm('¿Desbloquear a este conductor? Si el documento sigue vencido, el chequeo diario volverá a bloquearlo — corrige también el documento.')) return;
  api('/admin/drivers/' + id + '/compliance/clear', { method: 'POST' })
    .then(() => { showMsg('Conductor desbloqueado.', false); loadDrivers(); })
    .catch((e) => showMsg(e.message, true));
}
function loadClients() {
  api('/admin/clients').then((rows) => {
    const tb = document.getElementById('clients-body');
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="6" class="empty">Ningún cliente inició verificación.</td></tr>'; return; }
    tb.innerHTML = rows.map((c) => {
      var selfie = c.hasSelfie && c.selfieUrl ? '<a href="' + esc(c.selfieUrl) + '" target="_blank" style="color:#059669">ver selfie</a>' : '—';
      var btns = '';
      if (c.kycStatus !== 'VERIFIED') btns += '<button class="btn-sm btn-approve" onclick="setClientKyc(\\'' + c.id + '\\', \\'VERIFIED\\')">Verificar</button> ';
      if (c.kycStatus !== 'REJECTED') btns += '<button class="btn-sm btn-reject" onclick="setClientKyc(\\'' + c.id + '\\', \\'REJECTED\\')">Rechazar</button>';
      btns += ' <button class="btn-sm btn-borrar" data-nombre="' + esc(c.name || c.phone || '') + '" onclick="eliminarCliente(\\'' + c.id + '\\', this.dataset.nombre)">Eliminar</button>';
      return '<tr><td><strong>' + esc(c.name || '—') + '</strong></td><td>' + esc(c.phone) + '</td><td>' + selfie +
        '</td><td>' + (KYC_LABEL[c.kycStatus] || c.kycStatus) + '</td><td>' + when(c.createdAt) + '</td><td>' + btns + '</td></tr>';
    }).join('');
  }).catch((e) => showMsg(e.message, true));
}
// ── No recibidos ────────────────────────────────────────────────────────────
// Cuántos esperan revisión, en la propia pestaña: nadie abre una pestaña para
// ver si hay algo.
function marcarNoRecibidos(n) {
  const b = document.getElementById('btn-norecibidos');
  if (b) b.textContent = 'No recibidos' + (n > 0 ? ' (' + n + ')' : '');
}
function loadNoRecibidos() {
  const tb = document.getElementById('norecibidos-body');
  const ver = document.getElementById('norecibidos-ver').value || 'abiertos';
  api('/admin/no-recibidos?ver=' + encodeURIComponent(ver)).then((r) => {
    const rows = (r && r.casos) || [];
    marcarNoRecibidos(r && r.porRevisar);
    if (!rows.length) {
      tb.innerHTML = '<tr><td colspan="7" class="empty">' +
        (ver === 'todos' ? 'Todavía no hay casos.' : 'Nada por resolver.') + '</td></tr>';
      return;
    }
    tb.innerHTML = rows.map((c) => {
      const boton = (accion, texto, clase, monto) => '<button class="btn-sm ' + clase + '" data-id="' + esc(c.id) +
        '" data-ref="' + esc(c.ref) + '" data-monto="' + monto + '" data-accion="' + accion +
        '"' + (clase ? '' : ' style="background:#e2e8f0;color:#1e293b"') + ' onclick="accionNoRecibido(this)">' + texto + '</button> ';
      const lugar = c.distanciaM === null || c.distanciaM === undefined
        ? (c.canceloTarde ? '<span class="muted">Aceptó pagar ' + money(c.tope) + ' en la app</span>' : '<span class="muted">Sin distancia a la entrega</span>')
        : (c.tipo === 'trip' ? 'El conductor estaba a <strong>' : 'Reportó a <strong>') + (c.distanciaM < 1000 ? c.distanciaM + ' m' : (c.distanciaM / 1000).toFixed(1).replace('.', ',') + ' km') + '</strong> de la ' + (c.tipo === 'trip' ? 'recogida' : 'entrega');
      const mapa = c.lat !== null && c.lng !== null && c.lat !== undefined
        ? '<br><a href="https://www.google.com/maps?q=' + Number(c.lat) + ',' + Number(c.lng) + '" target="_blank" rel="noopener">Ver dónde estaba</a>' : '';
      const antes = c.cliente.casosAnteriores > 0
        ? '<br><span class="badge badge-REJECTED">Ya le pasó ' + c.cliente.casosAnteriores + (c.cliente.casosAnteriores === 1 ? ' vez' : ' veces') + '</span>' : '';
      let cobro = '';
      if (c.estado === 'REPORTED') {
        cobro = c.pagadoEnLinea
          ? '<span class="muted">Ya pagó en línea</span><br>' + boton('perdonar', 'Cerrar', '', 0)
          : boton('cobrar', 'Cobrar al cliente', 'btn-approve', c.cobroSugerido) + boton('perdonar', 'No cobrar', '', 0);
      } else if (c.estado === 'OWED') {
        cobro = '<strong>Debe ' + money(c.debe) + '</strong>' +
          (c.pagoReferencia ? '<br>Dice que pagó: ' + esc(c.pagoReferencia) : '') + '<br>' +
          boton('pagado', 'Ya pagó', 'btn-approve', c.debe) + boton('perdonar', 'Perdonar', '', c.debe);
      } else {
        cobro = c.estado === 'PAID' ? 'Pagó ' + money(c.debe) : '<span class="muted">No se le cobró</span>';
      }
      const rep = !c.repartidor ? '<span class="muted">No había repartidor</span>' : c.creditoRepartidor === null || c.creditoRepartidor === undefined
        ? boton('reconocer', 'Reconocerle', 'btn-approve', c.compraDeclarada || c.domicilio) + boton('no-reconocer', 'No reconocer', '', 0)
        : (c.creditoRepartidor > 0 ? 'Se le reconocieron ' + money(c.creditoRepartidor) : '<span class="muted">No se le reconoció</span>');
      return '<tr><td><strong>' + esc(c.ref) + '</strong><br>' + ({ order: 'Pedido', errand: 'Mandado', trip: 'Viaje' }[c.tipo] || esc(c.tipo)) + ' · ' + esc(c.origen) +
        '<br><span class="muted">' + when(c.fecha) + '</span></td>' +
        '<td><strong>' + esc(c.motivo) + '</strong>' + (c.nota ? '<br>' + esc(c.nota) : '') + '<br>' + lugar + mapa + '</td>' +
        '<td>' + esc(c.cliente.nombre) + '<br><span class="muted">' + esc(c.cliente.telefono || 'sin teléfono') + '</span>' + antes + '</td>' +
        '<td>' + (c.repartidor ? esc(c.repartidor.nombre) + '<br><span class="muted">' + esc(c.repartidor.telefono) + '</span>' : '<span class="muted">Sin repartidor</span>') + '</td>' +
        '<td>' + (c.tipo === 'trip' ? 'Carrera mínima <strong>' + money(c.domicilio) + '</strong></td><td>' + cobro + '</td><td>' + rep + '</td></tr>' : (c.faltaCompra
          ? '<span class="badge badge-REJECTED">El repartidor no ha dicho cuánto puso: llámalo</span>'
          : 'Dice que puso <strong>' + money(c.compraDeclarada) + '</strong>') +
        (c.compraEsperada > 0 ? '<br><span class="muted">' + (c.tipo === 'order' ? 'El pedido valía ' : 'Autorizado o comprado: ') + money(c.compraEsperada) + '</span>' : '') +
        '<br>Domicilio ' + money(c.domicilio) +
        '<br>' + (c.reciboUrl ? '<a href="' + esc(c.reciboUrl) + '" target="_blank" rel="noopener">Ver foto</a>' : '<span class="muted">Sin foto del recibo</span>') + '</td>' +
        '<td>' + cobro + '</td><td>' + rep + '</td></tr>');
    }).join('');
  }).catch((e) => {
    tb.innerHTML = '<tr><td colspan="7" class="empty" style="color:#b91c1c">No se pudo cargar: ' + esc(e.message) + '</td></tr>';
  });
}
function accionNoRecibido(btn) {
  const accion = btn.dataset.accion;
  const ref = btn.dataset.ref;
  let monto = 0;
  if (accion === 'cobrar' || accion === 'reconocer') {
    const v = prompt(accion === 'cobrar'
      ? '¿Cuánto debe pagar el cliente por ' + ref + '? No podrá pedir hasta que pague.'
      : '¿Cuánto le reconoces al repartidor por ' + ref + '? Se descuenta de su comisión.', btn.dataset.monto);
    if (v === null) return;
    monto = Number(String(v).replace(/[^0-9]/g, ''));
    if (!monto) { showMsg('Escribe el valor.', true); return; }
  } else if (!confirm(({
    pagado: '¿Confirmas que ya te llegó el pago de ' + ref + '? El cliente podrá volver a pedir.',
    perdonar: '¿No cobrarle ' + ref + ' al cliente?',
    'no-reconocer': '¿No reconocerle nada al repartidor por ' + ref + '?',
  })[accion])) return;
  btn.disabled = true;
  api('/admin/no-recibidos/' + encodeURIComponent(btn.dataset.id) + '/' + accion, { method: 'POST', body: JSON.stringify({ monto: monto }) })
    .then(() => {
      showMsg(({ cobrar: 'Listo: el cliente debe ' + money(monto) + ' y ya se le avisó.', pagado: 'Pago registrado. El cliente ya puede pedir.',
        perdonar: 'Listo: no se le cobra.', reconocer: 'Listo: se le descuentan ' + money(monto) + ' de su comisión.', 'no-reconocer': 'Listo.' })[accion]);
      loadNoRecibidos();
    })
    .catch((e) => { btn.disabled = false; showMsg(e.message, true); });
}

// ── Servicios en curso ──────────────────────────────────────────────────────
// Uno a uno, con los códigos. «Liberar conductor» (pestaña Conductores) cancela
// TODO lo que lleva; aquí se actúa sobre un solo servicio.
function loadEnCurso() {
  const tb = document.getElementById('encurso-body');
  const q = (document.getElementById('encurso-q').value || '').trim();
  api('/admin/servicios-en-curso' + (q ? '?q=' + encodeURIComponent(q) : '')).then((rows) => {
    rows = Array.isArray(rows) ? rows : [];
    if (!rows.length) {
      tb.innerHTML = '<tr><td colspan="7" class="empty">' +
        (q ? 'Nada coincide con esa búsqueda.' : 'No hay servicios en curso ahora mismo.') + '</td></tr>';
      return;
    }
    tb.innerHTML = rows.map((f) => {
      const codigos = (f.codigos || []).length
        ? f.codigos.map((c) => '<div style="margin-bottom:4px"><span class="muted">' + esc(c.etiqueta) +
            '</span><br><strong style="font-size:20px;letter-spacing:3px;font-family:monospace">' + esc(c.valor) +
            '</strong><br><span class="muted" style="font-size:11px">lo da ' + esc(c.quienLoDa) + '</span></div>').join('')
        : '<span class="muted">No necesita código</span>';
      const liberar = f.motivoNoLiberar
        ? '<button class="btn-sm" disabled title="' + esc(f.motivoNoLiberar) + '" style="opacity:.45">Liberar</button>'
        : '<button class="btn-sm" style="background:#e0f2f1;color:#00695c" data-tipo="' + esc(f.tipo) +
          '" data-id="' + esc(f.id) + '" data-ref="' + esc(f.ref) + '" onclick="liberarEnCurso(this)">Liberar</button>';
      const cancelar = f.motivoNoCancelar
        ? '<button class="btn-sm" disabled title="' + esc(f.motivoNoCancelar) + '" style="opacity:.45">Cancelar</button>'
        : '<button class="btn-sm" style="background:#dc2626;color:#fff" data-tipo="' + esc(f.tipo) +
          '" data-id="' + esc(f.id) + '" data-ref="' + esc(f.ref) + '" onclick="cancelarEnCurso(this)">Cancelar</button>';
      const nota = f.motivoNoLiberar
        ? '<div class="muted" style="font-size:11px;margin-top:4px;max-width:240px">' + esc(f.motivoNoLiberar) + '</div>'
        : '';
      return '<tr><td><strong>' + esc(f.nombre) + '</strong><br><span class="muted">' + esc(f.ref) + '</span></td>' +
        '<td>' + esc(f.estadoLegible) + '<br><span class="muted">hace ' + esc(minutosLegibles(f.minutos)) + '</span></td>' +
        '<td>' + esc(f.conductor.nombre) + '<br><span class="muted">' + esc(f.conductor.telefono) + '</span></td>' +
        '<td>' + esc(f.cliente.nombre) + '<br><span class="muted">' + esc(f.cliente.telefono) + '</span></td>' +
        '<td>' + esc(f.detalle) + '</td><td>' + codigos + '</td>' +
        '<td>' + liberar + ' ' + cancelar + nota + '</td></tr>';
    }).join('');
  }).catch((e) => {
    tb.innerHTML = '<tr><td colspan="7" class="empty" style="color:#b91c1c">No se pudo cargar: ' + esc(e.message) + '</td></tr>';
  });
}
function accionEnCurso(btn, accion) {
  btn.disabled = true;
  api('/admin/servicios-en-curso/' + btn.dataset.tipo + '/' + encodeURIComponent(btn.dataset.id) + '/' + accion, { method: 'POST' })
    .then(() => {
      showMsg(accion === 'liberar'
        ? 'Listo: se le quitó al conductor y ya se está buscando otro.'
        : 'Servicio cancelado. Se avisó al cliente y al conductor.', false);
      loadEnCurso();
    })
    .catch((e) => { btn.disabled = false; showMsg(e.message, true); });
}
function liberarEnCurso(btn) {
  if (!confirm('¿Liberar ' + btn.dataset.ref + '? Se le quita a este conductor y se busca otro. ' +
               'Al cliente le llega un aviso de que buscamos otro conductor.')) return;
  accionEnCurso(btn, 'liberar');
}
function cancelarEnCurso(btn) {
  if (!confirm('¿Cancelar ' + btn.dataset.ref + '? Queda cerrado y se les avisa al cliente y al conductor. ' +
               'No se puede deshacer.')) return;
  accionEnCurso(btn, 'cancelar');
}
function setClientKyc(id, status) {
  api('/admin/clients/' + id + '/kyc', { method: 'POST', body: JSON.stringify({ status: status }) })
    .then(() => { showMsg('Verificación del cliente actualizada.', false); loadClients(); })
    .catch((e) => showMsg(e.message, true));
}
// ── Borrar ──────────────────────────────────────────────────────────────────
// Se pide escribir ELIMINAR porque no hay vuelta atrás, y un confirm() se
// acepta con un toque distraído.
function confirmarBorrado(que, nombre, consecuencia) {
  if (typeof prompt !== 'function') return false;
  const r = prompt('Vas a eliminar ' + que + ' «' + nombre + '». ' + consecuencia +
    '\\n\\nEscribe ELIMINAR para confirmar.');
  return (r || '').trim().toUpperCase() === 'ELIMINAR';
}
function eliminarConductor(id, nombre) {
  if (!confirmarBorrado('la cuenta del conductor', nombre,
    'Se borran sus datos personales y documentos; sus viajes ya liquidados se conservan sin su nombre. ' +
    'Si tiene un servicio en curso no se podrá.')) return;
  api('/admin/drivers/' + id + '/delete', { method: 'POST' })
    .then(() => { showMsg('Cuenta del conductor eliminada.', false); loadDrivers(); })
    .catch((e) => showMsg(e.message, true));
}
function eliminarCliente(id, nombre) {
  if (!confirmarBorrado('la cuenta del cliente', nombre,
    'Se borran sus datos personales; sus viajes y pedidos ya cobrados se conservan sin su nombre. ' +
    'Si tiene un servicio en curso no se podrá.')) return;
  api('/admin/clients/' + id + '/delete', { method: 'POST' })
    .then(() => {
      showMsg('Cuenta del cliente eliminada.', false);
      loadClients();
      if (document.getElementById('clientes-buscados').style.display !== 'none') buscarClientes();
    })
    .catch((e) => showMsg(e.message, true));
}
function eliminarNegocio(id, nombre) {
  if (!confirmarBorrado('el negocio', nombre, 'Se borran su ficha, su carta y su portal.')) return;
  api('/admin/businesses/' + id + '/delete', { method: 'POST' })
    .then((r) => { showMsg('Negocio eliminado (' + r.productos + ' producto(s)).', false); loadBusinesses(); })
    .catch((e) => showMsg(e.message, true));
}
function buscarClientes(ev) {
  if (ev && ev.preventDefault) ev.preventDefault();
  const q = (document.getElementById('cli-q') || {}).value || '';
  const caja = document.getElementById('clientes-buscados');
  const tb = document.getElementById('clientes-buscados-body');
  caja.style.display = 'block';
  tb.innerHTML = '<tr><td colspan="6" class="empty">Buscando…</td></tr>';
  api('/admin/clients/buscar?q=' + encodeURIComponent(q)).then((rows) => {
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="6" class="empty">Ningún cliente coincide.</td></tr>'; return; }
    tb.innerHTML = rows.map((c) => '<tr><td><strong>' + esc(c.name || 'Sin nombre') + '</strong></td><td>' +
      esc(c.phone || '—') + '</td><td>' + esc(c.email || '—') + '</td><td>' + c.viajes + '</td><td>' +
      when(c.createdAt) + '</td><td><button class="btn-sm" style="background:#0f766e;color:#fff" ' +
      'onclick="pushPruebaCliente(\\'' + c.id + '\\')" title="Manda un aviso real a su teléfono">🔔</button> ' +
      '<button class="btn-sm btn-borrar" data-nombre="' + esc(c.name || c.phone || '') +
      '" onclick="eliminarCliente(\\'' + c.id + '\\', this.dataset.nombre)">Eliminar</button></td></tr>').join('');
  }).catch((e) => { tb.innerHTML = ''; showMsg(e.message, true); });
}
// ── Registrados ─────────────────────────────────────────────────────────────
let REG_PAGINA = 1;
function buscarRegistrados(ev) {
  if (ev && ev.preventDefault) ev.preventDefault();
  REG_PAGINA = 1;
  document.getElementById('reg-ficha').style.display = 'none';
  loadRegistrados();
}
function paginaRegistrados(n) { REG_PAGINA = n; loadRegistrados(); }
function pintarUso(u) {
  const parte = (n) => u.total ? ' · ' + (n / u.total * 100).toFixed(0) + ' %' : '';
  const cifra = (n, l) => '<div class="metric"><div class="v">' + n + '</div><div class="l">' + l + '</div></div>';
  // Las aperturas no existían antes: sin decir desde cuándo, un cero se lee
  // como «nadie abre la app» cuando solo es que se acaba de empezar a contar.
  const nuevo = !u.midiendoDesde || Date.now() - new Date(u.midiendoDesde).getTime() < 7 * 86400000;
  const abrio = nuevo ? 'Abrieron la app desde ' + (u.midiendoDesde ? when(u.midiendoDesde) : 'hoy') + ' (se empezó a contar ahí)'
    : 'Abrieron la app en 7 días' + parte(u.abrieron7);
  const quien = (c) => '<td><strong>' + esc(c.nombre || 'Sin nombre') + '</strong><br><span class="muted">' + esc(c.telefono || 'Sin teléfono') + '</span></td>';
  return '<h3 style="margin:4px 0 8px">Qué hacen los ' + u.total + ' clientes</h3><div class="grid">' +
    cifra(u.pidieron, 'Han pedido al menos una vez, aunque se cancelara' + parte(u.pidieron)) +
    cifra(u.completaron, 'Han recibido al menos un servicio' + parte(u.completaron)) +
    cifra(u.midiendoDesde ? u.abrieron7 : '—', abrio) +
    cifra(u.conNotificaciones, 'Reciben notificaciones' + parte(u.conNotificaciones)) +
    cifra(u.conCorreo, 'Con correo utilizable' + parte(u.conCorreo)) + '</div>' +
    '<h3 style="margin:18px 0 4px">En qué ciudad están</h3>' +
    '<p class="muted" style="font-size:12px;margin:0 0 8px">Sabemos la ciudad de <strong>' + u.conCiudad + ' de ' + u.total +
      '</strong>: los que ya pidieron algo y los que abren la app con la ubicación permitida. De los demás no se sabe todavía; no quiere decir que no estén ahí.</p>' +
    (u.ciudades.length ? '<table data-sin-filtros><thead><tr><th>Ciudad</th><th>Han pedido alguna vez</th><th>Han recibido</th><th>Abrieron la app desde que se cuenta</th></tr></thead><tbody>' +
      u.ciudades.map((c) => '<tr><td>' + esc(c.nombre) + '</td><td>' + c.pidieron + '</td><td>' + c.completaron +
        '</td><td>' + (u.midiendoDesde ? c.abrieron : '—') + '</td></tr>').join('') + '</tbody></table>' : '') +
    '<details style="margin-top:14px"><summary style="cursor:pointer;font-weight:600">Quiénes más han pedido, y cuentas de prueba (' + u.cuentasDePrueba.length + ')</summary>' +
    '<p class="muted" style="font-size:12px;margin:8px 0">Marca las cuentas del equipo: siguen funcionando igual, pero dejan de contar en todas las métricas, también en las de días pasados.</p>' +
    '<table data-sin-filtros><thead><tr><th>Cliente</th><th>Pidió</th><th>Recibió</th><th>Acciones</th></tr></thead><tbody>' +
      u.masPiden.map((c) => '<tr>' + quien(c) + '<td>' + c.pedidos + '</td><td>' + c.recibidos + '</td><td>' + botonPrueba(c.id, true) + '</td></tr>').join('') +
      u.cuentasDePrueba.map((c) => '<tr class="muted">' + quien(c) + '<td colspan="2">Cuenta de prueba: no se cuenta</td><td>' + botonPrueba(c.id, false) + '</td></tr>').join('') +
    '</tbody></table></details>';
}
function botonPrueba(id, es) {
  return '<button class="btn-sm btn-gris" data-id="' + esc(id) + '" data-prueba="' + (es ? '1' : '') +
    '" onclick="marcarPrueba(this)">' + (es ? 'Es cuenta de prueba' : 'No es de prueba') + '</button>';
}
function marcarPrueba(btn) {
  const es = btn.dataset.prueba === '1';
  btn.disabled = true;
  api('/admin/clients/' + encodeURIComponent(btn.dataset.id) + '/prueba', { method: 'POST', body: JSON.stringify({ esPrueba: es }) })
    .then(() => { showMsg(es ? 'Listo: ya no cuenta en las métricas.' : 'Listo: vuelve a contar.', false); cerrarFicha(); loadUso('cliente'); })
    .catch((e) => { btn.disabled = false; showMsg(e.message, true); });
}
function loadUso(tipo) {
  const caja = document.getElementById('reg-uso');
  if (!caja) return;
  // Es de toda la plataforma: con una ciudad elegida no cuadraría con lo demás.
  if (tipo !== 'cliente' || PLAZA) { caja.innerHTML = ''; return; }
  api('/admin/uso-clientes').then((u) => { caja.innerHTML = pintarUso(u); })
    .catch((e) => { caja.innerHTML = '<p class="muted">No se pudo cargar el uso de la app: ' + esc(e.message) + '</p>'; });
}
function loadCancelados() {
  const tb = document.getElementById('cancelados-body');
  const dias = document.getElementById('cancelados-dias').value || '7';
  api('/admin/cancelados?dias=' + encodeURIComponent(dias) + qPlaza('&')).then((r) => {
    const cifra = (n, l) => '<div class="metric"><div class="v">' + n + '</div><div class="l">' + l + '</div></div>';
    document.getElementById('cancelados-cifras').innerHTML = cifra(r.total, 'Se cayeron · ' + r.personas + (r.personas === 1 ? ' persona' : ' personas')) +
      cifra(r.faltoConductor, 'Por falta de conductor') +
      r.porMotivo.map((m) => cifra(m.total, esc(m.nombre))).join('') +
      (r.sinMandados ? '<p class="muted">Los mandados no guardan ciudad: míralos en «Toda la plataforma».</p>' : '');
    if (!r.filas.length) { tb.innerHTML = '<tr><td colspan="7" class="empty">No se cayó ningún servicio en estos días.</td></tr>'; return; }
    tb.innerHTML = r.filas.map((f) => {
      const c = f.cliente;
      const tel = c && c.telefono ? String(c.telefono).replace(/[^0-9]/g, '') : '';
      const wa = tel.length === 10 ? '57' + tel : tel;
      return '<tr><td><strong>' + esc(f.servicio) + '</strong> · ' + esc(f.ref) + '<br><span class="muted">' + esc(f.detalle) + '</span></td>' +
        '<td>' + when(f.pedido) + '</td><td>' + esc(f.motivoLegible) + '</td><td>' + esc(minutosLegibles(f.minutos)) + '</td>' +
        '<td>' + esc(f.conductor) + '</td>' +
        '<td>' + (c ? esc(c.nombre || 'Sin nombre') + '<br>' + (c.telefono ? esc(c.telefono) : '<span class="muted">No dejó teléfono</span>') +
          (c.ciudad ? '<br><span class="muted">' + esc(c.ciudad) + '</span>' : '') : '<span class="muted">Sin cuenta</span>') + '</td><td>' +
        (tel ? '<a class="btn-sm btn-gris" style="text-decoration:none" href="tel:+' + wa + '">Llamar</a> ' +
          '<a class="btn-sm btn-gris" style="text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/' + wa + '">WhatsApp</a> ' : '') +
        (c ? '<button class="btn-sm" style="background:#0f766e;color:#fff" data-tipo="cliente" data-id="' + esc(c.id) + '" onclick="verFichaDesde(this)">Ver ficha</button>' : '') +
        '</td></tr>';
    }).join('');
  }).catch((e) => {
    tb.innerHTML = '<tr><td colspan="7" class="empty" style="color:#b91c1c">No se pudo cargar: ' + esc(e.message) + '</td></tr>';
  });
}
function verFichaDesde(btn) { show('registrados'); verFicha(btn); }
function loadRegistrados() {
  const tipo = document.getElementById('reg-tipo').value === 'conductor' ? 'conductor' : 'cliente';
  const q = (document.getElementById('reg-q').value || '').trim();
  const tb = document.getElementById('reg-body');
  loadUso(tipo);
  api('/admin/registrados?tipo=' + tipo + '&pagina=' + REG_PAGINA + (q ? '&q=' + encodeURIComponent(q) : '') + qPlaza('&')).then((r) => {
    document.getElementById('reg-cifras').innerHTML =
      '<div class="metric"><div class="v">' + r.clientes + '</div><div class="l">Clientes registrados · ' + r.clientesNuevos + ' en 7 días</div></div>' +
      '<div class="metric"><div class="v">' + r.conductores + '</div><div class="l">Conductores registrados · ' + r.conductoresNuevos + ' en 7 días</div></div>';
    const esC = tipo === 'conductor';
    document.getElementById('reg-head').innerHTML = '<tr><th>Nombre</th><th>Teléfono</th><th>Correo</th>' +
      (esC ? '<th>Vehículo</th><th>Cuenta</th>' : '<th>Ciudad</th><th>Entra con</th>') + '<th>Servicios</th><th>Registrado</th><th>Acciones</th></tr>';
    tb.innerHTML = r.filas.length ? r.filas.map((f) => '<tr><td><strong>' + esc(f.name || 'Sin nombre') + '</strong></td><td>' +
      esc(f.phone || '—') + '</td><td>' + esc(f.email || '—') + '</td><td>' + esc((esC ? f.vehiculo : f.ciudad) || '—') + '</td><td>' +
      esc(f.estado) + '</td><td>' + f.servicios + '</td><td>' + when(f.createdAt) + '</td><td>' +
      '<button class="btn-sm" style="background:#0f766e;color:#fff" data-tipo="' + f.tipo + '" data-id="' + esc(f.id) +
      '" onclick="verFicha(this)">Ver ficha</button></td></tr>').join('')
      : '<tr><td colspan="8" class="empty">' + (q ? 'Nadie coincide con esa búsqueda.' : 'Todavía no hay nadie registrado.') + '</td></tr>';
    const ultima = Math.max(1, Math.ceil(r.total / r.porPagina));
    document.getElementById('reg-paginas').innerHTML = ultima > 1
      ? '<button class="btn-sm btn-gris" ' + (r.pagina <= 1 ? 'disabled ' : '') + 'onclick="paginaRegistrados(' + (r.pagina - 1) + ')">Anteriores</button>' +
        '<span class="muted">Página ' + r.pagina + ' de ' + ultima + ' · ' + r.total + ' personas</span>' +
        '<button class="btn-sm btn-gris" ' + (r.pagina >= ultima ? 'disabled ' : '') + 'onclick="paginaRegistrados(' + (r.pagina + 1) + ')">Siguientes</button>'
      : '';
  }).catch((e) => {
    tb.innerHTML = '<tr><td colspan="8" class="empty" style="color:#b91c1c">No se pudo cargar: ' + esc(e.message) + '</td></tr>';
  });
}
function cerrarFicha() { document.getElementById('reg-ficha').style.display = 'none'; }
function verFicha(btn) {
  const caja = document.getElementById('reg-ficha');
  caja.style.display = 'block';
  caja.innerHTML = '<div class="empty">Cargando…</div>';
  if (caja.scrollIntoView) caja.scrollIntoView({ behavior: 'smooth', block: 'center' });
  api('/admin/registrados/' + btn.dataset.tipo + '/' + encodeURIComponent(btn.dataset.id)).then((f) => {
    const h = (t) => '<h3 style="margin:18px 0 6px;font-size:.95rem">' + t + '</h3>';
    let html = '<div class="panel-cab"><div style="display:flex;gap:12px;align-items:center">' +
      (f.fotoUrl ? '<img src="' + esc(f.fotoUrl) + '" alt="" style="width:52px;height:52px;border-radius:50%;object-fit:cover" onerror="this.remove()">' : '') +
      '<div><strong style="font-size:1.05rem">' + esc(f.name || 'Sin nombre') + '</strong><br><span class="muted">' +
      (f.tipo === 'conductor' ? 'Conductor' : 'Cliente') + (f.esPrueba ? ' · cuenta de prueba, no se cuenta en las métricas' : '') + '</span></div></div><div style="display:flex;gap:8px;flex-wrap:wrap">' +
      (f.tipo === 'cliente' ? botonPrueba(f.id, !f.esPrueba) : '') +
      '<button class="btn-sm btn-gris" onclick="cerrarFicha()">Cerrar</button></div></div>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px 18px">' +
      f.datos.map((d) => '<div><div class="muted" style="font-size:.72rem">' + esc(d.etiqueta) +
        '</div><div style="overflow-wrap:anywhere">' + esc(d.valor) + '</div></div>').join('') + '</div>';
    if (f.vehiculos.length) {
      html += h('Vehículos') + f.vehiculos.map((v) => '<div>' + esc(v.nombre) + ' · <strong>' + esc(v.placa) + '</strong> · ' +
        esc(v.tipo) + (v.activo ? '' : ' <span class="muted">(desactivado)</span>') + '</div>').join('');
    }
    if (f.documentos.length) {
      html += h('Documentos') + f.documentos.map((d) => '<div><a href="' + esc(d.url) + '" target="_blank" rel="noopener" style="color:#059669">' +
        esc(d.nombre) + '</a> · ' + esc(d.estado) + (d.vence ? ' · vence ' + esc(d.vence) : '') + '</div>').join('');
    }
    html += h('Servicios') + (f.conteos.length
      ? '<p class="muted" style="margin:0 0 8px">' + f.conteos.map((c) => esc(c.servicio) + ': ' + c.total).join(' · ') + '</p>'
      : '');
    html += f.servicios.length
      ? '<table data-sin-filtros><thead><tr><th>Servicio</th><th>Fecha</th><th>Estado</th><th>Detalle</th><th>Valor</th><th>' +
        (f.tipo === 'conductor' ? 'Cliente' : 'Conductor') + '</th></tr></thead><tbody>' +
        f.servicios.map((s) => '<tr><td><strong>' + esc(s.servicio) + '</strong><br><span class="muted">' + esc(s.ref) + '</span></td><td>' +
          when(s.fecha) + '</td><td>' + esc(s.estado) + '</td><td>' + esc(s.detalle) + '</td><td>' + oGuion(s.valor, money) +
          '</td><td>' + esc(s.con || '—') + '</td></tr>').join('') + '</tbody></table>'
      : '<p class="muted">Todavía no tiene servicios.</p>';
    caja.innerHTML = html;
  }).catch((e) => { caja.innerHTML = '<div class="empty" style="color:#b91c1c">' + esc(e.message) + '</div>'; });
}
let VEHICULOS_DE = { id: '', nombre: '' };
function verVehiculos(id, nombre) {
  VEHICULOS_DE = { id: id, nombre: nombre };
  const panel = document.getElementById('vehiculos-panel');
  document.getElementById('vehiculos-titulo').textContent = 'Vehículos de ' + nombre;
  panel.style.display = 'block';
  const tb = document.getElementById('vehiculos-body');
  tb.innerHTML = '<tr><td colspan="6" class="empty">Cargando…</td></tr>';
  if (panel.scrollIntoView) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  api('/admin/drivers/' + id + '/vehicles').then((rows) => {
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="6" class="empty">No tiene vehículos registrados.</td></tr>'; return; }
    tb.innerHTML = rows.map((v) => '<tr><td><strong>' + esc(v.brand + ' ' + v.model) + '</strong> ' +
      '<span class="muted">' + esc(v.color + ' · ' + v.year) + '</span></td><td>' + esc(v.plate) + '</td><td>' +
      esc(v.type) + '</td><td>' + v.viajes + '</td><td>' +
      (v.isActive ? '<span class="badge badge-ok">Activo</span>' : '<span class="badge badge-OFFLINE">Desactivado</span>') +
      '</td><td>' + (v.isActive || v.viajes === 0
        ? '<button class="btn-sm btn-borrar" data-nombre="' + esc(v.plate) + '" onclick="eliminarVehiculo(\\'' + v.id + '\\', this.dataset.nombre)">' +
          (v.viajes > 0 ? 'Desactivar' : 'Eliminar') + '</button>'
        : '—') + '</td></tr>').join('');
  }).catch((e) => { tb.innerHTML = ''; showMsg(e.message, true); });
}
function eliminarVehiculo(id, placa) {
  if (!confirm('¿Quitar el vehículo ' + placa + '? Si tiene viajes se desactiva en vez de borrarse.')) return;
  api('/admin/vehicles/' + id + '/delete', { method: 'POST' })
    .then((r) => {
      showMsg(r.modo === 'borrado' ? 'Vehículo eliminado.' : 'Vehículo desactivado. ' + r.motivo, false);
      verVehiculos(VEHICULOS_DE.id, VEHICULOS_DE.nombre);
      loadDrivers();
    })
    .catch((e) => showMsg(e.message, true));
}

function releaseDriver(id) {
  if (!confirm('¿Liberar al conductor? Se cancelarán TODOS sus servicios activos (viajes, mandados, pedidos e intermunicipales), sus fletes vuelven al tablero, y quedará ONLINE.')) return;
  api('/admin/drivers/' + id + '/release', { method: 'POST' })
    .then((r) => {
      // Se detalla POR TIPO: decir solo "1 viaje" cuando además se cancelaron
      // dos pedidos y un mandado es justo el error que tenía este botón.
      var c = r.cancelados || {};
      var partes = [];
      if (c.viajes) partes.push(c.viajes + ' viaje(s)');
      if (c.mandados) partes.push(c.mandados + ' mandado(s)');
      if (c.pedidos) partes.push(c.pedidos + ' pedido(s)');
      if (c.intercity) partes.push(c.intercity + ' intermunicipal(es)');
      if (c.fletes) partes.push(c.fletes + ' flete(s) devuelto(s) al tablero');
      showMsg('Conductor liberado' + (partes.length ? ': ' + partes.join(', ') + '.' : ' (no tenía servicios activos).'), false);
      loadDrivers();
    })
    .catch((e) => showMsg(e.message, true));
}

// Radiografía del despacho: evalúa los 4 filtros del matching por conductor.
function runDiag(ev) {
  ev.preventDefault();
  const lat = document.getElementById('diag-lat').value.trim();
  const lng = document.getElementById('diag-lng').value.trim();
  const pedido = document.getElementById('diag-pedido').value.trim();
  const mandado = (document.getElementById('diag-mandado') || {}).value ? document.getElementById('diag-mandado').value.trim() : '';
  const tipo = document.getElementById('diag-tipo').value;
  const url = mandado
    ? '/admin/matching/diagnose?mandado=' + encodeURIComponent(mandado)
    : pedido
    ? '/admin/matching/diagnose?pedido=' + encodeURIComponent(pedido)
    : '/admin/matching/diagnose?lat=' + encodeURIComponent(lat) + '&lng=' + encodeURIComponent(lng) + '&tipo=' + encodeURIComponent(tipo);
  api(url).then((d) => {
    const tb = document.getElementById('diag-body');
    document.getElementById('diag-wrap').style.display = 'block';
    const ctx = document.getElementById('diag-contexto');
    if (d.pedido) {
      const p = d.pedido;
      const avisos = [];
      if (p.hasDriver) avisos.push('ya tiene repartidor asignado');
      if (!p.seReparte) avisos.push('es en mesa o para llevar: no se reparte');
      if (!p.despachable) avisos.push('su estado (' + p.status + ') no se despacha');
      if (p.negocioSinUbicacion) avisos.push('EL LOCAL NO TIENE UBICACIÓN EN EL MAPA: se busca alrededor del centro de Pamplona');
      ctx.innerHTML = '<strong>Pedido ' + esc(p.ref) + '</strong> de ' + esc(p.negocio) + ' · ' + esc(p.status) +
        ' · buscando alrededor de ' + Number(d.lat).toFixed(4) + ', ' + Number(d.lng).toFixed(4) +
        (avisos.length ? '<br><span style="color:#c62828">' + esc(avisos.join(' · ')) + '</span>' : '');
    } else if (d.mandado) {
      const m = d.mandado;
      const avisos = [];
      if (m.hasDriver) avisos.push('ya tiene repartidor asignado');
      if (m.status !== 'SEARCHING') avisos.push('su estado (' + m.status + ') ya no busca repartidor');
      if (m.sinPunto) avisos.push('NO TIENE PUNTO DE RECOGIDA: se busca alrededor del centro de Pamplona');
      if (!m.plaza) avisos.push('EL PUNTO CAE LEJOS DE TODA CIUDAD DONDE OPERAMOS: revisa la ubicación del local');
      ctx.innerHTML = '<strong>Mandado ' + esc(m.ref) + '</strong> · ' + esc(m.status) +
        ' · recoge en ' + esc(m.pickupAddress) +
        ' · buscando alrededor de ' + Number(d.lat).toFixed(4) + ', ' + Number(d.lng).toFixed(4) +
        (m.plazaNombre ? ' (' + esc(m.plazaNombre) + ')' : '') +
        (avisos.length ? '<br><span style="color:#c62828">' + esc(avisos.join(' · ')) + '</span>' : '');
    } else {
      ctx.textContent = '';
    }
    if (!d.drivers.length) { tb.innerHTML = '<tr><td colspan="8" class="empty">No hay conductores registrados.</td></tr>'; return; }
    const ok = '<span class="badge badge-ok">Sí</span>';
    const no = '<span class="badge badge-REJECTED">No</span>';
    tb.innerHTML = d.drivers.map((r) => '<tr><td><strong>' + esc(r.name) + '</strong><br><span style="color:#94a3b8;font-size:.72rem">' + esc(r.phone) + '</span></td>' +
      '<td><span class="badge badge-' + r.status + '">' + r.status + '</span></td>' +
      '<td>' + (r.isVerified ? ok : no) + '</td>' +
      '<td>' + (r.geoAgeSeconds === null ? 'nunca' : r.geoAgeSeconds + ' s') + '</td>' +
      '<td>' + (r.distanceMeters === null ? '—' : (r.distanceMeters / 1000).toFixed(2) + ' km') + '</td>' +
      '<td>' + (r.inRadius ? ok : no) + '</td>' +
      '<td>' + (r.fresh ? ok : no) + '</td>' +
      '<td>' + (r.dispatchable ? '<strong style="color:#059669">SÍ</strong>' : '<strong style="color:#c62828">NO</strong>' + (r.motivo ? '<br><span style="font-size:.72rem;color:#64748b">' + esc(r.motivo) + '</span>' : '')) + '</td></tr>').join('');
  }).catch((e) => showMsg(e.message, true));
}

// Clave personal: la que cierra la llave maestra del piloto.
function resetClave(ev) {
  ev.preventDefault();
  const phone = document.getElementById('clave-phone').value.trim();
  if (!phone) { showMsg('Escribe el teléfono.', true); return; }
  if (!confirm('¿Borrar la clave personal de ' + phone + '? Al entrar le pedirán crear una nueva.')) return;
  api('/admin/clave-personal/reset', { method: 'POST', body: JSON.stringify({ phone: phone }) })
    .then((d) => {
      const total = d.conductores + d.empresas + d.negocios;
      showMsg(total === 0
        ? 'Ninguna cuenta con ese teléfono tenía clave.'
        : 'Clave borrada: ' + d.conductores + ' conductor(es), ' + d.empresas + ' acceso(s) de empresa, ' + d.negocios + ' negocio(s).', total === 0);
    })
    .catch((e) => showMsg(e.message, true));
}

function setDriverVerified(id, action) {
  api('/admin/drivers/' + id + '/' + action, { method: 'POST' })
    .then(() => { showMsg(action === 'verify' ? 'Conductor verificado.' : 'Verificación retirada.', false); loadDrivers(); })
    .catch((e) => showMsg(e.message, true));
}

var BIZ_CATEGORY = { RESTAURANT: 'Restaurante', SUPERMARKET: 'Supermercado', PHARMACY: 'Farmacia', STORE: 'Tienda', LIQUOR: 'Licores', BUTCHER: 'Carnes y charcutería', OTHER: 'Otro' };
var PORTAL_URL = '${PORTAL_BASE_URL}';

function searchBusinesses(ev) { ev.preventDefault(); loadBusinesses(); }

// La lista de comercios mal ubicados y el selector de ciudad de la ficha
// viajan con la pestaña: son de la misma pantalla.
const MOTIVO_UBICACION = {
  'sin-punto': 'Sin punto en el mapa',
  'sin-plaza': 'Sin ciudad: el punto cae lejos de toda ciudad donde operamos',
  'lejos-de-su-ciudad': 'El punto está lejos de su ciudad',
};
function loadUbicacionDudosa() {
  api('/admin/businesses/ubicacion-dudosa').then((rows) => {
    const tb = document.getElementById('ubicacion-body');
    if (!tb) return;
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="4" class="empty">Todos los comercios están bien ubicados.</td></tr>'; return; }
    tb.innerHTML = rows.map((b) => '<tr><td><strong>' + esc(b.name) + '</strong><div style="font-size:.72rem;color:#777">' + esc(b.address) + '</div></td>' +
      '<td>' + esc(b.citySlug || '—') + '</td>' +
      '<td>' + esc(MOTIVO_UBICACION[b.motivo] || b.motivo) + '</td>' +
      '<td><a class="btn-sm" style="background:#e0f2f1;color:#00695c;text-decoration:none" href="' + PORTAL_URL + '/negocio/' + esc(b.token) + '/ajustes" target="_blank" rel="noopener">Fijar en el mapa</a></td></tr>').join('');
  }).catch((e) => showMsg(e.message, true));
}
function loadCartaReportes() {
  const tb = document.getElementById('carta-reportes-body');
  if (!tb) return;
  api('/admin/carta-reportes').then((rows) => {
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="4" class="empty">Ningún dueño ha reportado una carta mal leída.</td></tr>'; return; }
    tb.innerHTML = rows.map((r) => '<tr><td><strong>' + esc(r.negocio) + '</strong><div style="font-size:.72rem;color:#777">' + esc(String(r.filas)) + ' filas leídas' + (r.tieneOcr ? '' : ' · sin respuesta del lector') + '</div></td>' +
      '<td>' + esc(new Date(r.createdAt).toLocaleString('es-CO')) + '</td>' +
      '<td>' + esc(r.comentario || '—') + '</td>' +
      '<td>' + (r.photoUrl ? '<a class="btn-sm" style="background:#e0f2f1;color:#00695c;text-decoration:none" href="' + esc(r.photoUrl) + '" target="_blank" rel="noopener">Ver foto</a> ' : '') +
      '<button class="btn-sm" data-id="' + esc(r.id) + '" onclick="descargarPruebaCarta(this.dataset.id)">Descargar prueba</button></td></tr>').join('');
  }).catch((e) => showMsg(e.message, true));
}
function descargarPruebaCarta(id) {
  api('/admin/carta-reportes/' + encodeURIComponent(id) + '/prueba.json').then((data) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'carta-' + id + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }).catch((e) => showMsg(e.message, true));
}
function cargarCiudadesFicha() {
  const sel = document.getElementById('ficha-ciudad');
  if (!sel || sel.dataset.listo) return;
  api('/admin/municipalities').then((rows) => {
    sel.innerHTML = '<option value="">Elige la ciudad</option>' + rows.map((m) =>
      '<option value="' + esc(m.slug) + '">' + esc(m.name) + '</option>').join('');
    // Quien lleva una sola ciudad solo abre fichas en ella.
    if (ADMIN_CITY) { sel.value = ADMIN_CITY; sel.disabled = true; }
    sel.dataset.listo = '1';
  }).catch(() => { sel.innerHTML = '<option value="">No se pudieron cargar</option>'; });
}

function loadBusinesses() {
  cargarCiudadesFicha();
  if (!ALIADO) {
    loadUbicacionDudosa();
    loadCartaReportes();
    loadAlcohol();
  }
  var q = (document.getElementById('biz-q') || {}).value || '';
  api('/admin/businesses' + (q ? '?q=' + encodeURIComponent(q) + qPlaza('&') : qPlaza('?'))).then((rows) => {
    const tb = document.getElementById('businesses-body');
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="9" class="empty">' + (q ? 'Ningún negocio coincide.' : 'Aún no hay negocios registrados.') + '</td></tr>'; return; }
    tb.innerHTML = rows.map((b) => '<tr><td><strong>' + esc(b.name) + '</strong>' +
      (b.claimed === false ? ' <span class="badge badge-PENDING">Sin reclamar</span>' : '') +
      (b.unpaidSince ? ' <span class="badge badge-REJECTED">Pago pendiente desde ' + when(b.unpaidSince) + '</span>' : '') +
      '<div style="font-size:.72rem;color:#777">' + esc(b.address) + '</div></td><td>' +
      '<select aria-label="Tipo de local" style="width:auto;padding:4px 8px" onchange="setBusinessCategory(\\'' + b.id + '\\', this)" data-antes="' + esc(b.category) + '">' +
        Object.keys(BIZ_CATEGORY).map((k) => '<option value="' + k + '"' + (k === b.category ? ' selected' : '') + '>' + esc(BIZ_CATEGORY[k]) + '</option>').join('') +
      '</select></td><td>' + esc(b.ownerName || '—') + '</td><td>' + esc(b.phone || '—') +
      '</td><td>' + b.products + ' / ' + b.orders +
      '</td><td>' + (b.acceptingOrders ? '<span class="badge badge-ok">Abierta</span>' : '<span class="badge badge-PENDING">Pausada</span>') +
      '</td><td>' + (b.isOpen ? '<span class="badge badge-ok">Activo</span>' : '<span class="badge badge-REJECTED">Inactivo</span>') +
      '</td><td>' + when(b.createdAt) + '</td><td>' +
      '<a class="btn-sm" style="background:#e0f2f1;color:#00695c;text-decoration:none" href="' + PORTAL_URL + esc(b.portalPath) + '" target="_blank" rel="noopener">Abrir portal</a> ' +
      (b.claimed === false
        ? '<button class="btn-sm btn-approve" onclick="entregarFicha(\\'' + b.id + '\\', \\'' + esc(b.name) + '\\')">Entregar al dueño</button> '
        : '') +
      (b.unpaidSince
        ? '<button class="btn-sm btn-approve" onclick="setBusiness(\\'' + b.id + '\\', \\'paid\\')">Marcar al día</button> '
        : '<button class="btn-sm" style="background:#fff3e0;color:#b45309" onclick="setBusiness(\\'' + b.id + '\\', \\'unpaid\\')">Marcar sin pago</button> ') +
      (b.isOpen
        ? '<button class="btn-sm btn-reject" onclick="setBusiness(\\'' + b.id + '\\', \\'deactivate\\')">Desactivar</button>'
        : '<button class="btn-sm btn-approve" onclick="setBusiness(\\'' + b.id + '\\', \\'activate\\')">Activar</button>') +
      (b.orders === 0
        ? ' <button class="btn-sm btn-borrar" data-nombre="' + esc(b.name) + '" onclick="eliminarNegocio(\\'' + b.id + '\\', this.dataset.nombre)">Eliminar</button>'
        : '') +
      '</td></tr>').join('');
  }).catch((e) => showMsg(e.message, true));
}

// Cambiar el rubro cambia el portal del local y el filtro donde sale en la app.
function setBusinessCategory(id, sel) {
  const nombre = BIZ_CATEGORY[sel.value] || sel.value;
  if (!confirm('¿Cambiar este local a «' + nombre + '»? Cambia cómo se ve su portal y en qué sección sale en la app.')) { sel.value = sel.dataset.antes; return; }
  api('/admin/businesses/' + id + '/category', { method: 'POST', body: JSON.stringify({ category: sel.value.toLowerCase() }) })
    .then(() => { showMsg('Listo: ahora es «' + nombre + '».', false); loadBusinesses(); })
    .catch((e) => { sel.value = sel.dataset.antes; showMsg(e.message, true); });
}

// Venta de licor por ciudad: ley seca (se levanta sola) y horario de domicilios.
function loadAlcohol() {
  if (!document.getElementById('licor-body')) return;
  Promise.all([api('/admin/municipalities'), api('/admin/alcohol')]).then(([ciudades, reglas]) => {
    const sel = document.getElementById('licor-ciudad');
    const previo = sel.value;
    sel.innerHTML = ciudades.map((m) => '<option value="' + esc(m.slug) + '">' + esc(m.name) + '</option>').join('');
    sel.value = previo || 'pamplona';
    const tb = document.getElementById('licor-body');
    tb.innerHTML = reglas.length
      ? reglas.map((r) => '<tr><td><strong>' + esc(r.name) + '</strong></td><td>' +
          (r.desde ? esc(r.desde) + ' a ' + esc(r.hasta) : 'Sin horario') + '</td><td>' +
          (r.ahora ? '<span class="badge badge-REJECTED">' + esc(r.ahora) + '</span>' : '<span class="badge badge-ok">Se vende normal</span>') + '</td><td>' +
          '<button class="btn-sm btn-reject" data-slug="' + esc(r.slug) + '" onclick="guardarAlcohol(this.dataset.slug)">Quitar</button></td></tr>').join('')
      : '<tr><td colspan="4" class="empty">Ninguna ciudad tiene restricción: el licor se vende según el horario de cada local.</td></tr>';
  }).catch((e) => showMsg(e.message, true));
}

function guardarAlcohol(quitarDe) {
  const v = (id) => (document.getElementById(id) || {}).value || '';
  const slug = quitarDe || v('licor-ciudad');
  if (!slug) { showMsg('Elige una ciudad.', true); return; }
  const regla = quitarDe ? {} : { pausadoHasta: v('licor-hasta'), motivo: v('licor-motivo'), desde: v('licor-h1'), hasta: v('licor-h2') };
  if (!quitarDe && !regla.pausadoHasta && !regla.desde) { showMsg('Escribe hasta cuándo va la ley seca, o el horario.', true); return; }
  api('/admin/municipalities/' + slug + '/alcohol', { method: 'POST', body: JSON.stringify(regla) })
    .then(() => {
      ['licor-hasta', 'licor-motivo', 'licor-h1', 'licor-h2'].forEach((id) => { const c = document.getElementById(id); if (c) c.value = ''; });
      showMsg(quitarDe ? 'Sin restricción: el licor vuelve a la venta.' : 'Guardado. Ya rige en la app.', false);
      loadAlcohol();
    })
    .catch((e) => showMsg(e.message, true));
}

// Abre la ficha de un comercio con el que todavía no se ha hablado. Lo que
// hace falta de verdad es el ENLACE que devuelve: con él se le carga la carta
// desde una foto, y es el mismo que se le entrega el día que diga que sí.
function abrirFicha(ev) {
  ev.preventDefault();
  const body = {
    name: (document.getElementById('ficha-nombre') || {}).value || '',
    address: (document.getElementById('ficha-direccion') || {}).value || '',
    category: (document.getElementById('ficha-categoria') || {}).value || '',
    phone: (document.getElementById('ficha-telefono') || {}).value || '',
    city: (document.getElementById('ficha-ciudad') || {}).value || '',
  };
  if (!body.city) { showMsg('Elige la ciudad del comercio: sin ella la dirección se ubica en cualquier ciudad del país.', true); return; }
  api('/admin/businesses/listado', { method: 'POST', body: JSON.stringify(body) })
    .then((f) => {
      showMsg(f.ubicada
        ? 'Ficha abierta. Carga su carta desde el portal.'
        : 'Ficha abierta, pero no pudimos ubicarla en el mapa de su ciudad: fija el punto desde Ajustes del portal.', !f.ubicada);
      const caja = document.getElementById('ficha-resultado');
      if (caja) {
        caja.innerHTML = 'Portal del comercio: <a href="' + PORTAL_URL + esc(f.portalPath) +
          '/catalogo" target="_blank" rel="noopener">' + esc(f.portalPath) + '/catalogo</a>';
      }
      const form = document.getElementById('ficha-form');
      if (form && form.reset) form.reset();
      loadBusinesses();
    })
    .catch((e) => showMsg(e.message, true));
}

function entregarFicha(id, nombre) {
  // Se pregunta porque es irreversible desde el panel: a partir de aquí sus
  // pedidos dejan de salir como mandados de compra y van a su portal. Si el
  // dueño todavía no lo está atendiendo, los pedidos se quedarían parados.
  if (!confirm('¿' + nombre + ' ya está atendiendo su portal? Sus pedidos dejarán de salir como mandados de compra.')) return;
  api('/admin/businesses/' + id + '/entregar', { method: 'POST' })
    .then(() => { showMsg('Ficha entregada al dueño.', false); loadBusinesses(); })
    .catch((e) => showMsg(e.message, true));
}

// «Sin pago» y «desactivar» se parecen y hacen cosas opuestas para la venta:
// sin pago el local SIGUE vendiendo (sus pedidos salen como mandados de ZIPA);
// desactivado desaparece de la app. Por eso desactivar pregunta.
const BIZ_MSG = {
  activate: 'Negocio activado.',
  deactivate: 'Negocio desactivado.',
  unpaid: 'Marcado sin pago: sigue en la app y sus pedidos salen como mandados de ZIPA.',
  paid: 'Marcado al día: sus pedidos vuelven a llegar a su portal.',
};
function setBusiness(id, action) {
  if (action === 'deactivate' && !confirm('Desactivar lo SACA de la app. Si el problema es que no ha pagado, usa «Marcar sin pago»: sigue vendiendo y los pedidos salen como mandados. ¿Desactivar de todos modos?')) return;
  api('/admin/businesses/' + id + '/' + action, { method: 'POST' })
    .then(() => { showMsg(BIZ_MSG[action] || 'Listo.', false); loadBusinesses(); })
    .catch((e) => showMsg(e.message, true));
}

// La pestaña trae dos cosas independientes: las empresas y la comisión de cada
// plaza. El filtro de estado recarga solo la primera.
function loadOperatorsTab() {
  loadOperators();
  loadCityCommissions();
}

function loadOperators() {
  const status = document.getElementById('operator-filter').value;
  api('/admin/operators' + (status ? '?status=' + status : '')).then((rows) => {
    const tb = document.getElementById('operators-body');
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="9" class="empty">Sin empresas registradas.</td></tr>'; return; }
    tb.innerHTML = rows.map((o) => '<tr><td><strong>' + esc(o.legalName) + '</strong><div style="font-size:.72rem;color:#777">NIT ' + esc(o.nit) + '</div></td><td>' + esc(o.type) +
      '</td><td>' + esc(o.city || '—') + '</td><td>' + o.vehicles + ' / ' + o.drivers + '</td><td>' +
      (typeof o.commissionRate === 'number'
        ? '<strong>' + pctComision(o.commissionRate) + '</strong>'
        : '<span style="color:#94a3b8">heredada</span>') +
      '</td><td>' +
      (o.habilitacionOk
        ? '<span class="badge badge-ok">Aprobada</span>'
        : '<span class="badge badge-REJECTED">Sin habilitación</span>') +
      (o.pendingDocs ? ' <span class="badge badge-PENDING">' + o.pendingDocs + ' por revisar</span>' : '') +
      '</td><td><span class="badge badge-' + (o.status === 'ACTIVE' ? 'ok' : o.status === 'SUSPENDED' ? 'REJECTED' : 'PENDING') + '">' + o.status + '</span></td><td>' + when(o.createdAt) + '</td><td>' +
      '<button class="btn-sm" style="background:#e0f2f1;color:#00695c" onclick="loadOperatorDocs(\\'' + o.id + '\\', \\'' + encodeURIComponent(o.legalName).replace(/'/g, '%27') + '\\')">Docs</button> ' +
      '<button class="btn-sm" style="background:#fff7ed;color:#b45309" onclick="askOperatorCommission(\\'' + o.id + '\\', \\'' + encodeURIComponent(o.legalName).replace(/'/g, '%27') + '\\', ' + (typeof o.commissionRate === 'number' ? o.commissionRate : 'null') + ')">Comisión</button> ' +
      (o.status !== 'ACTIVE' ? '<button class="btn-sm btn-approve" onclick="setOperator(\\'' + o.id + '\\', \\'verify\\', ' + (o.habilitacionOk ? 'true' : 'false') + ')">Verificar</button>' : '') +
      (o.status !== 'SUSPENDED' ? '<button class="btn-sm btn-reject" onclick="setOperator(\\'' + o.id + '\\', \\'suspend\\')">Suspender</button>' : '') +
      (o.type !== 'TAXI' ? '<button class="btn-sm" style="background:#e8eaf6;color:#3949ab" onclick="loadRoutes(\\'' + o.id + '\\', \\'' + encodeURIComponent(o.legalName).replace(/'/g, '%27') + '\\')">Rutas</button>' : '') +
      '</td></tr>').join('');
  }).catch((e) => showMsg(e.message, true));
}

// Una fracción como porcentaje legible. 0.15 → «15 %», 0.125 → «12,5 %».
function pctComision(v) {
  const n = Math.round(v * 1000) / 10;
  return String(n).replace('.', ',') + ' %';
}

// El admin escribe «12», no «0.12»; el backend acepta las dos y sanea. Aquí no
// se valida nada a mano para no tener DOS reglas de qué es una comisión válida.
function askOperatorCommission(id, encName, actual) {
  const nombre = decodeURIComponent(encName);
  const previo = typeof actual === 'number' ? String(Math.round(actual * 1000) / 10) : '';
  const v = prompt('Comisión de ' + nombre + ' en % (vacío = hereda la de su ciudad o la global):', previo);
  if (v === null) return;
  api('/admin/operators/' + id + '/commission', { method: 'POST', body: JSON.stringify({ rate: v.trim() === '' ? null : v.trim() }) })
    .then((d) => {
      showMsg(d && typeof d.commissionRate === 'number'
        ? 'Comisión de ' + nombre + ': ' + pctComision(d.commissionRate) + '. Aplica a lo que se liquide de aquí en adelante.'
        : nombre + ' vuelve a la comisión heredada.', false);
      loadOperators();
    })
    .catch((e) => showMsg(e.message, true));
}

// ── Ciudades: abrir una plaza y ponerle sus precios ─────────────────────────
const CAMPOS_CIUDAD = ['TAXI_CARRERA_MINIMA_COP', 'TAXI_CARRERA_MAXIMA_COP', 'TAXI_TARIFAS_SECTOR_COP',
  'TAXI_KM_CARRERA_MAXIMA', 'TAXI_RECARGO_NOCTURNO_COP', 'TAXI_RECARGO_DOMINICAL_COP', 'TAXI_SECTORES',
  'DOMICILIO_TRAMOS', 'DOMICILIO_MAXIMO_COP', 'DOMICILIO_RECARGO_NOCHE_COP',
  'DOMICILIO_RECARGO_DOMINGO_COP', 'DOMICILIO_RECARGO_LLUVIA_COP', 'DOMICILIO_SECTORES'];
// Lo que llegó del servidor: las claves sin campo en el formulario se
// reenvían tal cual, o guardar las borraría.
let CIUDAD_TARIFAS = {};

function loadCiudades() {
  api('/admin/municipalities').then((rows) => {
    const abiertas = rows.filter((m) => m.open);
    document.getElementById('ciudades-abiertas').innerHTML = abiertas
      .map((m) => '<span class="badge badge-ok">' + esc(m.name) + '</span>').join(' ');
    const sel = document.getElementById('ciudad-slug');
    const previo = sel.value;
    sel.innerHTML = '<option value="">Elige la ciudad</option>' + rows.map((m) =>
      '<option value="' + esc(m.slug) + '">' + esc(m.name) + ' · ' + esc(m.department) + (m.open ? ' (abierta)' : '') + '</option>').join('');
    sel.value = previo;
    if (previo) verCiudad();
  }).catch((e) => showMsg(e.message, true));
}

function verCiudad() {
  const slug = document.getElementById('ciudad-slug').value;
  const caja = document.getElementById('ciudad-form');
  if (!slug) { caja.style.display = 'none'; return; }
  api('/admin/municipalities/' + slug + '/config').then((c) => {
    CIUDAD_TARIFAS = c.tariffs || {};
    for (const k of CAMPOS_CIUDAD) document.getElementById('c-' + k).value = CIUDAD_TARIFAS[k] || '';
    document.getElementById('ciudad-estado').textContent = c.open
      ? 'Abierta: muestra sus propios locales y cobra estos precios.'
      : 'Cerrada: todavía funciona como si fuera la ciudad principal.';
    document.getElementById('ciudad-abrir').textContent = c.open ? 'Cerrar ciudad' : 'Abrir ciudad';
    document.getElementById('ciudad-abrir').dataset.abrir = c.open ? '' : '1';
    caja.style.display = 'block';
  }).catch((e) => showMsg(e.message, true));
}

function guardarCiudad(conEstado) {
  const slug = document.getElementById('ciudad-slug').value;
  if (!slug) { showMsg('Elige una ciudad.', true); return; }
  const tariffs = Object.assign({}, CIUDAD_TARIFAS);
  for (const k of CAMPOS_CIUDAD) tariffs[k] = document.getElementById('c-' + k).value.trim();
  const cuerpo = { tariffs };
  if (conEstado) {
    cuerpo.open = document.getElementById('ciudad-abrir').dataset.abrir === '1';
    const faltaTaxi = !tariffs.TAXI_CARRERA_MINIMA_COP || !tariffs.TAXI_CARRERA_MAXIMA_COP;
    if (cuerpo.open && faltaTaxi && !confirm('No has puesto la tarifa del taxi de esta ciudad. Se cobrará una tarifa general, no la del decreto. ¿Abrir así?')) return;
    if (!cuerpo.open && !confirm('Sus locales volverán a mezclarse con los de la ciudad principal. ¿Cerrar?')) return;
  }
  api('/admin/municipalities/' + slug + '/config', { method: 'POST', body: JSON.stringify(cuerpo) })
    .then((c) => { showMsg(c.open ? 'Guardado. La ciudad está abierta.' : 'Guardado. La ciudad sigue cerrada.', false); loadCiudades(); })
    .catch((e) => showMsg(e.message, true));
}

function loadCityCommissions() {
  api('/admin/municipalities').then((rows) => {
    const sel = document.getElementById('city-com-slug');
    const previo = sel.value;
    sel.innerHTML = rows.map((m) => '<option value="' + esc(m.slug) + '">' + esc(m.name) + ' · ' + esc(m.department) + '</option>').join('');
    if (previo) sel.value = previo;
    const conTasa = rows.filter((m) => typeof m.commissionRate === 'number');
    const tb = document.getElementById('city-com-body');
    if (!conTasa.length) {
      // Ninguna plaza con tasa propia no es un fallo: significa que todas cobran
      // la global, que es el estado normal hasta que se abre una ciudad nueva.
      tb.innerHTML = '<tr><td colspan="4" class="empty">Ninguna ciudad tiene comisión propia: todas cobran la global.</td></tr>';
      return;
    }
    tb.innerHTML = conTasa.map((m) => '<tr><td><strong>' + esc(m.name) + '</strong></td><td>' + esc(m.department) + '</td><td><strong>' + pctComision(m.commissionRate) + '</strong></td><td>' +
      '<button class="btn-sm btn-reject" onclick="clearCityCommission(\\'' + esc(m.slug) + '\\')">Quitar</button></td></tr>').join('');
  }).catch((e) => showMsg(e.message, true));
}

function saveCityCommission(quitar) {
  const slug = document.getElementById('city-com-slug').value;
  if (!slug) { showMsg('Elige una ciudad.', true); return; }
  const campo = document.getElementById('city-com-rate');
  const rate = quitar ? null : campo.value.trim();
  if (!quitar && rate === '') { showMsg('Escribe el porcentaje, o usa «Quitar».', true); return; }
  api('/admin/municipalities/' + slug + '/commission', { method: 'POST', body: JSON.stringify({ rate }) })
    .then((d) => {
      campo.value = '';
      showMsg(d && typeof d.commissionRate === 'number'
        ? 'Comisión de la plaza: ' + pctComision(d.commissionRate) + '.'
        : 'Esa ciudad vuelve a la comisión global.', false);
      loadCityCommissions();
    })
    .catch((e) => showMsg(e.message, true));
}

function clearCityCommission(slug) {
  document.getElementById('city-com-slug').value = slug;
  saveCityCommission(true);
}

function loadRoutes(id, encName) {
  const panel = document.getElementById('routes-panel');
  panel.style.display = 'block';
  panel.dataset.op = id;
  document.getElementById('routes-title').textContent = 'Rutas troncales · ' + decodeURIComponent(encName);
  renderRoutes(id);
}

function renderRoutes(id) {
  document.getElementById('routes-body').innerHTML = '<tr><td colspan="4" class="empty">Cargando…</td></tr>';
  api('/admin/operators/' + id + '/routes').then((rows) => {
    const tb = document.getElementById('routes-body');
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="4" class="empty">Esta empresa no ha declarado rutas.</td></tr>'; return; }
    tb.innerHTML = rows.map((r) => '<tr><td><strong>' + esc(r.originCity) + '</strong> → <strong>' + esc(r.destCity) + '</strong></td>' +
      '<td><span class="badge badge-' + (r.authorized ? 'ok' : 'PENDING') + '">' + (r.authorized ? 'Autorizada' : 'Pendiente') + '</span></td>' +
      '<td>' + when(r.createdAt) + '</td><td>' +
      (r.authorized
        ? '<button class="btn-sm btn-reject" onclick="setRoute(\\'' + r.id + '\\', \\'revoke\\')">Revocar</button>'
        : '<button class="btn-sm btn-approve" onclick="setRoute(\\'' + r.id + '\\', \\'authorize\\')">Autorizar</button>') +
      '</td></tr>').join('');
  }).catch((e) => showMsg(e.message, true));
}

function setRoute(rid, action) {
  const opId = document.getElementById('routes-panel').dataset.op;
  api('/admin/routes/' + rid + '/' + action, { method: 'POST' })
    .then(() => { showMsg(action === 'authorize' ? 'Ruta autorizada.' : 'Ruta revocada.', false); renderRoutes(opId); })
    .catch((e) => showMsg(e.message, true));
}

var OPDOC_LABEL = {
  HABILITACION: 'Habilitación (Mintransporte)', RUT: 'RUT',
  CAMARA_COMERCIO: 'Cámara de comercio', INSURANCE: 'Póliza / seguro', OTHER: 'Otro',
};

function loadOperatorDocs(id, encName) {
  const panel = document.getElementById('opdocs-panel');
  panel.style.display = 'block';
  panel.dataset.op = id;
  document.getElementById('opdocs-title').textContent = 'Documentos · ' + decodeURIComponent(encName);
  renderOperatorDocs(id);
}

function renderOperatorDocs(id) {
  document.getElementById('opdocs-body').innerHTML = '<tr><td colspan="6" class="empty">Cargando…</td></tr>';
  api('/admin/operators/' + id + '/documents').then((rows) => {
    const tb = document.getElementById('opdocs-body');
    if (!rows.length) {
      tb.innerHTML = '<tr><td colspan="6" class="empty">Esta empresa no ha subido ningún documento. Pídeselo antes de verificarla.</td></tr>';
      return;
    }
    tb.innerHTML = rows.map((d) => '<tr><td><strong>' + esc(OPDOC_LABEL[d.type] || d.type) + '</strong></td>' +
      '<td><a href="' + esc(d.fileUrl) + '" target="_blank" rel="noopener">Ver archivo</a></td>' +
      '<td>' + (d.expiresAt ? (d.expired ? '<span class="badge badge-REJECTED">Vencido ' + when(d.expiresAt) + '</span>' : when(d.expiresAt)) : '—') + '</td>' +
      '<td><span class="badge badge-' + (d.status === 'APPROVED' ? 'ok' : d.status) + '">' + d.status + '</span>' +
      (d.rejectionReason ? '<div style="font-size:.72rem;color:#c62828">' + esc(d.rejectionReason) + '</div>' : '') + '</td>' +
      '<td>' + when(d.uploadedAt) + '</td><td>' +
      (d.status !== 'APPROVED' ? '<button class="btn-sm btn-approve" onclick="reviewOpDoc(\\'' + d.id + '\\', \\'approve\\')">Aprobar</button> ' : '') +
      (d.status !== 'REJECTED' ? '<button class="btn-sm btn-reject" onclick="reviewOpDoc(\\'' + d.id + '\\', \\'reject\\')">Rechazar</button>' : '') +
      '</td></tr>').join('');
  }).catch((e) => showMsg(e.message, true));
}

function reviewOpDoc(docId, action) {
  let reason;
  if (action === 'reject') {
    // El motivo llega a la empresa en su portal: sin él, el dueño no sabe qué
    // corregir y vuelve a subir lo mismo.
    reason = prompt('¿Por qué se rechaza? La empresa verá este motivo:');
    if (reason === null) return;
  }
  const opId = document.getElementById('opdocs-panel').dataset.op;
  api('/admin/operator-documents/' + docId + '/' + action, {
    method: 'POST',
    body: JSON.stringify({ reason: reason || '' }),
  }).then(() => {
    showMsg(action === 'approve' ? 'Documento aprobado.' : 'Documento rechazado.', false);
    renderOperatorDocs(opId);
    loadOperators();
  }).catch((e) => showMsg(e.message, true));
}

function setOperator(id, action, habilitacionOk) {
  // Verificar una empresa es habilitarla para despachar intermunicipal. Si no
  // hay habilitación aprobada, se avisa antes — no se bloquea, porque el admin
  // pudo haber visto los papeles en físico, pero que sea una decisión y no un
  // descuido.
  if (action === 'verify' && habilitacionOk === false) {
    if (!confirm('Esta empresa NO tiene la habilitación del Mintransporte aprobada en el sistema.\\n\\n¿Verificarla de todos modos?')) return;
  }
  api('/admin/operators/' + id + '/' + action, { method: 'POST' })
    .then(() => { showMsg(action === 'verify' ? 'Empresa verificada.' : 'Empresa suspendida.', false); loadOperators(); })
    .catch((e) => showMsg(e.message, true));
}

var ALERT_LABEL = { geofence: '📍 Llegando', stall: '⏸ Detención', deviation: '↪ Desvío', offline: '🚨 SIN SEÑAL', sos: '🆘 BOTÓN DE PÁNICO' };
// Lo que contestó el pasajero al «¿Todo bien?». Solo se le pregunta en
// detenciones y desvíos de viajes urbanos; en lo demás no aplica.
function respuestaPasajero(a) {
  if (a.serviceKind !== 'trip' || (a.kind !== 'stall' && a.kind !== 'deviation')) return '—';
  if (a.passengerResponse === 'ok') return '<span class="badge badge-ok">Está bien</span>';
  if (a.passengerResponse === 'ayuda') return '<strong style="color:#c62828">PIDIÓ AYUDA</strong>';
  return '<span style="color:#b45309">Sin respuesta</span>';
}
function loadAlerts() {
  api('/admin/alerts').then((rows) => {
    const tb = document.getElementById('alerts-body');
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="6" class="empty">Sin alertas de ruta. 🎉</td></tr>'; return; }
    tb.innerHTML = rows.map((a) => '<tr' + (a.passengerResponse === 'ayuda' || a.kind === 'sos' ? ' style="background:#fef2f2"' : '') + '><td>' + when(a.at) + '</td><td>' + (ALERT_LABEL[a.kind] || a.kind) +
      '</td><td>' + esc(a.driverName) + '</td><td>' + esc(a.serviceKind) + ' · ' + esc(a.serviceId.slice(0, 8)) +
      '</td><td>' + esc(a.detail) + '</td><td>' + respuestaPasajero(a) + '</td></tr>').join('');
  }).catch((e) => showMsg(e.message, true));
}
function loadReports() {
  const estado = (document.getElementById('rep-status') || {}).value || 'PENDING';
  api('/admin/reports?status=' + encodeURIComponent(estado)).then((rows) => {
    const tb = document.getElementById('reports-body');
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="6" class="empty">Nada por revisar.</td></tr>'; return; }
    tb.innerHTML = rows.map((r) => '<tr><td>' + when(r.createdAt) + '</td><td>' +
      esc(r.reporterNombre || r.reporterId) + '<br><span style="font-size:.7rem;color:#64748b">' + esc(r.reporterKind) +
      '</span></td><td>' + esc(r.targetKind) + '<br><span style="font-size:.7rem;color:#64748b">' + esc(r.targetId) +
      '</span></td><td><span class="badge">' + esc(r.reasonEtiqueta) + '</span></td><td style="max-width:280px">' +
      esc(r.detail || '—') + '</td><td>' +
      (r.status === 'PENDING'
        ? '<button class="btn-sm btn-approve" onclick="resolveReport(\\'' + r.id + '\\', \\'ACTIONED\\')">Actué</button> ' +
          '<button class="btn-sm btn-reject" onclick="resolveReport(\\'' + r.id + '\\', \\'DISMISSED\\')">Desestimar</button>'
        : '<span class="badge">' + r.status + '</span>' + (r.reviewedBy ? '<br><span style="font-size:.7rem;color:#64748b">por ' + esc(r.reviewedBy) + '</span>' : '')) +
      '</td></tr>').join('');
  }).catch((e) => showMsg(e.message, true));
}
function resolveReport(id, action) {
  // "Actué" pide la nota a propósito: dentro de un mes, un reporte cerrado sin
  // decir qué se hizo no distingue "se suspendió al conductor" de "se leyó".
  var nota = action === 'ACTIONED' ? prompt('¿Qué hiciste? (queda como constancia)') : (prompt('Motivo de desestimarlo (opcional)') || '');
  if (action === 'ACTIONED' && !nota) return;
  api('/admin/reports/' + id + '/resolve', { method: 'POST', body: JSON.stringify({ action: action, nota: nota }) })
    .then(() => { showMsg('Reporte actualizado.', false); loadReports(); })
    .catch((e) => showMsg(e.message, true));
}
function loadTakedowns() {
  api('/admin/takedowns').then((rows) => {
    const tb = document.getElementById('takedowns-body');
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="6" class="empty">Sin solicitudes de retiro.</td></tr>'; return; }
    tb.innerHTML = rows.map((t) => '<tr><td>' + when(t.createdAt) + '</td><td>' + esc(t.reporterName) + '<br><span style="font-size:.7rem;color:#64748b">' + esc(t.reporterEmail) +
      '</span></td><td><a href="' + esc(t.contentUrl) + '" target="_blank">Ver contenido</a></td><td style="max-width:260px">' + esc(t.reason) +
      '</td><td><span class="badge">' + t.status + '</span></td><td>' +
      (t.status === 'OPEN'
        ? '<button class="btn-sm btn-approve" onclick="resolveTakedown(\\'' + t.id + '\\', \\'REMOVED\\')">Retirado</button> ' +
          '<button class="btn-sm btn-reject" onclick="resolveTakedown(\\'' + t.id + '\\', \\'REJECTED\\')">Rechazar</button>'
        : (t.resolvedBy ? 'por ' + esc(t.resolvedBy) : '—')) +
      '</td></tr>').join('');
  }).catch((e) => showMsg(e.message, true));
}
function resolveTakedown(id, action) {
  if (action === 'REMOVED' && !confirm('Confirma que YA retiraste/borraste el contenido reportado (el registro aquí es la constancia).')) return;
  api('/admin/takedowns/' + id + '/resolve', { method: 'POST', body: JSON.stringify({ action: action }) })
    .then(() => { showMsg('Solicitud actualizada.', false); loadTakedowns(); })
    .catch((e) => showMsg(e.message, true));
}
function loadLegal() {
  api('/admin/legal').then((d) => {
    const box = document.getElementById('legal-box');
    const aviso = d.contactoConfigurado
      ? '<span style="color:#059669">Canal de contacto publicado: ' + esc(d.contactos.privacidad) + '</span>'
      : '<span style="color:#b45309">SIN canal de contacto. La politica dice que el soporte esta dentro de la app, y eso no sirve para quien la desinstalo. Define SUPPORT_EMAIL y vuelve a publicar.</span>';
    box.className = '';
    box.innerHTML = '<p style="font-size:.85rem;margin:0 0 8px">' + aviso + '</p>' +
      '<table><thead><tr><th>Documento</th><th>Version publicada</th><th>Fecha</th><th></th></tr></thead><tbody>' +
      ['TERMS', 'PRIVACY'].map(function (k) {
        const d2 = k === 'TERMS' ? d.terms : d.privacy;
        const nombre = k === 'TERMS' ? 'Terminos' : 'Privacidad';
        return '<tr><td>' + nombre + '</td><td>' + esc(d2.version) + '</td><td>' + when(d2.publishedAt) +
          '</td><td><button onclick="publicarLegal(\\'' + k + '\\')">Publicar version nueva</button></td></tr>';
      }).join('') + '</tbody></table>';
  }).catch((e) => showMsg(e.message, true));
}

function publicarLegal(kind) {
  const v = prompt('Etiqueta de la version nueva (por ejemplo la fecha de hoy). Publicar obliga a TODOS a volver a aceptar.');
  if (!v) return;
  api('/admin/legal/' + kind + '/publish', { method: 'POST', body: JSON.stringify({ version: v }) })
    .then(() => { showMsg('Version ' + v + ' publicada.'); loadLegal(); })
    .catch((e) => showMsg(e.message, true));
}

function loadSos() {
  loadAlerts();
  loadTakedowns();
  loadLegal();
  api('/admin/sos').then((rows) => {
    const tb = document.getElementById('sos-body');
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="6" class="empty">Sin eventos SOS. 🎉</td></tr>'; return; }
    tb.innerHTML = rows.map((e) => '<tr><td>' + when(e.createdAt) + '</td><td><span class="badge badge-' + e.type + '">' + e.type +
      '</span></td><td>' + esc(e.actorName) + ' (' + e.actorRole + ')</td><td>' + esc(e.actorPhoneMasked) + '</td><td>' + esc(e.tripId || '—') +
      '</td><td><a href="' + esc(e.mapLink) + '" target="_blank">Ver mapa</a></td></tr>').join('');
  }).catch((e) => showMsg(e.message, true));
}

// ─── Campañas de temporada ───────────────────────────────────────────────
let CAMPANAS = {};
let EDITANDO_CAMPANA = '';
const ESTADO_CAMPANA = { proxima: ['Próxima', 'badge-PENDING'], vigente: ['En curso', 'badge-ok'], terminada: ['Terminada', 'badge-OFFLINE'], apagada: ['Apagada', 'badge-OFFLINE'] };

function loadCampanas() {
  const sel = document.getElementById('c-city');
  if (sel && sel.options.length <= 1) {
    api('/admin/municipalities').then((rows) => {
      sel.innerHTML = '<option value="">Todas</option>' + rows.map((m) => '<option value="' + esc(m.slug) + '">' + esc(m.name) + '</option>').join('');
      if (!EDITANDO_CAMPANA) sel.value = rows.some((m) => m.slug === 'pamplona') ? 'pamplona' : '';
    }).catch(() => {});
  }
  api('/admin/campanas').then((rows) => {
    CAMPANAS = {};
    for (const c of rows) CAMPANAS[c.id] = c;
    const tb = document.getElementById('campanas-body');
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="6" class="empty">Sin campañas aún.</td></tr>'; return; }
    tb.innerHTML = rows.map((c) => {
      const e = ESTADO_CAMPANA[c.estado] || [c.estado, ''];
      return '<tr><td><strong>' + esc(c.title) + '</strong>' + (c.subtitle ? '<br><span class="muted">' + esc(c.subtitle) + '</span>' : '') +
        '</td><td>' + esc(c.citySlug || 'Todas') + '</td><td>' + esc(c.desde) + ' → ' + esc(c.hasta) +
        '</td><td>' + c.productos + ' productos · ' + c.locales + ' locales' +
        '</td><td><span class="badge ' + e[1] + '">' + e[0] + '</span></td><td>' +
        '<button class="btn-sm" onclick="editarCampana(\\'' + c.id + '\\')">Editar</button> ' +
        '<button class="btn-sm" onclick="encenderCampanaAdmin(\\'' + c.id + '\\', ' + !c.active + ')">' + (c.active ? 'Apagar' : 'Encender') + '</button></td></tr>';
    }).join('');
  }).catch((e) => showMsg(e.message, true));
}

function limpiarCampana() {
  EDITANDO_CAMPANA = '';
  document.getElementById('camp-form').reset();
  document.getElementById('c-guardar').textContent = 'Crear campaña';
  document.getElementById('c-cancelar').style.display = 'none';
}

function editarCampana(id) {
  const c = CAMPANAS[id];
  if (!c) return;
  EDITANDO_CAMPANA = id;
  document.getElementById('c-title').value = c.title;
  document.getElementById('c-sub').value = c.subtitle || '';
  document.getElementById('c-city').value = c.citySlug || '';
  document.getElementById('c-desde').value = c.desde;
  document.getElementById('c-hasta').value = c.hasta;
  document.getElementById('c-icon').value = c.icon || 'hamburguesas';
  document.getElementById('c-color').value = (c.color || '#e53935').toLowerCase();
  document.getElementById('c-guardar').textContent = 'Guardar cambios';
  document.getElementById('c-cancelar').style.display = 'inline-block';
  document.getElementById('camp-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function guardarCampana(ev) {
  ev.preventDefault();
  const datos = {
    title: document.getElementById('c-title').value,
    subtitle: document.getElementById('c-sub').value,
    citySlug: document.getElementById('c-city').value,
    desde: document.getElementById('c-desde').value,
    hasta: document.getElementById('c-hasta').value,
    icon: document.getElementById('c-icon').value,
    color: document.getElementById('c-color').value,
    active: EDITANDO_CAMPANA ? !!(CAMPANAS[EDITANDO_CAMPANA] && CAMPANAS[EDITANDO_CAMPANA].active) : true,
  };
  const ruta = EDITANDO_CAMPANA ? '/admin/campanas/' + EDITANDO_CAMPANA : '/admin/campanas';
  api(ruta, { method: 'POST', body: JSON.stringify(datos) })
    .then(() => { showMsg(EDITANDO_CAMPANA ? 'Campaña guardada.' : 'Campaña creada. Los locales ya pueden inscribir productos desde su portal.', false); limpiarCampana(); loadCampanas(); })
    .catch((e) => showMsg(e.message, true));
}

function encenderCampanaAdmin(id, active) {
  api('/admin/campanas/' + id + '/activar', { method: 'POST', body: JSON.stringify({ active }) })
    .then(() => loadCampanas()).catch((e) => showMsg(e.message, true));
}

function loadTarifaDomicilio() {
  api('/admin/domicilio/tarifa').then((t) => {
    const el = document.getElementById('tarifa-dom');
    if (!el) return;
    if (!t.porDistancia) { el.innerHTML = 'Domicilio <strong>fijo</strong> (DOMICILIO_TARIFA=fijo).'; return; }
    const tramos = (t.tramos || []).map((x) => (x.hastaKm == null ? 'más lejos' : 'hasta ' + x.hastaKm + ' km') + ': <strong>' + money(x.precio) + '</strong>').join(' · ');
    const sectores = (t.sectores || []).length
      ? (t.sectores || []).map((x) => esc(x.nombre) + ' (mín. ' + money(x.minimo) + ')').join(' · ')
      : 'ninguno';
    const r = t.recargos || {};
    el.innerHTML = tramos + '<br>Sectores: ' + sectores +
      '<br>Recargos: noche ' + money(r.noche) + ' · domingo/festivo ' + money(r.domingo) + ' · lluvia ' + money(r.lluvia) +
      '<br>Lluvia: ' + (t.lluviaHasta ? '<strong>ACTIVA</strong> hasta ' + when(t.lluviaHasta) : 'apagada');
  }).catch((e) => showMsg(e.message, true));
}

function setLluvia(activa) {
  api('/admin/domicilio/lluvia' + qPlaza('?'), { method: 'POST', body: JSON.stringify({ activa: activa, horas: 2 }) })
    .then(() => { showMsg(activa ? 'Recargo por lluvia activo por 2 horas.' : 'Recargo por lluvia apagado.'); loadTarifaDomicilio(); })
    .catch((e) => showMsg(e.message, true));
}

let AVISO_ALCANCE = null;
function loadAvisoAlcance() {
  api('/admin/aviso-masivo/alcance').then((d) => {
    AVISO_ALCANCE = d;
    pintarAvisoAlcance();
  }).catch(() => {});
}
const AVISO_PARA = { todos: 'Todos', pasajeros: 'Todos los pasajeros', conductores: 'Todos los conductores',
  nunca_pidio: 'Nunca han pedido', sin_recibir: 'Pidieron y no recibieron', ya_clientes: 'Ya son clientes' };
// A cuántos teléfonos llega lo elegido.
function avisoLlegaA(publico) {
  const a = AVISO_ALCANCE;
  if (!a) return null;
  if (a.grupos[publico]) return a.grupos[publico].conAvisos;
  return publico === 'todos' ? a.pasajeros + a.conductores : a[publico];
}
function pintarAvisoAlcance() {
  const publico = document.getElementById('aviso-publico').value;
  const a = AVISO_ALCANCE;
  if (!a) return;
  const g = a.grupos[publico];
  document.getElementById('aviso-sugerido').style.display = g ? '' : 'none';
  document.getElementById('aviso-actualizar').style.display = g ? 'none' : '';
  const quienes = {
    nunca_pidio: 'Se registraron y no han pedido nada.',
    sin_recibir: 'Pidieron alguna vez y nunca se completó. No incluye a quien tiene un pedido en marcha ni a quien no abrió la puerta o canceló tarde.',
    ya_clientes: 'Ya recibieron al menos un servicio.',
  };
  document.getElementById('aviso-alcance').textContent = g
    ? quienes[publico] + ' Son ' + g.total + ' clientes; ' + g.conAvisos + ' tienen las notificaciones activas y les llega.'
    : 'Le llega a ' + avisoLlegaA(publico) + ' teléfonos con las notificaciones activas.';
}
function plantillaGrupo() {
  const t = AVISO_ALCANCE && AVISO_ALCANCE.plantillas[document.getElementById('aviso-publico').value];
  if (!t) return;
  document.getElementById('aviso-titulo').value = t.titulo;
  document.getElementById('aviso-cuerpo').value = t.cuerpo;
}
function plantillaActualizar() {
  if (!AVISO_ALCANCE) return;
  document.getElementById('aviso-titulo').value = AVISO_ALCANCE.plantilla.titulo;
  document.getElementById('aviso-cuerpo').value = AVISO_ALCANCE.plantilla.cuerpo;
}
function enviarAvisoMasivo() {
  const publico = document.getElementById('aviso-publico').value;
  const titulo = document.getElementById('aviso-titulo').value;
  const cuerpo = document.getElementById('aviso-cuerpo').value;
  const n = avisoLlegaA(publico);
  const dias = Number(document.getElementById('aviso-dias').value);
  const notificar = !document.getElementById('aviso-sin-push').checked;
  if (notificar) {
    const ok = prompt('Va para: ' + AVISO_PARA[publico] + (n === null ? '' : ' (' + n + ' teléfonos)') + '. Escribe ENVIAR para confirmar.');
    if ((ok || '').trim().toUpperCase() !== 'ENVIAR') return;
  }
  api('/admin/aviso-masivo', { method: 'POST', body: JSON.stringify({ publico, titulo, cuerpo, dias, notificar }) })
    .then((r) => { cargarAvisos(); return r; })
    .then((r) => !notificar ? showMsg('Listo: el aviso ya se ve en la app.', false) : showMsg('Aviso enviado a ' + r.enviados + ' de ' + r.intentados + (r.fallidos ? ' (' + r.fallidos + ' no le llegaron: app borrada o sin permiso).' : '.'), false))
    .catch((e) => showMsg(e.message, true));
}
function cargarAvisos() {
  const tb = document.getElementById('avisos-body');
  api('/admin/avisos').then((filas) => {
    if (!filas.length) { tb.innerHTML = '<tr><td colspan="4" class="empty">No hay ningún aviso en la app.</td></tr>'; return; }
    tb.innerHTML = filas.map((a) => '<tr><td><strong>' + esc(a.titulo) + '</strong><br><span class="muted">' + esc(a.cuerpo) +
      '</span></td><td>' + esc(AVISO_PARA[a.publico] || a.publico) + '</td><td>' + when(a.hasta) +
      '</td><td><button class="btn-sm btn-reject" data-id="' + esc(a.id) + '" onclick="quitarAvisoApp(this.dataset.id)">Quitar</button></td></tr>').join('');
  }).catch((e) => { tb.innerHTML = '<tr><td colspan="4" class="empty">' + esc(e.message) + '</td></tr>'; });
}
function quitarAvisoApp(id) {
  api('/admin/avisos/' + id + '/quitar', { method: 'POST' })
    .then(() => { showMsg('Aviso quitado de la app.', false); cargarAvisos(); })
    .catch((e) => showMsg(e.message, true));
}
function loadPromos() {
  cargarAvisos();
  loadAvisoAlcance();
  loadTarifaDomicilio();
  loadCampanas();
  api('/admin/promos').then((rows) => {
    const tb = document.getElementById('promos-body');
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="8" class="empty">Sin cupones aún.</td></tr>'; return; }
    tb.innerHTML = rows.map((p) => '<tr><td><strong>' + esc(p.code) + '</strong>' +
      // De quién es. Desde que las empresas emiten los suyos, esta tabla los
      // mezcla, y sin decirlo un admin desactivaría la promoción de una
      // empresa creyendo que es nuestra.
      (p.operatorName ? '<br><span class="muted">' + esc(p.operatorName) + '</span>' : '') +
      '</td><td>' + (p.type === 'PERCENT' ? '%' : 'COP') +
      '</td><td>' + (p.type === 'PERCENT' ? p.value + '%' : money(p.value)) + '</td><td>' + p.scope + '</td><td>' + p.redemptions +
      (p.maxRedemptions ? ' / ' + p.maxRedemptions : '') + '</td><td>' + (p.expiresAt ? when(p.expiresAt) : '—') +
      '</td><td><span class="badge ' + (p.active ? 'badge-ok' : 'badge-OFFLINE') + '">' + (p.active ? 'Activo' : 'Inactivo') +
      '</span></td><td><button class="btn-sm" onclick="togglePromo(\\'' + p.id + '\\', ' + !p.active + ')">' + (p.active ? 'Desactivar' : 'Activar') + '</button></td></tr>').join('');
  }).catch((e) => showMsg(e.message, true));
}

function createPromo(ev) {
  ev.preventDefault();
  const max = document.getElementById('p-max').value;
  const exp = document.getElementById('p-exp').value;
  api('/admin/promos', {
    method: 'POST',
    body: JSON.stringify({
      code: document.getElementById('p-code').value,
      type: document.getElementById('p-type').value,
      value: Number(document.getElementById('p-value').value),
      scope: document.getElementById('p-scope').value,
      maxRedemptions: max ? Number(max) : undefined,
      perUserLimit: 1,
      expiresAt: exp ? exp + 'T23:59:59-05:00' : undefined,
    }),
  }).then(() => { showMsg('Cupón creado.', false); loadPromos(); })
    .catch((e) => showMsg(e.message, true));
}

function togglePromo(id, active) {
  api('/admin/promos/' + id + '/toggle', { method: 'POST', body: JSON.stringify({ active }) })
    .then(() => loadPromos()).catch((e) => showMsg(e.message, true));
}

function payoutLabel(s) {
  return ({ REQUESTED: 'Solicitado', PROCESSING: 'En proceso', PAID: 'Pagado', REJECTED: 'Rechazado' })[s] || s;
}

const FASE_COBRO = { 'al-dia': 'Al día', 'pendiente': 'Pendiente', 'antes-de-la-ventana': 'Paga hoy 8–10', 'ventana-abierta': 'Pagando (8–10)', 'vencida': 'VENCIDA' };
const METODO_COBRO = { breb: 'Bre-B', nequi: 'Nequi', efectivo: 'Efectivo', condonado: 'Perdonado', compensacion: 'ZIPA le reconoció una compra' };

function loadComisiones() {
  api('/admin/comision/pagos').then((rows) => {
    const tb = document.getElementById('comision-pagos-body');
    if (!tb) return;
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="7" class="empty">Ningún pago por revisar.</td></tr>'; return; }
    tb.innerHTML = rows.map((p) => '<tr><td><strong>' + esc(p.driverName) + '</strong><br><span class="muted">' + esc(p.driverPhone) + '</span></td><td>' + money(p.amount) +
      '</td><td>' + esc(METODO_COBRO[p.method] || p.method) + '</td><td>' + esc(p.reference || '—') +
      (p.proofUrl ? '<br><a href="' + esc(p.proofUrl) + '" target="_blank" rel="noopener">Ver comprobante</a>' : '') +
      '</td><td>' + money(p.deudaTotal) + '</td><td>' + when(p.createdAt) +
      '</td><td><button class="btn-sm" data-id="' + esc(p.id) + '" onclick="revisarComision(this, true)">Aprobar</button> ' +
      '<button class="btn-sm" data-id="' + esc(p.id) + '" onclick="revisarComision(this, false)">Rechazar</button></td></tr>').join('');
  }).catch((e) => showMsg(e.message, true));
  api('/admin/comision/deudores').then((rows) => {
    const tb = document.getElementById('comision-deudores-body');
    if (!tb) return;
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="7" class="empty">Nadie debe comisión.</td></tr>'; return; }
    tb.innerHTML = rows.map((d) => {
      const pend = Math.max(0, d.deudaTotal - d.enRevision);
      const datos = ' data-id="' + esc(d.driverId) + '" data-monto="' + pend + '" data-nombre="' + esc(d.name) + '"';
      return '<tr><td><strong>' + esc(d.name) + '</strong></td><td>' + esc(d.phone) + '</td><td>' + money(d.aPagarHoy) +
        '</td><td>' + money(d.deudaTotal) + '</td><td>' + money(d.enRevision) + '</td><td>' + esc(FASE_COBRO[d.fase] || d.fase) +
        '</td><td>' + (pend > 0
          ? '<button class="btn-sm"' + datos + ' onclick="cobrarComision(this)">Cobrar</button> ' +
            '<button class="btn-sm btn-approve"' + datos + ' onclick="pagoComisionAdmin(this, false)">Registrar pago</button> ' +
            '<button class="btn-sm"' + datos + ' onclick="pagoComisionAdmin(this, true)">Perdonar</button>'
          : '<span class="muted">En revisión</span>') + '</td></tr>';
    }).join('');
  }).catch((e) => showMsg(e.message, true));
}

function cobrarComision(btn) {
  const nombre = btn.getAttribute('data-nombre');
  if (!confirm('¿Enviarle a ' + nombre + ' un aviso para que pague ' + money(Number(btn.getAttribute('data-monto'))) + '?')) return;
  api('/admin/comision/conductores/' + encodeURIComponent(btn.getAttribute('data-id')) + '/cobrar', { method: 'POST', body: '{}' })
    .then(() => showMsg('Aviso enviado a ' + nombre + '.'))
    .catch((e) => showMsg(e.message, true));
}

function pagoComisionAdmin(btn, perdonar) {
  const nombre = btn.getAttribute('data-nombre');
  const pend = Number(btn.getAttribute('data-monto'));
  const valor = prompt((perdonar ? '¿Cuánto le perdonas a ' : '¿Cuánto pagó ') + nombre + '? (debe ' + money(pend) + ')', String(pend));
  if (valor === null) return;
  const monto = Number(String(valor).replace(/[^0-9]/g, ''));
  if (!monto) { showMsg('Escribe el valor.', true); return; }
  let metodo = 'condonado';
  if (!perdonar) {
    const m = (prompt('¿Cómo pagó? Escribe efectivo, breb o nequi', 'efectivo') || '').trim().toLowerCase();
    if (!m) return;
    metodo = m === 'bre-b' ? 'breb' : m;
  }
  const nota = prompt(perdonar ? 'Motivo (opcional, queda en el historial):' : 'Referencia o nota (opcional):') || '';
  api('/admin/comision/conductores/' + encodeURIComponent(btn.getAttribute('data-id')) + '/pago', {
    method: 'POST', body: JSON.stringify({ amount: monto, method: metodo, nota: nota }),
  }).then(() => { showMsg(perdonar ? 'Comisión perdonada.' : 'Pago registrado.'); loadComisiones(); })
    .catch((e) => showMsg(e.message, true));
}

function revisarComision(btn, aprobar) {
  const id = btn.getAttribute('data-id');
  let motivo = '';
  if (!aprobar) {
    motivo = prompt('¿Por qué se rechaza? El conductor lo verá.') || '';
    if (!motivo.trim()) return;
  }
  api('/admin/comision/pagos/' + encodeURIComponent(id) + '/' + (aprobar ? 'aprobar' : 'rechazar'), {
    method: 'POST', body: JSON.stringify({ motivo: motivo }),
  }).then(() => { showMsg(aprobar ? 'Pago aprobado.' : 'Pago rechazado.'); loadComisiones(); })
    .catch((e) => showMsg(e.message, true));
}

function loadPayouts() {
  loadComisiones();
  const status = document.getElementById('payout-filter').value;
  api('/admin/payouts' + (status ? '?status=' + status : '')).then((rows) => {
    const tb = document.getElementById('payouts-body');
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="7" class="empty">Sin retiros.</td></tr>'; return; }
    tb.innerHTML = rows.map((p) => '<tr><td><strong>' + esc(p.driverName) + '</strong></td><td>' + esc(p.driverPhone) +
      '</td><td>' + money(p.amount) + '</td><td>' + esc(p.accountInfo || '—') +
      '</td><td><span class="badge badge-' + p.status + '">' + payoutLabel(p.status) + '</span></td><td>' + when(p.requestedAt) +
      '</td><td>' +
      (p.status === 'REQUESTED' ? '<button class="btn-sm" onclick="setPayout(\\'' + p.id + '\\', \\'PROCESSING\\')">Procesar</button>' : '') +
      (p.status === 'REQUESTED' || p.status === 'PROCESSING' ? '<button class="btn-sm btn-approve" onclick="payPayout(\\'' + p.id + '\\')">Pagar</button><button class="btn-sm btn-reject" onclick="setPayout(\\'' + p.id + '\\', \\'REJECTED\\')">Rechazar</button>' : '') +
      (p.reference ? '<div style="font-size:.72rem;color:#777;margin-top:3px">Ref: ' + esc(p.reference) + '</div>' : '') +
      '</td></tr>').join('');
  }).catch((e) => showMsg(e.message, true));
}

function setPayout(id, status) {
  api('/admin/payouts/' + id, { method: 'POST', body: JSON.stringify({ status }) })
    .then(() => { showMsg('Retiro actualizado.', false); loadPayouts(); })
    .catch((e) => showMsg(e.message, true));
}

function payPayout(id) {
  const reference = prompt('Referencia de la transferencia (opcional):') || '';
  api('/admin/payouts/' + id, { method: 'POST', body: JSON.stringify({ status: 'PAID', reference }) })
    .then(() => { showMsg('Retiro pagado.', false); loadPayouts(); })
    .catch((e) => showMsg(e.message, true));
}

var SUP_STATUS = { OPEN: 'Abierto', IN_PROGRESS: 'En proceso', RESOLVED: 'Resuelto', CLOSED: 'Cerrado' };
function loadSupport() {
  document.getElementById('support-detail').style.display = 'none';
  var f = document.getElementById('support-filter').value;
  api('/admin/support' + (f ? '?status=' + f : '')).then((rows) => {
    const tb = document.getElementById('support-body');
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="7" class="empty">Sin tickets.</td></tr>'; return; }
    tb.innerHTML = rows.map((t) => {
      var who = (t.requesterKind === 'driver' ? '🚗 ' : '🧑 ') + esc(t.requesterName || t.requesterId.slice(0, 8));
      var last = t.lastMessage ? esc(t.lastMessage.slice(0, 60)) : '—';
      return '<tr><td>' + who + '</td><td><strong>' + esc(t.subject) + '</strong></td><td>' + esc(t.category) +
        '</td><td>' + (SUP_STATUS[t.status] || t.status) + '</td><td style="color:#64748b;font-size:.78rem">' + last +
        '</td><td>' + when(t.updatedAt) + '</td><td><button class="btn-sm btn-approve" onclick="openTicket(\\'' + t.id + '\\')">Ver</button></td></tr>';
    }).join('');
  }).catch((e) => showMsg(e.message, true));
}
function openTicket(id) {
  api('/admin/support/' + id).then((t) => {
    var box = document.getElementById('support-detail');
    box.style.display = 'block';
    var msgs = (t.messages || []).map((m) => {
      var mine = m.authorKind === 'admin';
      var label = m.authorKind === 'admin' ? 'Soporte' : (m.authorKind === 'driver' ? 'Conductor' : 'Cliente');
      return '<div style="margin:6px 0;padding:8px 12px;border-radius:10px;max-width:80%;' +
        (mine ? 'margin-left:auto;background:#d1fae5' : 'background:#f1f5f9') + '">' +
        '<div style="font-size:.68rem;color:#64748b;margin-bottom:2px">' + label + ' · ' + when(m.sentAt) + '</div>' +
        esc(m.body) + '</div>';
    }).join('');
    box.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">' +
      '<h3 style="margin:0">' + esc(t.subject) + ' <span style="font-size:.75rem;color:#64748b">(' + (SUP_STATUS[t.status] || t.status) + ')</span></h3>' +
      '<div>' +
      '<button class="btn-sm btn-approve" onclick="setTicketStatus(\\'' + t.id + '\\', \\'RESOLVED\\')">Resolver</button>' +
      '<button class="btn-sm" style="background:#e2e8f0" onclick="setTicketStatus(\\'' + t.id + '\\', \\'CLOSED\\')">Cerrar</button>' +
      '</div></div>' +
      '<div style="max-height:340px;overflow-y:auto;padding:6px;background:#fff;border:1px solid #e2e8f0;border-radius:8px">' + msgs + '</div>' +
      '<div style="display:flex;gap:8px;margin-top:10px">' +
      '<input id="ticket-reply" placeholder="Escribe tu respuesta…" style="flex:1;margin:0" />' +
      '<button style="width:auto" onclick="replyTicket(\\'' + t.id + '\\')">Responder</button></div>';
  }).catch((e) => showMsg(e.message, true));
}
function replyTicket(id) {
  var el = document.getElementById('ticket-reply');
  var body = (el.value || '').trim();
  if (!body) return;
  api('/admin/support/' + id + '/reply', { method: 'POST', body: JSON.stringify({ body }) })
    .then(() => { showMsg('Respuesta enviada.', false); openTicket(id); loadSupport(); })
    .catch((e) => showMsg(e.message, true));
}
function setTicketStatus(id, status) {
  api('/admin/support/' + id + '/status', { method: 'POST', body: JSON.stringify({ status }) })
    .then(() => { showMsg('Estado actualizado.', false); openTicket(id); loadSupport(); })
    .catch((e) => showMsg(e.message, true));
}

function showMsg(text, isErr) {
  const el = document.getElementById('msg');
  el.textContent = text;
  el.className = isErr ? 'err' : 'ok';
  el.style.display = 'block';
  setTimeout(() => { el.style.display = 'none'; }, 4000);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ── Tablas que caben en un celular ──────────────────────────────────────────
// Cada tabla se envuelve en .tabla (desplazamiento lateral en escritorio) y
// cada celda recibe el texto de su encabezado en data-label: en pantallas
// estrechas el CSS convierte las filas en tarjetas y pinta ese texto delante
// del dato. Se hace aquí, una vez para todas, y no en cada función que pinta
// una tabla: son más de veinte, y la que alguien añada mañana se olvidaría.
function etiquetarTablas(raiz) {
  if (!raiz || !raiz.querySelectorAll) return;
  const tablas = raiz.querySelectorAll('table');
  for (let t = 0; t < tablas.length; t++) {
    const tabla = tablas[t];
    const padre = tabla.parentNode;
    if (padre && padre.classList && !padre.classList.contains('tabla') && document.createElement) {
      const caja = document.createElement('div');
      caja.className = 'tabla';
      padre.insertBefore(caja, tabla);
      caja.appendChild(tabla);
    }
    const filas = tabla.querySelectorAll('tr');
    let titulos = null;
    for (let f = 0; f < filas.length; f++) {
      const fila = filas[f];
      const celdas = fila.children || [];
      if (celdas.length && celdas[0].tagName === 'TH') {
        titulos = [];
        for (let c = 0; c < celdas.length; c++) titulos.push((celdas[c].textContent || '').trim());
        if (fila.classList) fila.classList.add('cabecera');
        continue;
      }
      if (!titulos) continue;
      let col = 0;
      for (let c = 0; c < celdas.length; c++) {
        const td = celdas[c];
        const titulo = titulos[col] || '';
        col += Number(td.colSpan) || 1;
        if (td.colSpan > 1) continue;
        // Las acciones van a lo ancho, sin rótulo: son botones, no un dato.
        if (!titulo || /^acci/i.test(titulo)) {
          if (td.classList) td.classList.add('acciones');
          continue;
        }
        if (td.getAttribute && td.getAttribute('data-label') !== titulo) td.setAttribute('data-label', titulo);
      }
    }
    if (titulos) {
      try { filtrarTabla(tabla, titulos, filas); } catch (e) { /* un filtro nunca tumba el panel */ }
    }
  }
}

// ── Filtros de tabla ─────────────────────────────────────────────────────────
// Toda tabla con varias filas gana, sola, una barra: buscar por texto y elegir
// por columna (estado, verificado, ciudad…). Vive aquí y no en cada pestaña
// para que las tablas que se añadan mañana también la tengan. Lo elegido se
// recuerda por tabla y sobrevive a «Actualizar».
const FILTROS_MIN_FILAS = 6;
const ESTADO_FILTROS = {};

function normalizarFiltro(s) {
  return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').trim();
}

/** Columnas que sirven para elegir: pocos valores distintos y cortos. */
function columnasFiltrables(titulos, filasDatos) {
  const res = [];
  for (let c = 0; c < titulos.length; c++) {
    const titulo = titulos[c] || '';
    if (!titulo || /^acci/i.test(titulo)) continue;
    const vistos = {};
    let n = 0;
    let largo = false;
    for (let f = 0; f < filasDatos.length; f++) {
      const v = (filasDatos[f][c] || '').trim();
      if (!v) continue;
      if (v.length > 28) { largo = true; break; }
      if (!(v in vistos)) { vistos[v] = 1; n++; }
      if (n > 8) break;
    }
    if (!largo && n >= 2 && n <= 8) res.push({ col: c, titulo: titulo, valores: Object.keys(vistos).sort() });
  }
  return res.slice(0, 4);
}

/** ¿La fila pasa? Texto en cualquier celda + cada columna elegida igual. */
function filaPasaFiltro(celdas, estado) {
  const q = normalizarFiltro(estado && estado.q);
  if (q) {
    const todo = normalizarFiltro(celdas.join(' '));
    const partes = q.split(' ');
    for (let i = 0; i < partes.length; i++) if (partes[i] && todo.indexOf(partes[i]) < 0) return false;
  }
  const cols = (estado && estado.cols) || {};
  for (const k in cols) {
    if (cols[k] && (celdas[Number(k)] || '').trim() !== cols[k]) return false;
  }
  return true;
}

function filtrarTabla(tabla, titulos, filas) {
  // Una tabla de resumen (una fila por servicio) no se filtra: los menús
  // saldrían con números en vez de categorías.
  if (tabla.getAttribute && tabla.getAttribute('data-sin-filtros') !== null) return;
  const caja = tabla.parentNode;
  if (!caja || !caja.parentNode || !document.createElement) return;
  const datos = [];
  for (let f = 0; f < filas.length; f++) {
    const fila = filas[f];
    const celdas = fila.children || [];
    if (!celdas.length || celdas[0].tagName === 'TH') continue;
    if (celdas.length === 1 && Number(celdas[0].colSpan) > 1) continue; // «Sin datos»
    const textos = [];
    for (let c = 0; c < celdas.length; c++) textos.push((celdas[c].textContent || '').trim());
    datos.push({ fila: fila, textos: textos });
  }
  let barra = caja.previousSibling;
  const yaTiene = barra && barra.classList && barra.classList.contains('filtros-tabla');
  if (datos.length < FILTROS_MIN_FILAS && !yaTiene) return;
  const seccion = caja.closest ? caja.closest('[id]') : null;
  const clave = ((seccion && seccion.id) || '') + '|' + titulos.join('|');
  const estado = ESTADO_FILTROS[clave] || (ESTADO_FILTROS[clave] = { q: '', cols: {} });
  const columnas = columnasFiltrables(titulos, datos.map((d) => d.textos));
  const firma = clave + '#' + columnas.map((c) => c.col + ':' + c.valores.join(',')).join(';');

  if (!yaTiene || barra.getAttribute('data-firma') !== firma) {
    if (!yaTiene) {
      barra = document.createElement('div');
      barra.className = 'filtros-tabla';
      caja.parentNode.insertBefore(barra, caja);
    }
    barra.setAttribute('data-firma', firma);
    let html = '<input type="search" class="filtro-q" placeholder="Buscar en esta tabla…" value="' + esc(estado.q) + '">';
    for (let i = 0; i < columnas.length; i++) {
      const c = columnas[i];
      html += '<select class="filtro-col" data-col="' + c.col + '"><option value="">' + esc(c.titulo) + ': todos</option>';
      for (let j = 0; j < c.valores.length; j++) {
        const v = c.valores[j];
        html += '<option value="' + esc(v) + '"' + (estado.cols[c.col] === v ? ' selected' : '') + '>' + esc(v) + '</option>';
      }
      html += '</select>';
    }
    html += '<button type="button" class="filtro-limpiar">Limpiar</button><span class="filtro-cuenta"></span>';
    barra.innerHTML = html;
    const aplicarYa = () => aplicarFiltro(barra, caja, clave);
    const q = barra.querySelector('.filtro-q');
    if (q) q.addEventListener('input', () => { estado.q = q.value; aplicarYa(); });
    const sels = barra.querySelectorAll('.filtro-col');
    for (let i = 0; i < sels.length; i++) {
      const sel = sels[i];
      sel.addEventListener('change', () => { estado.cols[sel.getAttribute('data-col')] = sel.value; aplicarYa(); });
    }
    const limpiar = barra.querySelector('.filtro-limpiar');
    if (limpiar) limpiar.addEventListener('click', () => {
      estado.q = ''; estado.cols = {};
      barra.removeAttribute('data-firma');
      etiquetarTablas(caja.parentNode);
    });
  }
  aplicarFiltro(barra, caja, clave);
}

function aplicarFiltro(barra, caja, clave) {
  const estado = ESTADO_FILTROS[clave] || { q: '', cols: {} };
  const filas = caja.querySelectorAll('tr');
  let total = 0;
  let vistas = 0;
  for (let f = 0; f < filas.length; f++) {
    const fila = filas[f];
    const celdas = fila.children || [];
    if (!celdas.length || celdas[0].tagName === 'TH') continue;
    if (celdas.length === 1 && Number(celdas[0].colSpan) > 1) continue;
    total++;
    const textos = [];
    for (let c = 0; c < celdas.length; c++) textos.push((celdas[c].textContent || '').trim());
    const pasa = filaPasaFiltro(textos, estado);
    if (pasa) vistas++;
    const display = pasa ? '' : 'none';
    if (fila.style && fila.style.display !== display) fila.style.display = display;
  }
  const cuenta = barra.querySelector('.filtro-cuenta');
  if (cuenta) cuenta.textContent = vistas === total ? total + ' en total' : 'Mostrando ' + vistas + ' de ' + total;
}

(function vigilarTablas() {
  const app = document.getElementById('app');
  if (!app) return;
  let pendiente = false;
  const pasar = () => { pendiente = false; try { etiquetarTablas(app); } catch (e) { /* nunca tumba el panel */ } };
  pasar();
  if (typeof MutationObserver === 'undefined') return;
  new MutationObserver(() => {
    if (pendiente) return;
    pendiente = true;
    (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : setTimeout)(pasar);
  }).observe(app, { childList: true, subtree: true });
})();

// Las pestañas se quedan fijas debajo de la cabecera; en el celular la
// cabecera puede ocupar dos renglones, así que se mide en vez de suponerla.
function medirCabecera() {
  const cab = document.querySelector && document.querySelector('#app header');
  if (cab && cab.offsetHeight && document.documentElement && document.documentElement.style) {
    document.documentElement.style.setProperty('--alto-cab', cab.offsetHeight + 'px');
  }
}
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', medirCabecera);
</script>
</body>
</html>`;

// GET /admin — panel HTML (público; el acceso real lo da el OTP + JWT).
router.get('/', (_req: Request, res: Response): void => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(PANEL_HTML);
});

export default router;
