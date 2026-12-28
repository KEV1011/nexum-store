import 'package:nexum_client/shared/models/cancelacion_info.dart';
import 'package:nexum_client/shared/models/driver_card_info.dart';
import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import 'package:nexum_client/core/network/api_client.dart';
import 'package:nexum_client/core/ubicacion/ubicacion_gate.dart';
import 'package:nexum_client/features/errands/domain/entities/errand_entity.dart';
import 'package:nexum_client/shared/services/transport_ws_service.dart';

// ── State ─────────────────────────────────────────────────────────────────────

class ErrandState {
  const ErrandState({
    this.active,
    this.past = const [],
    this.isLoading = false,
  });

  final ErrandEntity? active;
  final List<ErrandEntity> past;
  final bool isLoading;

  ErrandState copyWith({
    ErrandEntity? active,
    bool clearActive = false,
    List<ErrandEntity>? past,
    bool? isLoading,
  }) =>
      ErrandState(
        active: clearActive ? null : (active ?? this.active),
        past: past ?? this.past,
        isLoading: isLoading ?? this.isLoading,
      );
}

// ── Notifier ──────────────────────────────────────────────────────────────────

class ErrandNotifier extends StateNotifier<ErrandState> {
  ErrandNotifier(this._dio, this._wsService, {bool restaurar = true})
      : super(const ErrandState()) {
    _listenToWs();
    if (restaurar) {
      unawaited(_restaurarActivo());
    } else {
      _cargado.complete();
    }
  }

  final Dio _dio;

  /// Se completa cuando ya se preguntó al servidor por un mandado abierto.
  /// Lo espera el arranque para devolver al cliente a su mandado.
  final _cargado = Completer<void>();
  Future<void> get cargado => _cargado.future;

  /// El mandado abierto vivía SOLO en memoria: si el sistema cerraba la app a
  /// mitad de una compra, al volver el cliente no veía su mandado ni el PIN
  /// que tiene que dictarle al repartidor en la puerta. El servidor sí lo
  /// tiene (`/client/errands/active`, con el PIN); se adopta al arrancar.
  Future<void> _restaurarActivo() async {
    try {
      final res =
          await _dio.get<Map<String, dynamic>>('/client/errands/active');
      final data = res.data?['data'] as Map<String, dynamic>?;
      // Si mientras tanto el cliente ya creó o abrió otro, ese manda.
      if (data != null && mounted && state.active == null) {
        await _adoptar(data);
      }
    } catch (_) {
      // Sin red: se arranca sin mandado; el cliente puede volver a abrir.
    } finally {
      if (!_cargado.isCompleted) _cargado.complete();
    }
  }

  /// Empieza a seguir un mandado tal como lo devuelve el servidor.
  Future<void> _adoptar(Map<String, dynamic> data) async {
    final errandId = data['id'] as String;
    _clearTimers();
    _activeServerId = errandId;
    state = state.copyWith(active: ErrandEntity.fromServer(data));
    final wsOk = await _wsService.connect();
    if (!mounted || _activeServerId != errandId) return;
    if (wsOk) {
      _wsService.subscribeErrand(errandId);
    } else {
      _startPolling(errandId);
    }
  }
  final TransportWsService _wsService;
  StreamSubscription<ErrandUpdateEvent>? _sub;

  /// Server-assigned ID for the active errand (may differ from the local ID
  /// used while the request is in flight).
  String? _activeServerId;

  final _timers = <Timer>[];

  // ── WS listener ─────────────────────────────────────────────────────────────

  void _listenToWs() {
    _sub = _wsService.errandUpdates.listen(_applyErrandUpdate);
  }

  void _applyErrandUpdate(ErrandUpdateEvent event) {
    if (!mounted) return;
    if (event.errandId != _activeServerId) return;

    final dto = event.payload['errand'] as Map<String, dynamic>?;
    if (dto == null) return;

    final current = state.active;
    if (current == null) return;

    final statusStr = dto['status'] as String?;
    final status = _mapStatus(statusStr) ?? current.status;

    final updated = current.copyWith(
      status: status,
      // De vuelta a buscar: el mandadero anterior lo soltó.
      sinConductor: status == ErrandStatus.searching,
      messengerName: (dto['driverName'] as String?) ?? current.messengerName,
      messengerPhone: (dto['driverPhone'] as String?) ?? current.messengerPhone,
      // fromJson devuelve null si el aviso no trae ficha: se conserva la que
      // ya había en vez de borrarla en la primera actualización.
      driverCard: DriverCardInfo.fromJson(dto) ?? current.driverCard,
      messengerRating:
          (dto['driverRating'] as num?)?.toDouble() ?? current.messengerRating,
      actualPurchaseCost:
          (dto['actualPurchaseCost'] as num?)?.toDouble() ??
          current.actualPurchaseCost,
      // Cada actualización trae el estado completo: si no viene la marca, la
      // búsqueda está viva (o el mandado ya tiene quién lo haga).
      sinRepartidor: dto['sinRepartidor'] == true,
      // La entrega se puede corregir después de pedir, y con ella el valor.
      dropoffAddress: dto['dropoffAddress'] as String?,
      dropoffLat: (dto['dropoffLat'] as num?)?.toDouble(),
      dropoffLng: (dto['dropoffLng'] as num?)?.toDouble(),
      serviceFee: (dto['serviceFee'] as num?)?.toDouble(),
      couponDiscount: (dto['couponDiscount'] as num?)?.toDouble(),
      cancelacion: CancelacionInfo.fromJson(dto['cancelacion']),
    );

    if (status == ErrandStatus.delivered) {
      // Entregado: se MANTIENE como activo para que la pantalla muestre el
      // resumen del envío y permita calificar al mensajero (antes se limpiaba
      // y la pantalla rebotaba a /home sin resumen ni calificación). Se deja de
      // escuchar este mandado; el cliente cierra la tarjeta al terminar.
      state = state.copyWith(active: updated);
      if (_activeServerId != null) _wsService.unsubscribeErrand(_activeServerId!);
      _activeServerId = null;
      _clearTimers();
    } else if (status == ErrandStatus.cancelled) {
      state = state.copyWith(
        clearActive: true,
        past: [updated, ...state.past],
      );
      _activeServerId = null;
      _clearTimers();
    } else {
      state = state.copyWith(active: updated);
    }
  }

  ErrandStatus? _mapStatus(String? raw) => estadoDeMandado(raw);

  // ── Public API ───────────────────────────────────────────────────────────────

  /// Empieza a seguir un mandado que creó el SERVIDOR (la compra en un
  /// comercio que todavía no es cliente). Devuelve false si no se pudo leer.
  ///
  /// Sin esto, la pantalla de seguimiento se abría sin mandado activo,
  /// rebotaba al inicio y el cliente nunca veía su compra: ni quién la tomó,
  /// ni el PIN para recibirla, ni la forma de cancelarla.
  Future<bool> seguirMandado(String errandId) async {
    try {
      final res =
          await _dio.get<Map<String, dynamic>>('/client/errands/$errandId');
      final data = res.data?['data'] as Map<String, dynamic>?;
      if (data == null || !mounted) return false;
      await _adoptar(data);
      return true;
    } catch (_) {
      return false;
    }
  }

  /// Vuelve a buscar quién haga el mandado después de que la búsqueda se
  /// agotó. Devuelve null si el servidor la reabrió, o el motivo si no.
  Future<String?> reintentarBusqueda() async {
    final serverId = _activeServerId;
    final current = state.active;
    if (serverId == null || current == null) return null;
    try {
      await _dio.post<void>('/client/errands/$serverId/reintentar');
      if (mounted && state.active?.id == current.id) {
        state = state.copyWith(active: current.copyWith(sinRepartidor: false));
      }
      return null;
    } catch (e) {
      return e is DioException
          ? (e.response?.data is Map
                  ? (e.response!.data as Map)['error'] as String?
                  : null) ??
              'No pudimos volver a buscar. Revisa tu conexión.'
          : 'No pudimos volver a buscar. Inténtalo de nuevo.';
    }
  }

  /// Cuánto costará el servicio del mandado, antes de pedirlo. Manda al
  /// servidor exactamente lo mismo que [createErrand] y el servidor calcula con
  /// la misma función, así el precio que se enseña es el que se cobra. Null si
  /// no se pudo (sin red, o un servidor viejo sin la ruta).
  Future<double?> cotizar({
    required String pickupAddress,
    required String dropoffAddress,
    double? pickupLat,
    double? pickupLng,
    double? dropoffLat,
    double? dropoffLng,
  }) async {
    try {
      final cliente = await _currentCoords();
      final res = await _dio.post<Map<String, dynamic>>(
        '/client/errands/cotizar',
        data: {
          'pickupAddress': pickupAddress,
          'dropoffAddress': dropoffAddress,
          if (pickupLat != null && pickupLng != null) ...{
            'pickupLat': pickupLat,
            'pickupLng': pickupLng,
          },
          if (dropoffLat != null && dropoffLng != null) ...{
            'dropoffLat': dropoffLat,
            'dropoffLng': dropoffLng,
          },
          if (cliente != null) 'clienteLat': cliente.$1,
          if (cliente != null) 'clienteLng': cliente.$2,
        },
      );
      final data = res.data?['data'];
      final fee = data is Map ? data['serviceFee'] : null;
      return fee is num ? fee.toDouble() : null;
    } catch (_) {
      return null;
    }
  }

  /// [pickupLat]/[pickupLng] vienen de la dirección que el cliente eligió en
  /// la lista o en el mapa. Mandan sobre el GPS del teléfono: la recogida
  /// suele ser en otro sitio (una tienda, la casa de alguien), y anclar el
  /// despacho a donde está parado el cliente mandaba al mensajero al lugar
  /// equivocado.
  Future<void> createErrand(
    ErrandEntity errand, {
    double? pickupLat,
    double? pickupLng,
    double? dropoffLat,
    double? dropoffLng,
    String? paymentMethod,
    String? promoCode,
  }) async {
    state = state.copyWith(active: errand, isLoading: true);

    try {
      // La recogida SOLO si se eligió en la lista o en el mapa. Antes, sin
      // elegirla, se mandaba el GPS del cliente COMO SI fuera la recogida, y
      // el repartidor navegaba a donde estaba el cliente pensando que ahí
      // estaba el local. Ahora el GPS va aparte (`clienteLat/Lng`): sirve
      // para saber la ciudad —y así el servidor ubica lo escrito, como
      // «Parque principal»— y para buscar repartidor cerca.
      final coords = (pickupLat != null && pickupLng != null)
          ? (pickupLat, pickupLng)
          : null;
      final cliente = await _currentCoords();
      final res = await _dio.post<Map<String, dynamic>>(
        '/client/errands/request',
        data: {
          'category': errand.category.name,
          'description': errand.description,
          'pickupAddress': errand.pickupAddress,
          'dropoffAddress': errand.dropoffAddress,
          if (errand.purchaseBudget != null)
            'purchaseBudget': errand.purchaseBudget,
          if (errand.notes != null) 'notes': errand.notes,
          if (coords != null) 'pickupLat': coords.$1,
          if (coords != null) 'pickupLng': coords.$2,
          if (dropoffLat != null && dropoffLng != null) ...{
            'dropoffLat': dropoffLat,
            'dropoffLng': dropoffLng,
          },
          if (cliente != null) 'clienteLat': cliente.$1,
          if (cliente != null) 'clienteLng': cliente.$2,
          // Esta pantalla enseña el precio exacto antes de pedir: el
          // servidor cobra lo cotizado (a las apps viejas, el mínimo).
          'cotizado': true,
          if (paymentMethod != null) 'paymentMethod': paymentMethod,
          if (promoCode != null) 'promoCode': promoCode,
        },
      );

      final data = res.data!['data'] as Map<String, dynamic>;
      final serverId = data['id'] as String;
      _activeServerId = serverId;

      // Patch the active entity with the server-assigned ID and ref. El
      // deliveryPin lo genera el backend: es lo que el cliente dicta al
      // mandadero para que pueda cerrar la entrega.
      // El servicio lo calcula el servidor (distancia, sector, recargos):
      // se adopta el suyo, que es el que se cobra.
      final servicio = data['serviceFee'];
      final serverErrand = errand.copyWith(
        id: serverId,
        status: ErrandStatus.searching,
        deliveryPin: data['deliveryPin'] as String?,
        serviceFee: servicio is num ? servicio.toDouble() : null,
        couponDiscount: (data['couponDiscount'] as num?)?.toDouble(),
        cancelacion: CancelacionInfo.fromJson(data['cancelacion']),
      );
      state = state.copyWith(active: serverErrand, isLoading: false);

      // Subscribe to real-time updates.
      final wsOk = await _wsService.connect();
      if (wsOk) {
        _wsService.subscribeErrand(serverId);
      } else {
        // Sin WS (p. ej. web): seguimiento real por polling del backend.
        _startPolling(serverId);
      }
    } catch (e) {
      // El servidor no creó el mandado: se limpia y se informa en la
      // pantalla (nada de mensajeros simulados).
      state = state.copyWith(clearActive: true, isLoading: false);
      _activeServerId = null;
      // Si contestó, su motivo; culpar a la conexión manda a revisar el wifi
      // a quien tiene un saldo pendiente o marcó mal la dirección.
      final data = e is DioException ? e.response?.data : null;
      final motivo = data is Map ? data['error'] : null;
      throw Exception(
        motivo is String && motivo.isNotEmpty
            ? motivo
            : 'No se pudo solicitar el mandado. Revisa tu conexión.',
      );
    }
  }

  /// Ubicación actual del cliente (mejor esfuerzo) para el matching del mandado.
  /// Devuelve null si el GPS no está disponible o el permiso se deniega
  /// (p. ej. web): en ese caso el backend ancla la búsqueda al centro de Pamplona.
  Future<(double, double)?> _currentCoords() async {
    try {
      // Un provider no tiene `BuildContext`, así que no puede enseñar la
      // divulgación — y sin divulgación no se pide el permiso. Aquí solo se
      // aprovecha si ya está concedido; si no, el backend ancla la búsqueda
      // como ya hacía. El permiso se pide desde la pantalla del mandado,
      // donde la recogida se elige con el selector de punto.
      if (!await Ubicacion.concedido()) return null;
      // Con tope: bajo techo el GPS puede no responder nunca, y la pantalla se
      // quedaba en «Calculando…» con el botón de pedir apagado.
      final pos = await Geolocator.getCurrentPosition()
          .timeout(const Duration(seconds: 6));
      return (pos.latitude, pos.longitude);
    } catch (_) {
      return null;
    }
  }

  /// El cliente confirma la recepción. Se MANTIENE como activo (entregado) para
  /// mostrar el resumen y permitir calificar; se cierra al tocar "Volver".
  void markDelivered() {
    final current = state.active;
    if (current == null) return;
    final done = current.copyWith(status: ErrandStatus.delivered);
    state = state.copyWith(active: done);
    if (_activeServerId != null) _wsService.unsubscribeErrand(_activeServerId!);
    _activeServerId = null;
    _clearTimers();
  }

  /// Califica un mandado entregado. La nota le llega al LOCAL donde se compró:
  /// antes se quedaba en este teléfono. Devuelve el motivo si no se guardó.
  Future<String?> calificar(String id, int stars) async {
    try {
      await _dio.post<void>('/client/errands/$id/rate', data: {'stars': stars});
    } on DioException catch (e) {
      final d = e.response?.data;
      final motivo = d is Map ? d['error'] : null;
      return motivo is String && motivo.isNotEmpty
          ? motivo
          : 'No se guardó tu calificación. Revisa tu conexión.';
    }
    final current = state.active;
    if (mounted && current?.id == id) {
      state = state.copyWith(active: current!.copyWith(rating: stars));
    }
    return null;
  }

  /// Cierra la tarjeta del envío entregado: lo archiva en el historial y limpia
  /// el activo (la pantalla vuelve al inicio).
  void dismissDelivered() {
    final current = state.active;
    if (current == null) return;
    state = state.copyWith(
      clearActive: true,
      past: [current, ...state.past],
    );
  }

  /// Cancela el mandado. Devuelve `null` si el servidor lo aceptó, o el motivo
  /// si NO se pudo: quien llama tiene que enseñarlo.
  ///
  /// Antes esto era fire-and-forget con `catch (_) {}`: el estado local pasaba
  /// a cancelado y, si la petición fallaba, el mandado seguía vivo en el
  /// servidor con el mandadero en camino. El cliente lo veía cancelado y ya no
  /// había forma de reintentar — `_activeServerId` se había puesto a null.
  ///
  /// [aceptaCobro]: ver `OrdersNotifier.cancelOrder`.
  Future<ResultadoCancelar> cancelErrand({double? aceptaCobro}) async {
    final current = state.active;
    if (current == null) return const ResultadoCancelar.ok();
    final serverId = _activeServerId;

    // Primero el servidor: el mandado sigue en pantalla y con su seguimiento
    // vivo hasta que de verdad quede cancelado.
    if (serverId != null) {
      try {
        await _dio.post<void>(
          '/client/errands/$serverId/cancel',
          data: {if (aceptaCobro != null) 'aceptaCobro': aceptaCobro},
        );
      } on DioException catch (e) {
        final d = e.response?.data;
        final motivo = d is Map ? d['error'] : null;
        final cobro = d is Map ? d['cobro'] : null;
        return ResultadoCancelar.no(
          motivo is String && motivo.isNotEmpty
              ? motivo
              : 'No pudimos cancelar el mandado. Revisa tu conexión e '
                  'inténtalo de nuevo.',
          cobro: cobro is num ? cobro.toDouble() : null,
        );
      }
      _wsService.unsubscribeErrand(serverId);
    }
    _clearTimers();
    _activeServerId = null;
    // El aviso por WebSocket pudo llegar antes y haberlo archivado ya.
    if (mounted && state.active?.id == current.id) {
      state = state.copyWith(
        clearActive: true,
        past: [
          current.copyWith(status: ErrandStatus.cancelled),
          ...state.past,
        ],
      );
    }
    return const ResultadoCancelar.ok();
  }

  // ── Polling REST (fallback sin WS) ─────────────────────────────────────────

  /// Consulta el estado real del mandado cada 5 s cuando no hay WebSocket;
  /// aplica cada snapshot igual que un `errand_update` del WS.
  void _startPolling(String errandId) {
    _clearTimers();
    _timers.add(Timer.periodic(const Duration(seconds: 5), (t) async {
      if (!mounted || _activeServerId != errandId) {
        t.cancel();
        return;
      }
      try {
        final res =
            await _dio.get<Map<String, dynamic>>('/client/errands/$errandId');
        final data = res.data?['data'] as Map<String, dynamic>?;
        if (data == null || !mounted) return;
        _applyErrandUpdate(
          ErrandUpdateEvent(errandId: errandId, payload: {'errand': data}),
        );
        final status = data['status'] as String?;
        if (status == 'delivered' || status == 'cancelled') t.cancel();
      } catch (_) {
        // Red intermitente: se reintenta en el siguiente tick.
      }
    }));
  }

  void _clearTimers() {
    for (final t in _timers) {
      t.cancel();
    }
    _timers.clear();
  }

  @override
  void dispose() {
    // Quien espera `cargado` es el arranque: nunca dejarlo colgado.
    if (!_cargado.isCompleted) _cargado.complete();
    _clearTimers();
    _sub?.cancel();
    super.dispose();
  }
}

// ── Provider ──────────────────────────────────────────────────────────────────

final errandProvider = StateNotifierProvider<ErrandNotifier, ErrandState>(
  (ref) => ErrandNotifier(
    ref.read(apiClientProvider),
    TransportWsService(),
  ),
);
