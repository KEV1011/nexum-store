import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_client/core/network/api_client.dart';
import 'package:nexum_client/core/utils/lista_json.dart';
import 'package:nexum_client/features/transport/domain/entities/transport_request_entity.dart';
import 'package:nexum_client/features/transport/domain/entities/trip_option_entity.dart';
import 'package:nexum_client/shared/models/cancelacion_info.dart';
import 'package:nexum_client/shared/services/transport_ws_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _kKey = 'nexum_transport_v1';

class TransportState {
  const TransportState({
    this.requests = const [],
    this.isLoading = true,
  });

  final List<TransportRequestEntity> requests;
  final bool isLoading;

  List<TransportRequestEntity> get active =>
      requests.where((r) => r.isActive).toList();

  List<TransportRequestEntity> get past =>
      requests.where((r) => !r.isActive).toList();

  TransportRequestEntity? byId(String id) {
    for (final r in requests) {
      if (r.id == id) return r;
    }
    return null;
  }

  TransportState copyWith({
    List<TransportRequestEntity>? requests,
    bool? isLoading,
  }) {
    return TransportState(
      requests: requests ?? this.requests,
      isLoading: isLoading ?? this.isLoading,
    );
  }
}

class TransportNotifier extends StateNotifier<TransportState> {
  TransportNotifier(this._dio, this._wsService) : super(const TransportState()) {
    _load();
    _listenToWs();
  }

  final Dio _dio;
  final TransportWsService _wsService;
  final _timers = <String, List<Timer>>{};
  final _wsSubscribed = <String>{};
  final _random = Random();
  StreamSubscription<TripUpdateEvent>? _tripSub;
  StreamSubscription<DriverLocationEvent>? _locationSub;

  /// Se completa cuando los viajes guardados ya están en memoria. Lo espera el
  /// arranque para saber si hay que devolver al pasajero a su viaje en vez de
  /// dejarlo en el inicio.
  final _cargado = Completer<void>();
  Future<void> get cargado => _cargado.future;

  /// Se avisa SIEMPRE, incluso si el provider murió antes de cargar: quien
  /// espera este futuro es el arranque de la app, y dejarlo colgado sería
  /// dejar al pasajero mirando el splash.
  void _avisarCargado() {
    if (!_cargado.isCompleted) _cargado.complete();
  }

  Future<void> _load() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getStringList(_kKey) ?? [];
    if (!mounted) {
      _avisarCargado();
      return;
    }
    // VIAJE A VIAJE, y pase lo que pase se avisa.
    //
    // Antes este `map` iba suelto: un solo viaje guardado que no se pudiera
    // leer hacía lanzar a `_load()`, y entonces no se actualizaba el estado
    // NI se llamaba a `_avisarCargado()` — o sea, el Completer que espera el
    // arranque no se completaba nunca y la app se quedaba en el splash. El
    // comentario de `_avisarCargado` ya advertía justo de ese daño, pero solo
    // estaba cubierto el caso de que el provider muriera.
    //
    // Esta caché la escribió una versión ANTERIOR de la app, así que basta
    // con que el parser pase a exigir un campo que entonces no se guardaba.
    final requests = <TransportRequestEntity>[];
    for (final s in raw) {
      try {
        requests.add(
          TransportRequestEntity.fromJson(jsonDecode(s) as Map<String, dynamic>),
        );
      } catch (_) {
        // Ese viaje no se puede leer; los demás sí, y la app arranca.
      }
    }
    state = state.copyWith(requests: requests, isLoading: false);
    // Después de dejar el estado puesto: quien despierte con este futuro va a
    // leer `state` acto seguido.
    _avisarCargado();
    unawaited(_resumeActiveTracking(requests));
  }

  /// Vuelve a enganchar el seguimiento tras volver del segundo plano.
  ///
  /// Android puede cortar el socket —o matar el proceso entero— mientras la
  /// app está en el fondo. Al volver, lo que se ve en pantalla es lo último
  /// que llegó antes de salir: un viaje "buscando conductor" que en realidad
  /// ya tiene uno en la puerta. Esto releé el estado real del servidor y
  /// reabre el socket sin esperar al backoff.
  Future<void> reanudar() async {
    if (!mounted) return;
    await _resumeActiveTracking(state.requests);
  }

  /// Al reabrir la app, reconecta el WS y se resuscribe a los viajes que siguen
  /// activos para reanudar el seguimiento en vivo. El backend responde a cada
  /// `subscribe_trip` con un snapshot `trip_update`, así que el estado (estado
  /// del viaje, conductor, ubicación) se reconcilia solo. En web el WS está
  /// deshabilitado y esto es un no-op silencioso.
  Future<void> _resumeActiveTracking(
    List<TransportRequestEntity> requests,
  ) async {
    final active = requests.where((r) => r.isActive).toList();
    if (active.isEmpty) return;

    // Una lectura REST por viaje activo antes de suscribirse: es la única vía
    // que devuelve el PIN del envío (el WS nunca lo manda, porque ese mismo
    // mensaje lo ve el repartidor). Sin esto, quien reinstala la app con un
    // envío en curso se queda sin el PIN y no puede cerrar la entrega.
    for (final r in active) {
      try {
        final res = await _dio.get<Map<String, dynamic>>('/client/trips/${r.id}');
        final trip = res.data?['data'] as Map<String, dynamic>?;
        if (trip == null || !mounted) continue;
        _applyTripUpdate(TripUpdateEvent(tripId: r.id, payload: {'trip': trip}));
      } catch (_) {
        // Sin red: se sigue con lo guardado en el teléfono.
      }
    }
    if (!mounted) return;

    // `reconectarYa` y no `connect`: al volver del segundo plano el socket
    // puede seguir "abierto" pero muerto, y `connect` lo daría por bueno.
    final wsOk = await _wsService.reconectarYa();
    if (!wsOk || !mounted) return;
    for (final r in active) {
      if (_wsSubscribed.add(r.id)) {
        _wsService.subscribeTrip(r.id);
      }
    }
  }

  void _listenToWs() {
    _tripSub = _wsService.tripUpdates.listen(_applyTripUpdate);
    _locationSub = _wsService.driverLocations.listen(_applyLocationUpdate);
  }

  /// Por qué NO se aplicó el cupón del último viaje pedido, o null.
  ///
  /// El viaje se crea igual —dejar a alguien sin taxi por un descuento sería un
  /// mal cambio— pero hay que decirlo: cobrar de más en silencio es peor.
  String? avisoCupon;

  Future<String> request({
    required TransportServiceType serviceType,
    required String origin,
    required String destination,
    /// Categoría elegida en el selector ('TAXI' | 'PARTICULAR' | 'MOTO').
    /// Manda sobre [serviceType]: el enum de la app solo tiene tres valores y
    /// no distingue taxi de particular, así que sin esto un pasajero que elige
    /// TAXI acababa con un viaje registrado (y tarifado) como particular.
    String? categoria,
    /// 'efectivo' | 'transferencia' | 'en_linea'. El conductor lo ve en la
    /// oferta: aceptar esperando efectivo y encontrarse una transferencia le
    /// descuadra la caja y ya no puede rechazarla.
    String? paymentMethod,
    /// Código del cupón. Va el CÓDIGO, nunca el monto: el descuento lo calcula
    /// el servidor al canjearlo contra la tarifa que él mismo midió.
    String? promoCode,
    /// Para cuándo lo quiere, en ISO UTC. Null = ahora mismo.
    String? scheduledFor,
    /// Indicación para el conductor («Estoy en la portería»). Máx. 140.
    String? passengerNote,
    String? recipientName,
    String? recipientPhone,
    String? packageDescription,
    /// Quién ENTREGA el paquete, con documento, y qué declara que va dentro.
    /// Solo en envíos: el servidor ignora lo que llegue en una carrera de
    /// pasajeros, y con razón — ahí no hay nada que declarar.
    Map<String, dynamic>? remitente,
    Map<String, dynamic>? declaracion,
    double surgeMultiplier = 1.0,
    double? originLat,
    double? originLng,
    double? destLat,
    double? destLng,
    double? distanceKm,
    int? etaMinutes,
    /// Paradas intermedias: `[{name, lat?, lng?, order}]`. El servidor mide el
    /// trayecto PASANDO por las que tienen punto, así que encarecen el viaje.
    List<Map<String, dynamic>>? stops,
  }) async {
    // Distancia/ETA reales (Google Directions) cuando el booking las resolvió;
    // estimación local como fallback para texto libre.
    final distance = distanceKm ?? (1.5 + _random.nextDouble() * 6.5);
    var fare = (serviceType.estimateFare(distance) * surgeMultiplier).roundToDouble();
    var eta = etaMinutes ?? (distance * 2.5 + 3).round();
    var distanciaFinal = distance;

    String id;
    String ref;
    String? deliveryPin;
    String? boardingPin;
    String? notaGuardada;
    // Lo que selló el SERVIDOR con el cupón. La app no vuelve a restar nada:
    // su validación previa era solo para enseñar el precio.
    var promoDiscount = 0;
    double? totalPasajero;
    avisoCupon = null;

    try {
      final res = await _dio.post<Map<String, dynamic>>(
        '/client/trips/request',
        data: {
          'serviceType': categoria?.toLowerCase() ?? serviceType.name,
        if (stops != null && stops.isNotEmpty) 'stops': stops,
          'originAddress': origin,
          'destinationAddress': destination,
          'estimatedFare': fare,
          'distanceKm': distance,
          'etaMinutes': eta,
          if (originLat != null) 'originLat': originLat,
          if (originLng != null) 'originLng': originLng,
          if (destLat != null) 'destLat': destLat,
          if (destLng != null) 'destLng': destLng,
          if (recipientName != null) 'recipientName': recipientName,
          if (recipientPhone != null) 'recipientPhone': recipientPhone,
          if (packageDescription != null) 'packageDescription': packageDescription,
          if (remitente != null) 'remitente': remitente,
          if (declaracion != null) 'declaracion': declaracion,
          if (paymentMethod != null) 'paymentMethod': paymentMethod,
          if (promoCode != null && promoCode.isNotEmpty) 'promoCode': promoCode,
          if (scheduledFor != null) 'scheduledFor': scheduledFor,
          if (passengerNote != null && passengerNote.trim().isNotEmpty)
            'passengerNote': passengerNote.trim(),
        },
      );
      final data = res.data!['data'] as Map<String, dynamic>;
      id = data['id'] as String;
      ref = data['requestRef'] as String;
      // PIN de entrega del ENVÍO: el backend lo genera al crear el viaje y esta
      // respuesta es la ÚNICA que lo trae (nunca viaja en las actualizaciones,
      // que las ve también el repartidor). Si se descarta aquí, el cliente no
      // tiene qué dictar y la entrega no se puede cerrar nunca.
      deliveryPin = data['deliveryPin'] as String?;
      // Mismo trato para el código de abordaje: solo llega en las vistas
      // propias del pasajero, y esta es la primera.
      boardingPin = data['boardingPin'] as String?;
      notaGuardada = data['passengerNote'] as String?;
      avisoCupon = data['promoError'] as String?;
      promoDiscount = (data['promoDiscount'] as num?)?.round() ?? 0;
      totalPasajero = (data['totalPasajero'] as num?)?.toDouble();
      // El precio, la distancia y el tiempo son los que calculó el SERVIDOR.
      // Los de arriba eran una estimación local para poder pintar algo, y
      // guardarlos era lo que hacía que el pasajero viera una cifra al pedir y
      // otra al bajarse. Si el backend aún no los devuelve, se quedan los
      // locales: una app nueva contra un servidor viejo no debe romperse.
      final delServidor = (data['estimatedFare'] as num?)?.toDouble();
      if (delServidor != null && delServidor > 0) fare = delServidor;
      final kmServidor = (data['distanceKm'] as num?)?.toDouble();
      if (kmServidor != null && kmServidor > 0) distanciaFinal = kmServidor;
      final etaServidor = (data['etaMinutes'] as num?)?.toInt();
      if (etaServidor != null && etaServidor > 0) eta = etaServidor;
    } on DioException catch (e) {
      // Sin backend no hay viaje real que despachar: se propaga el error para
      // que la pantalla lo muestre (nada de ids locales inventados). El
      // mensaje del servidor MANDA sobre el genérico: cuando rechaza por falta
      // del punto de recogida dice exactamente qué hacer, y taparlo con
      // "revisa tu conexión" manda a la persona a mirar el wifi.
      final delServidor = (e.response?.data as Map?)?['error'] as String?;
      throw Exception(
        delServidor ?? 'No se pudo solicitar el viaje. Revisa tu conexión.',
      );
    } catch (_) {
      throw Exception('No se pudo solicitar el viaje. Revisa tu conexión.');
    }

    final req = TransportRequestEntity(
      id: id,
      requestRef: ref,
      deliveryPin: deliveryPin,
      boardingPin: boardingPin,
      passengerNote: notaGuardada,
      promoDiscount: promoDiscount,
      totalPasajero: totalPasajero,
      serviceType: serviceType,
      originAddress: origin,
      destinationAddress: destination,
      estimatedFare: fare,
      distanceKm: distanciaFinal,
      etaMinutes: eta,
      // Un viaje reservado NO está buscando conductor: lo dice el servidor y
      // se respeta, o la pantalla enseñaría «buscando» toda la noche.
      status: scheduledFor != null
          ? TransportStatus.scheduled
          : TransportStatus.searching,
      scheduledFor:
          scheduledFor != null ? DateTime.tryParse(scheduledFor) : null,
      createdAt: DateTime.now(),
      recipientName: recipientName,
      recipientPhone: recipientPhone,
      packageDescription: packageDescription,
      originLat: originLat,
      originLng: originLng,
      destLat: destLat,
      destLng: destLng,
    );

    final updated = [req, ...state.requests];
    state = state.copyWith(requests: updated, isLoading: false);
    unawaited(_persist(updated));

    final wsOk = await _wsService.connect();
    if (wsOk) {
      if (_wsSubscribed.add(id)) _wsService.subscribeTrip(id);
    } else {
      // Sin WS (p. ej. web): seguimiento REAL por polling del backend, no
      // una simulación con conductores inventados.
      _startPolling(id);
    }

    return id;
  }

  void _applyTripUpdate(TripUpdateEvent event) {
    if (!mounted) return;
    final payload = event.payload['trip'] as Map<String, dynamic>?;
    if (payload == null) return;

    _update(event.tripId, (r) {
      final statusStr = payload['status'] as String?;
      // El backend envía snake_case ('in_progress'); el enum usa camelCase
      // ('inProgress'). Sin esta conversión el estado "En trayecto" se descartaba.
      final normalized = statusStr?.replaceAllMapped(
        RegExp(r'_([a-z])'),
        (m) => m[1]!.toUpperCase(),
      );
      final status = normalized != null
          ? TransportStatus.values.firstWhere(
              (s) => s.name == normalized,
              orElse: () => r.status,
            )
          : r.status;

      final acceptedAtStr = payload['acceptedAt'] as String?;
      final completedAtStr = payload['completedAt'] as String?;
      final scheduledForStr = payload['scheduledFor'] as String?;

      return r.copyWith(
        status: status,
        // De vuelta a buscar: el conductor anterior soltó el viaje. Su ficha
        // ya no dice nada cierto, y sin esto se quedaba en pantalla.
        sinConductor: status == TransportStatus.searching,
        // El PIN solo llega por las vistas propias del cliente (creación y
        // `GET /client/trips/:id`); si el mensaje no lo trae, se conserva.
        deliveryPin: payload['deliveryPin'] as String? ?? r.deliveryPin,
        boardingPin: payload['boardingPin'] as String? ?? r.boardingPin,
        driverName: payload['driverName'] as String? ?? r.driverName,
        driverPhone: payload['driverPhone'] as String? ?? r.driverPhone,
        maskedPhone: payload['maskedPhone'] as String? ?? r.maskedPhone,
        contactChannel: payload['contactChannel'] as String? ?? r.contactChannel,
        driverVehicle: payload['driverVehicle'] as String? ?? r.driverVehicle,
        driverVehicleType:
            payload['driverVehicleType'] as String? ?? r.driverVehicleType,
        // `fromJson` devuelve null cuando el mensaje no trae ficha, así que la
        // que ya teníamos se conserva en vez de borrarse en la primera
        // actualización de posición — que es lo que le pasó al PIN.
        driverCard: DriverCardInfo.fromJson(payload) ?? r.driverCard,
        etaMinutes: payload['etaMinutes'] as int? ?? r.etaMinutes,
        // Tarifa REAL sellada por el backend al completar. Llegaba en el DTO
        // desde hace tiempo y la app no la leía: el pasajero terminaba el
        // viaje viendo la estimación del principio, que se calcula con otra
        // fórmula y casi nunca coincide con lo que paga.
        finalFare: (payload['finalFare'] as num?)?.toDouble() ?? r.finalFare,
        driverId: payload['driverId'] as String? ?? r.driverId,
        promoDiscount:
            (payload['promoDiscount'] as num?)?.round() ?? r.promoDiscount,
        totalPasajero:
            (payload['totalPasajero'] as num?)?.toDouble() ?? r.totalPasajero,
        scheduledFor: scheduledForStr != null
            ? DateTime.tryParse(scheduledForStr)
            : r.scheduledFor,
        acceptedAt: acceptedAtStr != null
            ? DateTime.tryParse(acceptedAtStr)
            : r.acceptedAt,
        completedAt: completedAtStr != null
            ? DateTime.tryParse(completedAtStr)
            : r.completedAt,
        driverLat: (payload['driverLat'] as num?)?.toDouble() ?? r.driverLat,
        driverLng: (payload['driverLng'] as num?)?.toDouble() ?? r.driverLng,
        // Viaje encadenado. Si el mensaje lo dice, manda; si no lo trae (las
        // actualizaciones de estado no lo calculan), solo se conserva mientras
        // el viaje siga ACEPTADO: en cuanto arranca hacia la recogida, el
        // conductor ya terminó el otro.
        terminandoOtroViaje: payload.containsKey('driverFinishingOtherTrip')
            ? payload['driverFinishingOtherTrip'] == true
            : status == TransportStatus.accepted && r.terminandoOtroViaje,
        cancelacion: CancelacionInfo.fromJson(payload['cancelacion']),
      );
    });
  }

  void _applyLocationUpdate(DriverLocationEvent event) {
    if (!mounted) return;
    _update(
      event.tripId,
      (r) => r.copyWith(driverLat: event.lat, driverLng: event.lng),
    );
  }

  /// Seguimiento por REST cuando el WS no está disponible: consulta el estado
  /// real del viaje cada 5 s y lo aplica igual que un `trip_update`, hasta que
  /// el viaje termina.
  void _startPolling(String id) {
    final timer = Timer.periodic(const Duration(seconds: 5), (t) async {
      if (!mounted) {
        t.cancel();
        return;
      }
      try {
        final res = await _dio.get<Map<String, dynamic>>('/client/trips/$id');
        final trip = res.data?['data'] as Map<String, dynamic>?;
        if (trip == null || !mounted) return;
        _applyTripUpdate(TripUpdateEvent(tripId: id, payload: {'trip': trip}));
        final status = trip['status'] as String?;
        if (status == 'completed' || status == 'cancelled') t.cancel();
      } catch (_) {
        // Red intermitente: se reintenta en el siguiente tick.
      }
    });
    _timers.putIfAbsent(id, () => []).add(timer);
  }

  /// Cancela el viaje. [aceptaCobro] es lo que la persona aceptó pagar si el
  /// conductor ya va en camino; null = gratis.
  ///
  /// Primero el servidor: el viaje sigue en pantalla y con su seguimiento hasta
  /// que de verdad quede cancelado. Enseñar «cancelado» con un conductor en
  /// camino es peor que hacer esperar un segundo.
  Future<ResultadoCancelar> cancelRequest(
    String id, {
    double? aceptaCobro,
  }) async {
    try {
      await _dio.post<Map<String, dynamic>>(
        '/client/trips/$id/cancel',
        // Siempre va: así el servidor sabe que esta app enseña el valor, y si
        // el tiempo gratis se acabó mientras decidía, lo dice en vez de cobrar.
        data: {'aceptaCobro': aceptaCobro ?? 0},
      );
    } on DioException catch (e) {
      final d = e.response?.data;
      final motivo = d is Map ? d['error'] : null;
      final cobro = d is Map ? d['cobro'] : null;
      return ResultadoCancelar.no(
        motivo is String && motivo.isNotEmpty
            ? motivo
            : 'No pudimos cancelar el viaje. Revisa tu conexión e inténtalo '
                'de nuevo.',
        cobro: cobro is num ? cobro.toDouble() : null,
      );
    }
    for (final t in _timers[id] ?? <Timer>[]) {
      t.cancel();
    }
    _timers.remove(id);
    _wsService.unsubscribeTrip(id);
    _update(id, (r) => r.copyWith(status: TransportStatus.cancelled));
    return const ResultadoCancelar.ok();
  }

  /// Califica el viaje y **manda la nota al servidor**.
  ///
  /// Antes solo tocaba el estado en memoria: el pasajero ponía sus estrellas,
  /// las veía pintadas, y la calificación se perdía al cerrar la app. El
  /// conductor nunca se enteraba y seguía con el 5,0 de fábrica.
  ///
  /// Devuelve el motivo si el servidor la rechaza, o null si quedó guardada.
  /// Califica el viaje. [elogios] son claves del catálogo (`GET /client/config`);
  /// el servidor descarta lo que no reconozca y corta en su tope.
  Future<String?> rateRequest(
    String id,
    int stars, {
    String? comment,
    List<String>? elogios,
  }) async {
    _update(id, (r) => r.copyWith(rating: stars, ratingComment: comment));
    try {
      await _dio.post<Map<String, dynamic>>(
        '/client/trips/$id/rate',
        data: {
          'stars': stars,
          if (comment != null) 'comment': comment,
          if (elogios != null && elogios.isNotEmpty) 'tags': elogios,
        },
      );
      return null;
    } on DioException catch (e) {
      final data = e.response?.data;
      if (data is Map && data['error'] is String) return data['error'] as String;
      return 'No se pudo enviar tu calificación. Revisa tu conexión.';
    }
  }

  /// Solicita una propina para el viaje [id]. Devuelve la URL de checkout de
  /// Wompi para abrir el pago, o null si falla. El 100% va al conductor.
  Future<String?> tipTrip(String id, double amount) async {
    try {
      final res = await _dio.post<Map<String, dynamic>>(
        '/client/trips/$id/tip',
        data: {'amount': amount},
      );
      return (res.data?['data'] as Map<String, dynamic>?)?['paymentUrl'] as String?;
    } catch (_) {
      return null;
    }
  }

  void _update(
    String id,
    TransportRequestEntity Function(TransportRequestEntity) fn,
  ) {
    final updated = [
      for (final r in state.requests)
        if (r.id == id) fn(r) else r,
    ];
    state = state.copyWith(requests: updated);
    unawaited(_persist(updated));
  }

  Future<void> _persist(List<TransportRequestEntity> requests) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setStringList(
      _kKey,
      requests.map((r) => jsonEncode(r.toJson())).toList(),
    );
  }

  @override
  void dispose() {
    // Si muere antes de cargar (p. ej. al cambiar de cuenta), quien espera
    // `cargado` —el arranque— no puede quedarse colgado.
    _avisarCargado();
    for (final timers in _timers.values) {
      for (final t in timers) t.cancel();
    }
    _tripSub?.cancel();
    _locationSub?.cancel();
    super.dispose();
  }
}

// ── Providers ─────────────────────────────────────────────────────────────────

final _transportWsServiceProvider = Provider<TransportWsService>((ref) {
  return TransportWsService();
});

final transportProvider =
    StateNotifierProvider<TransportNotifier, TransportState>(
  (ref) => TransportNotifier(
    ref.read(apiClientProvider),
    ref.read(_transportWsServiceProvider),
  ),
);

final transportByIdProvider =
    Provider.family<TransportRequestEntity?, String>((ref, id) {
  return ref.watch(transportProvider).byId(id);
});

// Historial de viajes finalizados desde el backend; si la red falla se usa el
// historial local persistido para que la pantalla degrade sin error.
final tripHistoryProvider =
    FutureProvider.autoDispose<List<TransportRequestEntity>>((ref) async {
  final dio = ref.read(apiClientProvider);
  try {
    final res = await dio.get<Map<String, dynamic>>('/client/trips/history');
    // Viaje a viaje: uno ilegible caía al `catch` y se enseñaba el historial
    // local, más viejo, sin decir que lo era.
    return listaDeJson(res.data?['data'], TransportRequestEntity.fromJson);
  } catch (_) {
    return ref.read(transportProvider).past;
  }
});

// Fetches the current surge multiplier for Pamplona centre (default origin).
// Falls back to null on network error so the UI degrades gracefully.
final surgeEstimateProvider =
    FutureProvider.autoDispose<FareEstimate?>((ref) async {
  final dio = ref.read(apiClientProvider);
  try {
    final res = await dio.get<Map<String, dynamic>>(
      '/client/trips/estimate',
      queryParameters: {
        'lat': 7.3754,
        'lng': -72.6486,
        'distanceKm': 4.0,
        'etaMinutes': 10,
      },
    );
    final data = res.data?['data'] as Map<String, dynamic>?;
    if (data == null) return null;
    return FareEstimate.fromJson(data);
  } catch (_) {
    return null;
  }
});

// ─── Opciones de viaje (categorías con precio del servidor) ──────────────────

/// Los cuatro puntos que definen un trayecto. Sirve de clave del provider: dos
/// búsquedas del mismo trayecto reutilizan la respuesta en vez de volver a
/// cotizar, que es lo que pasaría con una clave que cambiara en cada rebuild.
class TripRoutePoints {
  const TripRoutePoints({
    required this.originLat,
    required this.originLng,
    required this.destLat,
    required this.destLng,
    this.paradas = '',
  });

  final double originLat;
  final double originLng;
  final double destLat;
  final double destLng;

  /// Paradas con punto, en el formato que espera el servidor:
  /// `"lat,lng;lat,lng"`. Cadena y no lista porque esto es la CLAVE de la
  /// familia del provider: dos listas con el mismo contenido son objetos
  /// distintos y volverían a cotizar sin necesidad, mientras que dos cadenas
  /// iguales son iguales. Y si las paradas cambian, la clave cambia y se
  /// vuelve a pedir el precio — que es justo lo que tiene que pasar.
  final String paradas;

  @override
  bool operator ==(Object other) =>
      other is TripRoutePoints &&
      other.originLat == originLat &&
      other.originLng == originLng &&
      other.destLat == destLat &&
      other.destLng == destLng &&
      other.paradas == paradas;

  @override
  int get hashCode =>
      Object.hash(originLat, originLng, destLat, destLng, paradas);
}

/// Categorías disponibles para un trayecto, cotizadas por el servidor.
///
/// A diferencia de `surgeEstimateProvider`, este NO se traga el error: si la
/// cotización falla, el pasajero tiene que enterarse — un precio en blanco o
/// una tarjeta vacía le haría pedir un viaje sin saber cuánto cuesta.
final tripOptionsProvider = FutureProvider.autoDispose
    .family<TripOptionsEntity, TripRoutePoints>((ref, puntos) async {
  final dio = ref.read(apiClientProvider);
  final res = await dio.get<Map<String, dynamic>>(
    '/client/trips/options',
    queryParameters: {
      'originLat': puntos.originLat,
      'originLng': puntos.originLng,
      'destLat': puntos.destLat,
      'destLng': puntos.destLng,
      if (puntos.paradas.isNotEmpty) 'stops': puntos.paradas,
    },
  );
  final data = res.data?['data'] as Map<String, dynamic>?;
  if (data == null) {
    throw Exception('No pudimos calcular las tarifas. Intenta de nuevo.');
  }
  return TripOptionsEntity.fromJson(data);
});
