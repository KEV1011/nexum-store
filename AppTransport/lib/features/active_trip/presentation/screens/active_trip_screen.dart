import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import 'package:go_router/go_router.dart';
import 'package:latlong2/latlong.dart';

import 'package:nexum_driver/shared/widgets/aviso_cedula.dart';
import 'package:nexum_driver/core/utils/rumbo_vehiculo.dart';
import 'package:nexum_driver/app/theme/adaptive_colors.dart';
import 'package:nexum_driver/app/theme/app_colors.dart';
import 'package:nexum_driver/app/theme/contraste.dart';
import 'package:nexum_driver/core/constants/app_constants.dart';
import 'package:nexum_driver/core/constants/map_constants.dart';
import 'package:nexum_driver/core/domain/service_type.dart';
import 'package:nexum_driver/core/utils/eta_vivo.dart';
import 'package:nexum_driver/core/domain/service_type_provider.dart';
import 'package:nexum_driver/core/domain/work_mode.dart';
import 'package:nexum_driver/core/widgets/app_snackbar.dart';
import 'package:nexum_driver/features/active_trip/domain/entities/active_trip_entity.dart';
import 'package:nexum_driver/features/trip_requests/domain/entities/trip_request_entity.dart';
import 'package:nexum_driver/features/active_trip/presentation/providers/active_trip_provider.dart';
import 'package:nexum_driver/features/active_trip/presentation/providers/siguiente_viaje_provider.dart';
import 'package:nexum_driver/features/active_trip/presentation/widgets/siguiente_viaje_card.dart';
import 'package:nexum_driver/features/active_trip/presentation/widgets/pedidos_en_curso_sheet.dart';
import 'package:nexum_driver/shared/models/entrega_vigente.dart';
import 'package:nexum_driver/shared/services/servicios_abiertos.dart';
import 'package:nexum_driver/shared/models/oferta_mapper.dart';
import 'package:nexum_driver/shared/services/navegacion_externa.dart';
import 'package:nexum_driver/features/active_trip/presentation/widgets/delivery_proof_sheet.dart';
import 'package:nexum_driver/features/active_trip/presentation/widgets/going_to_passenger_card.dart';
import 'package:nexum_driver/features/active_trip/presentation/widgets/pickup_proof_sheet.dart';
import 'package:nexum_driver/features/active_trip/presentation/widgets/trip_in_progress_card.dart';
import 'package:nexum_driver/features/active_trip/presentation/widgets/waiting_passenger_card.dart';
import 'package:nexum_driver/features/active_trip/presentation/screens/trip_chat_screen.dart';
import 'package:nexum_driver/features/driver_status/presentation/providers/driver_status_provider.dart';
import 'package:nexum_driver/shared/services/driver_ws_service.dart';
import 'package:nexum_driver/shared/services/eta_mandado.dart';
import 'package:nexum_driver/shared/services/notification_service.dart';
import 'package:nexum_driver/shared/services/location_service.dart';
import 'package:nexum_driver/shared/services/proof_upload.dart';
import 'package:nexum_driver/shared/services/route_service.dart';
import 'package:nexum_driver/shared/services/trip_completion.dart';
import 'package:nexum_driver/shared/widgets/llamar_en_servicio.dart';
import 'package:nexum_driver/features/profile_verification/presentation/providers/driver_profile_provider.dart';
import 'package:nexum_driver/shared/widgets/custody_pin_dialog.dart';
import 'package:nexum_driver/shared/widgets/detalle_encargo.dart';
import 'package:nexum_driver/shared/widgets/google_map_tiles.dart';
import 'package:nexum_driver/shared/widgets/map_pin.dart';
import 'package:nexum_driver/shared/widgets/vehicle_glyph.dart';

class ActiveTripScreen extends ConsumerStatefulWidget {
  const ActiveTripScreen({this.tripExtra, super.key});
  final Object? tripExtra;

  @override
  ConsumerState<ActiveTripScreen> createState() => _ActiveTripScreenState();
}

class _ActiveTripScreenState extends ConsumerState<ActiveTripScreen>
    with SingleTickerProviderStateMixin {
  final _mapController = MapController();
  StreamSubscription<EntregaVigente>? _entregaSub;
  bool _isLoading = false;
  bool _autoFollow = true;
  // Al finalizar navegamos a /trip-summary; sin este guard, el build detecta
  // trip==null (finishTrip lo anula) y redirige a /home antes, robándose la
  // navegación al resumen (el conductor "se salía al inicio").
  bool _finishing = false;

  // Continuous pulse for the live driver marker halo.
  late final AnimationController _pulse;

  // Posición del conductor. Arranca en el centro de la ciudad solo como
  // encuadre inicial y la sustituye el primer fix del GPS, que en un viaje
  // activo llega en segundos (el seguimiento ya está en marcha desde que se
  // puso en línea).
  LatLng _driverPos = const LatLng(
    MapConstants.pamplonaCenterLat,
    MapConstants.pamplonaCenterLng,
  );
  StreamSubscription<Position>? _posSub;

  /// ¿La ruta dibujada se trazó desde una posición REAL del conductor? Mientras
  /// sea falso no hay ruta en pantalla: es preferible un mapa sin línea que una
  /// línea que sale de un sitio donde el conductor no está.
  bool _origenRealDeRuta = false;

  // Rumbo actual del vehículo (grados) para orientar el marcador.
  double _heading = 0;

  /// Rumbo que solo cambia cuando el carro avanza (ver `rumbo_vehiculo.dart`).
  final RumboEstable _rumbo = RumboEstable();

  /// Si [_waypoints] es la ruta REAL por las calles. Sin llave de Google la
  /// ruta es una esquina en L de mentira, y pegar el carro a eso lo dibujaría
  /// por una calle por la que no va.
  bool _rutaReal = false;

  /// Dónde se DIBUJA el carro: pegado a la vía si va por la ruta real. Null =
  /// donde dice el GPS. Solo dibujo: al servidor va siempre el GPS.
  LatLng? _posEnMapa;

  /// Minutos que faltan según el GPS. Null = todavía sin posición real.
  int? _etaMin;

  // Ruta del tramo: dónde empezó y los puntos por los que pasa. Son para
  // DIBUJAR y para medir el avance; el conductor va donde dice el GPS.
  LatLng _routeStart = const LatLng(
    MapConstants.pamplonaCenterLat,
    MapConstants.pamplonaCenterLng,
  );
  List<LatLng> _waypoints = const [];
  int _waypointIndex = 0;
  bool _nearDestinationShown = false;
  StreamSubscription<String>? _orderCancelSub;
  StreamSubscription<String>? _custodyPinSub;
  // Chat: mensajes sin leer del pasajero mientras el chat no está abierto.
  StreamSubscription<Map<String, dynamic>>? _chatSub;
  int _unreadChat = 0;

  // ── Viaje encadenado ────────────────────────────────────────────────────────
  // La oferta del SIGUIENTE servicio, que el despacho manda cuando ya se está
  // llegando al destino. Se enseña en una franja arriba, no a pantalla completa:
  // quien la mira va conduciendo con un pasajero dentro.
  TripRequestEntity? _ofertaSiguiente;

  /// Los OTROS pedidos que lleva a la vez (pedidos apilados), según el servidor.
  List<ServicioAbierto> _otros = const [];

  /// El que está en pantalla, tal como lo cuenta el servidor (para ponerlo
  /// arriba en la lista de encargos).
  ServicioAbierto? _actualEnServidor;

  /// El id con que esta pantalla etiquetó el GPS (ver `dispose`).
  String? _miIdWs;
  int _segundosOferta = 0;
  Timer? _cuentaOferta;
  StreamSubscription<Map<String, dynamic>>? _encTripSub;
  StreamSubscription<Map<String, dynamic>>? _encErrandSub;
  StreamSubscription<Map<String, dynamic>>? _encOrderSub;

  @override
  void initState() {
    super.initState();
    _pulse = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1800),
    )..repeat();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final trip = ref.read(activeTripProvider);
      if (trip != null) {
        // Etiqueta el GPS del conductor con este viaje para que el backend lo
        // reenvíe al mapa del pasajero (driver_location).
        DriverWsService().activeTripId = trip.request.id;
        _miIdWs = trip.request.id;
        if (trip.request.isOrder || trip.request.isErrand) unawaited(_refrescarOtros());
        if (trip.isToPickup && !trip.request.isOrder && !trip.request.isErrand) {
          // El pasajero ve "Conductor en camino" (ARRIVING) desde que arranca
          // la navegación al pickup; antes se saltaba directo a ARRIVED.
          // Pedidos y mandados tienen sus propios estados (DRIVER_TO_PICKUP /
          // ACCEPTED se fijan al aceptar) — enviarles trip_status solo genera
          // errores "Trip not found" en el backend.
          DriverWsService().sendTripStatus(trip.request.id, 'arriving');
        }
        _startSimulatedMovement(trip);
        _recalcularEta(trip);
        _escucharOfertasEncadenadas();

        // Pedido cancelado por el cliente (permitido hasta la recogida): se
        // avisa y se libera al repartidor de vuelta al inicio.
        if (trip.request.isOrder) {
          _orderCancelSub =
              DriverWsService().orderCancellations.listen((orderId) {
            if (!mounted) return;
            if (orderId == trip.request.orderId) {
              AppSnackbar.showInfo(context, 'El cliente canceló el pedido.');
              _handleCancelled();
            }
          });
        } else if (trip.request.isErrand) {
          // LO MISMO PARA MANDADOS Y VIAJES, que no lo tenían: el servidor
          // avisaba de la cancelación y esta pantalla no escuchaba. El
          // conductor seguía camino de una recogida cancelada, el servidor ya
          // lo había devuelto al despacho, y las ofertas nuevas le llegaban al
          // inicio —que está DEBAJO de esta pantalla— sin que pudiera verlas.
          _orderCancelSub =
              DriverWsService().errandCancellations.listen((errandId) {
            if (!mounted) return;
            if (errandId == trip.request.id) {
              AppSnackbar.showInfo(context, 'El cliente canceló el mandado.');
              _handleCancelled();
            }
          });
        } else {
          _orderCancelSub =
              DriverWsService().tripCancellations.listen((tripId) {
            if (!mounted) return;
            if (tripId == trip.request.id) {
              AppSnackbar.showInfo(context, 'El pasajero canceló el viaje.');
              _handleCancelled();
            }
          });
        }

        // El cliente corrigió a dónde se lo llevan: el mapa y la tarjeta ya
        // apuntan al sitio nuevo; aquí se le dice, que va conduciendo.
        _entregaSub = DriverWsService().cambiosDeEntrega.listen((e) {
          if (!mounted) return;
          final cambio =
              ref.read(activeTripProvider.notifier).aplicarEntrega(e);
          if (cambio) {
            HapticFeedback.heavyImpact();
            AppSnackbar.showInfo(
              context,
              'Cambió la entrega: ${e.direccion}',
            );
          }
        });

        // El backend rechazó el PIN de custodia: el servicio NO avanzó de
        // estado allá, así que hay que avisar con claridad para que el
        // conductor lo pida de nuevo y reintente.
        _custodyPinSub =
            DriverWsService().custodyPinErrors.listen((mensaje) {
          if (!mounted) return;
          AppSnackbar.showError(context, mensaje);
        });

        // Chat con quien recibe: avisa cuando llega un mensaje suyo y el chat
        // no está abierto (badge en el botón + snackbar + vibración). Vale
        // también en pedidos y mandados: antes se cerraba a ellos, y el cliente
        // que respondía «sí, lleve la otra marca» no le encendía nada al
        // mandadero. El id del chat es el del SERVICIO (en un pedido, el del
        // pedido), el mismo que usa el botón.
        final chatId = trip.request.orderId ?? trip.request.id;
        final quien = trip.request.isOrder
            ? 'el cliente'
            : trip.request.passenger.name;
        _chatSub = DriverWsService().tripChatEvents.listen((event) {
          if (!mounted) return;
          final msg = event['message'];
          if (msg is! Map<String, dynamic>) return;
          if (event['tripId'] != chatId) return;
          // Solo cuenta los mensajes del otro lado (no los propios).
          if ((msg['senderRole'] as String?) == 'driver') return;
          setState(() => _unreadChat++);
          NotificationService().vibrateSelection();
          AppSnackbar.showInfo(context, 'Nuevo mensaje de $quien');
        });
      }
    });
  }

  // ── Viaje encadenado ──────────────────────────────────────────────────────

  /// Escucha las ofertas que el despacho manda MIENTRAS este viaje sigue vivo.
  ///
  /// Solo las marcadas como encadenadas: las normales son del home, que está
  /// montado debajo y las gestiona él. Un servicio se ofrece de una en una, así
  /// que si ya hay otra en pantalla se ignora la nueva en vez de pisarla.
  void _escucharOfertasEncadenadas() {
    final ws = DriverWsService();
    _encTripSub = ws.tripRequests.listen((m) => _ofertaEncadenada(m, ofertaDeViaje));
    _encErrandSub = ws.errandRequests.listen((m) => _ofertaEncadenada(m, ofertaDeMandado));
    _encOrderSub = ws.orderRequests.listen((m) => _ofertaEncadenada(m, ofertaDePedido));
  }

  void _ofertaEncadenada(
    Map<String, dynamic> crudo,
    TripRequestEntity? Function(Map<String, dynamic>) mapear,
  ) {
    if (!mounted) return;
    if (crudo[kEsEncadenado] != true) return;
    // Ya hay una oferta en pantalla.
    if (_ofertaSiguiente != null) return;

    final oferta = mapear(crudo);
    if (oferta == null) return;
    // Ya aceptó un viaje para después: uno en cola, no una pila. Salvo otro
    // PEDIDO mientras lleva un pedido, que no se encola: se lleva a la vez
    // (el servidor ya limita cuántos y a qué distancia del local).
    if (!esPedidoApilado(oferta, ref.read(activeTripProvider)?.request) &&
        ref.read(siguienteViajeProvider) != null) {
      return;
    }

    // Un toque corto, no la alarma en bucle de la oferta normal: está
    // conduciendo y con un pasajero al lado.
    NotificationService().vibrateSelection();
    setState(() {
      _ofertaSiguiente = oferta;
      _segundosOferta = AppConstants.tripRequestTimeoutSeconds;
    });
    _cuentaOferta?.cancel();
    _cuentaOferta = Timer.periodic(const Duration(seconds: 1), (t) {
      if (!mounted) {
        t.cancel();
        return;
      }
      if (_segundosOferta <= 1) {
        t.cancel();
        // No se manda rechazo: el servidor ya la dio por vencida a los quince
        // segundos y se la pasó al siguiente. Mandarlo sería declinar una
        // oferta que ya no existe.
        setState(() => _ofertaSiguiente = null);
        return;
      }
      setState(() => _segundosOferta--);
    });
  }

  Future<void> _aceptarEncadenado() async {
    final oferta = _ofertaSiguiente;
    if (oferta == null) return;
    _cuentaOferta?.cancel();
    setState(() => _ofertaSiguiente = null);
    // Se encola SOLO si el servidor lo confirma: un «siguiente viaje» que no
    // existe lo mandaría, al terminar este, a recoger a alguien que ya tiene
    // otro conductor.
    final motivo = await DriverWsService().aceptarOferta(
      oferta.isOrder
          ? 'order'
          : oferta.isErrand
              ? 'errand'
              : 'trip',
      oferta.isOrder ? oferta.orderId! : oferta.id,
    );
    if (!mounted) return;
    if (motivo != null) {
      AppSnackbar.showError(context, motivo);
      return;
    }
    // Otro pedido mientras lleva un pedido: queda en «Pedidos en curso» y lo
    // atiende cuando quiera —puede estar en este mismo local—.
    if (esPedidoApilado(oferta, ref.read(activeTripProvider)?.request)) {
      AppSnackbar.showSuccess(
        context,
        'Aceptado. Lo tienes en «Tus encargos».',
      );
      unawaited(_refrescarOtros());
      return;
    }
    // NO se entra en él: todavía lleva un pasajero dentro. Queda en la cola y
    // la pantalla de resumen, al cerrar el viaje actual, ofrece ir directo.
    ref.read(siguienteViajeProvider.notifier).encolar(oferta);
    AppSnackbar.showSuccess(
      context,
      'Aceptado. Entras en él al terminar este viaje.',
    );
  }

  void _rechazarEncadenado() {
    final oferta = _ofertaSiguiente;
    if (oferta == null) return;
    _cuentaOferta?.cancel();
    final ws = DriverWsService();
    if (oferta.isOrder) {
      ws.sendRejectOrder(oferta.orderId!);
    } else if (oferta.isErrand) {
      ws.sendRejectErrand(oferta.id);
    } else {
      ws.sendReject(oferta.id);
    }
    setState(() => _ofertaSiguiente = null);
  }

  /// Los otros pedidos que lleva (según el servidor), para cambiar de uno a otro.
  Future<void> _refrescarOtros() async {
    try {
      final todos = await listarServiciosAbiertos();
      if (!mounted) return;
      final actual = ref.read(activeTripProvider)?.request;
      final otros = otrosServicios(todos, actual);
      setState(() {
        _otros = otros;
        _actualEnServidor = todos.where((s) => !otros.contains(s)).firstOrNull;
      });
    } catch (_) {
      // Sin red: se queda lo que había. El servidor sigue sabiendo qué lleva.
    }
  }

  /// Pasa a atender otro de los pedidos que lleva.
  ///
  /// El `await` antes de navegar es obligatorio: `/active-trip` redirige al
  /// inicio si el viaje activo está vacío al construirse.
  Future<void> _abrirPedidosEnCurso() async {
    await _refrescarOtros();
    if (!mounted || _otros.isEmpty) return;
    final elegido = await mostrarPedidosEnCurso(context, _otros, actual: _actualEnServidor);
    final solicitud = elegido?.solicitud;
    if (elegido == null || solicitud == null || !mounted) return;
    await ref.read(activeTripProvider.notifier).retomar(solicitud, elegido.fase);
    if (!mounted) return;
    context.pushReplacement('/active-trip');
  }

  @override
  void dispose() {
    // Solo si sigue siendo el suyo: al cambiar de pedido, la pantalla nueva ya
    // puso su id antes de que esta se cierre, y borrarlo dejaría el GPS sin
    // etiqueta en pleno servicio.
    if (DriverWsService().activeTripId == _miIdWs) {
      DriverWsService().activeTripId = null;
    }
    _orderCancelSub?.cancel();
    _custodyPinSub?.cancel();
    _chatSub?.cancel();
    _encTripSub?.cancel();
    _encErrandSub?.cancel();
    _encOrderSub?.cancel();
    _cuentaOferta?.cancel();
    _pulse.dispose();
    _posSub?.cancel();

    _entregaSub?.cancel();
    _mapController.dispose();
    super.dispose();
  }

  // ── Recorrido del tramo, con la posición REAL del conductor ──────────────

  /// Prepara el tramo actual: traza la ruta y arranca el seguimiento del GPS.
  ///
  /// Antes esto se llamaba `_startSimulatedMovement` y hacía honor al nombre:
  /// un temporizador cada 1,8 s iba moviendo el marcador de un punto al
  /// siguiente de una ruta generada en forma de L. El conductor veía su carro
  /// avanzar solo, por una calle inventada, mientras él estaba parado en un
  /// semáforo — y si el GPS no tenía fix, esa posición simulada se le enviaba
  /// AL SERVIDOR, así que el pasajero también veía moverse un carro que no se
  /// movía. Ahora el marcador es el GPS y nada más; la ruta dibujada sigue
  /// siendo la de Google (o la recta de respaldo) y el avance se mide por lo
  /// cerca que está el conductor de ella.
  void _startSimulatedMovement(ActiveTripEntity trip) {
    _nearDestinationShown = false;
    // La posición REAL primero. Si ya hay lectura del GPS, la ruta se traza
    // desde donde está el conductor; si no, no se traza nada todavía.
    final ultima = LocationService().lastPosition;
    if (ultima != null) {
      _driverPos = LatLng(ultima.latitude, ultima.longitude);
      _origenRealDeRuta = true;
    } else {
      _origenRealDeRuta = false;
    }
    _trazarTramo(trip);
    _seguirGpsReal();
  }

  /// Traza la ruta del tramo desde la posición actual del conductor.
  ///
  /// Solo dibuja si esa posición es REAL. Aquí estaba el resto del fallo del
  /// arreglo anterior: se movió el marcador al GPS pero la ruta se seguía
  /// calculando en `initState`, cuando `_driverPos` todavía valía el centro de
  /// Pamplona. El conductor veía su carro en su calle y, al lado, un trayecto
  /// que arrancaba en el obelisco y un "0 % hacia el pasajero" que no bajaba
  /// nunca, porque el punto de partida del cálculo no era el suyo.
  void _trazarTramo(ActiveTripEntity trip) {
    if (!_origenRealDeRuta) {
      // Sin GPS aún no hay desde dónde trazar. Se limpia para no dejar puesta
      // la ruta del tramo anterior, y el primer fix la traza.
      if (_waypoints.isNotEmpty) {
        setState(() {
          _waypoints = const [];
          _waypointIndex = 0;
        });
      }
      return;
    }
    final target = trip.isInProgress
        ? trip.request.destination.latLng
        : trip.request.origin.latLng;

    _routeStart = _driverPos;
    _waypoints = _generateWaypoints(_driverPos, target);
    _waypointIndex = 0;
    _rutaReal = false;
    _posEnMapa = null;

    // Ruta REAL por las calles (Routes API vía el proxy del backend): si el
    // servidor tiene GOOGLE_MAPS_API_KEY, reemplaza la esquina en L simulada.
    // Sin llave/red devuelve null y el trazado actual se mantiene.
    final routeTarget = target;
    final desde = _driverPos;
    fetchRoutePoints(
      originLat: desde.latitude,
      originLng: desde.longitude,
      destLat: routeTarget.latitude,
      destLng: routeTarget.longitude,
    ).then((points) {
      if (!mounted || points == null) return;
      // Solo si seguimos en el mismo tramo (no cambió la fase del viaje).
      final t = ref.read(activeTripProvider);
      final currentTarget = t == null
          ? null
          : (t.isInProgress
              ? t.request.destination.latLng
              : t.request.origin.latLng);
      if (currentTarget == null ||
          currentTarget.latitude != routeTarget.latitude ||
          currentTarget.longitude != routeTarget.longitude) {
        return;
      }
      setState(() {
        _routeStart = desde;
        _waypoints = points;
        _waypointIndex = 0;
        _rutaReal = true;
      });
    });
  }

  /// El marcador del conductor y el avance del tramo salen del GPS.
  void _seguirGpsReal() {
    _posSub?.cancel();
    // Si ya hay una lectura, se coloca sin esperar a la siguiente.
    final ultima = LocationService().lastPosition;
    if (ultima != null) {
      _aplicarPosicionReal(
        LatLng(ultima.latitude, ultima.longitude),
        ultima.timestamp,
      );
    }
    _posSub = LocationService().positionStream.listen((pos) {
      if (!mounted) return;
      _aplicarPosicionReal(LatLng(pos.latitude, pos.longitude), pos.timestamp);
    });
  }

  /// [tomadoEn] es cuándo lo leyó el GPS, y viaja hasta el servidor: su
  /// detector de GPS falso mide la velocidad entre lecturas, y medirla entre
  /// mensajes acusaba de teletransporte a quien iba por carretera con la red
  /// lenta. Null cuando la posición no viene del stream.
  void _aplicarPosicionReal(LatLng nueva, [DateTime? tomadoEn]) {
    // Se llama tanto desde el stream como en seco al entrar (si ya había fix),
    // así que el guard va aquí y no solo en quien llama.
    if (!mounted) return;
    final anterior = _driverPos;

    // Primer fix de la pantalla: la ruta no se pudo trazar al entrar porque no
    // se sabía desde dónde. Ahora sí, y se traza desde aquí.
    if (!_origenRealDeRuta) {
      _driverPos = nueva;
      _origenRealDeRuta = true;
      final trip = ref.read(activeTripProvider);
      if (trip != null) _trazarTramo(trip);
      setState(() {});
      // Primer fix: ya hay desde dónde medir el ETA.
      _recalcularEta(trip);
      return;
    }
    setState(() {
      final pegado = _rutaReal ? pegarARuta(nueva, _waypoints) : null;
      _posEnMapa = pegado?.punto;
      if (pegado != null) {
        _rumbo.fijar(pegado.rumbo, nueva);
        _heading = pegado.rumbo;
      } else {
        _heading = _rumbo.mover(nueva);
      }
      _driverPos = nueva;
      _waypointIndex = _indiceMasCercano(nueva);
    });
    // Cada fix mueve el ETA: es la diferencia entre un número medido y un
    // contador que baja solo.
    _recalcularEta();

    // Aviso de "ya casi llegas" al 85 % del tramo. Ahora se dispara porque el
    // conductor recorrió el 85 %, no porque hayan pasado N segundos.
    if (_waypoints.isNotEmpty && !_nearDestinationShown) {
      final progreso = _waypointIndex / _waypoints.length;
      final current = ref.read(activeTripProvider);
      if (progreso >= 0.85 && current != null) {
        _nearDestinationShown = true;
        AppSnackbar.showInfo(
          context,
          current.isInProgress
              ? '¡Llegando al destino!'
              : '¡El pasajero está cerca!',
        );
      }
    }

    // Se reenvía al servidor, que se lo pasa al mapa del pasajero. Solo
    // posiciones reales: es la misma regla que sigue el latido.
    final current = ref.read(activeTripProvider);
    if (current != null) {
      DriverWsService().sendLocationUpdate(
        nueva.latitude,
        nueva.longitude,
        tripId: current.request.id,
        tomadoEn: tomadoEn,
      );
    }

    if (_autoFollow) {
      final zoom =
          current?.isInProgress == true ? 16.5 : MapConstants.tripZoom;
      try {
        _mapController.move(nueva, zoom);
      } catch (_) {/* mapa no listo */}
    }
  }

  /// Índice del punto de la ruta más cercano al conductor = cuánto lleva
  /// recorrido. Sustituye al contador que subía solo con el reloj.
  int _indiceMasCercano(LatLng p) {
    if (_waypoints.isEmpty) return 0;
    var mejor = 0;
    var mejorDist = double.infinity;
    for (var i = 0; i < _waypoints.length; i++) {
      final w = _waypoints[i];
      // Distancia al cuadrado en grados: basta para comparar, y evita raíces
      // y trigonometría en cada fix.
      final dLat = w.latitude - p.latitude;
      final dLng = w.longitude - p.longitude;
      final d = dLat * dLat + dLng * dLng;
      if (d < mejorDist) {
        mejorDist = d;
        mejor = i;
      }
    }
    // Nunca retrocede: si el GPS da un salto hacia atrás, el tramo recorrido
    // no se "des-recorre" en la barra de progreso.
    return mejor > _waypointIndex ? mejor : _waypointIndex;
  }

  List<LatLng> _generateWaypoints(LatLng from, LatLng to) {
    // L-shaped path: horizontal leg first, then vertical leg.
    // Simulates turning at a street corner rather than cutting diagonally.
    const steps = 6;
    final corner = LatLng(from.latitude, to.longitude);
    final result = <LatLng>[];
    for (int i = 1; i <= steps; i++) {
      result.add(LatLng(
        _lerp(from.latitude, corner.latitude, i / steps),
        _lerp(from.longitude, corner.longitude, i / steps),
      ));
    }
    for (int i = 1; i <= steps; i++) {
      result.add(LatLng(
        _lerp(corner.latitude, to.latitude, i / steps),
        _lerp(corner.longitude, to.longitude, i / steps),
      ));
    }
    return result;
  }

  double get _routeProgress => _waypoints.isEmpty
      ? 0.0
      : (_waypointIndex / _waypoints.length).clamp(0.0, 1.0);

  /// Cuánto falta para llegar, MEDIDO con el GPS del conductor.
  ///
  /// Antes era un contador a ciegas: arrancaba en la estimación del servidor y
  /// bajaba un segundo por segundo pasara lo que pasara, así que marcaba
  /// «< 1 min» con el conductor parado a diez cuadras en un trancón, y seguía
  /// bajando con el carro quieto en un semáforo. Un número que no mira la
  /// realidad deja de leerse, y es el mismo defecto que ya se corrigió en la
  /// app del pasajero.
  ///
  /// Se calcula con `etaEnVivoMin`, el MISMO archivo que usa el cliente (una
  /// prueba comprueba que las dos copias no se separen): así las dos apps
  /// dicen lo mismo del mismo viaje, que es lo que impide la discusión de
  /// «mi app dice tres minutos y la tuya diez».
  void _recalcularEta([ActiveTripEntity? conocido]) {
    final trip = conocido ?? ref.read(activeTripProvider);
    if (trip == null) return;
    final destino = trip.isInProgress
        ? trip.request.destination.latLng
        : trip.request.origin.latLng;
    final min = etaEnVivoMin(
      // Sin fix real no hay desde dónde medir: `_origenRealDeRuta` es la misma
      // guarda con la que no se traza la ruta, y aquí evita dar un ETA
      // calculado desde una posición que nadie reportó.
      conductor: _origenRealDeRuta ? _driverPos : null,
      destino: destino,
      aBordo: trip.isInProgress,
      etaTotalMin: trip.request.durationMinutes,
      distanciaTotalKm: trip.request.distanceKm,
    );
    if (min == _etaMin) return;
    setState(() => _etaMin = min);
  }

  static double _lerp(double a, double b, double t) => a + (b - a) * t;

  /// Sin GPS se dice que falta la señal, no un número de relleno: un «0 min»
  /// o un «--» se leen como que la app se rompió.
  String get _etaLabel => _etaMin == null ? 'Buscando señal' : '$_etaMin min';

  /// Rojo cuando está al llegar, ámbar cuando falta poco, y el color del
  /// servicio el resto del tiempo. Sin posición se queda en el del servicio:
  /// pintar «urgente» sin saber dónde está sería inventar una urgencia.
  Color _colorEta(ServiceType serviceType) {
    final m = _etaMin;
    if (m == null) return serviceType.color;
    if (m <= 1) return AppColors.error;
    if (m <= 3) return AppColors.warning;
    return serviceType.color;
  }

  // ── Trip state transition handler ────────────────────────────────────────

  void _onTripStateChanged(ActiveTripEntity? prev, ActiveTripEntity? next) {
    if (next == null || prev == null) return;
    if (prev.state == next.state) return;

    // toPickup → waiting: zoom in on pickup marker
    if (prev.isToPickup && next.isWaiting) {
      _zoomTo(next.request.origin.latLng, zoom: 17);
      _recalcularEta(next);
    }

    // waiting → inProgress: reset position to origin, re-fit for full route
    if (prev.isWaiting && next.isInProgress) {
      setState(() {
        _driverPos = next.request.origin.latLng;
        _waypoints = const [];
        _waypointIndex = 0;
        _autoFollow = true;
      });
      _startSimulatedMovement(next);
      _recalcularEta(next);
      Future.delayed(const Duration(milliseconds: 300), () {
        if (mounted) _fitBoundsToRoute([_driverPos, next.request.destination.latLng]);
      });
    }
  }

  // ── Camera helpers ───────────────────────────────────────────────────────

  void _fitBoundsToRoute(List<LatLng> points) {
    if (points.length < 2) return;
    // Si todos los puntos son (casi) idénticos —el conductor está sobre el punto
    // de recogida, o el viaje tiene origen ≈ destino— CameraFit.coordinates
    // produce un bounds degenerado con zoom NaN que REVIENTA el mapa (pantalla
    // en blanco / congelada). En ese caso solo centramos con un move.
    final first = points.first;
    const eps = 1e-4; // ~11 m
    final degenerate = points.every((p) =>
        (p.latitude - first.latitude).abs() < eps &&
        (p.longitude - first.longitude).abs() < eps);
    try {
      if (degenerate) {
        _mapController.move(first, 16);
        return;
      }
      _mapController.fitCamera(
        CameraFit.coordinates(
          coordinates: points,
          padding: const EdgeInsets.all(72),
        ),
      );
    } catch (_) {
      // El mapa aún no está listo o los puntos son inválidos: nunca dejar que
      // un error de cámara tumbe la pantalla del viaje.
    }
  }

  void _zoomTo(LatLng target, {double zoom = 16}) {
    try {
      _mapController.move(target, zoom);
    } catch (_) {/* mapa no listo */}
  }

  void _recenter(ActiveTripEntity trip) {
    setState(() => _autoFollow = true);
    final points = trip.isInProgress
        ? [_driverPos, trip.request.destination.latLng]
        : [_driverPos, trip.request.origin.latLng];
    _fitBoundsToRoute(points);
  }

  // ── Build ────────────────────────────────────────────────────────────────

  @override
  Widget build(BuildContext context) {
    // Listen for state transitions
    ref.listen<ActiveTripEntity?>(activeTripProvider, (prev, next) {
      _onTripStateChanged(prev, next);
    });

    final trip = ref.watch(activeTripProvider);
    final serviceType = ref.watch(selectedServiceTypeProvider);

    if (trip == null) {
      // Si estamos finalizando, _handleFinishTrip ya navega a /trip-summary; no
      // redirigir a /home (evita el "se sale al inicio" tras un envío/viaje).
      if (!_finishing) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) context.go('/home');
        });
      }
      return const Scaffold(
        body: Center(
            child: CircularProgressIndicator(color: AppColors.primary)),
      );
    }

    return PopScope(
      canPop: !trip.isInProgress,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && trip.isInProgress) _showCannotLeaveDialog();
      },
      child: Scaffold(
        body: Stack(
          children: [
            _buildMap(trip, serviceType),
            _buildTopBar(trip, serviceType),
            _buildNavegarPill(trip, serviceType),
            if (_otros.isNotEmpty) _buildPedidosEnCursoPill(),
            if (trip.request.errand != null)
              _buildVerEncargoPill(
                trip.request,
                top: _otros.isNotEmpty ? 162 : 112,
              ),
            _buildLlamarPill(
              trip.request,
              top: 112.0 +
                  (_otros.isNotEmpty ? 50 : 0) +
                  (trip.request.errand != null ? 50 : 0),
            ),
            if (!_origenRealDeRuta) const _BuscandoSenalGps(),
            if (_ofertaSiguiente != null)
              SiguienteViajeCard(
                oferta: _ofertaSiguiente!,
                segundos: _segundosOferta,
                onAceptar: _aceptarEncadenado,
                onRechazar: _rechazarEncadenado,
              ),
            if (_isLoading)
              Container(
                color: AppColors.overlay,
                child: const Center(
                  child:
                      CircularProgressIndicator(color: AppColors.primary),
                ),
              ),
          ],
        ),
        floatingActionButton: _buildRecentFab(trip, serviceType),
        floatingActionButtonLocation:
            FloatingActionButtonLocation.miniEndFloat,
        bottomSheet: _buildBottomCard(trip),
      ),
    );
  }

  // ── Map ──────────────────────────────────────────────────────────────────

  Widget _buildMap(ActiveTripEntity trip, ServiceType serviceType) {
    final originLatLng = trip.request.origin.latLng;
    final destinationLatLng = trip.request.destination.latLng;

    final boundsPoints = trip.isInProgress
        ? [_driverPos, originLatLng, destinationLatLng]
        : [_driverPos, originLatLng];

    return FlutterMap(
      mapController: _mapController,
      options: MapOptions(
        backgroundColor: mapaFondoOscuro,
        initialCenter: _driverPos,
        initialZoom: MapConstants.tripZoom,
        onMapReady: () => _fitBoundsToRoute(boundsPoints),
        onPositionChanged: (camera, hasGesture) {
          if (hasGesture && _autoFollow) {
            setState(() => _autoFollow = false);
          }
        },
      ),
      children: [
        const GoogleMapTiles(),
        PolylineLayer(polylines: _buildPolylines(trip, serviceType)),
        MarkerLayer(markers: _buildMarkers(trip, serviceType)),
      ],
    );
  }

  List<Marker> _buildMarkers(ActiveTripEntity trip, ServiceType serviceType) {
    final originLatLng = trip.request.origin.latLng;
    final reduceMotion =
        MediaQuery.maybeOf(context)?.disableAnimations ?? false;

    return [
      // Pickup (origen) — pin gota Google Maps.
      //
      // SOLO mientras va a recoger. Con el pasajero ya a bordo, ese punto
      // quedó atrás y no está en la ruta: se veía una gota suelta en mitad
      // del mapa, lejos del trayecto, y quien conduce no tiene por qué
      // adivinar que es el sitio donde recogió hace diez minutos. Es
      // exactamente lo que hacen Uber y DiDi — el pin de recogida
      // desaparece al arrancar.
      // Sin punto de recogida (mandado «a criterio del mensajero») no se
      // inventa una gota: la dirección va escrita en la tarjeta.
      if (!trip.isInProgress && !trip.request.recogidaSinPunto)
        Marker(
          rotate: true,
          point: originLatLng,
          width: MapPin.markerWidth,
          height: MapPin.markerHeight,
          alignment: Alignment.topCenter,
          child: const MapPin(
            color: AppColors.pickupMarker,
            icon: Icons.person_rounded,
          ),
        ),
      // Paradas intermedias, numeradas en el orden en que hay que hacerlas.
      //
      // El pasajero las pidió y el conductor las aceptó, pero hasta ahora
      // solo existían como texto en la tarjeta de la oferta: al arrancar
      // desaparecían y había que acordarse. Numeradas y no con el pin de
      // destino porque son PARADAS, y confundir la segunda con el final del
      // viaje es pasarse de largo.
      //
      // Solo las que traen punto: una parada escrita a mano («donde la
      // panadería») no se dibuja en un sitio inventado, se queda en la lista
      // de la tarjeta.
      for (final (i, parada) in trip.request.stops.indexed)
        if (parada.tienePunto)
          Marker(
            rotate: true,
            point: LatLng(parada.lat!, parada.lng!),
            width: MapPin.markerWidth,
            height: MapPin.markerHeight,
            alignment: Alignment.topCenter,
            child: MapPin(
              color: AppColors.warning,
              numero: '${i + 1}',
            ),
          ),
      // Destino — pin gota. `rotate`: el pin sigue derecho aunque se gire el
      // mapa; sin eso quedaba acostado y no se sabía qué calle señalaba.
      Marker(
        rotate: true,
        point: trip.request.destination.latLng,
        width: MapPin.markerWidth,
        height: MapPin.markerHeight,
        alignment: Alignment.topCenter,
        child: const MapPin(
          color: AppColors.destinationMarker,
          icon: Icons.flag_rounded,
        ),
      ),
      // Mi vehículo — ilustrado con MI vehículo real (moto/carro/camión),
      // se voltea según el rumbo. Fallback al tipo de servicio si el perfil
      // aún no cargó.
      Marker(
        point: _posEnMapa ?? _driverPos,
        width: VehicleGlyph.markerWidth,
        height: VehicleGlyph.markerHeight,
        child: VehicleGlyph(
          // 1º el vehículo REAL del conductor; 2º el tipo del VIAJE.
          //
          // El segundo escalón era `selectedServiceTypeProvider`, que es la
          // pestaña que el conductor tiene marcada en su pantalla, no lo que
          // está conduciendo. Un motociclista con "Particular" seleccionado
          // veía un carro en el mapa durante una carrera en moto. El viaje
          // trae su propio `serviceType` ('MOTO', 'TAXI'…) y es el dato que
          // manda cuando el perfil todavía no ha cargado.
          kind: vehicleGlyphKindFor(
            ref.watch(driverProfileProvider).profile?.vehicleType ??
                trip.request.serviceType,
            fallback: VehicleGlyphKind.car,
          ),
          headingDegrees: _heading,
          pulse: _pulse,
          animate: !reduceMotion,
        ),
      ),
    ];
  }

  List<Polyline> _buildPolylines(
      ActiveTripEntity trip, ServiceType serviceType) {
    final dashedPattern = StrokePattern.dashed(segments: const [18, 8]);
    final solidPattern = StrokePattern.solid();

    // Sin posición real no se dibuja NADA. Esta rama se saltaba la guarda que
    // sí respeta `_trazarTramo`: con el GPS aún sin enganchar, `_driverPos`
    // vale el centro de la ciudad, así que aquí salía una recta naciendo en el
    // obelisco hacia el pasajero — exactamente la línea falsa que se quitó del
    // resto de la pantalla. Mejor mapa sin línea, y el aviso de que se está
    // buscando señal lo da la propia pantalla.
    if (!_origenRealDeRuta) return const [];

    if (_waypoints.isEmpty) {
      final target = trip.isInProgress
          ? trip.request.destination.latLng
          : trip.request.origin.latLng;
      return [
        Polyline(
          points: [_driverPos, target],
          color: serviceType.color,
          strokeWidth: 5,
          pattern: trip.isToPickup ? dashedPattern : solidPattern,
          strokeCap: StrokeCap.round,
          strokeJoin: StrokeJoin.round,
        ),
      ];
    }

    final fullRoute = [_routeStart, ..._waypoints];
    final splitAt = (_waypointIndex + 1).clamp(0, fullRoute.length);
    final consumed = fullRoute.take(splitAt).toList();
    final remaining = fullRoute.skip(splitAt > 0 ? splitAt - 1 : 0).toList();

    return [
      if (consumed.length >= 2)
        Polyline(
          points: consumed,
          color: Colors.grey.withValues(alpha: 0.45),
          strokeWidth: 5,
          strokeCap: StrokeCap.round,
          strokeJoin: StrokeJoin.round,
        ),
      if (remaining.length >= 2) ...[
        Polyline(
          points: remaining,
          color: Colors.black.withValues(alpha: 0.15),
          strokeWidth: 9,
        ),
        Polyline(
          points: remaining,
          color: serviceType.color,
          strokeWidth: 5,
          pattern: trip.isToPickup ? dashedPattern : solidPattern,
          strokeCap: StrokeCap.round,
          strokeJoin: StrokeJoin.round,
        ),
      ],
    ];
  }

  // ── Navegar: traspaso a Waze / Google Maps ───────────────────────────────
  //
  // Va flotando sobre el mapa y no dentro de la tarjeta de abajo porque tiene
  // que estar a un toque en CUALQUIER fase: quien lo busca va conduciendo.
  // Antes no existía y el conductor copiaba la dirección a mano.

  /// A dónde toca ir AHORA. Mismo criterio que usa el trazado de la ruta: con
  /// el pasajero a bordo, el destino; antes, la recogida.
  Destino _destinoActual(ActiveTripEntity trip) {
    final punto = trip.isInProgress
        ? trip.request.destination
        : trip.request.origin;
    return Destino(
      lat: punto.latLng.latitude,
      lng: punto.latLng.longitude,
      etiqueta: punto.address,
    );
  }

  /// «Tus encargos (N)»: debajo de la de navegar, en la misma franja libre.
  /// Cuenta el que está en pantalla y los demás que lleva.
  Widget _buildPedidosEnCursoPill() {
    final n = _otros.length + 1;
    return Positioned(
      top: MediaQuery.of(context).padding.top + 112,
      left: AppConstants.spacingM,
      child: Material(
        color: AppColors.primary,
        borderRadius: BorderRadius.circular(24),
        elevation: 4,
        child: InkWell(
          borderRadius: BorderRadius.circular(24),
          onTap: _abrirPedidosEnCurso,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.shopping_bag_rounded, size: 18, color: textoSobreMarca),
                const SizedBox(width: 6),
                Text(
                  tituloDeEncargos(n),
                  style: const TextStyle(
                    color: textoSobreMarca,
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// «Llamar»: con palabra y no solo un icono, porque se busca de afán —en la
  /// puerta, sin que nadie baje—. Va en la franja libre, en cualquier fase.
  Widget _buildLlamarPill(TripRequestEntity request, {required double top}) {
    return Positioned(
      top: MediaQuery.of(context).padding.top + top,
      left: AppConstants.spacingM,
      child: Material(
        color: AppColors.primary,
        borderRadius: BorderRadius.circular(24),
        elevation: 4,
        child: InkWell(
          borderRadius: BorderRadius.circular(24),
          onTap: () => llamarEnServicio(context, request),
          child: const Padding(
            padding: EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.call_rounded, size: 18, color: textoSobreMarca),
                SizedBox(width: 6),
                Text(
                  'Llamar',
                  style: TextStyle(
                    color: textoSobreMarca,
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// «Ver pedido» / «Lista de compra»: lo que hay que recoger o comprar.
  ///
  /// Antes solo se veía en la oferta; al aceptar desaparecía y el repartidor
  /// llegaba al mostrador sin poder consultar qué pedir. Flota sobre el mapa,
  /// en la misma franja que «Navegar», para estar a un toque en cualquier
  /// fase y no alargar la tarjeta de abajo con una lista que puede ser larga.
  Widget _buildVerEncargoPill(
    TripRequestEntity request, {
    required double top,
  }) {
    final errand = request.errand!;
    return Positioned(
      top: MediaQuery.of(context).padding.top + top,
      left: AppConstants.spacingM,
      child: Material(
        color: AppColors.textPrimary,
        borderRadius: BorderRadius.circular(24),
        elevation: 4,
        child: InkWell(
          borderRadius: BorderRadius.circular(24),
          onTap: () {
            HapticFeedback.selectionClick();
            mostrarDetalleEncargo(context, errand);
          },
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  request.isOrder
                      ? Icons.receipt_long_rounded
                      : Icons.shopping_cart_rounded,
                  size: 18,
                  color: AppColors.primary,
                ),
                const SizedBox(width: 6),
                Text(
                  request.isOrder ? 'Ver pedido' : 'Lista de compra',
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildNavegarPill(ActiveTripEntity trip, ServiceType serviceType) {
    final destino = _destinoActual(trip);
    // Sin coordenadas no se ofrece el botón, en vez de ofrecerlo y fallar.
    if (!destino.esValido) return const SizedBox.shrink();
    // Tampoco hacia una recogida sin punto: llevaría a un sitio inventado.
    if (!trip.isInProgress && trip.request.recogidaSinPunto) {
      return const SizedBox.shrink();
    }
    final aRecoger = !trip.isInProgress;

    // A la IZQUIERDA, no a la derecha.
    //
    // A la derecha caía justo debajo del chat y del SOS, y encima del propio
    // vehículo del conductor — que en el mapa vive cerca del borde superior
    // mientras sube por la ruta. Tapaba lo único que él necesita ver y además
    // el texto llegaba pegado al borde de la pantalla. La franja de la
    // izquierda, bajo el avatar, está libre en todos los estados.
    return Positioned(
      top: MediaQuery.of(context).padding.top + 62,
      left: AppConstants.spacingM,
      child: Material(
        color: AppColors.textPrimary,
        borderRadius: BorderRadius.circular(24),
        elevation: 4,
        child: InkWell(
          borderRadius: BorderRadius.circular(24),
          onTap: () => _navegar(trip),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.navigation_rounded, size: 18, color: serviceType.color),
                const SizedBox(width: 6),
                Text(
                  aRecoger ? 'Navegar a recogida' : 'Navegar al destino',
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Future<void> _navegar(ActiveTripEntity trip) async {
    HapticFeedback.selectionClick();
    final motivo = await abrirNavegacion(_destinoActual(trip));
    // Si no se pudo, se dice POR QUÉ: un botón que no hace nada y se calla es
    // de lo que más desconfianza genera, y aquí hay alguien esperando.
    if (motivo != null && mounted) AppSnackbar.showError(context, motivo);
  }

  // ── FAB: recenter ────────────────────────────────────────────────────────

  Widget? _buildRecentFab(ActiveTripEntity trip, ServiceType serviceType) {
    if (_autoFollow) return null;
    return Padding(
      padding: const EdgeInsets.only(bottom: 220),
      child: FloatingActionButton.small(
        onPressed: () => _recenter(trip),
        backgroundColor: Colors.white,
        foregroundColor: serviceType.color,
        elevation: 4,
        tooltip: 'Recentrar mapa',
        child: const Icon(Icons.my_location_rounded),
      ),
    );
  }

  // ── Top bar ──────────────────────────────────────────────────────────────

  Widget _buildTopBar(ActiveTripEntity trip, ServiceType serviceType) {
    return Positioned(
      top: 0,
      left: 0,
      right: 0,
      child: SafeArea(
        child: Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: AppConstants.spacingM,
            vertical: AppConstants.spacingS,
          ),
          child: Row(
            children: [
              // Back button
              Material(
                color: Colors.white,
                elevation: 4,
                shadowColor: AppColors.shadow,
                shape: const CircleBorder(),
                child: InkWell(
                  onTap: trip.isInProgress
                      ? _showCannotLeaveDialog
                      : _confirmGoBack,
                  customBorder: const CircleBorder(),
                  // Color FIJO, no el del tema.
                  //
                  // Sin color, el icono toma el del `IconTheme` ambiente: en
                  // modo oscuro sale casi blanco, y el círculo es blanco fijo
                  // — o sea, el botón de atrás desaparecía. Es la
                  // co-ocurrencia que la regla de contraste prohíbe (fondo
                  // fijo con primer plano adaptativo), y aquí manda el fondo
                  // porque esto flota sobre el mapa, que es claro en los dos
                  // temas.
                  child: const Padding(
                    padding: EdgeInsets.all(8),
                    child: Icon(
                      Icons.arrow_back_rounded,
                      size: 24,
                      color: AppColors.textPrimary,
                    ),
                  ),
                ),
              ),
              const SizedBox(width: AppConstants.spacingS),

              // Status pill
              Expanded(
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: AppConstants.spacingM,
                    vertical: AppConstants.spacingS,
                  ),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius:
                        BorderRadius.circular(AppConstants.radiusCircular),
                    boxShadow: const [
                      BoxShadow(
                          color: AppColors.shadow,
                          blurRadius: 8,
                          offset: Offset(0, 2))
                    ],
                  ),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      // El ícono sale del vehículo REAL, igual que el marcador
                      // del mapa. Usaba `selectedServiceTypeProvider`, que es
                      // la pestaña marcada en la pantalla del conductor y no lo
                      // que está conduciendo: en una carrera de taxi la píldora
                      // enseñaba una moto. El texto de al lado ya se derivaba
                      // del viaje; el ícono se había quedado atrás.
                      Icon(
                        vehicleGlyphIcon(
                          vehicleGlyphKindFor(
                            ref.watch(driverProfileProvider).profile?.vehicleType ??
                                trip.request.serviceType,
                            fallback: VehicleGlyphKind.car,
                          ),
                        ),
                        size: 14,
                        color: serviceType.color,
                      ),
                      const SizedBox(width: 6),
                      Flexible(
                        child: Text(
                          _statusLabel(trip),
                          style: const TextStyle(
                            fontWeight: FontWeight.w600,
                            fontSize: 13,
                            // Fijo, NO adaptativo: esta píldora flota sobre el
                            // mapa y su fondo es blanco en los dos temas (misma
                            // regla que las barras de vidrio). Con el color
                            // adaptativo, en modo oscuro el texto se aclaraba y
                            // quedaba blanco sobre blanco — y es la píldora de
                            // estado que el conductor mira todo el viaje.
                            color: AppColors.textPrimary,
                          ),
                          textAlign: TextAlign.center,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ],
                  ),
                ),
              ),

              const SizedBox(width: AppConstants.spacingS),

              // La píldora del ETA. Cambia de color según lo que falta, y lo
              // que falta ahora se MIDE con el GPS en vez de ser un contador
              // que baja solo: sin posición no hay color de urgencia, porque
              // no se sabe si está cerca o lejos.
              AnimatedContainer(
                duration: const Duration(milliseconds: 500),
                padding: const EdgeInsets.symmetric(
                    horizontal: 10, vertical: 6),
                decoration: BoxDecoration(
                  color: _colorEta(serviceType),
                  borderRadius:
                      BorderRadius.circular(AppConstants.radiusCircular),
                  boxShadow: [
                    BoxShadow(
                      color: _colorEta(serviceType).withValues(alpha: 0.4),
                      blurRadius: 8,
                      offset: const Offset(0, 2),
                    ),
                  ],
                ),
                child: Text(
                  _etaLabel,
                  style: const TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w800,
                    fontSize: 13,
                  ),
                ),
              ),

              const SizedBox(width: AppConstants.spacingS),

              // Chat — visible durante todo el servicio, sea viaje, pedido o
              // mandado.
              //
              // Antes estaba cerrado a pedidos y mandados con un comentario que
              // decía que «no usan el chat de viaje». Dejó de ser cierto cuando
              // `_assertParticipant` del backend pasó a autorizar Trip, Errand
              // U Order: el historial, el texto y la foto funcionan con
              // cualquiera de los tres ids. Era una capacidad construida sin
              // puerta.
              ...[
                Badge(
                  isLabelVisible: _unreadChat > 0,
                  label: Text('$_unreadChat'),
                  child: Material(
                    color: AppColors.primary,
                    elevation: 4,
                    shadowColor: AppColors.shadow,
                    shape: const CircleBorder(),
                    child: InkWell(
                      onTap: () {
                        setState(() => _unreadChat = 0);
                        Navigator.of(context).push(
                          MaterialPageRoute<void>(
                            builder: (_) => TripChatScreen(
                              // El id del SERVICIO: en un pedido es el del
                              // pedido, en un viaje y en un mandado el de la
                              // solicitud. Es el mismo que el backend resuelve
                              // contra Trip, Errand u Order.
                              tripId: trip.request.orderId ?? trip.request.id,
                              // En un PEDIDO `passenger` es el negocio (así lo
                              // arma la oferta), pero el chat es con quien
                              // recibe: poner ahí el nombre del local sería un
                              // dato falso, no uno que falta.
                              peerName: trip.request.isOrder
                                  ? 'Cliente'
                                  : trip.request.passenger.name,
                              passengerId: trip.request.passenger.id,
                            ),
                          ),
                        );
                      },
                      customBorder: const CircleBorder(),
                      child: const Padding(
                        padding: EdgeInsets.all(8),
                        child: Icon(Icons.chat_bubble_rounded,
                            size: 24, color: Colors.white),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: AppConstants.spacingS),
              ],

              // «Entrego en X minutos», en mandados y pedidos (la oferta de un
              // pedido también lleva `errand`, así que `isErrand` es cierto en
              // los dos; la ruta se elige al enviar).
              //
              // En una compra a un local que no está conectado no hay cocina
              // que declare un tiempo ni ruta que medir hasta que la compra
              // empiece: el cliente no tenía NINGUNA forma de saber cuánto
              // falta. El único que lo sabe es quien está viendo la fila.
              if (trip.request.isErrand) ...[
                Material(
                  color: AppColors.warning,
                  elevation: 4,
                  shadowColor: AppColors.shadow,
                  shape: const CircleBorder(),
                  child: InkWell(
                    onTap: () => _preguntarEta(trip),
                    customBorder: const CircleBorder(),
                    child: const Padding(
                      padding: EdgeInsets.all(8),
                      child: Icon(Icons.schedule_rounded,
                          size: 24, color: Colors.white),
                    ),
                  ),
                ),
                const SizedBox(width: AppConstants.spacingS),
              ],

              // SOS — emergency, accessible throughout the active trip.
              Material(
                color: AppColors.error,
                elevation: 4,
                shadowColor: AppColors.shadow,
                shape: const CircleBorder(),
                child: InkWell(
                  onTap: () => context.push('/safety'),
                  customBorder: const CircleBorder(),
                  child: const Padding(
                    padding: EdgeInsets.all(8),
                    child: Icon(Icons.sos_rounded, size: 24, color: Colors.white),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  /// Le pregunta al repartidor en cuánto entrega y se lo manda al cliente.
  ///
  /// Opciones fijas y no un teclado: va conduciendo o está en una fila, y
  /// escribir un número con el dedo en la calle es lo que hace que nadie lo
  /// use. Se puede volver a tocar cuantas veces haga falta — la fila se
  /// mueve, y un tiempo que cambió y no se dijo es peor que no haber
  /// prometido nada.
  Future<void> _preguntarEta(ActiveTripEntity trip) async {
    final minutos = await showModalBottomSheet<int>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Padding(
              padding: EdgeInsets.fromLTRB(20, 18, 20, 4),
              child: Text(
                '¿En cuánto entregas?',
                style: TextStyle(fontWeight: FontWeight.w800, fontSize: 17),
              ),
            ),
            const Padding(
              padding: EdgeInsets.fromLTRB(20, 0, 20, 12),
              child: Text(
                'Se lo avisamos al cliente. Si cambia, vuelve a tocarlo.',
                style: TextStyle(fontSize: 13),
              ),
            ),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final m in [10, 15, 20, 30, 45, 60, 90])
                  Padding(
                    padding: const EdgeInsets.only(left: 12),
                    child: ActionChip(
                      label: Text('$m min'),
                      onPressed: () => Navigator.of(ctx).pop(m),
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 18),
          ],
        ),
      ),
    );
    if (minutos == null || !mounted) return;

    final motivo = await enviarEtaDeMandado(
      trip.request.orderId ?? trip.request.id,
      minutos,
      esPedido: trip.request.isOrder,
    );
    if (!mounted) return;
    if (motivo != null) {
      AppSnackbar.showError(context, motivo);
    } else {
      AppSnackbar.showSuccess(context, 'Le avisamos: entregas en ~$minutos min.');
    }
  }

  String _statusLabel(ActiveTripEntity trip) {
    final workMode = _deliveryWorkMode(trip.request);
    return switch (trip.state) {
      ActiveTripState.toPickup => switch (workMode) {
          WorkMode.pedido => 'Yendo al restaurante',
          WorkMode.paquete => 'Yendo a recoger el paquete',
          WorkMode.mandado => 'Yendo a realizar el mandado',
          WorkMode.pasajero => 'Yendo al pasajero',
        },
      ActiveTripState.waiting => switch (workMode) {
          WorkMode.pedido => 'En el local · recoge el pedido',
          WorkMode.paquete => 'Recogiendo el paquete',
          WorkMode.mandado => 'Realizando el mandado',
          WorkMode.pasajero => 'Esperando pasajero',
        },
      ActiveTripState.inProgress => switch (workMode) {
          WorkMode.pedido => 'Entregando el pedido',
          WorkMode.paquete => 'Entregando el paquete',
          WorkMode.mandado => 'Entregando el mandado',
          WorkMode.pasajero => 'En camino al destino',
        },
    };
  }

  // ── Bottom card ──────────────────────────────────────────────────────────

  Widget _buildBottomCard(ActiveTripEntity trip) {
    // La prueba de foto se decide por el TIPO REAL del viaje (envío/pedido/
    // mandado), no por el modo del conductor: desde la unificación recibe
    // entregas aunque esté en modo Pasajeros (antes se saltaba la foto).
    final isDelivery = trip.request.isDelivery;
    final tarjeta = switch (trip.state) {
      ActiveTripState.toPickup => GoingToPassengerCard(
          trip: trip,
          routeProgress: _routeProgress,
          isEnvios: isDelivery,
          onArrived: _isLoading ? null : _handleArrived,
          onCancelled: _handleCancelled,
        ),
      ActiveTripState.waiting => WaitingPassengerCard(
          trip: trip,
          isEnvios: isDelivery,
          isMandado: trip.request.isErrand,
          onStartTrip: isDelivery || _isLoading ? null : _handleStartTrip,
          onPickupConfirm: isDelivery && !_isLoading ? _handlePickupConfirm : null,
        ),
      ActiveTripState.inProgress => TripInProgressCard(
          trip: trip,
          routeProgress: _routeProgress,
          onFinishTrip: _isLoading ? null : _handleFinishTrip,
        ),
    };
    return _PanelInferior(child: tarjeta);
  }

  // Deriva el modo de trabajo del TIPO REAL del viaje (no del selector del
  // conductor): así envíos/pedidos/mandados disparan su flujo de foto y estados
  // aunque el conductor esté en modo Pasajeros (unificación del despacho).
  WorkMode _deliveryWorkMode(TripRequestEntity r) {
    if (r.isErrand) return WorkMode.mandado;
    if (r.isOrder) return WorkMode.pedido;
    if (r.isEnvios) return WorkMode.paquete;
    return WorkMode.pasajero;
  }

  // ── Action handlers ──────────────────────────────────────────────────────

  Future<void> _handleArrived() async {
    setState(() => _isLoading = true);
    try {
      final trip = ref.read(activeTripProvider);
      await ref.read(activeTripProvider.notifier).arrivedAtPassenger();
      if (trip != null) {
        final workMode = _deliveryWorkMode(trip.request);
        if (trip.request.isOrder) {
          // Entrega de pedido: llegó al negocio a recoger.
          DriverWsService().sendOrderStatus(trip.request.orderId!, 'at_pickup');
        } else if (workMode.isErrand) {
          DriverWsService().sendErrandStatus(trip.request.id, 'shopping');
        } else {
          DriverWsService().sendTripStatus(trip.request.id, 'arrived');
        }
      }
    } catch (_) {
      if (mounted) AppSnackbar.showError(context, 'Error al actualizar estado');
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  /// Iniciar el viaje con el pasajero a bordo.
  ///
  /// Si el viaje lleva código de abordaje, se le pide al pasajero y el
  /// SERVIDOR lo comprueba ANTES de que cambie nada en pantalla: con el
  /// WebSocket de antes, un código equivocado habría dejado la app «en
  /// trayecto» y el viaje sin empezar al otro lado. Un código rechazado vuelve
  /// a abrir el diálogo con el motivo, para que se lo pida otra vez.
  Future<void> _handleStartTrip({String? errorPrevio}) async {
    final trip = ref.read(activeTripProvider);
    if (trip == null) return;
    final conCodigo = trip.request.requiresBoardingPin;

    String? pin;
    if (conCodigo) {
      pin = await showCustodyPinDialog(
        context,
        phase: CustodyPinPhase.boarding,
        errorText: errorPrevio,
      );
      if (!mounted || pin == null) return;
    }

    setState(() => _isLoading = true);
    String? rechazo;
    try {
      if (conCodigo) {
        await cambiarEstadoViaje(
          tripId: trip.request.id,
          estado: 'in_progress',
          pin: pin,
        );
      }
      await ref.read(activeTripProvider.notifier).startTrip();
      // Sin código, como siempre: el aviso por el socket.
      if (!conCodigo) {
        DriverWsService().sendTripStatus(trip.request.id, 'in_progress');
      }
    } on CierreViajeError catch (e) {
      if (e.reintentable) {
        if (mounted) {
          AppSnackbar.showError(
            context,
            'No se pudo confirmar el inicio con el servidor. Revisa tu '
            'conexión e inténtalo otra vez.',
          );
        }
      } else {
        rechazo = e.mensaje;
      }
    } catch (_) {
      if (mounted) {
        AppSnackbar.showError(context, 'Error al iniciar el viaje');
      }
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
    // El servidor dijo que no (código equivocado, demasiados intentos): se
    // vuelve a pedir, con su motivo. Cancelar el diálogo deja el viaje como
    // estaba.
    if (rechazo != null && mounted) {
      await _handleStartTrip(errorPrevio: rechazo);
    }
  }

  /// Para pedido/paquete: requiere foto del paquete antes de salir.
  Future<void> _handlePickupConfirm() async {
    if (!mounted) return;
    final trip = ref.read(activeTripProvider);
    if (trip == null) return;

    final workMode = _deliveryWorkMode(trip.request);
    final proof = await PickupProofSheet.show(
      context,
      businessName: trip.request.passenger.name,
      workMode: workMode,
    );

    if (!mounted || proof == null) return;

    // Cadena de custodia al RECOGER: solo en pedidos, donde el negocio está
    // registrado y ve su PIN en el portal. En un mandado se recoge en un
    // establecimiento cualquiera (farmacia, tienda) que no tiene forma de dar
    // un PIN — allí la custodia se prueba en la entrega. Se pide ANTES de
    // avanzar el estado local: si el conductor cancela, no cambia nada.
    final necesitaPin = trip.request.isOrder;
    String? pin;
    if (necesitaPin) {
      pin = await showCustodyPinDialog(context, phase: CustodyPinPhase.pickup);
      if (!mounted || pin == null) return;
    }

    setState(() => _isLoading = true);
    try {
      final tripBeforeStart = ref.read(activeTripProvider);
      // Pedido y mandado: el servidor confirma ANTES de que la pantalla
      // avance. Con el socket a ciegas, un «recogido» que se perdía dejaba la
      // app «en camino al cliente» y al cliente viendo «el repartidor va al
      // local».
      final conAcuse = trip.request.isOrder || workMode.isErrand;
      if (conAcuse) {
        final sigue = await _confirmarPaso(
          request: trip.request,
          estadoPedido: 'in_transit',
          estadoMandado: 'on_the_way',
          fasePin: necesitaPin ? CustodyPinPhase.pickup : null,
          pin: pin,
          actualCost: proof.actualCost,
        );
        if (!sigue) return;
      }
      await ref.read(activeTripProvider.notifier).confirmPickupAndStart(
            photoPath: proof.photoPath,
            orderRef: proof.orderRef,
          );
      if (tripBeforeStart != null) {
        if (!conAcuse) {
          DriverWsService().sendTripStatus(tripBeforeStart.request.id, 'in_progress');
        }
        // La foto de recogida sube al backend en segundo plano (best-effort).
        final pickupPhoto = proof.photoPath;
        if (pickupPhoto != null) {
          unawaited(uploadProofPhoto(
            kind: tripBeforeStart.request.isOrder
                ? 'order'
                : workMode.isErrand
                    ? 'errand'
                    : 'trip',
            id: tripBeforeStart.request.isOrder
                ? tripBeforeStart.request.orderId!
                : tripBeforeStart.request.id,
            phase: 'pickup',
            photoPath: pickupPhoto,
          ));
        }
      }
      if (mounted) {
        final msg = workMode == WorkMode.paquete
            ? 'Paquete recogido · En camino al destinatario'
            : workMode == WorkMode.mandado
                ? 'Mandado realizado · En camino al cliente'
                : 'Pedido recogido · En camino al cliente';
        AppSnackbar.showSuccess(context, msg);
      }
    } catch (_) {
      if (mounted) {
        AppSnackbar.showError(context, 'Error al iniciar la entrega');
      }
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> _handleFinishTrip() async {
    // Marca que estamos finalizando: cuando finishTrip() anule el estado, el
    // build NO debe redirigir a /home (vamos a /trip-summary).
    _finishing = true;
    final tripBeforeFinish = ref.read(activeTripProvider);
    final workMode = tripBeforeFinish != null
        ? _deliveryWorkMode(tripBeforeFinish.request)
        : WorkMode.pasajero;

    // Licor: la cédula va PRIMERO. Después de la foto y el PIN el pedido ya
    // está en la mano de quien lo recibe.
    if (tripBeforeFinish?.request.pideCedula ?? false) {
      final mayor = await confirmarCedula(context);
      if (!mounted) return;
      if (!mayor) {
        _finishing = false;
        return;
      }
    }

    // Para entregas (envío/pedido/mandado) pedimos la prueba de foto ANTES de
    // cerrar el viaje. Si cerráramos primero, `finishTrip()` deja el estado en
    // null y la pantalla navega a /home antes de que el conductor pueda
    // fotografiar la entrega (bug reportado: "se sale y se termina el envío").
    DeliveryProof? proof;
    if (workMode.isDelivery && tripBeforeFinish != null) {
      proof = await DeliveryProofSheet.show(
        context,
        recipientName: tripBeforeFinish.request.passenger.name,
        workMode: workMode,
      );
      if (!mounted) return;
    }

    // Cadena de custodia: quien recibe dicta su PIN de 4 dígitos. Se pide antes
    // de cerrar el servicio; si el conductor cancela, la entrega no se marca.
    // Los ENVÍOS también: es mercancía que cambia de manos, y era el único
    // servicio de reparto sin prueba de entrega verificable.
    final necesitaPin = tripBeforeFinish != null &&
        (tripBeforeFinish.request.isOrder ||
            tripBeforeFinish.request.isEnvios ||
            workMode.isErrand);
    String? pin;
    if (necesitaPin) {
      pin = await showCustodyPinDialog(context, phase: CustodyPinPhase.delivery);
      if (!mounted) return;
      if (pin == null) {
        _finishing = false; // permite reintentar la entrega
        return;
      }
    }

    setState(() => _isLoading = true);
    // Lo que liquidó el SERVIDOR. Se guarda aquí fuera para que el acumulado
    // del día sume su neto y no el que estima el teléfono.
    LiquidacionViaje? liquidacion;
    try {
      if (tripBeforeFinish != null) {
        if (tripBeforeFinish.request.isOrder || workMode.isErrand) {
          // Entregado: el backend liquida el domicilio en la billetera y
          // devuelve al repartidor al despacho. Igual que el viaje de abajo,
          // por HTTP y esperando el «sí»: sin él no se enseña el resumen.
          final sigue = await _confirmarPaso(
            request: tripBeforeFinish.request,
            estadoPedido: 'delivered',
            estadoMandado: 'delivered',
            fasePin: CustodyPinPhase.delivery,
            pin: pin,
            // Se llegó hasta aquí: si llevaba licor, ya dijo que la revisó.
            cedulaRevisada: tripBeforeFinish.request.pideCedula,
            alLiquidar: (l) => liquidacion = l,
          );
          if (!sigue) {
            // No se confirmó (ya se dijo por qué): el servicio sigue abierto
            // y se puede volver a intentar sin salir de la pantalla.
            _finishing = false;
            if (mounted) setState(() => _isLoading = false);
            return;
          }
        } else {
          // Por HTTP y ESPERANDO respuesta, no por el socket a ciegas.
          //
          // Cerrar el viaje liquida la tarifa, le paga al conductor y lo libera
          // para el siguiente. Con `sendTripStatus` eso se mandaba sin acuse: si
          // el socket estaba caído el mensaje se descartaba en silencio y esta
          // pantalla seguía adelante igual — resumen en el teléfono, pasajero
          // "en trayecto" para siempre, cero liquidación y el conductor marcado
          // ON_TRIP, fuera del despacho sin enterarse. Si el servidor no
          // confirma, aquí se lanza y el viaje NO se da por terminado.
          liquidacion = await cambiarEstadoViaje(
            tripId: tripBeforeFinish.request.id,
            estado: 'completed',
            pin: pin,
          );
        }
        // La respuesta trae la liquidación real (viaje, pedido o mandado). Va
        // al mismo buzón donde la dejaba el `trip_status_ack`, que es donde la
        // busca el resumen — por el id del servicio, que es el del resumen.
        final real = liquidacion;
        if (real != null) {
          DriverWsService().publicarLiquidacion(TripSettlement(
            tripId: tripBeforeFinish.request.id,
            finalFare: real.finalFare,
            netEarning: real.netEarning,
            commission: real.commission,
          ));
        }
      }

      // La prueba de entrega sube al backend en segundo plano (best-effort).
      final deliveryPhoto = proof?.photoPath;
      if (tripBeforeFinish != null && deliveryPhoto != null) {
        unawaited(uploadProofPhoto(
          kind: tripBeforeFinish.request.isOrder
              ? 'order'
              : workMode.isErrand
                  ? 'errand'
                  : 'trip',
          id: tripBeforeFinish.request.isOrder
              ? tripBeforeFinish.request.orderId!
              : tripBeforeFinish.request.id,
          phase: 'delivery',
          photoPath: deliveryPhoto,
        ));
      }

      // La FIRMA, por el mismo camino. Antes se perdía: la hoja capturaba
      // los trazos y solo devolvía un booleano, así que el destinatario
      // firmaba y no quedaba nada. Para un envío es feo; para carga es
      // inservible, porque esa firma es la prueba que se reclama.
      final firma = proof?.signatureBytes;
      if (tripBeforeFinish != null && firma != null) {
        unawaited(uploadSignature(
          kind: tripBeforeFinish.request.isOrder
              ? 'order'
              : workMode.isErrand
                  ? 'errand'
                  : 'trip',
          id: tripBeforeFinish.request.isOrder
              ? tripBeforeFinish.request.orderId!
              : tripBeforeFinish.request.id,
          bytes: firma,
          signedBy: proof?.signedBy,
        ));
      }

      final tripModel =
          await ref.read(activeTripProvider.notifier).finishTrip();
      // El neto del servidor manda. `tripModel.netEarning` lo calcula el
      // teléfono con su propia tasa de comisión, y esa cuenta ya se retiró del
      // resto de la app por dar cifras distintas a las del backend.
      await ref
          .read(driverStatusProvider.notifier)
          .updateEarnings(liquidacion?.netEarning ?? tripModel.netEarning);
      if (!mounted) return;

      if (workMode.isDelivery) {
        context.go(
          '/trip-summary',
          extra: tripModel.copyWith(
            isDeliveryTrip: true,
            deliveryPhotoPath: proof?.photoPath,
            hasSignature: proof?.hasSignature ?? false,
          ),
        );
      } else {
        context.go('/trip-summary', extra: tripModel);
      }
    } catch (e) {
      if (mounted) {
        // El motivo del servidor, no un "Error al finalizar el viaje" que no
        // dice si fue el PIN, la red o que el viaje ya estaba cerrado. Y
        // `_finishing` vuelve a false: el viaje sigue abierto y el conductor
        // tiene que poder darle otra vez sin salirse de la pantalla.
        AppSnackbar.showError(
          context,
          e is CierreViajeError ? e.mensaje : 'No se pudo finalizar el viaje.',
        );
        _finishing = false;
        setState(() => _isLoading = false);
      }
    }
  }

  /// Manda al servidor un paso de un PEDIDO o un MANDADO y espera su «sí».
  ///
  /// Devuelve `true` si se puede seguir. `false` significa «quédate donde
  /// estás», y para entonces ya se le dijo al repartidor por qué: el PIN se
  /// volvió a pedir y lo canceló, no hay red, o el cliente canceló el servicio
  /// (en ese caso la pantalla ya se cerró).
  ///
  /// Si el servidor todavía no tiene la ruta —una versión anterior— se manda
  /// por el socket, que es lo que se hacía antes.
  Future<bool> _confirmarPaso({
    required TripRequestEntity request,
    required String estadoPedido,
    required String estadoMandado,
    required CustodyPinPhase? fasePin,
    String? pin,
    double? actualCost,
    bool cedulaRevisada = false,
    void Function(LiquidacionViaje liquidacion)? alLiquidar,
  }) async {
    var pinActual = pin;
    while (true) {
      try {
        if (request.isOrder) {
          final paso = await cambiarEstadoPedido(
            orderId: request.orderId!,
            estado: estadoPedido,
            pin: pinActual,
            cedulaRevisada: cedulaRevisada,
          );
          final liq = paso.liquidacion;
          if (liq != null) alLiquidar?.call(liq);
          if (!paso.confirmado) {
            DriverWsService()
                .sendOrderStatus(request.orderId!, estadoPedido, pin: pinActual);
          }
        } else {
          final paso = await cambiarEstadoMandado(
            errandId: request.id,
            estado: estadoMandado,
            actualCost: actualCost,
            pin: pinActual,
            cedulaRevisada: cedulaRevisada,
          );
          final liq = paso.liquidacion;
          if (liq != null) alLiquidar?.call(liq);
          if (!paso.confirmado) {
            DriverWsService().sendErrandStatus(
              request.id,
              estadoMandado,
              actualCost: actualCost,
              pin: pinActual,
            );
          }
        }
        return true;
      } on CierreViajeError catch (e) {
        if (!mounted) return false;
        if (e.cancelado) {
          AppSnackbar.showInfo(context, e.mensaje);
          _handleCancelled();
          return false;
        }
        if (e.esPin && fasePin != null) {
          // Con su motivo y en el mismo diálogo: un aviso suelto obligaba a
          // repetir la foto de la entrega para volver a escribir el código.
          pinActual = await showCustodyPinDialog(
            context,
            phase: fasePin,
            errorText: e.mensaje,
          );
          if (!mounted || pinActual == null) return false;
          continue;
        }
        AppSnackbar.showError(context, e.mensaje);
        return false;
      }
    }
  }

  void _handleCancelled() {
    _posSub?.cancel();

    ref.read(activeTripProvider.notifier).state = null;
    if (mounted) context.go('/home');
  }

  // ── Dialogs ──────────────────────────────────────────────────────────────

  Future<void> _showCannotLeaveDialog() async {
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Viaje en curso'),
        content: const Text(
          'No puedes salir mientras el viaje está en progreso. '
          'Finaliza el viaje primero.',
        ),
        actions: [
          ElevatedButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Entendido'),
          ),
        ],
      ),
    );
  }

  Future<void> _confirmGoBack() async {
    if (!mounted) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('¿Salir del viaje?'),
        content: const Text('Si sales ahora el viaje será cancelado.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Quedarse'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            style: TextButton.styleFrom(foregroundColor: AppColors.error),
            child: const Text('Salir'),
          ),
        ],
      ),
    );
    if (confirmed == true && mounted) _handleCancelled();
  }
}

/// Aviso mientras el GPS todavía no ha dado una lectura propia.
///
/// Sin él, el conductor acepta un viaje y ve un mapa sin trayecto, sin nada que
/// le diga por qué ni cuánto va a durar — y lo natural es pensar que la app se
/// colgó. La línea no está porque no se sabe desde dónde trazarla, y eso se
/// puede decir en una frase en vez de dejarlo adivinar.
class _BuscandoSenalGps extends StatelessWidget {
  const _BuscandoSenalGps();

  @override
  Widget build(BuildContext context) {
    return Positioned(
      left: 16,
      right: 16,
      bottom: 16,
      child: SafeArea(
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: AppColors.textPrimary.withValues(alpha: 0.92),
            borderRadius: BorderRadius.circular(14),
          ),
          child: const Padding(
            padding: EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            child: Row(
              children: [
                SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    valueColor: AlwaysStoppedAnimation(Colors.white),
                  ),
                ),
                SizedBox(width: 12),
                Expanded(
                  child: Text(
                    'Buscando señal GPS para trazar el trayecto…',
                    style: TextStyle(
                      color: Colors.white,
                      fontSize: 13,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// LA TARJETA DEL VIAJE NO CABÍA EN TODOS LOS TELÉFONOS.
///
/// Las tres tarjetas (camino a recoger, esperando, en curso) son columnas
/// fijas pensadas para un teléfono alto. En uno bajo, o con la letra del
/// sistema agrandada, o con notas y paradas, la tarjeta pasaba del alto
/// disponible y se recortaba por arriba; y en los Android de borde a borde la
/// barra de navegación del sistema iba encima del botón final («Llegué»,
/// «Iniciar viaje», «Finalizar»). Aquí se le pone techo —lo que no quepa se
/// desplaza dentro— y se reserva el alto de la barra del sistema con el mismo
/// color de la tarjeta, para que debajo no asome una franja de mapa.
class _PanelInferior extends StatelessWidget {
  const _PanelInferior({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    return ConstrainedBox(
      constraints: BoxConstraints(maxHeight: media.size.height * 0.72),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            child,
            if (media.viewPadding.bottom > 0)
              ColoredBox(
                color: context.surfaceColor,
                child: SizedBox(height: media.viewPadding.bottom),
              ),
          ],
        ),
      ),
    );
  }
}
