import 'dart:async';
import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';
import 'package:nexum_driver/core/utils/rumbo_vehiculo.dart';
import 'package:nexum_driver/shared/widgets/nota_del_pasajero.dart';
import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:geolocator/geolocator.dart';
import 'package:go_router/go_router.dart';
import 'package:latlong2/latlong.dart';

import 'package:nexum_driver/app/router/app_router.dart';
import 'package:nexum_driver/app/theme/app_colors.dart';
import 'package:nexum_driver/app/theme/adaptive_colors.dart';
import 'package:nexum_driver/app/theme/theme_provider.dart';
import 'package:nexum_driver/core/config/api_config.dart';
import 'package:nexum_driver/core/constants/app_constants.dart';
import 'package:nexum_driver/core/constants/map_constants.dart';
import 'package:nexum_driver/core/domain/service_type.dart';
import 'package:nexum_driver/core/domain/service_type_provider.dart';
import 'package:nexum_driver/core/domain/work_mode.dart';
import 'package:nexum_driver/core/domain/work_mode_provider.dart';
import 'package:nexum_driver/core/ubicacion/ubicacion_gate.dart';
import 'package:nexum_driver/core/utils/currency_formatter.dart';
import 'package:nexum_driver/core/utils/date_formatter.dart';
import 'package:nexum_driver/core/widgets/app_snackbar.dart';
import 'package:nexum_driver/features/earnings/presentation/providers/earnings_breakdown_provider.dart';
import 'package:nexum_driver/features/active_trip/presentation/providers/active_trip_provider.dart';
import 'package:nexum_driver/features/reservas/presentation/widgets/reservas_panel_card.dart';
import 'package:nexum_driver/features/driver_status/presentation/providers/demand_zones_provider.dart';
import 'package:nexum_driver/features/driver_status/presentation/providers/driver_status_provider.dart';
import 'package:nexum_driver/features/driver_status/presentation/providers/service_prefs_provider.dart';
import 'package:nexum_driver/features/profile_verification/presentation/providers/driver_profile_provider.dart';
import 'package:nexum_driver/features/notifications/presentation/providers/notification_provider.dart';
import 'package:nexum_driver/features/trip_requests/domain/entities/errand_details.dart';
import 'package:nexum_driver/features/trip_requests/domain/entities/trip_request_entity.dart';
import 'package:nexum_driver/shared/services/notification_service.dart';
import 'package:nexum_driver/shared/services/driver_ws_service.dart';
import 'package:nexum_driver/shared/services/en_linea_recordado.dart';
import 'package:nexum_driver/shared/models/oferta_mapper.dart';
import 'package:nexum_driver/features/active_trip/presentation/widgets/pedidos_en_curso_sheet.dart';
import 'package:nexum_driver/shared/services/servicios_abiertos.dart';
import 'package:nexum_driver/features/driver_status/presentation/widgets/servicio_abierto_sheet.dart';
import 'package:nexum_driver/shared/services/location_service.dart';
import 'package:nexum_driver/shared/services/push_notification_service.dart';
import 'package:nexum_driver/shared/widgets/google_map_tiles.dart';
import 'package:nexum_driver/shared/widgets/lupa_vidrio.dart';
import 'package:nexum_driver/shared/widgets/vehicle_glyph.dart';
import 'package:nexum_driver/features/freight/presentation/widgets/freight_route_map.dart';
import 'package:nexum_driver/features/auth/presentation/providers/auth_provider.dart';
import 'package:nexum_driver/shared/widgets/hoja_deslizable.dart';
import 'package:nexum_driver/features/pooled/presentation/providers/pooled_driver_provider.dart';
import 'package:nexum_driver/features/pooled/domain/entities/pooled_trip_entity.dart';
import 'package:nexum_driver/app/theme/contraste.dart';

// ── State ──────────────────────────────────────────────────────────────────

class _HomeState {
  const _HomeState({
    this.isOnline = false,
    this.pendingRequest,
    this.requestSecondsLeft = AppConstants.tripRequestTimeoutSeconds,
  });

  final bool isOnline;
  final TripRequestEntity? pendingRequest;
  final int requestSecondsLeft;

  _HomeState copyWith({
    bool? isOnline,
    TripRequestEntity? pendingRequest,
    bool clearPending = false,
    int? requestSecondsLeft,
  }) {
    return _HomeState(
      isOnline: isOnline ?? this.isOnline,
      pendingRequest:
          clearPending ? null : (pendingRequest ?? this.pendingRequest),
      requestSecondsLeft: requestSecondsLeft ?? this.requestSecondsLeft,
    );
  }
}

// ── Pantalla ────────────────────────────────────────────────────────────────

class HomeScreen extends ConsumerStatefulWidget {
  const HomeScreen({super.key});

  @override
  ConsumerState<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends ConsumerState<HomeScreen> {
  _HomeState _state = const _HomeState();
  final _mapController = MapController();
  bool _showHeatmap = false;
  bool _bannerDismissed = false;

  static const _kDailyTripGoal = 10;

  static String _greeting() {
    final h = DateTime.now().hour;
    if (h < 12) return 'Buenos días';
    if (h < 18) return 'Buenas tardes';
    return 'Buenas noches';
  }

  /// Banner de oportunidad, con la demanda REAL de `GET /driver/demand-zones`.
  ///
  /// Antes lo decidía el reloj: entre las 17 y las 20 decía "Demanda elevada
  /// en tu zona · +30%" con la insignia "+30%", hubiera o no un solo viaje
  /// buscando conductor. Eso es prometerle dinero a alguien que va a salir a
  /// trabajar por esa promesa. El endpoint real existía desde hace tiempo
  /// —compara viajes SEARCHING contra conductores ONLINE por zona— y la app
  /// no lo llamaba. Sin recargo real no se anuncia ninguno.
  static _Opportunity? _oportunidadReal(DemandZonesState demanda) {
    final zona = demanda.masCaliente;
    if (zona == null) return null;
    return _Opportunity(
      icon: Icons.local_fire_department_rounded,
      title: 'Más demanda en ${zona.name}',
      subtitle: '${zona.demand} '
          '${zona.demand == 1 ? 'viaje buscando' : 'viajes buscando'} conductor '
          '· ${zona.supply} en línea',
      color: AppColors.error,
      badge: '+${zona.recargoPct}%',
    );
  }

  Timer? _countdownTimer;
  StreamSubscription<Map<String, dynamic>>? _wsTripSub;
  StreamSubscription<Map<String, dynamic>>? _wsErrandSub;
  StreamSubscription<Map<String, dynamic>>? _wsOrderSub;
  StreamSubscription<String>? _wsCancelSub;
  StreamSubscription<String>? _wsBlockedSub;
  StreamSubscription<String>? _wsErrandCancelSub;
  StreamSubscription<String>? _wsOrderCancelSub;
  StreamSubscription<Map<String, dynamic>>? _wsReservaSub;

  /// Para poder recontar el tablero de reservas sin reconstruir el home: el
  /// contador se leía UNA vez al crear la tarjeta y se quedaba congelado toda
  /// la noche.
  final _reservasKey = GlobalKey<ReservasPanelCardState>();

  /// Encuadre inicial mientras el GPS todavía no ha dado la primera lectura.
  /// No es la posición del conductor y no se dibuja ningún vehículo sobre él:
  /// solo es por dónde empieza mirando el mapa.
  static const _center = LatLng(
    MapConstants.pamplonaCenterLat,
    MapConstants.pamplonaCenterLng,
  );

  /// Posición REAL del conductor. Null mientras el GPS no engancha.
  ///
  /// Antes su marcador era una `static const` en el centro de Pamplona: el
  /// conductor abría su app y se veía en el obelisco estuviera donde estuviera,
  /// y el mapa jamás lo seguía. El arreglo anterior del GPS afectó al latido
  /// que se manda al backend, pero este marcador nunca estuvo conectado a
  /// nada.
  LatLng? _miPosicion;
  StreamSubscription<Position>? _posSub;

  /// Rumbo del conductor, para orientar el vehículo del mapa. Lo trae el propio
  /// GPS; con el teléfono quieto llega en cero o negativo, y entonces se
  /// conserva el último válido en vez de dar un volantazo al norte.
  double _miRumbo = 0;
  final RumboEstable _rumbo = RumboEstable();

  /// Se centra el mapa en el conductor una sola vez, con el primer fix: seguir
  /// moviendo la cámara después le quitaría el mapa de las manos mientras mira
  /// dónde hay demanda.
  bool _yaCentrado = false;

  @override
  void initState() {
    super.initState();
    // Si ya había fix (p. ej. se volvió al home desde otra pantalla), se pinta
    // sin esperar a la siguiente lectura.
    final ultima = LocationService().lastPosition;
    if (ultima != null) {
      _miPosicion = LatLng(ultima.latitude, ultima.longitude);
      final g = rumboDelGps(heading: ultima.heading, velocidadMs: ultima.speed);
      if (g != null) _rumbo.fijar(g, _miPosicion!);
      _miRumbo = _rumbo.rumbo;
    }
    _posSub = LocationService().positionStream.listen((pos) {
      if (!mounted) return;
      setState(() {
        final aqui = LatLng(pos.latitude, pos.longitude);
        _miPosicion = aqui;
        // El heading del teléfono solo en movimiento; parado, el rumbo lo da
        // el avance real (y si no avanzó, se queda el que traía).
        final g = rumboDelGps(heading: pos.heading, velocidadMs: pos.speed);
        if (g != null) {
          _rumbo.fijar(g, aqui);
        } else {
          _rumbo.mover(aqui);
        }
        _miRumbo = _rumbo.rumbo;
      });
      if (!_yaCentrado) {
        _yaCentrado = true;
        try {
          _mapController.move(_miPosicion!, MapConstants.initialZoom);
        } catch (_) {
          // Mapa aún no montado: el siguiente fix lo intenta otra vez.
          _yaCentrado = false;
        }
      }
    });
    // Load driver profile so isVerified is available when toggle is pressed.
    WidgetsBinding.instance.addPostFrameCallback(
      (_) {
        ref.read(driverProfileProvider.notifier).load();
        // ¿Quedó un servicio abierto de antes de que la app se cerrara?
        unawaited(_revisarServiciosAbiertos());
        unawaited(_refrescarEncargos());
        // Se refresca mientras está en el inicio: al entregar uno o aceptar
        // otro la lista cambia sin que nadie toque nada.
        _encargosTimer = Timer.periodic(const Duration(seconds: 20), (_) {
          if (mounted && ref.read(activeTripProvider) == null) {
            unawaited(_refrescarEncargos());
          }
        });
        // El intermunicipal está aplazado y su interruptor deshabilitado, así
        // que ya no hace falta consultar su estado al abrir el home. La carga
        // se restituye junto con el `onChanged` cuando se rehabilite.
        // Preferencias de servicio (qué solicitudes recibe).
        ref.read(servicePrefsProvider.notifier).load();
        // Sus salidas intermunicipales publicadas, para poder decirle en la
        // tarjeta cuánta gente compró. Sin esta carga la lista llega vacía
        // y el acceso a «Mis salidas» no aparecería nunca — el provider
        // solo lo cargaba la propia pantalla de salidas, que es justo a la
        // que no sabía llegar.
        ref.read(pooledDriverProvider.notifier).loadMine();
        // Y el TABLERO de viajes por puestos que publicaron pasajeros. Sin
        // esta carga el contador de la tarjeta nace en cero y el taxista no
        // tiene forma de saber que hay gente esperando — que es el bug que se
        // reportó («se solicita un servicio y no le sale a ningún conductor»).
        ref.read(pooledDriverProvider.notifier).cargarLibres();
        // Demanda real por zona: alimenta el banner de oportunidad y la capa
        // del mapa. Si falla, sencillamente no hay banner.
        ref.read(demandZonesProvider.notifier).load();
        // Restaurar EN LÍNEA si el socket sigue conectado. Al terminar un viaje
        // se navega al resumen con go(), que DESTRUYE este home; al volver, un
        // home nuevo nacía "desconectado" aunque el conductor seguía en línea
        // (socket vivo). Si el conductor se desconectó de verdad, el toggle
        // cierra el socket, así que isConnected == sigue en línea.
        //
        // «Sigue en línea» es que el socket esté conectado O reconectándose:
        // si justo en este instante estaba caído, el home nacía desconectado
        // y sin escuchar, el socket volvía solo y el servidor lo daba en línea
        // con GPS fresco — y las ofertas llegaban a una pantalla que no las
        // oía. El panel decía «recibiría la oferta» y al conductor no le
        // salía nada.
        final ws = DriverWsService();
        if ((ws.isConnected || ws.quiereConexion) && mounted) {
          setState(() => _state = _state.copyWith(isOnline: true));
          _connectWs();
        } else {
          // La app se cerró estando EN LÍNEA (y quizá se abre tocando el aviso
          // de un servicio cerca): se vuelve a conectar sola, con las mismas
          // comprobaciones del botón. Ver `en_linea_recordado.dart`.
          unawaited(_restaurarEnLineaRecordado());
        }
      },
    );
    // Con sesión activa, registrar el token FCM en el backend para recibir
    // solicitudes de viaje aunque la app esté en background.
    unawaited(PushNotificationService().syncTokenToBackend());
  }

  @override
  void dispose() {
    _countdownTimer?.cancel();
    _encargosTimer?.cancel();
    _wsTripSub?.cancel();
    _wsErrandSub?.cancel();
    _wsOrderSub?.cancel();
    _wsCancelSub?.cancel();
    _wsBlockedSub?.cancel();
    _wsErrandCancelSub?.cancel();
    _wsOrderCancelSub?.cancel();
    _wsReservaSub?.cancel();
    _posSub?.cancel();
    _mapController.dispose();
    super.dispose();
  }

  // ── Online toggle ──────────────────────────────────────────────────────

  Future<void> _restaurarEnLineaRecordado() async {
    if (!await estabaEnLinea() || !mounted || _state.isOnline) return;
    // Se olvida antes de intentarlo: si no puede conectarse (documentos,
    // ubicación), no se le vuelve a intentar en cada apertura. Si conecta,
    // `_toggleOnline` lo recuerda otra vez.
    await recordarEnLinea(enLinea: false);
    if (!mounted) return;
    await _toggleOnline();
  }

  Future<void> _toggleOnline() async {
    final goingOnline = !_state.isOnline;

    // Block going online when the driver is not yet verified — salvo en modo
    // piloto (verificationRequired=false), donde se permite operar sin esperar
    // la aprobación del admin (para probar el arranque).
    if (goingOnline) {
      final profile = ref.read(driverProfileProvider).profile;
      // Kill-switch documental: documento obligatorio vencido → no se conecta.
      if (profile != null && profile.complianceStatus == 'BLOCKED') {
        context.push(AppRoutes.verification);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              'Cuenta suspendida: ${profile.blockedReason ?? 'documentos vencidos'}. '
              'Renueva tus documentos para volver a conectarte.',
            ),
            backgroundColor: const Color(0xFFC62828),
          ),
        );
        return;
      }
      if (profile != null && profile.verificationRequired && !profile.isVerified) {
        context.push(AppRoutes.verification);
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Debes completar la verificación antes de recibir viajes.',
            ),
            backgroundColor: Color(0xFFF57F17),
          ),
        );
        return;
      }

      // La divulgación va ANTES del diálogo del sistema, y este es el momento
      // en que se entiende: el conductor acaba de tocar «Conectarse».
      //
      // Sin ubicación NO se conecta, y eso es un cambio a propósito: antes se
      // ponía en línea igual, pero sin latido de GPS el despacho no lo ve
      // —queda fuera del radio de 5 km y del filtro de frescura—, así que se
      // quedaba esperando viajes que nunca podían llegarle, sin una pista.
      final hayUbicacion = await Ubicacion.pedir(context);
      if (!mounted) return;
      if (!hayUbicacion) {
        AppSnackbar.showInfo(
          context,
          'Sin ubicación no podemos asignarte viajes cercanos. '
          'Actívala para conectarte.',
        );
        return;
      }
    }

    setState(() {
      _state = _state.copyWith(isOnline: goingOnline, clearPending: true);
    });

    unawaited(recordarEnLinea(enLinea: goingOnline));
    if (goingOnline) {
      AppSnackbar.showSuccess(
        context,
        'En línea · Recibes viajes, envíos, mandados y pedidos',
      );
      _connectWs();
    } else {
      _countdownTimer?.cancel();
      _wsTripSub?.cancel();
      _wsErrandSub?.cancel();
      _wsOrderSub?.cancel();
      _wsCancelSub?.cancel();
      _wsBlockedSub?.cancel();
      _wsErrandCancelSub?.cancel();
      _wsOrderCancelSub?.cancel();
    _wsReservaSub?.cancel();
      LocationService().stopTracking();
      DriverWsService().disconnect();
      AppSnackbar.showInfo(context, 'Desconectado. No recibirás solicitudes.');
    }
  }

  // ── WebSocket connection ───────────────────────────────────────────────

  static const _storage = FlutterSecureStorage(
    aOptions: AndroidOptions(encryptedSharedPreferences: true),
  );

  void _cancelarEscuchas() {
    _wsTripSub?.cancel();
    _wsErrandSub?.cancel();
    _wsOrderSub?.cancel();
    _wsCancelSub?.cancel();
    _wsBlockedSub?.cancel();
    _wsErrandCancelSub?.cancel();
    _wsOrderCancelSub?.cancel();
    _wsReservaSub?.cancel();
  }

  Future<void> _connectWs() async {
    final token = await _storage.read(key: AppConstants.authTokenKey);
    if (token == null || token.isEmpty) {
      if (mounted) {
        AppSnackbar.showInfo(
          context, 'Tu sesión expiró. Cierra sesión y vuelve a entrar.');
      }
      return;
    }

    final workMode = ref.read(selectedWorkModeProvider);
    final connected = await DriverWsService().connect(token, workMode);

    if (!mounted) return;
    if (!connected) {
      // App real: sin conexión NO inventamos pedidos. Avisamos y el socket
      // reintenta solo (auto-reconexión en DriverWsService).
      //
      // Y NO se sale de aquí: antes la función terminaba aquí, así que si el primer
      // intento fallaba (servidor despertando, señal floja) el GPS no
      // arrancaba y el home no se suscribía a las ofertas. El socket se
      // reconectaba solo segundos después, el servidor marcaba al conductor
      // EN LÍNEA… y nadie escuchaba: las ofertas se perdían sin un error.
      AppSnackbar.showInfo(
        context, 'No se pudo conectar con el servidor. Reintentando…');
    }

    // Transmite el GPS al backend: alimenta el matching geoespacial para que
    // este conductor sea asignable y, durante un viaje, mueve su punto en el
    // mapa del pasajero.
    //
    // El permiso ya se resolvió en `_toggleOnline` —con su divulgación— y sin
    // él no se llega hasta aquí. El comentario anterior decía que sin GPS se
    // reportaba el centro de Pamplona: eso se quitó hace tiempo, porque una
    // coordenada inventada que se ve igual que una real es peor que un error.
    LocationService().startTracking();

    // Se llama más de una vez (al conectarse y al restaurar la pantalla):
    // sin cancelar antes, cada llamada dejaba otra escucha viva y la misma
    // oferta se procesaba dos veces.
    _cancelarEscuchas();

    // Ofertas del servidor. Las ENCADENADAS se ignoran aquí a propósito: llegan
    // mientras el conductor va terminando otro servicio, o sea con la pantalla
    // del viaje activo delante, y es ella quien las enseña —en pequeño, porque
    // él está manejando—. El home sigue montado debajo y sin este filtro se
    // guardaría la oferta para plantársela a pantalla completa al volver, ya
    // caducada.
    _wsTripSub = DriverWsService().tripRequests.listen((tripMap) {
      if (!mounted || tripMap[kEsEncadenado] == true) return;
      final request = ofertaDeViaje(tripMap);
      if (request != null) _onTripRequest(request);
    });

    // Subscribe to incoming errand requests from the server.
    _wsErrandSub = DriverWsService().errandRequests.listen((errandMap) {
      if (!mounted) return;
      // Igual que los pedidos: un mandado apilado es de la pantalla del viaje
      // si está delante; si no, es una oferta normal del inicio.
      if (errandMap[kEsEncadenado] == true && ref.read(activeTripProvider) != null) return;
      final request = ofertaDeMandado(errandMap);
      if (request != null) _onTripRequest(request);
    });

    // Subscribe to incoming business-order delivery offers.
    _wsOrderSub = DriverWsService().orderRequests.listen((orderMap) {
      if (!mounted) return;
      // Un pedido apilado (lleva otro pedido) llega marcado igual que un
      // encadenado. Si la pantalla del viaje está delante, es suya; si no
      // —está aquí, en el inicio— es una oferta como cualquier otra: perderla
      // dejaría el pedido esperando a que otro repartidor la vea.
      if (orderMap[kEsEncadenado] == true && ref.read(activeTripProvider) != null) return;
      final request = ofertaDePedido(orderMap);
      if (request != null) _onTripRequest(request);
    });

    // Clear the pending request if the server cancels the trip (timeout).
    // El servidor puede rechazar la conexión EN LÍNEA aunque la app haya
    // dejado pulsar (perfil en caché, documentos vencidos mientras tanto).
    // Manda: si dice que no, se vuelve a desconectado y se explica por qué.
    _wsBlockedSub = DriverWsService().blockedReasons.listen((motivo) {
      if (!mounted) return;
      setState(() => _state = _state.copyWith(isOnline: false));
      unawaited(recordarEnLinea(enLinea: false));
      LocationService().stopTracking();
      DriverWsService().disconnect();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(motivo),
          backgroundColor: const Color(0xFFC62828),
          duration: const Duration(seconds: 6),
          action: SnackBarAction(
            label: 'Verificar',
            textColor: Colors.white,
            onPressed: () => context.push(AppRoutes.verification),
          ),
        ),
      );
      // El perfil en memoria estaba desactualizado: se refresca para que el
      // banner del panel también lo refleje.
      unawaited(ref.read(driverProfileProvider.notifier).load());
    });

    _wsCancelSub = DriverWsService().tripCancellations.listen((tripId) {
      if (!mounted) return;
      if (_state.pendingRequest?.id == tripId) {
        _countdownTimer?.cancel();
        NotificationService().stopTripRequestAlarm();
        setState(() => _state = _state.copyWith(clearPending: true));
      }
    });

    // Clear the pending request if the server cancels the errand (timeout).
    _wsErrandCancelSub =
        DriverWsService().errandCancellations.listen((errandId) {
      if (!mounted) return;
      if (_state.pendingRequest?.id == errandId) {
        _countdownTimer?.cancel();
        NotificationService().stopTripRequestAlarm();
        setState(() => _state = _state.copyWith(clearPending: true));
      }
    });

    // El cliente canceló un pedido pendiente (aún sin recoger): retira la oferta.
    _wsOrderCancelSub = DriverWsService().orderCancellations.listen((orderId) {
      if (!mounted) return;
      if (_state.pendingRequest?.orderId == orderId) {
        _countdownTimer?.cancel();
        NotificationService().stopTripRequestAlarm();
        setState(() => _state = _state.copyWith(clearPending: true));
        AppSnackbar.showInfo(context, 'El cliente canceló el pedido.');
      }
    });

    // Reservas apartadas con antelación. Le llegó la hora a una (o se le
    // liberó por no dar señales). NO se le mete la pantalla encima: puede ir
    // conduciendo. Se le avisa y él decide cuándo abrirla.
    _wsReservaSub = DriverWsService().reservaEventos.listen((msg) {
      if (!mounted) return;
      final tipo = msg['type'];
      final esActiva = tipo == 'reserva_activa';
      final esRecordatorio = tipo == 'reserva_recordatorio';
      final esLiberada = tipo == 'reserva_liberada';
      final donde = msg['originAddress'] ?? 'el punto acordado';

      // Los tres avisos son cosas distintas y se distinguen a propósito: antes
      // todo lo que no era `reserva_activa` se anunciaba como «se liberó una de
      // tus reservas», así que una reserva NUEVA habría salido en rojo
      // diciéndole que perdió la suya.
      final String texto;
      final Color color;
      if (esActiva) {
        texto = 'Tu reserva empieza ahora. Recoge en $donde.';
        color = const Color(0xFF059669);
      } else if (esRecordatorio) {
        // Media hora antes. No es «sal ya», es «no tomes otra carrera larga»:
        // por eso lleva la hora y no la palabra «ahora».
        texto = 'Tienes una carrera ${_cuandoReserva(msg['scheduledFor'])}. '
            'Recoge en $donde.';
        color = const Color(0xFFD97706);
      } else if (esLiberada) {
        texto = 'Se liberó una de tus reservas: no dimos contigo a la hora.';
        color = const Color(0xFFDC2626);
      } else {
        // Nueva en el tablero. No interrumpe nada: es para más tarde, así que
        // solo se anuncia y se refresca el contador de la tarjeta.
        texto = 'Nueva reserva ${_cuandoReserva(msg['scheduledFor'])}: $donde.';
        color = const Color(0xFF0284C7);
        _reservasKey.currentState?.recontar();
      }

      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        duration: const Duration(seconds: 8),
        backgroundColor: color,
        content: Text(texto),
        action: SnackBarAction(
          label: 'Ver',
          textColor: Colors.white,
          onPressed: () => context.push('/reservas'),
        ),
      ));
    });
  }

  /// «hoy a las 18:30», «mañana a las 06:00» o la fecha, para el aviso.
  ///
  /// Sin hora legible el aviso no sirve para decidir: lo primero que quiere
  /// saber el conductor de una reserva es si le cuadra con su día.
  String _cuandoReserva(Object? iso) {
    final cuando = iso is String ? DateTime.tryParse(iso)?.toLocal() : null;
    if (cuando == null) return 'programada';
    final hhmm = '${cuando.hour.toString().padLeft(2, '0')}:'
        '${cuando.minute.toString().padLeft(2, '0')}';
    final hoy = DateTime.now();
    final dias = DateTime(cuando.year, cuando.month, cuando.day)
        .difference(DateTime(hoy.year, hoy.month, hoy.day))
        .inDays;
    if (dias == 0) return 'hoy a las $hhmm';
    if (dias == 1) return 'mañana a las $hhmm';
    return 'el ${cuando.day}/${cuando.month} a las $hhmm';
  }

  /// Build a [TripRequestEntity] from a raw trip JSON map received via WS.
  void _onTripRequest(TripRequestEntity request) {
    if (!mounted || !_state.isOnline) return;
    // Alarma en BUCLE mientras dura la espera de aceptación (no un beep corto).
    NotificationService().startTripRequestAlarm();
    setState(() {
      _state = _state.copyWith(
        pendingRequest: request,
        requestSecondsLeft: AppConstants.tripRequestTimeoutSeconds,
      );
    });
    _startCountdown(request);
    _avisarSiElInicioEstaTapado();
  }

  /// LA OFERTA QUE LLEGA CON OTRA PANTALLA ENCIMA.
  ///
  /// La tarjeta de la oferta se pinta en el inicio. Si el conductor estaba en
  /// Ganancias, en su perfil o en el chat de soporte, la alarma sonaba pero la
  /// tarjeta quedaba DEBAJO de esa pantalla: tenía quince segundos para
  /// adivinar qué sonaba y dónde. Lo normal era que el turno pasara al
  /// siguiente y él creyera que «no le llegó nada».
  ///
  /// No se le quita la pantalla de delante —puede estar a mitad de algo—: se
  /// le avisa encima de lo que tenga abierto, con un botón que lo trae aquí.
  void _avisarSiElInicioEstaTapado() {
    if (!mounted) return;
    if (ModalRoute.of(context)?.isCurrent ?? true) return;
    final router = GoRouter.of(context);
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          duration: const Duration(seconds: AppConstants.tripRequestTimeoutSeconds),
          backgroundColor: AppColors.textPrimary,
          content: const Text(
            'Tienes una solicitud nueva esperando tu respuesta.',
            style: TextStyle(color: Colors.white, fontWeight: FontWeight.w600),
          ),
          action: SnackBarAction(
            label: 'VER',
            textColor: Colors.white,
            onPressed: () {
              // Cierra lo que haya encima (pantallas, hojas, diálogos) hasta
              // dejar el inicio a la vista. Con tope, por si acaso.
              for (var i = 0; i < 12 && router.canPop(); i++) {
                router.pop();
              }
            },
          ),
        ),
      );
  }

  void _startCountdown(TripRequestEntity request) {
    _countdownTimer?.cancel();
    _countdownTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      final newLeft = _state.requestSecondsLeft - 1;
      if (newLeft <= 0) {
        timer.cancel();
        NotificationService().stopTripRequestAlarm();
        setState(() => _state = _state.copyWith(clearPending: true));
      } else {
        setState(() => _state = _state.copyWith(requestSecondsLeft: newLeft));
      }
    });
  }

  // ── El servicio que quedó abierto ──────────────────────────────────────────

  /// Una vez por arranque de la app (es `static`: el inicio se destruye y se
  /// vuelve a crear al ir y volver de un servicio, y preguntar cada vez
  /// pondría la hoja delante cada vez que el conductor vuelve al inicio).
  static bool _serviciosAbiertosRevisados = false;

  /// Los encargos que lleva abiertos según el servidor, para la tarjeta
  /// «Tus encargos» del panel: con varios aceptados (un local tarda 20 o 30
  /// minutos) el inicio es donde vuelve entre uno y otro, y sin esta lista no
  /// vería los demás.
  List<ServicioAbierto> _encargos = const [];
  Timer? _encargosTimer;

  Future<void> _refrescarEncargos() async {
    try {
      final todos = await listarServiciosAbiertos();
      if (!mounted) return;
      setState(() => _encargos = todos.where((s) => s.tipo != 'trip').toList());
    } catch (_) {
      // Sin red: se queda lo que había.
    }
  }

  Future<void> _abrirEncargos() async {
    await _refrescarEncargos();
    if (!mounted || _encargos.isEmpty) return;
    final elegido = await mostrarPedidosEnCurso(context, _encargos);
    if (elegido == null || !mounted) return;
    await _retomarServicio(elegido);
  }

  /// Si la app se cerró a mitad de un servicio, al volver no lo recordaba: el
  /// cliente esperaba a alguien que no iba a llegar, y el conductor quedaba
  /// «en viaje» para el despacho, sin recibir nada más. Aquí se le pregunta al
  /// servidor y se le ofrece retomarlo o soltarlo.
  Future<void> _revisarServiciosAbiertos() async {
    if (_serviciosAbiertosRevisados) return;
    _serviciosAbiertosRevisados = true;
    final List<ServicioAbierto> abiertos;
    try {
      abiertos = await listarServiciosAbiertos();
    } catch (_) {
      // Sin red al abrir: se vuelve a intentar la próxima vez que se monte
      // el inicio, en vez de molestar con un error por algo que puede esperar.
      _serviciosAbiertosRevisados = false;
      return;
    }
    for (final s in abiertos) {
      // Ya está atendiendo algo en esta sesión: no se le interrumpe.
      if (!mounted || ref.read(activeTripProvider) != null) return;
      final accion = await mostrarServicioAbierto(context, s);
      if (!mounted) return;
      if (accion == AccionServicioAbierto.retomar) {
        await _retomarServicio(s);
        return;
      }
      if (accion == AccionServicioAbierto.soltar) {
        await _soltarServicio(s);
        continue;
      }
      return; // «Ahora no» o cerró la hoja.
    }
  }

  Future<void> _retomarServicio(ServicioAbierto s) async {
    final solicitud = s.solicitud;
    if (solicitud == null) {
      AppSnackbar.showError(context, 'No pudimos cargar el servicio. Cierra y abre la app.');
      return;
    }
    // El `await` es obligatorio: `/active-trip` se devuelve al inicio si el
    // viaje activo todavía está vacío cuando se construye.
    await ref.read(activeTripProvider.notifier).retomar(solicitud, s.fase);
    if (mounted) context.push('/active-trip');
  }

  Future<void> _soltarServicio(ServicioAbierto s) async {
    final motivo = await soltarServicioAbierto(s);
    if (!mounted) return;
    if (motivo != null) {
      AppSnackbar.showError(context, motivo);
    } else {
      AppSnackbar.showSuccess(context, 'Lo soltaste. Ya le estamos buscando otro conductor.');
    }
  }

  Future<void> _acceptTrip(TripRequestEntity request) async {
    _countdownTimer?.cancel();
    NotificationService().stopTripRequestAlarm();
    setState(() => _state = _state.copyWith(clearPending: true));

    // NO se entra al servicio hasta que el servidor diga que sí. Antes se
    // entraba al tocar «Aceptar» sin esperar a nadie, y si el servidor decía
    // que no —el turno ya había vencido, otro la tomó, no había conexión y el
    // mensaje ni salió— el conductor se iba a una recogida que no era suya.
    final motivo = await DriverWsService().aceptarOferta(
      request.isOrder
          ? 'order'
          : request.isErrand
              ? 'errand'
              : 'trip',
      request.isOrder ? request.orderId! : request.id,
    );
    if (!mounted) return;
    if (motivo != null) {
      AppSnackbar.showError(context, motivo);
      return;
    }
    await ref.read(activeTripProvider.notifier).beginTrip(request);
    if (mounted) context.push('/active-trip');
  }

  void _rejectTrip(TripRequestEntity request) {
    _countdownTimer?.cancel();
    NotificationService().stopTripRequestAlarm();
    setState(() => _state = _state.copyWith(clearPending: true));
    if (DriverWsService().isConnected) {
      if (request.isOrder) {
        DriverWsService().sendRejectOrder(request.orderId!);
      } else if (request.isErrand) {
        DriverWsService().sendRejectErrand(request.id);
      } else {
        DriverWsService().sendReject(request.id);
      }
    }
  }

  /// Enciende o apaga la capa de demanda, pidiendo el dato fresco al
  /// encenderla y diciendo qué pasa cuando no hay nada que pintar: encender
  /// una capa y no ver ni un círculo se lee como que la app está rota, cuando
  /// lo normal en una ciudad pequeña es que a media tarde no haya recargo en
  /// ninguna zona.
  Future<void> _alternarDemanda() async {
    final encendiendo = !_showHeatmap;
    setState(() => _showHeatmap = encendiendo);
    if (!encendiendo) return;
    await ref.read(demandZonesProvider.notifier).load();
    if (!mounted) return;
    final d = ref.read(demandZonesProvider);
    final pintables = _circulosDemanda(d.zones).length;
    if (d.error != null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(d.error!)),
      );
    } else if (pintables == 0) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Ahora mismo no hay viajes esperando en ninguna zona.'),
        ),
      );
    }
  }

  /// Círculos de demanda con el dato REAL del backend.
  ///
  /// Antes eran siete círculos con coordenadas escritas a mano sobre el centro
  /// de Pamplona: un mapa de calor que no medía nada y que enviaba al conductor
  /// a esperar clientes a un sitio elegido por nadie. El color sale del
  /// multiplicador de verdad y el radio, de cuántos viajes hay buscando.
  List<CircleMarker> _circulosDemanda(List<DemandZone> zonas) {
    return [
      for (final z in zonas)
        if (z.demand > 0 || z.isSurge)
          CircleMarker(
            point: LatLng(z.lat, z.lng),
            // 200 m de base y 40 m por viaje en espera, con tope para que una
            // zona muy caliente no se coma el mapa entero.
            radius: (200 + z.demand * 40).clamp(200, 600).toDouble(),
            color: (z.isSurge ? AppColors.error : AppColors.warning)
                .withValues(alpha: z.isSurge ? 0.25 : 0.18),
            borderColor: (z.isSurge ? AppColors.error : AppColors.warning)
                .withValues(alpha: 0.6),
            borderStrokeWidth: 2,
            useRadiusInMeter: true,
          ),
    ];
  }

  // ── Build ──────────────────────────────────────────────────────────────

  @override
  Widget build(BuildContext context) {
    final serviceType = ref.watch(selectedServiceTypeProvider);
    final workMode = ref.watch(selectedWorkModeProvider);
    final demanda = ref.watch(demandZonesProvider);
    final oportunidad = _oportunidadReal(demanda);

    return Scaffold(
      drawer: _AppDrawer(
        selectedServiceType: serviceType,
        isOnline: _state.isOnline,
      ),
      // El cuerpo se extiende bajo la barra de vidrio (efecto Rappi/Instagram).
      extendBody: true,
      // Sin barra mientras hay una oferta en pantalla: nada debe estorbar el
      // aceptar/rechazar. El CENTRO de la barra es Conectar/Desconectar
      // (Ganancias vive en la píldora superior — sin duplicados).
      bottomNavigationBar: _state.pendingRequest == null
          ? _GlassNavBar(
              isOnline: _state.isOnline,
              onConnectTap: _toggleOnline,
              items: [
                _GlassNavItem(
                  icon: Icons.home_rounded,
                  label: 'Inicio',
                  active: true,
                  onTap: () {},
                ),
                _GlassNavItem(
                  icon: Icons.person_rounded,
                  label: 'Perfil',
                  onTap: () => context.push(AppRoutes.profile),
                ),
              ],
            )
          : null,
      body: Stack(
        children: [
          // Map
          FlutterMap(
            mapController: _mapController,
            options: const MapOptions(
              backgroundColor: mapaFondoOscuro,
              initialCenter: _center,
              initialZoom: MapConstants.initialZoom,
            ),
            children: [
              const GoogleMapTiles(),
              if (_showHeatmap)
                CircleLayer(circles: _circulosDemanda(demanda.zones)),
              // Sin lectura del GPS no se dibuja el vehículo. Un punto en un
              // sitio donde el conductor no está es peor que ningún punto: el
              // banner de "sin ubicación" ya explica el hueco.
              if (_state.isOnline && _miPosicion != null)
                MarkerLayer(
                  markers: [
                    Marker(
                      point: _miPosicion!,
                      width: VehicleGlyph.markerWidth,
                      height: VehicleGlyph.markerHeight,
                      // El VEHÍCULO del conductor, visto desde arriba, igual
                      // que en el mapa del pasajero. Antes aquí salía el icono
                      // de su modo de trabajo —un muñeco de "pasajeros"— que no
                      // tiene nada que ver con lo que conduce: un taxista se
                      // veía en el mapa como un peatón.
                      child: VehicleGlyph(
                        kind: vehicleGlyphKindFor(
                          ref.watch(driverProfileProvider).profile?.vehicleType,
                        ),
                        headingDegrees: _miRumbo,
                      ),
                    ),
                  ],
                ),
            ],
          ),
          // Top bar + opportunity banner
          SafeArea(
            child: Column(
              children: [
                _buildTopBar(serviceType),
                // Sin recargo real no hay banner: no se anuncia una demanda
                // que no existe solo por llenar el hueco.
                if (!_bannerDismissed && oportunidad != null)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(
                      AppConstants.spacingM,
                      0,
                      AppConstants.spacingM,
                      AppConstants.spacingS,
                    ),
                    child: _OpportunityBanner(
                      opportunity: oportunidad,
                      onTap: () {
                        HapticFeedback.selectionClick();
                        setState(() => _showHeatmap = true);
                      },
                      onDismiss: () =>
                          setState(() => _bannerDismissed = true),
                    ),
                  ),
              ],
            ),
          ),
          // Panel inferior ARRASTRABLE (como la app cliente): colapsado deja
          // ver el mapa; se sube para ver servicios, stats e intermunicipal.
          DraggableScrollableSheet(
            minChildSize: _sheetMin,
            initialChildSize: _sheetInitial,
            maxChildSize: _sheetMax,
            snap: true,
            snapSizes: const [_sheetMin, _sheetInitial, _sheetMax],
            builder: (context, scrollController) =>
                _buildBottomPanel(serviceType, scrollController),
          ),
          // Trip request modal
          if (_state.pendingRequest != null)
            _TripRequestModal(
              trip: _state.pendingRequest!,
              workMode: workMode,
              secondsLeft: _state.requestSecondsLeft,
              onAccept: () => _acceptTrip(_state.pendingRequest!),
              onReject: () => _rejectTrip(_state.pendingRequest!),
            ),
        ],
      ),
    );
  }

  Widget _buildTopBar(ServiceType serviceType) {
    // Lo liquidado por el SERVIDOR hoy, igual que Mis ganancias.
    final earnings = ref.watch(
      gananciasDeHoyProvider.select((b) => b.netEarnings),
    );
    return Padding(
      padding: const EdgeInsets.all(AppConstants.spacingM),
      child: Row(
        children: [
          // Menu button (opens drawer)
          Builder(
            builder: (ctx) => _MapActionButton(
              icon: Icons.menu_rounded,
              onTap: () => Scaffold.of(ctx).openDrawer(),
            ),
          ),
          const Spacer(),
          // Píldora de ganancias del día (estilo DiDi): arriba, al centro.
          _EarningsPill(
            amount: earnings,
            onTap: () => context.push('/earnings'),
          ),
          const Spacer(),
          _MapActionButton(
            icon: _showHeatmap
                ? Icons.layers_rounded
                : Icons.layers_outlined,
            onTap: () => unawaited(_alternarDemanda()),
          ),
          const SizedBox(width: AppConstants.spacingS),
          _NotifBell(onTap: () => context.push('/notifications')),
        ],
      ),
    );
  }

  static const _panelBg = Color(0xFF1A1D27);
  static const _panelHandle = Color(0xFF2E3347);
  static const _panelSubText = Color(0xFF94A3B8);
  static const _panelText = Color(0xFFE2E8F0);

  // Tamaños del panel arrastrable (fracción de la pantalla), como la app cliente:
  // colapsado deja el mapa usable; expandido muestra todo el panel.
  static const _sheetMin = 0.30;
  static const _sheetInitial = 0.52;
  static const _sheetMax = 0.92;

  /// Guarda una preferencia de servicio y muestra el error si falla.
  Future<void> _setPref({bool? trips, bool? errands, bool? orders}) async {
    HapticFeedback.selectionClick();
    final error = await ref
        .read(servicePrefsProvider.notifier)
        .set(trips: trips, errands: errands, orders: orders);
    if (error != null && mounted) AppSnackbar.showError(context, error);
  }

  Widget _buildBottomPanel(
    ServiceType serviceType,
    ScrollController scrollController,
  ) {
    final driverStatus = ref.watch(driverStatusProvider);
    final hoy = ref.watch(gananciasDeHoyProvider);

    return Container(
      decoration: const BoxDecoration(
        color: _panelBg,
        borderRadius: BorderRadius.vertical(
          top: Radius.circular(AppConstants.radiusXLarge),
        ),
        boxShadow: [
          BoxShadow(
            color: Color(0x55000000),
            blurRadius: 20,
            offset: Offset(0, -5),
          ),
        ],
      ),
      // El contenido vive dentro del scrollController del sheet: arrastrar el
      // asa sube/baja el panel; con contenido de sobra hace scroll interno.
      child: ListView(
        controller: scrollController,
        padding: EdgeInsets.only(
          left: AppConstants.spacingL,
          right: AppConstants.spacingL,
          top: AppConstants.spacingM,
          // +92: la barra de vidrio flota ENCIMA del panel (extendBody) y el
          // MediaQuery de este context (sobre el Scaffold) no incluye su inset —
          // sin esta compensación el último contenido queda oculto tras la barra.
          bottom: MediaQuery.of(context).padding.bottom + 92,
        ),
        children: [
          // Asa para arrastrar (centrada)
          Center(
            child: Container(
              width: 40,
              height: 4,
              decoration: BoxDecoration(
                color: _panelHandle,
                borderRadius: BorderRadius.circular(2),
              ),
            ),
          ),
          const SizedBox(height: AppConstants.spacingM),

          // ── Kill-switch documental: banner rojo cuando la cuenta está
          // suspendida por documentos vencidos (CTA → renovar en Verificación).
          if (ref.watch(driverProfileProvider
                  .select((s) => s.profile?.complianceStatus)) ==
              'BLOCKED') ...[
            _ComplianceBlockedBanner(
              reason: ref.watch(driverProfileProvider
                  .select((s) => s.profile?.blockedReason)),
              onTap: () => context.push(AppRoutes.verification),
            ),
            const SizedBox(height: AppConstants.spacingM),
          ],

          if (_encargos.isNotEmpty) ...[
            _EncargosEnCursoBanner(n: _encargos.length, onTap: _abrirEncargos),
            const SizedBox(height: AppConstants.spacingM),
          ],

          // El conductor está en línea pero el teléfono aún no da un punto
          // real. Antes se le enviaba al backend el centro de Pamplona: salía
          // en el mapa del cliente parado en el obelisco y el matching lo
          // emparejaba con viajes del centro estando en otro sitio. Ahora no se
          // reporta nada —y por tanto no entra en el despacho—, así que el
          // aviso explica el silencio. Se retira solo al enganchar el GPS.
          if (driverStatus.isOnline &&
              driverStatus.usingFallbackLocation) ...[
            _UbicacionRespaldoBanner(
              onTap: () async {
                await Geolocator.openLocationSettings();
              },
            ),
            const SizedBox(height: AppConstants.spacingM),
          ],

          // Greeting + daily goal
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                // Nombre real del perfil; solo el saludo mientras carga.
                switch (ref.watch(driverProfileProvider
                    .select((s) => s.profile?.fullName))) {
                  final String name when name.trim().isNotEmpty =>
                    '${_greeting()}, ${name.trim().split(' ').first}',
                  _ => _greeting(),
                },
                style: const TextStyle(
                  color: _panelText,
                  fontWeight: FontWeight.w700,
                  fontSize: 16,
                ),
              ),
              if (hoy.trips >= _kDailyTripGoal)
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 4,
                  ),
                  decoration: BoxDecoration(
                    color: AppColors.successContainer,
                    borderRadius: BorderRadius.circular(
                      AppConstants.radiusSmall,
                    ),
                  ),
                  child: const Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        Icons.check_rounded,
                        size: 12,
                        color: AppColors.success,
                      ),
                      SizedBox(width: 2),
                      Text(
                        'Meta lograda',
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                          color: AppColors.success,
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
          const SizedBox(height: 6),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                '${hoy.trips}/$_kDailyTripGoal viajes hoy',
                style: const TextStyle(
                  color: _panelSubText,
                  fontSize: 12,
                ),
              ),
              Text(
                '${((hoy.trips / _kDailyTripGoal) * 100).round().clamp(0, 100)}%',
                style: const TextStyle(
                  color: AppColors.primary,
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: LinearProgressIndicator(
              value: (hoy.trips / _kDailyTripGoal)
                  .clamp(0.0, 1.0),
              minHeight: 6,
              backgroundColor: _panelHandle,
              valueColor: AlwaysStoppedAnimation<Color>(
                hoy.trips >= _kDailyTripGoal
                    ? AppColors.success
                    : AppColors.primary,
              ),
            ),
          ),
          const SizedBox(height: AppConstants.spacingM),

          // Tus servicios: DOS opciones reales (no 4 chips decorativos).
          // Pasajeros = viajes; Encargos = pedidos + paquetes + mandados.
          // El backend RESPETA cada toggle al despachar (service-prefs).
          Row(
            children: [
              Expanded(
                child: _ServiceToggleCard(
                  icon: Icons.people_alt_rounded,
                  label: 'Pasajeros',
                  sublabel: 'Viajes en tu ciudad',
                  color: AppColors.primary,
                  value: ref.watch(
                    servicePrefsProvider.select((s) => s.trips),
                  ),
                  onChanged: (v) => _setPref(trips: v),
                ),
              ),
              const SizedBox(width: AppConstants.spacingM),
              Expanded(
                child: _ServiceToggleCard(
                  icon: Icons.inventory_2_rounded,
                  label: 'Encargos',
                  sublabel: 'Pedidos, paquetes y mandados',
                  color: const Color(0xFFF59E0B),
                  value: ref.watch(
                    servicePrefsProvider
                        .select((s) => s.errands && s.orders),
                  ),
                  onChanged: (v) => _setPref(errands: v, orders: v),
                ),
              ),
            ],
          ),
          const SizedBox(height: AppConstants.spacingM),

          // Stats row
          Row(
            children: [
              _StatCard(
                label: 'Hoy',
                value: DateFormatter.formatRelativeDate(DateTime.now()),
                icon: Icons.calendar_today_outlined,
              ),
              const SizedBox(width: AppConstants.spacingM),
              _StatCard(
                label: 'Ganancias',
                value: CurrencyFormatter.format(hoy.netEarnings),
                icon: Icons.payments_outlined,
                highlight: true,
              ),
              const SizedBox(width: AppConstants.spacingM),
              _StatCard(
                label: 'Viajes',
                value: hoy.trips.toString(),
                icon: Icons.route_rounded,
              ),
            ],
          ),
          const SizedBox(height: AppConstants.spacingM),

          // Viajes por puestos: la carrera compartida dentro de la ciudad, con
          // el número de pasajeros que están esperando por delante. El
          // intermunicipal queda aplazado y se anuncia como próximamente en
          // las preferencias, en vez de ofrecer un servicio que todavía no se
          // opera.
          _PuestosPanelCard(
            onOpen: () => context.push('/pooled-trips'),
          ),
          const SizedBox(height: AppConstants.spacingS),

          // Reservas: viajes que alguien programó para más tarde y que el
          // conductor puede apartar desde ahora. Va en el panel por lo mismo
          // que la tarjeta de arriba — en el menú lateral no lo encontraría.
          ReservasPanelCard(
            key: _reservasKey,
            onOpen: () => context.push('/reservas'),
          ),
          const SizedBox(height: AppConstants.spacingS),

          // Preferencias de servicio: el conductor elige qué solicitudes recibe.
          InkWell(
            onTap: _openServicePrefs,
            borderRadius: BorderRadius.circular(AppConstants.radiusLarge),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 4),
              child: Row(
                children: [
                  const Icon(Icons.tune_rounded,
                      size: 18, color: _panelSubText),
                  const SizedBox(width: 10),
                  const Expanded(
                    child: Text(
                      'Preferencias de servicio',
                      style: TextStyle(
                        color: _panelText,
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  Text(
                    _servicePrefsSummary(),
                    style:
                        const TextStyle(color: _panelSubText, fontSize: 11.5),
                  ),
                  const Icon(Icons.chevron_right_rounded,
                      size: 18, color: _panelSubText),
                ],
              ),
            ),
          ),
          const SizedBox(height: AppConstants.spacingS),

          // Status message
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              AnimatedContainer(
                duration: AppConstants.shortAnimation,
                width: 8,
                height: 8,
                decoration: BoxDecoration(
                  color: _state.isOnline ? AppColors.online : AppColors.offline,
                  shape: BoxShape.circle,
                ),
              ),
              const SizedBox(width: AppConstants.spacingS),
              Flexible(
                child: Text(
                  _state.isOnline
                      ? 'En línea · Recibes las solicitudes que activaste'
                      : 'Desconectado · Conéctate para recibir solicitudes',
                  style: TextStyle(
                    color: _state.isOnline
                        ? AppColors.online
                        : _panelSubText,
                    fontWeight: FontWeight.w500,
                    fontSize: 12,
                  ),
                  textAlign: TextAlign.center,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  String _servicePrefsSummary() {
    final prefs = ref.watch(servicePrefsProvider);
    // El intermunicipal queda APLAZADO: no entra en el resumen porque no se
    // puede activar. Enseñarlo aquí haría buscar un interruptor que está
    // deshabilitado a propósito.
    final active = [
      if (prefs.trips) 'Pasajeros',
      if (prefs.errands && prefs.orders) 'Encargos',
    ];
    if (active.isEmpty) return 'Nada activo';
    if (active.length == 3) return 'Todo activo';
    return active.join(' · ');
  }

  void _openServicePrefs() {
    HapticFeedback.selectionClick();
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: _panelBg,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(
          top: Radius.circular(AppConstants.radiusXLarge),
        ),
      ),
      builder: (ctx) => const _ServicePrefsSheet(),
    );
  }
}

/// Hoja de preferencias de servicio: switches que el backend RESPETA al
/// despachar (matching filtra candidatos por acceptsTrips/Errands/Orders;
/// intermunicipal usa su propio flujo intercityEnabled).
class _ServicePrefsSheet extends ConsumerWidget {
  const _ServicePrefsSheet();

  static const _text = Color(0xFFE2E8F0);
  static const _sub = Color(0xFF94A3B8);

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final prefs = ref.watch(servicePrefsProvider);

    Future<void> showIfError(Future<String?> op) async {
      final error = await op;
      if (error != null && context.mounted) {
        AppSnackbar.showError(context, error);
      }
    }

    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 16, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Preferencias de servicio',
              style: TextStyle(
                color: _text,
                fontSize: 17,
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: 4),
            const Text(
              'Elige qué solicitudes recibes estando en línea. '
              'Cada una la decides tú al momento.',
              style: TextStyle(color: _sub, fontSize: 12.5),
            ),
            const SizedBox(height: 8),
            SwitchListTile(
              value: prefs.trips,
              onChanged: (v) =>
                  showIfError(ref.read(servicePrefsProvider.notifier).set(trips: v)),
              title: const Text('Pasajeros',
                  style: TextStyle(color: _text, fontSize: 14.5)),
              subtitle: const Text('Viajes en tu ciudad',
                  style: TextStyle(color: _sub, fontSize: 11.5)),
              secondary: const Icon(Icons.people_alt_rounded,
                  color: _sub, size: 22),
              contentPadding: EdgeInsets.zero,
            ),
            // Encargos agrupa pedidos + paquetes + mandados: para el conductor
            // es UNA sola decisión (¿llevo cosas además de personas?).
            SwitchListTile(
              value: prefs.errands && prefs.orders,
              onChanged: (v) => showIfError(ref
                  .read(servicePrefsProvider.notifier)
                  .set(errands: v, orders: v)),
              title: const Text('Encargos',
                  style: TextStyle(color: _text, fontSize: 14.5)),
              subtitle: const Text('Pedidos, paquetes y mandados',
                  style: TextStyle(color: _sub, fontSize: 11.5)),
              secondary: const Icon(Icons.inventory_2_rounded,
                  color: _sub, size: 22),
              contentPadding: EdgeInsets.zero,
            ),
            // APLAZADO. Se deja visible y deshabilitado, no se esconde: así se
            // sabe que el servicio viene, y no se ofrece poder activar algo
            // que no se está operando todavía. Para rehabilitarlo basta con
            // devolver el `onChanged` y volver a sumarlo al resumen.
            SwitchListTile(
              value: false,
              onChanged: null,
              title: const Text('Intermunicipal',
                  style: TextStyle(color: _sub, fontSize: 14.5)),
              subtitle: const Text('Próximamente · reservas entre ciudades',
                  style: TextStyle(color: _sub, fontSize: 11.5)),
              secondary:
                  const Icon(Icons.route_rounded, color: _sub, size: 22),
              contentPadding: EdgeInsets.zero,
            ),
            // Encadenar: recibir el siguiente servicio antes de soltar al
            // pasajero. Es lo que evita llegar a un punto y no enterarse de
            // que había una solicitud a dos cuadras. Se puede apagar porque
            // hay quien prefiere cerrar un viaje antes de pensar en el otro.
            SwitchListTile(
              value: prefs.chained,
              onChanged: (v) => showIfError(
                  ref.read(servicePrefsProvider.notifier).set(chained: v)),
              title: const Text('Enlazar servicios',
                  style: TextStyle(color: _text, fontSize: 14.5)),
              subtitle: const Text(
                  'El siguiente servicio al ir llegando a tu destino, y otro '
                  'pedido cercano mientras llevas uno',
                  style: TextStyle(color: _sub, fontSize: 11.5)),
              secondary:
                  const Icon(Icons.bolt_rounded, color: _sub, size: 22),
              contentPadding: EdgeInsets.zero,
            ),
          ],
        ),
      ),
    );
  }
}

// ── Barra de vidrio flotante ─────────────────────────────────────────────────
// Píldora translúcida con blur (estilo Rappi/Instagram). En el conductor no es
// un shell de pestañas: Inicio es esta pantalla y el resto navega con push.

class _GlassNavItem {
  const _GlassNavItem({
    required this.icon,
    required this.label,
    required this.onTap,
    this.active = false,
  });

  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final bool active;
}

class _GlassNavBar extends StatefulWidget {
  const _GlassNavBar({
    required this.items,
    required this.isOnline,
    required this.onConnectTap,
  });

  /// Ítems laterales: el primero a la izquierda y el resto a la derecha del
  /// botón central Conectar/Desconectar (integrado en la píldora, sin flotar).
  final List<_GlassNavItem> items;
  final bool isOnline;
  final VoidCallback onConnectTap;

  @override
  State<_GlassNavBar> createState() => _GlassNavBarState();
}

class _GlassNavBarState extends State<_GlassNavBar> {
  /// Columna (fraccionaria) donde está el dedo mientras arrastra la lupa.
  double? _arrastre;

  List<_GlassNavItem> get items => widget.items;
  bool get isOnline => widget.isOnline;
  VoidCallback get onConnectTap => widget.onConnectTap;

  /// Columnas visuales: [ítem0, Conectar, resto].
  int get _columnas => items.length + 1;

  /// Al soltar, la columna más cercana.
  ///
  /// **Sobre Conectar no pasa nada, a propósito.** Conectarse o desconectarse
  /// cambia si te llegan viajes; que se dispare porque el dedo pasó por encima
  /// al ir de Inicio a Perfil sería el peor accidente posible de esta barra.
  /// Ese botón solo responde al toque.
  void _soltar() {
    final pos = _arrastre;
    setState(() => _arrastre = null);
    if (pos == null) return;
    final columna = pos.round().clamp(0, _columnas - 1);
    if (columna == 1) return;
    final indice = columna == 0 ? 0 : columna - 1;
    if (indice < 0 || indice >= items.length) return;
    if (items[indice].active) return;
    HapticFeedback.selectionClick();
    items[indice].onTap();
  }

  @override
  Widget build(BuildContext context) {
    return envolverHoja(
      context,
      SafeArea(
        minimum: const EdgeInsets.fromLTRB(18, 0, 18, 10),
        child: Container(
          // Sombra fuera del clip: un clip recorta su propia sombra.
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(30),
            boxShadow: [
              BoxShadow(
                color: Colors.black.withValues(alpha: 0.30),
                blurRadius: 24,
                offset: const Offset(0, 8),
              ),
            ],
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(30),
            child: BackdropFilter(
              filter: ImageFilter.blur(sigmaX: 22, sigmaY: 22),
              child: Container(
                height: 66,
                decoration: BoxDecoration(
                  color: const Color(0xFF1A1D27).withValues(alpha: 0.66),
                  borderRadius: BorderRadius.circular(30),
                  border: Border.all(
                    color: Colors.white.withValues(alpha: 0.16),
                  ),
                ),
                child: LayoutBuilder(
                  builder: (context, c) => Stack(
                    children: [
                      // Lupa de vidrio sobre el ítem activo, o bajo el dedo si
                      // alguien la está arrastrando. Columnas visuales:
                      // [ítem0, Conectar, resto]. El botón central ocupa una, así
                      // que el índice del ítem no es la columna: hay que correrlo
                      // una posición a partir del segundo.
                      // (66 de barra − 52 de píldora) / 2 = 7.
                      Builder(builder: (context) {
                        final activeIdx = items.indexWhere((i) => i.active);
                        return LupaVidrio(
                          columnas: _columnas,
                          activa: activeIdx <= 0 ? activeIdx : activeIdx + 1,
                          arrastre: _arrastre,
                        );
                      }),
                      Row(
                        children: [
                          Expanded(child: _buildItem(items[0])),
                          Expanded(child: _buildConnect()),
                          for (final item in items.skip(1))
                            Expanded(child: _buildItem(item)),
                        ],
                      ),
                      // Arrastrar la lupa con el dedo. `translucent` deja que el
                      // toque siga llegando a los botones de abajo: un toque sin
                      // movimiento no es un arrastre horizontal.
                      Positioned.fill(
                        child: GestureDetector(
                          behavior: HitTestBehavior.translucent,
                          onHorizontalDragStart: (d) {
                            HapticFeedback.selectionClick();
                            setState(() => _arrastre = columnaDesdeX(
                                  d.localPosition.dx, c.maxWidth, _columnas,
                                ));
                          },
                          onHorizontalDragUpdate: (d) => setState(
                            () => _arrastre = columnaDesdeX(
                              d.localPosition.dx, c.maxWidth, _columnas,
                            ),
                          ),
                          onHorizontalDragEnd: (_) => _soltar(),
                          onHorizontalDragCancel: _soltar,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// Botón central integrado: círculo compacto dentro de la píldora.
  Widget _buildConnect() {
    return InkWell(
      onTap: () {
        HapticFeedback.mediumImpact();
        onConnectTap();
      },
      borderRadius: BorderRadius.circular(30),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              color: isOnline ? const Color(0xFF2E3347) : AppColors.primary,
              shape: BoxShape.circle,
              border: Border.all(
                color: Colors.white.withValues(alpha: 0.28),
                width: 1.5,
              ),
              boxShadow: [
                BoxShadow(
                  color: (isOnline ? Colors.black : AppColors.primary)
                      .withValues(alpha: 0.45),
                  blurRadius: 10,
                  offset: const Offset(0, 3),
                ),
              ],
            ),
            child: Icon(
              Icons.power_settings_new_rounded,
              color: isOnline ? const Color(0xFFFCA5A5) : Colors.white,
              size: 19,
            ),
          ),
          const SizedBox(height: 2),
          Text(
            isOnline ? 'Desconectar' : 'Conectar',
            style: TextStyle(
              fontSize: 10,
              fontWeight: FontWeight.w800,
              color: isOnline
                  ? const Color(0xFF94A3B8)
                  : AppColors.primary,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildItem(_GlassNavItem item) {
    return InkWell(
      onTap: () {
        HapticFeedback.selectionClick();
        item.onTap();
      },
      borderRadius: BorderRadius.circular(30),
      // El contenido acompaña a la lupa con un empujón mínimo, igual que en la
      // app del cliente: las dos barras son la misma pieza y moverse distinto
      // se nota al pasar de una app a la otra.
      child: AnimatedScale(
        scale: item.active ? 1.06 : 1,
        duration: const Duration(milliseconds: 260),
        curve: Curves.easeOutCubic,
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(
              item.icon,
              size: 23,
              color: item.active ? AppColors.primary : const Color(0xFF94A3B8),
            ),
            const SizedBox(height: 3),
            Text(
              item.label,
              style: TextStyle(
                fontSize: 10,
                fontWeight: item.active ? FontWeight.w800 : FontWeight.w600,
                color:
                    item.active ? AppColors.primary : const Color(0xFF94A3B8),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

// ── Tarjeta de viajes por puestos ────────────────────────────────────────────
// La carrera compartida dentro de la ciudad. Lleva por delante cuántos
// pasajeros están esperando taxi ahora mismo (`pooledDriverProvider.libres`),
// que es el dato que no existía: el tablero vivía en el cajón lateral y sin
// contador, así que el conductor no sabía que había trabajo publicado.

class _PuestosPanelCard extends ConsumerWidget {
  const _PuestosPanelCard({required this.onOpen});

  final VoidCallback onOpen;

  static const _text = Color(0xFFE2E8F0);
  static const _sub = Color(0xFF94A3B8);

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // El intermunicipal queda APLAZADO: se anuncia como próximamente en vez de
    // ofrecer un servicio que todavía no se opera. La movilidad urbana por
    // puestos pasa a ser la protagonista de esta tarjeta.
    final pooled = ref.watch(pooledDriverProvider);

    // LOS PASAJEROS QUE ESTÁN ESPERANDO UN TAXI AHORA. Es el número que hace
    // levantar la vista, y el que no existía: el tablero vivía en el cajón
    // lateral, sin contador, así que el conductor no tenía forma de saber que
    // había trabajo publicado.
    final libres = pooled.libres.length;

    // LAS SALIDAS QUE ÉL PUBLICÓ, y cuánta gente compró.
    //
    // Reportado desde producción: «se aparta una van y no le sale al
    // conductor asignado». La reserva SÍ llegaba a su consulta —comprobado
    // contra la base— pero desde esta tarjeta no había NINGÚN camino hasta
    // ella: los dos botones eran «Solicitudes» (que son las de a demanda,
    // otra cosa) y «Publicar viaje». Sus pasajeros vivían en el menú
    // lateral, bajo un nombre distinto, sin contador. El conductor miraba
    // donde era razonable mirar y ahí no había nada.
    final salidas = pooled.trips
        .where((t) => t.status == PooledTripStatus.open
            || t.status == PooledTripStatus.full
            || t.status == PooledTripStatus.departed)
        .toList();
    final pasajeros = salidas.fold<int>(
      0, (n, t) => n + t.bookings.fold<int>(0, (m, b) => m + b.seatsBooked),
    );

    return Material(
      color: AppColors.intercityBrand.withValues(alpha: 0.16),
      borderRadius: BorderRadius.circular(AppConstants.radiusLarge),
      child: InkWell(
        onTap: onOpen,
        borderRadius: BorderRadius.circular(AppConstants.radiusLarge),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(AppConstants.radiusLarge),
            border: Border.all(
              color: AppColors.intercityBrand.withValues(alpha: 0.45),
            ),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
          Row(
            children: [
              Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(
                  color: AppColors.intercityBrand,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: const Icon(
                  Icons.route_rounded,
                  color: Colors.white,
                  size: 21,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        const Text(
                          'Viajes por puestos',
                          style: TextStyle(
                            color: _text,
                            fontWeight: FontWeight.w800,
                            fontSize: 14,
                          ),
                        ),
                        if (libres > 0) ...[
                          const SizedBox(width: 8),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 7,
                              vertical: 2,
                            ),
                            decoration: BoxDecoration(
                              color: AppColors.error,
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: Text(
                              '$libres',
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 11,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 2),
                    Text(
                      libres > 0
                          ? '$libres ${libres == 1 ? 'pasajero está' : 'pasajeros están'} '
                              'buscando taxi en tu ciudad'
                          : 'Carreras compartidas dentro de tu ciudad',
                      style: const TextStyle(color: _sub, fontSize: 11.5),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          // El acceso al tablero, con el número por delante: es el camino que
          // no existía. Verde cuando hay gente esperando.
          SizedBox(
            width: double.infinity,
            child: FilledButton.icon(
              onPressed: () => context.push('/pooled-trips'),
              icon: const Icon(Icons.groups_rounded, size: 16),
              label: Text(
                libres > 0
                    ? 'Ver $libres ${libres == 1 ? 'viaje' : 'viajes'} para tomar'
                    : 'Ver el tablero',
                style: const TextStyle(fontSize: 12.5),
              ),
              style: FilledButton.styleFrom(
                foregroundColor: colorDeTextoSobre(libres > 0
                    ? AppColors.success
                    : AppColors.intercityBrand.withValues(alpha: 0.45)),
                backgroundColor: libres > 0
                    ? AppColors.success
                    : AppColors.intercityBrand.withValues(alpha: 0.45),
                padding: const EdgeInsets.symmetric(vertical: 9),
              ),
            ),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () => context.push('/pooled-publish'),
                  icon: const Icon(Icons.add_road_rounded, size: 16),
                  label: const Text('Publicar uno', style: TextStyle(fontSize: 12.5)),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: _text,
                    side: BorderSide(color: AppColors.intercityBrand.withValues(alpha: 0.6)),
                    padding: const EdgeInsets.symmetric(vertical: 8),
                  ),
                ),
              ),
            ],
          ),
          // Solo con salidas publicadas: a quien no ha publicado ninguna,
          // una fila más vacía le estorba. Y el número es de PASAJEROS, no
          // de salidas — es el dato que hace levantar la vista.
          if (salidas.isNotEmpty) ...[
            const SizedBox(height: 8),
            SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                onPressed: () => context.push('/pooled-trips'),
                icon: const Icon(Icons.groups_rounded, size: 16),
                label: Text(
                  pasajeros == 0
                      ? 'Mis viajes (${salidas.length}) · sin pasajeros aún'
                      : 'Mis viajes · $pasajeros '
                          '${pasajeros == 1 ? 'pasajero' : 'pasajeros'}',
                  style: const TextStyle(fontSize: 12.5),
                ),
                style: FilledButton.styleFrom(
                  foregroundColor: colorDeTextoSobre(pasajeros > 0
                      ? AppColors.success
                      : AppColors.intercityBrand.withValues(alpha: 0.35)),
                  backgroundColor: pasajeros > 0
                      ? AppColors.success
                      : AppColors.intercityBrand.withValues(alpha: 0.35),
                  padding: const EdgeInsets.symmetric(vertical: 8),
                ),
              ),
            ),
          ],
            ],
          ),
        ),
      ),
    );
  }
}

// ── Tarjeta-toggle de servicio (Pasajeros / Encargos) ───────────────────────
// Dos opciones reales conectadas a service-prefs: el backend respeta cada
// toggle al despachar. Reemplaza el selector de "enfoque" de 4 chips.

class _ServiceToggleCard extends StatelessWidget {
  const _ServiceToggleCard({
    required this.icon,
    required this.label,
    required this.sublabel,
    required this.color,
    required this.value,
    required this.onChanged,
  });

  final IconData icon;
  final String label;
  final String sublabel;
  final Color color;
  final bool value;
  final ValueChanged<bool> onChanged;

  static const _text = Color(0xFFE2E8F0);
  static const _sub = Color(0xFF94A3B8);
  static const _offBg = Color(0xFF232736);

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: () => onChanged(!value),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 200),
        curve: Curves.easeOut,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: value ? color.withValues(alpha: 0.16) : _offBg,
          borderRadius: BorderRadius.circular(AppConstants.radiusLarge),
          border: Border.all(
            color: value
                ? color.withValues(alpha: 0.55)
                : Colors.white.withValues(alpha: 0.06),
          ),
        ),
        child: Row(
          children: [
            Container(
              width: 34,
              height: 34,
              decoration: BoxDecoration(
                color: value ? color : _offBg,
                borderRadius: BorderRadius.circular(10),
                border: value
                    ? null
                    : Border.all(color: Colors.white.withValues(alpha: 0.10)),
              ),
              child: Icon(
                icon,
                size: 19,
                color: value ? Colors.white : _sub,
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    label,
                    style: TextStyle(
                      color: value ? _text : _sub,
                      fontWeight: FontWeight.w800,
                      fontSize: 13.5,
                    ),
                  ),
                  Text(
                    value ? sublabel : 'Desactivado',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(color: _sub, fontSize: 10),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

// ── Opportunity banner ───────────────────────────────────────────────────────

class _Opportunity {
  const _Opportunity({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.color,
    required this.badge,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final Color color;
  final String badge;
}

class _OpportunityBanner extends StatelessWidget {
  const _OpportunityBanner({
    required this.opportunity,
    required this.onTap,
    required this.onDismiss,
  });

  final _Opportunity opportunity;
  final VoidCallback onTap;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final isDark = theme.brightness == Brightness.dark;

    return Material(
      color: isDark ? AppColors.surfaceDark : AppColors.surfaceLight,
      borderRadius: BorderRadius.circular(AppConstants.radiusLarge),
      elevation: 3,
      shadowColor: AppColors.shadowMedium,
      child: InkWell(
        borderRadius: BorderRadius.circular(AppConstants.radiusLarge),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: AppConstants.spacingM,
            vertical: AppConstants.spacingS + 2,
          ),
          child: Row(
            children: [
              Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(
                  color: opportunity.color.withValues(alpha: 0.14),
                  shape: BoxShape.circle,
                ),
                child: Icon(
                  opportunity.icon,
                  color: opportunity.color,
                  size: 20,
                ),
              ),
              const SizedBox(width: AppConstants.spacingS),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Row(
                      children: [
                        Flexible(
                          child: Text(
                            opportunity.title,
                            style: theme.textTheme.bodyMedium?.copyWith(
                              fontWeight: FontWeight.w700,
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        const SizedBox(width: 6),
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 6,
                            vertical: 1,
                          ),
                          decoration: BoxDecoration(
                            color: opportunity.color,
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Text(
                            opportunity.badge,
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 10,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                        ),
                      ],
                    ),
                    Text(
                      opportunity.subtitle,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: AppColors.textSecondary,
                        fontSize: 11,
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ],
                ),
              ),
              GestureDetector(
                onTap: onDismiss,
                behavior: HitTestBehavior.opaque,
                child: const Padding(
                  padding: EdgeInsets.all(4),
                  child: Icon(
                    Icons.close_rounded,
                    size: 18,
                    color: AppColors.textTertiary,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

// ── Drawer ───────────────────────────────────────────────────────────────────

class _AppDrawer extends ConsumerWidget {
  const _AppDrawer({
    required this.selectedServiceType,
    required this.isOnline,
  });

  final ServiceType selectedServiceType;
  final bool isOnline;

  static String _initials(String? fullName) {
    final parts = (fullName ?? '').trim().split(RegExp(r'\s+'))
      ..removeWhere((p) => p.isEmpty);
    if (parts.isEmpty) return '·';
    final first = parts.first[0];
    final last = parts.length > 1 ? parts.last[0] : '';
    return '$first$last'.toUpperCase();
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final isDark = theme.brightness == Brightness.dark;
    final themeDark = ref.watch(
      themeProvider.select((m) => m == ThemeMode.dark),
    );
    // Identidad real del conductor (perfil del backend); mientras carga se
    // muestra un encabezado neutro, nunca datos de demostración.
    final profile = ref.watch(driverProfileProvider).profile;

    return Drawer(
      backgroundColor:
          isDark ? AppColors.surfaceDark : AppColors.surfaceLight,
      child: SafeArea(
        child: Column(
          children: [
            // ── Header ─────────────────────────────────────────────
            InkWell(
              onTap: () {
                Navigator.of(context).pop();
                context.push('/profile');
              },
              child: Padding(
                padding: const EdgeInsets.all(AppConstants.spacingL),
                child: Row(
                  children: [
                    Stack(
                      children: [
                        Container(
                          width: 54,
                          height: 54,
                          decoration: const BoxDecoration(
                            color: AppColors.primary,
                            shape: BoxShape.circle,
                          ),
                          clipBehavior: Clip.antiAlias,
                          child: profile?.photoUrl != null
                              ? Image.network(
                                  ApiConfig.resolveUrl(profile!.photoUrl!),
                                  fit: BoxFit.cover,
                                  errorBuilder: (_, __, ___) => Center(
                                    child: Text(
                                      _initials(profile?.fullName),
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontSize: 20,
                                        fontWeight: FontWeight.w800,
                                      ),
                                    ),
                                  ),
                                )
                              : Center(
                                  child: Text(
                                    _initials(profile?.fullName),
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontSize: 20,
                                      fontWeight: FontWeight.w800,
                                    ),
                                  ),
                                ),
                        ),
                        Positioned(
                          right: 2,
                          bottom: 2,
                          child: Container(
                            width: 14,
                            height: 14,
                            decoration: BoxDecoration(
                              color: isOnline
                                  ? AppColors.online
                                  : AppColors.offline,
                              shape: BoxShape.circle,
                              border: Border.all(
                                color: isDark
                                    ? AppColors.surfaceDark
                                    : Colors.white,
                                width: 2,
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(width: AppConstants.spacingM),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            profile?.fullName ?? 'Tu perfil',
                            style: theme.textTheme.titleMedium
                                ?.copyWith(fontWeight: FontWeight.w700),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          const SizedBox(height: 2),
                          if (profile == null)
                            Text(
                              'Completa tu registro',
                              style: theme.textTheme.bodySmall?.copyWith(
                                color: AppColors.textTertiary,
                              ),
                            )
                          else
                            Row(
                              children: [
                                const Icon(
                                  Icons.star_rounded,
                                  color: AppColors.star,
                                  size: 14,
                                ),
                                const SizedBox(width: 2),
                                Text(
                                  profile.rating?.toStringAsFixed(2) ??
                                      'Nuevo',
                                  style: theme.textTheme.bodySmall
                                      ?.copyWith(
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                const SizedBox(width: 4),
                                Text(
                                  '· ${profile.totalTrips} viajes',
                                  style: theme.textTheme.bodySmall
                                      ?.copyWith(
                                    color: AppColors.textTertiary,
                                  ),
                                ),
                              ],
                            ),
                        ],
                      ),
                    ),
                    const Icon(
                      Icons.chevron_right_rounded,
                      color: AppColors.textSecondary,
                    ),
                  ],
                ),
              ),
            ),
            Divider(
              height: 1,
              color:
                  isDark ? AppColors.outlineDark : AppColors.outlineLight,
            ),
            // ── Navigation items ────────────────────────────────────
            Expanded(
              child: ListView(
                padding: const EdgeInsets.only(
                  bottom: AppConstants.spacingS,
                ),
                children: [
                  _DrawerSection(label: 'VIAJES'),
                  _DrawerItem(
                    icon: Icons.home_rounded,
                    label: 'Inicio',
                    iconColor: AppColors.primary,
                    onTap: () => Navigator.of(context).pop(),
                  ),
                  _DrawerItem(
                    icon: Icons.history_rounded,
                    label: 'Historial de viajes',
                    iconColor: const Color(0xFF1565C0),
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/trip-history');
                    },
                  ),
                  _DrawerItem(
                    icon: Icons.event_available_rounded,
                    label: 'Reservas',
                    iconColor: const Color(0xFF38BDF8),
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/reservas');
                    },
                  ),
                  _DrawerItem(
                    icon: Icons.local_shipping_rounded,
                    label: 'Mis fletes de carga',
                    iconColor: const Color(0xFFF59E0B),
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/freights');
                    },
                  ),
                  _DrawerItem(
                    icon: Icons.assignment_outlined,
                    label: 'Remitos de mercancía',
                    iconColor: const Color(0xFF0EA5E9),
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/remitos');
                    },
                  ),
                  _DrawerItem(
                    icon: Icons.star_rounded,
                    label: 'Calificaciones',
                    iconColor: AppColors.star,
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/ratings');
                    },
                  ),
                  _DrawerItem(
                    icon: Icons.workspace_premium_rounded,
                    label: 'ZIPA Pro',
                    iconColor: const Color(0xFF0EA5E9),
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/pro');
                    },
                  ),
                  _DrawerItem(
                    icon: Icons.groups_rounded,
                    label: 'Viajes compartidos',
                    iconColor: const Color(0xFF1E3A8A),
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/pooled-trips');
                    },
                  ),
                  _DrawerItem(
                    icon: Icons.route_rounded,
                    label: 'Intermunicipal',
                    iconColor: const Color(0xFF1E3A8A),
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/intercity-requests');
                    },
                  ),
                  _DrawerItem(
                    icon: Icons.verified_user_rounded,
                    label: 'Verificación',
                    iconColor: const Color(0xFF00C853),
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/verification');
                    },
                  ),
                  _DrawerSection(label: 'FINANZAS'),
                  _DrawerItem(
                    icon: Icons.monetization_on_rounded,
                    label: 'Ganancias',
                    iconColor: const Color(0xFF00897B),
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/earnings');
                    },
                  ),
                  _DrawerItem(
                    icon: Icons.account_balance_wallet_rounded,
                    label: 'Billetera',
                    iconColor: const Color(0xFF7B1FA2),
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/wallet');
                    },
                  ),
                  _DrawerItem(
                    icon: Icons.local_offer_rounded,
                    label: 'Promociones',
                    iconColor: const Color(0xFFE65100),
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/promotions');
                    },
                  ),
                  _DrawerSection(label: 'HERRAMIENTAS'),
                  _DrawerItem(
                    icon: Icons.bar_chart_rounded,
                    label: 'Rendimiento',
                    iconColor: const Color(0xFF283593),
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/performance');
                    },
                  ),
                  _DrawerItem(
                    icon: Icons.folder_rounded,
                    label: 'Mis documentos',
                    iconColor: const Color(0xFF01579B),
                    onTap: () {
                      Navigator.of(context).pop();
                      // Pantalla real de verificación (sube documentos al
                      // backend); la antigua /documents era una simulación.
                      context.push('/verification');
                    },
                  ),
                  _DrawerItem(
                    icon: Icons.shield_rounded,
                    label: 'Centro de seguridad',
                    iconColor: AppColors.error,
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/safety');
                    },
                  ),
                  _DrawerSection(label: 'CUENTA'),
                  _DrawerItem(
                    icon: Icons.person_outline_rounded,
                    label: 'Mi perfil',
                    iconColor: const Color(0xFF2E7D32),
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/profile');
                    },
                  ),
                  _DrawerItem(
                    icon: Icons.help_outline_rounded,
                    label: 'Soporte y FAQ',
                    iconColor: const Color(0xFF37474F),
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/support');
                    },
                  ),
                  _DrawerItem(
                    icon: Icons.settings_outlined,
                    label: 'Configuración',
                    iconColor: const Color(0xFF4A148C),
                    onTap: () {
                      Navigator.of(context).pop();
                      context.push('/settings');
                    },
                  ),
                  Divider(
                    color: isDark
                        ? AppColors.outlineDark
                        : AppColors.outlineLight,
                    indent: AppConstants.spacingM,
                    endIndent: AppConstants.spacingM,
                  ),
                  ListTile(
                    leading: Container(
                      width: 38,
                      height: 38,
                      decoration: BoxDecoration(
                        color: const Color(0xFF546E7A)
                            .withValues(alpha: 0.12),
                        borderRadius: BorderRadius.circular(
                          AppConstants.radiusSmall,
                        ),
                      ),
                      child: const Icon(
                        Icons.dark_mode_rounded,
                        size: 20,
                        color: Color(0xFF546E7A),
                      ),
                    ),
                    title: Text(
                      'Modo oscuro',
                      style: theme.textTheme.bodyMedium?.copyWith(
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                    trailing: Switch.adaptive(
                      value: themeDark,
                      onChanged: (v) => ref
                          .read(themeProvider.notifier)
                          .setDark(dark: v),
                      activeTrackColor: AppColors.primary,
                    ),
                    horizontalTitleGap: 12,
                  ),
                  _DrawerItem(
                    icon: Icons.logout_rounded,
                    label: 'Cerrar sesión',
                    iconColor: AppColors.error,
                    isAccent: true,
                    onTap: () async {
                      // Solo navegaba: la sesión seguía viva en el secure
                      // storage y el router devolvía al home. Hay que borrarla.
                      Navigator.of(context).pop();
                      await ref.read(authProvider.notifier).logout();
                      if (context.mounted) context.go('/login');
                    },
                  ),
                ],
              ),
            ),
            // Versión + build de CI: permite saber con una mirada qué versión
            // corre el teléfono (mismo rol que el commit en /health).
            Padding(
              padding: const EdgeInsets.all(AppConstants.spacingM),
              child: Text(
                'ZIPA Conductor v${AppConstants.appVersion} · build $kBuildTag',
                style: theme.textTheme.bodySmall
                    ?.copyWith(color: AppColors.textTertiary),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _DrawerSection extends StatelessWidget {
  const _DrawerSection({required this.label});
  final String label;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(
        AppConstants.spacingL,
        AppConstants.spacingM,
        AppConstants.spacingL,
        AppConstants.spacingXS,
      ),
      child: Text(
        label,
        style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: AppColors.textTertiary,
              fontWeight: FontWeight.w700,
              letterSpacing: 0.8,
            ),
      ),
    );
  }
}

class _DrawerItem extends StatelessWidget {
  const _DrawerItem({
    required this.icon,
    required this.label,
    required this.onTap,
    required this.iconColor,
    this.isAccent = false,
  });

  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final Color iconColor;
  final bool isAccent;

  @override
  Widget build(BuildContext context) {
    final labelColor =
        isAccent ? iconColor : context.textPrimaryColor;
    return ListTile(
      leading: Container(
        width: 38,
        height: 38,
        decoration: BoxDecoration(
          color: iconColor.withValues(alpha: 0.12),
          borderRadius:
              BorderRadius.circular(AppConstants.radiusSmall),
        ),
        child: Icon(icon, size: 20, color: iconColor),
      ),
      title: Text(
        label,
        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              fontWeight: FontWeight.w500,
              color: labelColor,
            ),
      ),
      onTap: onTap,
      horizontalTitleGap: 12,
    );
  }
}

// ── Sub-widgets ─────────────────────────────────────────────────────────────

/// Píldora de ganancias del día (estilo DiDi): flotante, arriba al centro.
/// Toca → pantalla de ganancias reales.
class _EarningsPill extends StatelessWidget {
  const _EarningsPill({required this.amount, required this.onTap});

  final double amount;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: const Color(0xEE10131C),
      borderRadius: BorderRadius.circular(24),
      child: InkWell(
        onTap: () {
          HapticFeedback.selectionClick();
          onTap();
        },
        borderRadius: BorderRadius.circular(24),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(24),
            border: Border.all(color: Colors.white.withValues(alpha: 0.10)),
            boxShadow: [
              BoxShadow(
                color: Colors.black.withValues(alpha: 0.35),
                blurRadius: 14,
                offset: const Offset(0, 4),
              ),
            ],
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                CurrencyFormatter.format(amount),
                style: const TextStyle(
                  color: Colors.white,
                  fontWeight: FontWeight.w800,
                  fontSize: 16,
                ),
              ),
              const SizedBox(width: 6),
              const Icon(
                Icons.keyboard_arrow_down_rounded,
                color: Colors.white70,
                size: 18,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _MapActionButton extends StatelessWidget {
  const _MapActionButton({
    required this.icon,
    required this.onTap,
  });

  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Theme.of(context).cardColor,
      borderRadius: BorderRadius.circular(AppConstants.radiusCircular),
      elevation: 2,
      shadowColor: AppColors.shadow,
      child: InkWell(
        borderRadius: BorderRadius.circular(AppConstants.radiusCircular),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(AppConstants.spacingS + 2),
          // El círculo usa Theme.of(context).cardColor (adapta a oscuro); el
          // ícono debe adaptarse igual o queda oscuro sobre oscuro (invisible).
          child: Icon(icon, size: 22, color: context.textPrimaryColor),
        ),
      ),
    );
  }
}

class _NotifBell extends ConsumerWidget {
  const _NotifBell({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final unread = ref.watch(
      notificationProvider.select(
        (list) => list.where((n) => !n.isRead).length,
      ),
    );

    return Stack(
      clipBehavior: Clip.none,
      children: [
        _MapActionButton(
          icon: unread > 0
              ? Icons.notifications_rounded
              : Icons.notifications_outlined,
          onTap: onTap,
        ),
        if (unread > 0)
          Positioned(
            top: -4,
            right: -4,
            child: Container(
              padding: const EdgeInsets.all(3),
              decoration: const BoxDecoration(
                color: AppColors.error,
                shape: BoxShape.circle,
              ),
              constraints: const BoxConstraints(minWidth: 18, minHeight: 18),
              child: Text(
                unread > 9 ? '9+' : '$unread',
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 10,
                  fontWeight: FontWeight.w700,
                  height: 1,
                ),
                textAlign: TextAlign.center,
              ),
            ),
          ),
      ],
    );
  }
}

class _StatCard extends StatelessWidget {
  const _StatCard({
    required this.label,
    required this.value,
    required this.icon,
    this.highlight = false,
  });

  final String label;
  final String value;
  final IconData icon;
  final bool highlight;

  static const _cardBg = Color(0xFF252836);
  static const _highlightBg = Color(0x1A3B82F6);
  static const _borderColor = Color(0xFF2E3347);
  static const _subText = Color(0xFF94A3B8);
  static const _textColor = Color(0xFFE2E8F0);

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(
          horizontal: AppConstants.spacingS,
          vertical: AppConstants.spacingS,
        ),
        decoration: BoxDecoration(
          color: highlight ? _highlightBg : _cardBg,
          borderRadius: BorderRadius.circular(AppConstants.radiusMedium),
          border: highlight
              ? Border.all(color: AppColors.primary.withValues(alpha: 0.3))
              : Border.all(color: _borderColor),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(
              icon,
              size: 16,
              color: highlight ? AppColors.primary : _subText,
            ),
            const SizedBox(height: 2),
            Text(
              value,
              style: TextStyle(
                fontWeight: FontWeight.w700,
                color: highlight ? AppColors.primary : _textColor,
                fontSize: 13,
              ),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            Text(
              label,
              style: const TextStyle(
                color: _subText,
                fontSize: 10,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Modal que aparece cuando llega una solicitud de viaje nueva.
class _TripRequestModal extends StatelessWidget {
  const _TripRequestModal({
    required this.trip,
    required this.workMode,
    required this.secondsLeft,
    required this.onAccept,
    required this.onReject,
  });

  final TripRequestEntity trip;
  final WorkMode workMode;
  final int secondsLeft;
  final VoidCallback onAccept;
  final VoidCallback onReject;

  /// Sin puntos reales no se pinta mapa: uno centrado en (0,0) —o en un centro
  /// de ciudad por defecto— enseñaría un trayecto que no es el de esta oferta.
  bool _tieneCoordenadas(TripRequestEntity t) =>
      t.origin.latitude.abs() > 0.01 &&
      t.origin.longitude.abs() > 0.01 &&
      t.destination.latitude.abs() > 0.01 &&
      t.destination.longitude.abs() > 0.01;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final progress = secondsLeft / AppConstants.tripRequestTimeoutSeconds;

    return Positioned.fill(
      child: GestureDetector(
        // A propósito vacío: absorbe los toques para que no atraviesen la
        // oferta y lleguen al mapa de detrás. No es un botón sin cablear.
        onTap: () {},
        child: ColoredBox(
          color: AppColors.overlay,
          child: SafeArea(
            child: Align(
              alignment: Alignment.bottomCenter,
              child: Padding(
                padding: const EdgeInsets.all(AppConstants.spacingM),
                child: Card(
                  shape: RoundedRectangleBorder(
                    borderRadius:
                        BorderRadius.circular(AppConstants.radiusXLarge),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.all(AppConstants.spacingL),
                    // El contenido se DESPLAZA y los botones quedan fijos
                    // abajo. Con mapa, mandado con su lista y paradas, la
                    // oferta mide más que la pantalla de un iPhone, y como
                    // era una columna sin desplazamiento los botones se
                    // salían por abajo: el conductor veía la oferta y no
                    // podía aceptarla.
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Flexible(
                          child: SingleChildScrollView(
                            child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        // Qué servicio se está ofreciendo. Antes aquí salía
                        // el MODO DE TRABAJO del propio conductor ("Pasajeros"),
                        // que no dice nada de la solicitud: desde que el
                        // pasajero elige categoría, un taxi y un particular se
                        // cobran distinto —el taxi por decreto municipal— y el
                        // conductor tiene derecho a saber qué acepta. Si la
                        // solicitud no trae servicio, se cae al modo de antes.
                        Align(
                          alignment: Alignment.centerLeft,
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: AppConstants.spacingS,
                                  vertical: 4,
                                ),
                                decoration: BoxDecoration(
                                  color: workMode.containerColor,
                                  borderRadius: BorderRadius.circular(
                                      AppConstants.radiusSmall),
                                ),
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Icon(workMode.icon,
                                        size: 12, color: workMode.color),
                                    const SizedBox(width: 4),
                                    Text(
                                      trip.servicioEtiqueta ??
                                          workMode.displayName,
                                      style: TextStyle(
                                        fontSize: 11,
                                        fontWeight: FontWeight.w700,
                                        color: workMode.color,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              if (trip.avisoDePago != null) ...[
                                const SizedBox(width: 6),
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: AppConstants.spacingS,
                                    vertical: 4,
                                  ),
                                  decoration: BoxDecoration(
                                    color: AppColors.warningContainer,
                                    borderRadius: BorderRadius.circular(
                                        AppConstants.radiusSmall),
                                  ),
                                  child: Text(
                                    trip.avisoDePago!,
                                    style: const TextStyle(
                                      fontSize: 11,
                                      fontWeight: FontWeight.w700,
                                      color: AppColors.warning,
                                    ),
                                  ),
                                ),
                              ],
                              if (trip.tarifaRegulada) ...[
                                const SizedBox(width: 6),
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: AppConstants.spacingS,
                                    vertical: 4,
                                  ),
                                  decoration: BoxDecoration(
                                    color: AppColors.surfaceVariantLight,
                                    borderRadius: BorderRadius.circular(
                                        AppConstants.radiusSmall),
                                  ),
                                  child: const Text(
                                    'Tarifa autorizada',
                                    style: TextStyle(
                                      fontSize: 11,
                                      fontWeight: FontWeight.w700,
                                      color: AppColors.textSecondary,
                                    ),
                                  ),
                                ),
                              ],
                            ],
                          ),
                        ),
                        // POR DÓNDE PASA. Va junto a las direcciones y no
                        // en el mapa: un desvío puede ser el motivo para no
                        // aceptar, y en quince segundos nadie interpreta una
                        // línea torcida.
                        if (trip.stops.isNotEmpty) ...[
                          const SizedBox(height: AppConstants.spacingS),
                          Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Icon(Icons.alt_route_rounded,
                                  size: 15, color: AppColors.warning),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  'Pasa por: ${trip.stops.map((s) => s.nombre).join(' · ')}',
                                  style: const TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w600,
                                    color: AppColors.warning,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ],
                        // La indicación del pasajero, ANTES de aceptar: «estoy
                        // en el tercer piso con dos maletas» cambia el viaje.
                        if (trip.passengerNote != null) ...[
                          const SizedBox(height: AppConstants.spacingS),
                          NotaDelPasajero(nota: trip.passengerNote!),
                        ],
                        const SizedBox(height: AppConstants.spacingM),
                        // POR DÓNDE VA EL VIAJE, antes de aceptar.
                        //
                        // Hasta ahora el conductor solo veía dos direcciones
                        // escritas y el trayecto no aparecía hasta DESPUÉS de
                        // aceptar, cuando ya no podía echarse atrás. Decidir a
                        // ciegas en quince segundos es lo que hace que se
                        // acepten carreras que no convienen y se cancelen
                        // después, que es lo peor para el pasajero.
                        if (_tieneCoordenadas(trip)) ...[
                          ClipRRect(
                            borderRadius:
                                BorderRadius.circular(AppConstants.radiusMedium),
                            child: FreightRouteMap(
                              originLat: trip.origin.latitude,
                              originLng: trip.origin.longitude,
                              destLat: trip.destination.latitude,
                              destLng: trip.destination.longitude,
                              height: 148,
                            ),
                          ),
                          const SizedBox(height: AppConstants.spacingM),
                        ],
                        // Detalle del mandado (solo en modo Mandado)
                        if (trip.isErrand) ...[
                          _ErrandRequestCard(errand: trip.errand!),
                          const SizedBox(height: AppConstants.spacingM),
                        ],
                        // Passenger header
                        Row(
                          children: [
                            const Icon(
                              Icons.person_pin_circle_rounded,
                              color: AppColors.primary,
                              size: 32,
                            ),
                            const SizedBox(width: AppConstants.spacingS),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      Flexible(
                                        child: Text(
                                          trip.passenger.name,
                                          style: theme.textTheme.titleMedium
                                              ?.copyWith(
                                                  fontWeight: FontWeight.w700),
                                          overflow: TextOverflow.ellipsis,
                                        ),
                                      ),
                                      if (trip.passenger.verified) ...[
                                        const SizedBox(width: 6),
                                        Container(
                                          padding: const EdgeInsets.symmetric(
                                              horizontal: 7, vertical: 2),
                                          decoration: BoxDecoration(
                                            color: AppColors.success
                                                .withValues(alpha: 0.14),
                                            borderRadius:
                                                BorderRadius.circular(20),
                                          ),
                                          child: const Row(
                                            mainAxisSize: MainAxisSize.min,
                                            children: [
                                              Icon(Icons.verified_rounded,
                                                  size: 13,
                                                  color: AppColors.success),
                                              SizedBox(width: 3),
                                              Text('Verificado',
                                                  style: TextStyle(
                                                      fontSize: 10.5,
                                                      fontWeight:
                                                          FontWeight.w700,
                                                      color:
                                                          AppColors.success)),
                                            ],
                                          ),
                                        ),
                                      ],
                                    ],
                                  ),
                                  Row(
                                    children: [
                                      const Icon(Icons.star_rounded,
                                          color: AppColors.star, size: 14),
                                      const SizedBox(width: 2),
                                      Text(
                                        trip.passenger.rating
                                                ?.toStringAsFixed(1) ??
                                            'Nuevo',
                                        style: theme.textTheme.bodySmall,
                                      ),
                                    ],
                                  ),
                                ],
                              ),
                            ),
                            // Countdown
                            Stack(
                              alignment: Alignment.center,
                              children: [
                                SizedBox(
                                  width: 44,
                                  height: 44,
                                  child: CircularProgressIndicator(
                                    value: progress,
                                    strokeWidth: 3,
                                    backgroundColor: AppColors.outlineLight,
                                    color: progress > 0.4
                                        ? AppColors.primary
                                        : AppColors.warning,
                                  ),
                                ),
                                Text(
                                  '$secondsLeft',
                                  style: theme.textTheme.titleSmall
                                      ?.copyWith(fontWeight: FontWeight.w700),
                                ),
                              ],
                            ),
                          ],
                        ),
                        const Divider(height: AppConstants.spacingL),
                        _RouteRow(
                          icon: Icons.radio_button_checked_rounded,
                          color: AppColors.pickupMarker,
                          label: trip.isErrand ? 'Hacer en' : 'Origen',
                          address: trip.origin.address,
                        ),
                        const SizedBox(height: AppConstants.spacingS),
                        _RouteRow(
                          icon: Icons.location_on_rounded,
                          color: AppColors.destinationMarker,
                          label: trip.isErrand ? 'Entregar a' : 'Destino',
                          address: trip.destination.address,
                        ),
                        const Divider(height: AppConstants.spacingL),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            _FareChip(
                              label: 'Distancia',
                              value:
                                  '${trip.distanceKm.toStringAsFixed(1)} km',
                              icon: Icons.straighten_rounded,
                            ),
                            _FareChip(
                              label: 'Duración',
                              value: '~${trip.durationMinutes} min',
                              icon: Icons.access_time_rounded,
                            ),
                            _FareChip(
                              label: 'Ganancia',
                              value: CurrencyFormatter.format(
                                  trip.estimatedFare),
                              icon: Icons.payments_outlined,
                              highlight: true,
                            ),
                          ],
                        ),
                      ],
                            ),
                          ),
                        ),
                        const SizedBox(height: AppConstants.spacingL),
                        Row(
                          children: [
                            Expanded(
                              child: OutlinedButton(
                                onPressed: onReject,
                                child: const Text('Rechazar'),
                              ),
                            ),
                            const SizedBox(width: AppConstants.spacingM),
                            Expanded(
                              flex: 2,
                              child: ElevatedButton(
                                onPressed: onAccept,
                                child: Text(trip.isOrder
                                    ? 'Aceptar pedido'
                                    : trip.isErrand
                                        ? 'Aceptar mandado'
                                        : 'Aceptar viaje'),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _RouteRow extends StatelessWidget {
  const _RouteRow({
    required this.icon,
    required this.color,
    required this.label,
    required this.address,
  });

  final IconData icon;
  final Color color;
  final String label;
  final String address;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Row(
      children: [
        Icon(icon, color: color, size: 18),
        const SizedBox(width: AppConstants.spacingS),
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              label,
              style: theme.textTheme.bodySmall?.copyWith(
                  color: AppColors.textSecondary, fontSize: 10),
            ),
            Text(
              address,
              style:
                  theme.textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w500),
            ),
          ],
        ),
      ],
    );
  }
}

class _FareChip extends StatelessWidget {
  const _FareChip({
    required this.label,
    required this.value,
    required this.icon,
    this.highlight = false,
  });

  final String label;
  final String value;
  final IconData icon;
  final bool highlight;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Column(
      children: [
        Icon(
          icon,
          size: 18,
          color: highlight ? AppColors.primary : context.textSecondaryColor,
        ),
        const SizedBox(height: 2),
        Text(
          value,
          style: theme.textTheme.bodySmall?.copyWith(
            fontWeight: FontWeight.w700,
            color: highlight ? AppColors.primary : context.textPrimaryColor,
          ),
        ),
        Text(
          label,
          style: theme.textTheme.bodySmall?.copyWith(
            color: context.textSecondaryColor,
            fontSize: 10,
          ),
        ),
      ],
    );
  }
}

/// Tarjeta que muestra el detalle del mandado dentro de la solicitud
/// entrante: categoría, descripción en lenguaje natural, presupuesto
/// autorizado para compras y notas del cliente.
class _ErrandRequestCard extends StatelessWidget {
  const _ErrandRequestCard({required this.errand});

  final ErrandDetails errand;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final accent = errand.category.color;

    return Container(
      padding: const EdgeInsets.all(AppConstants.spacingM),
      decoration: BoxDecoration(
        color: accent.withValues(alpha: 0.06),
        borderRadius: BorderRadius.circular(AppConstants.radiusMedium),
        border: Border.all(color: accent.withValues(alpha: 0.25)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                padding: const EdgeInsets.all(7),
                decoration: BoxDecoration(
                  color: accent.withValues(alpha: 0.14),
                  borderRadius: BorderRadius.circular(9),
                ),
                child: Icon(errand.category.icon, size: 17, color: accent),
              ),
              const SizedBox(width: 10),
              Text(
                errand.category.label,
                style: TextStyle(
                  fontWeight: FontWeight.w700,
                  fontSize: 14,
                  color: accent,
                ),
              ),
              const Spacer(),
              if (errand.hasBudget)
                Container(
                  padding: const EdgeInsets.symmetric(
                      horizontal: 8, vertical: 4),
                  decoration: BoxDecoration(
                    color: accent,
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    'Hasta ${CurrencyFormatter.format(errand.purchaseBudget!)}',
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 10),
          Text(
            errand.description,
            style: theme.textTheme.bodyMedium?.copyWith(
              height: 1.35,
              // Del TEMA y no fijo: la oferta va sobre una tarjeta oscura en
              // modo oscuro, y con el oscuro fijo la lista de la compra era
              // texto negro sobre fondo negro.
              color: context.textPrimaryColor,
            ),
          ),
          if (errand.notes != null) ...[
            const SizedBox(height: 8),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(Icons.sticky_note_2_rounded,
                    size: 14, color: context.textSecondaryColor),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    errand.notes!,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: context.textSecondaryColor,
                      fontStyle: FontStyle.italic,
                    ),
                  ),
                ),
              ],
            ),
          ],
          if (errand.hasBudget) ...[
            const SizedBox(height: 10),
            Row(
              children: [
                Icon(Icons.account_balance_wallet_rounded,
                    size: 13, color: accent),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    'El cliente paga las compras aparte. '
                    'Guarda el comprobante.',
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: AppColors.textSecondary,
                      fontSize: 11,
                    ),
                  ),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

// ── Banner de cuenta suspendida (kill-switch documental) ──────────────────────

/// Aviso rojo cuando el conductor tiene documentos obligatorios VENCIDOS
/// (complianceStatus == 'BLOCKED'). Tocar lleva a Verificación para renovar.
/// El conductor está en línea con la posición de RESPALDO (centro de
/// Pamplona), no con su GPS real. Ámbar, no rojo: sigue recibiendo servicios,
/// solo que el despacho lo ubica mal.
class _UbicacionRespaldoBanner extends StatelessWidget {
  const _UbicacionRespaldoBanner({required this.onTap});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(14),
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: const Color(0xFFB45309).withValues(alpha: 0.12),
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: const Color(0xFFB45309).withValues(alpha: 0.45),
            ),
          ),
          child: Row(
            children: [
              const Icon(Icons.location_off_rounded,
                  color: Color(0xFFB45309), size: 26),
              const SizedBox(width: 10),
              const Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Sin tu ubicación real',
                      style: TextStyle(
                        fontSize: 13.5,
                        fontWeight: FontWeight.w800,
                        color: Color(0xFFB45309),
                      ),
                    ),
                    SizedBox(height: 2),
                    Text(
                      'Sin GPS no te llegan solicitudes: no podemos saber qué '
                      'hay cerca de ti. Toca para activar la ubicación.',
                      style: TextStyle(
                        fontSize: 12,
                        color: Color(0xFF8B6A2E),
                      ),
                    ),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right_rounded,
                  color: Color(0xFFB45309), size: 20),
            ],
          ),
        ),
      ),
    );
  }
}

/// «Tus encargos (N)»: los pedidos y mandados que lleva abiertos. Toca y ve
/// la lista para entrar a uno.
class _EncargosEnCursoBanner extends StatelessWidget {
  const _EncargosEnCursoBanner({required this.n, required this.onTap});

  final int n;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: AppColors.primary,
      borderRadius: BorderRadius.circular(AppConstants.radiusMedium),
      child: InkWell(
        borderRadius: BorderRadius.circular(AppConstants.radiusMedium),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(
            children: [
              const Icon(Icons.shopping_bag_rounded, color: textoSobreMarca),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      tituloDeEncargos(n),
                      style: const TextStyle(
                        color: textoSobreMarca,
                        fontSize: 15,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const Text(
                      'Toca para ver la lista y entrar a uno',
                      style: TextStyle(color: textoSobreMarca, fontSize: 13),
                    ),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right_rounded, color: textoSobreMarca),
            ],
          ),
        ),
      ),
    );
  }
}

class _ComplianceBlockedBanner extends StatelessWidget {
  const _ComplianceBlockedBanner({required this.reason, required this.onTap});

  final String? reason;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(14),
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: const Color(0xFFC62828).withValues(alpha: 0.12),
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: const Color(0xFFC62828).withValues(alpha: 0.45),
            ),
          ),
          child: Row(
            children: [
              const Icon(Icons.gpp_bad_rounded,
                  color: Color(0xFFC62828), size: 26),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Cuenta suspendida por documentos vencidos',
                      style: TextStyle(
                        fontSize: 13.5,
                        fontWeight: FontWeight.w800,
                        color: Color(0xFFC62828),
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      '${reason ?? 'Renueva tus documentos'} · '
                      'Toca para renovarlos y volver a recibir servicios.',
                      style: const TextStyle(
                        fontSize: 12,
                        color: Color(0xFF8B4C4C),
                        height: 1.3,
                      ),
                    ),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right_rounded,
                  color: Color(0xFFC62828)),
            ],
          ),
        ),
      ),
    );
  }
}
