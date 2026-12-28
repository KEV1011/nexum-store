import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_client/shared/models/cancelacion_info.dart';
import 'package:nexum_client/core/network/api_client.dart';
import 'package:nexum_client/core/utils/lista_json.dart';
import 'package:nexum_client/features/cart/data/compra_api.dart';
import 'package:nexum_client/features/cart/presentation/providers/'
    'cart_provider.dart';
import 'package:nexum_client/features/orders/data/datasources/'
    'orders_datasource.dart';
import 'package:nexum_client/features/orders/domain/entities/'
    'customer_order_entity.dart';
import 'package:nexum_client/shared/services/order_ws_service.dart';

/// Estado de la lista de pedidos del cliente (activos + historial).
class OrdersState {
  const OrdersState({
    this.orders = const [],
    this.isLoading = true,
  });

  final List<CustomerOrderEntity> orders;
  final bool isLoading;

  List<CustomerOrderEntity> get active =>
      orders.where((o) => o.isActive).toList();

  List<CustomerOrderEntity> get past =>
      orders.where((o) => !o.isActive).toList();

  CustomerOrderEntity? byId(String id) {
    for (final o in orders) {
      if (o.id == id) return o;
    }
    return null;
  }

  OrdersState copyWith({
    List<CustomerOrderEntity>? orders,
    bool? isLoading,
  }) {
    return OrdersState(
      orders: orders ?? this.orders,
      isLoading: isLoading ?? this.isLoading,
    );
  }
}

class OrdersNotifier extends StateNotifier<OrdersState> {
  OrdersNotifier(this._dataSource, this._wsService, this._dio)
      : super(const OrdersState()) {
    _loadHistory();
    _listenToWs();
  }

  final OrdersDataSource _dataSource;
  final OrderWsService _wsService;
  final Dio _dio;

  /// Timers de simulación por pedido (fallback cuando WS no conecta).
  final _timers = <String, List<Timer>>{};

  /// Pedidos actualmente suscritos via WS (para no duplicar suscripción).
  final _wsSubscribed = <String>{};

  StreamSubscription<OrderUpdateEvent>? _wsSub;

  /// Se completa cuando el historial ya está en memoria (del servidor o de la
  /// caché local). Lo espera el arranque para saber si hay que devolver al
  /// pasajero a un pedido en curso en vez de dejarlo en el inicio.
  final _cargado = Completer<void>();
  Future<void> get cargado => _cargado.future;

  /// Vuelve a enganchar el seguimiento tras volver del segundo plano.
  Future<void> reanudar() async {
    if (!mounted) return;
    await _resumeActiveTracking(state.orders);
  }

  // ── init ───────────────────────────────────────────────────────────────────

  Future<void> _loadHistory() async {
    List<CustomerOrderEntity> history;
    try {
      // Historial REAL desde el backend (GET /client/orders).
      final res = await _dio.get<Map<String, dynamic>>('/client/orders');
      final list = res.data?['data'] as List<dynamic>?;
      if (list == null) throw Exception('sin datos');
      // Pedido a pedido: uno ilegible saltaba al `catch` y la pantalla
      // enseñaba el historial VIEJO del teléfono como si fuera el de ahora.
      final remote = listaDeJson(list, CustomerOrderEntity.fromApi);
      // La calificación es local del cliente (el backend no la guarda en el
      // resumen): se conserva superponiéndola por id sobre el historial remoto.
      final local = await _dataSource.fetchOrderHistory();
      final ratedById = {
        for (final o in local)
          if (o.isRated) o.id: o,
      };
      history = remote.map((o) {
        final r = ratedById[o.id];
        return r == null
            ? o
            : o.copyWith(
                rating: r.rating,
                ratingComment: r.ratingComment,
                ratedAt: r.ratedAt,
              );
      }).toList();
      unawaited(_dataSource.saveOrders(history));
    } catch (_) {
      // Sin conexión: historial local (cache).
      history = await _dataSource.fetchOrderHistory();
    }
    if (!mounted) {
      // Se avisa igual: quien espera este futuro es el arranque de la app, y
      // dejarlo colgado sería dejar al pasajero mirando el splash.
      if (!_cargado.isCompleted) _cargado.complete();
      return;
    }
    state = state.copyWith(orders: history, isLoading: false);
    if (!_cargado.isCompleted) _cargado.complete();
    unawaited(_resumeActiveTracking(history));
  }

  /// Al reabrir la app, reconecta el WS y se resuscribe a los pedidos que siguen
  /// activos para reanudar el seguimiento en vivo. El backend reenvía el estado
  /// actual al suscribirse, así que el pedido se reconcilia solo. En web el WS
  /// está deshabilitado y esto es un no-op.
  Future<void> _resumeActiveTracking(List<CustomerOrderEntity> orders) async {
    final active = orders.where((o) => o.isActive).toList();
    if (active.isEmpty) return;
    final wsOk = await _wsService.connect();
    if (!wsOk || !mounted) return;
    for (final o in active) {
      if (_wsSubscribed.add(o.id)) {
        _wsService.subscribeOrder(o.id);
      }
    }
  }

  void _listenToWs() {
    _wsSub = _wsService.updates.listen(_applyWsUpdate);
  }

  // ── placeOrder ─────────────────────────────────────────────────────────────

  /// Crea un pedido desde el carrito contra el backend real. Si no hay red,
  /// lanza (el checkout muestra el error): un pedido que el negocio nunca
  /// recibió no debe aparecer como confirmado.
  ///
  /// Devuelve el id del pedido para navegar al tracking.
  Future<String> placeOrder({
    required CartState cart,
    required String deliveryAddress,
    double? deliveryLat,
    double? deliveryLng,
    // Solo pesa en envíos a otra ciudad: que un repartidor de destino la
    // lleve a la puerta en vez de recogerla el cliente en la taquilla. El
    // servidor vuelve a decidir si se puede y SELLA el resultado.
    bool lastMile = false,
    /// Con qué paga. Se sanea en el servidor contra su catálogo y se SELLA:
    /// de él depende si el repartidor cobra en la puerta.
    String? paymentMethod,
    /// Marcó «Soy estudiante UP»: el servidor decide si aplica la tarifa.
    bool estudianteUP = false,
    /// Declaró ser mayor de 18: solo se pregunta si el carrito lleva licor.
    bool mayorDeEdad = false,
    /// Cupón de ZIPA: baja el domicilio y lo valida el servidor al crear.
    String? promoCode,
  }) async {
    final business = cart.business!;

    String id;
    String orderRef;
    // PIN que el cliente le dicta al repartidor al recibir. Solo viaja en la
    // respuesta del POST y en GET /client/orders*: las actualizaciones en vivo
    // usan el mismo DTO que ve el repartidor y JAMÁS lo incluyen.
    String? deliveryPin;

    try {
      final res = await _dio.post<Map<String, dynamic>>(
        '/client/orders',
        data: {
          'businessId': business.id,
          'deliveryAddress': deliveryAddress,
          if (deliveryLat != null) 'deliveryLat': deliveryLat,
          if (deliveryLng != null) 'deliveryLng': deliveryLng,
          if (lastMile) 'lastMile': true,
          if (paymentMethod != null) 'paymentMethod': paymentMethod,
          if (estudianteUP) 'estudianteUP': true,
          if (mayorDeEdad) 'mayorDeEdad': true,
          if (promoCode != null) 'promoCode': promoCode,
          'items': cart.items
              .map(
                (item) => {
                  'productId': item.product.id,
                  'quantity': item.quantity,
                  // El precio va como referencia; el servidor lo recalcula
                  // desde el catálogo con los ids de abajo y ese es el que
                  // manda. Se sigue enviando por las versiones del backend
                  // que aún no resuelven opciones.
                  'unitPrice': item.unitPrice,
                  'optionIds': item.optionIds,
                  if (item.optionsSummary != null)
                    'optionsSummary': item.optionsSummary,
                  if (item.notes != null) 'notes': item.notes,
                },
              )
              .toList(),
        },
      );
      final data = res.data!['data'] as Map<String, dynamic>;
      id = data['id'] as String;
      orderRef = data['orderRef'] as String;
      deliveryPin = data['deliveryPin'] as String?;
    } on DioException catch (e) {
      // El backend explica POR QUÉ rechazó el pedido (producto agotado, negocio
      // cerrado, límite de solicitudes…). Tragarse ese mensaje y culpar a la
      // conexión mandaba al cliente a revisar su wifi cuando el problema era
      // otro, y a nosotros a adivinar.
      final data = e.response?.data;
      // El local no atiende pedidos directos: el checkout lo convierte en la
      // compra por mandado en vez de enseñar el rechazo.
      if (data is Map<String, dynamic> &&
          data['code'] == kCodigoComprarPorMandado) {
        throw const ComprarPorMandado();
      }
      final motivo = data is Map<String, dynamic> ? data['error'] as String? : null;
      throw Exception(
        motivo ?? 'No se pudo enviar el pedido. Revisa tu conexión.',
      );
    } catch (_) {
      throw Exception('No se pudo enviar el pedido. Revisa tu conexión.');
    }

    final order = CustomerOrderEntity(
      id: id,
      orderRef: orderRef,
      businessName: business.name,
      businessAddress: business.address,
      deliveryAddress: deliveryAddress,
      // El pedido nace PENDING: el negocio debe confirmarlo y fijar el tiempo
      // de preparación antes de que se busque repartidor.
      status: CustomerOrderStatus.pending,
      lines: cart.items
          .map(
            (item) => OrderLineEntity(
              productName: item.product.name,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              optionsSummary: item.optionsSummary,
              notes: item.notes,
            ),
          )
          .toList(),
      subtotal: cart.subtotal,
      deliveryFee: business.deliveryFee,
      createdAt: DateTime.now(),
      etaMinutes: business.etaMinutes,
      deliveryPin: deliveryPin,
      deliveryLat: deliveryLat,
      deliveryLng: deliveryLng,
    );

    final newOrders = [order, ...state.orders];
    state = state.copyWith(orders: newOrders);
    unawaited(_dataSource.saveOrders(newOrders));

    final wsOk = await _wsService.connect();
    if (wsOk) {
      if (_wsSubscribed.add(id)) _wsService.subscribeOrder(id);
    } else {
      // Sin WS (p. ej. web): seguimiento real por polling del backend.
      _startPolling(id);
    }

    return id;
  }

  // ── WS update handler ──────────────────────────────────────────────────────

  void _applyWsUpdate(OrderUpdateEvent event) {
    if (!mounted) return;
    final payload = event.payload;

    _updateOrder(event.orderId, (order) {
      final statusStr = payload['status'] as String?;
      final status = statusStr != null
          ? CustomerOrderStatus.values.firstWhere(
              (s) => s.name == statusStr,
              orElse: () => order.status,
            )
          : order.status;

      final pickedUpAtStr = payload['pickedUpAt'] as String?;
      final deliveredAtStr = payload['deliveredAt'] as String?;
      final acceptedAtStr = payload['acceptedAt'] as String?;
      final readyAtStr = payload['readyAt'] as String?;

      return order.copyWith(
        status: status,
        // Un pedido que vuelve a estos estados no tiene repartidor: el que
        // tenía lo soltó. Sin borrarlo, su ficha seguía en pantalla.
        sinConductor: const {
          CustomerOrderStatus.pending,
          CustomerOrderStatus.confirmed,
          CustomerOrderStatus.preparing,
          CustomerOrderStatus.inIntercityTransit,
          CustomerOrderStatus.atDestinationHub,
        }.contains(status),
        // El PIN solo viene por REST (GET /client/orders/:id); el WS usa el
        // mismo DTO que ve el repartidor y nunca lo trae. Se adopta si llega
        // —caso de reinstalar la app— y si no, se conserva el que ya había.
        deliveryPin: payload['deliveryPin'] as String? ?? order.deliveryPin,
        // Geografía real: llega en cada sondeo REST (cada 5 s) y es lo que
        // mueve al repartidor en el mapa. El WS no la trae; se conserva.
        businessLat: (payload['businessLat'] as num?)?.toDouble() ?? order.businessLat,
        businessLng: (payload['businessLng'] as num?)?.toDouble() ?? order.businessLng,
        deliveryAddress: payload['deliveryAddress'] as String?,
        deliveryFee: (payload['deliveryFee'] as num?)?.toDouble(),
        totalCobrado: (payload['total'] as num?)?.toDouble(),
        cancelacion: CancelacionInfo.fromJson(payload['cancelacion']),
        deliveryLat: (payload['deliveryLat'] as num?)?.toDouble() ?? order.deliveryLat,
        deliveryLng: (payload['deliveryLng'] as num?)?.toDouble() ?? order.deliveryLng,
        driverLat: (payload['driverLat'] as num?)?.toDouble() ?? order.driverLat,
        driverLng: (payload['driverLng'] as num?)?.toDouble() ?? order.driverLng,
        driverName: payload['driverName'] as String? ?? order.driverName,
        driverPhone:
            payload['driverPhone'] as String? ?? order.driverPhone,
        etaMinutes:
            (payload['etaMinutes'] as num?)?.toInt() ?? order.etaMinutes,
        prepMinutes:
            (payload['prepMinutes'] as num?)?.toInt() ?? order.prepMinutes,
        acceptedAt: acceptedAtStr != null
            ? DateTime.tryParse(acceptedAtStr)
            : order.acceptedAt,
        readyAt: readyAtStr != null
            ? DateTime.tryParse(readyAtStr)
            : order.readyAt,
        pickedUpAt: pickedUpAtStr != null
            ? DateTime.tryParse(pickedUpAtStr)
            : order.pickedUpAt,
        deliveredAt: deliveredAtStr != null
            ? DateTime.tryParse(deliveredAtStr)
            : order.deliveredAt,
        pickupPhotoPath: payload['pickupPhotoUrl'] as String? ??
            order.pickupPhotoPath,
        deliveryPhotoPath: payload['deliveryPhotoUrl'] as String? ??
            order.deliveryPhotoPath,
        hasSignature:
            payload['hasSignature'] as bool? ?? order.hasSignature,
        signaturePath:
            payload['signatureUrl'] as String? ?? order.signaturePath,
        signedByName:
            payload['signedByName'] as String? ?? order.signedByName,
      );
    });
  }

  // ── Polling REST (fallback sin WS) ─────────────────────────────────────────

  /// Consulta el estado real del pedido cada 5 s cuando no hay WebSocket
  /// disponible; el DTO del backend es el mismo del `order_update` del WS.
  /// Empieza a seguir un pedido al abrir su pantalla.
  ///
  /// Hace falta porque el sondeo solo arrancaba al crear el pedido: si el
  /// cliente cerraba la app y volvía, se quedaba con la foto vieja y el mapa
  /// sin la posición del repartidor.
  void trackOrder(String id) {
    if (_timers[id]?.isNotEmpty ?? false) return;
    _startPolling(id);
  }

  void _startPolling(String id) {
    final timer = Timer.periodic(const Duration(seconds: 5), (t) async {
      if (!mounted) {
        t.cancel();
        return;
      }
      try {
        final res = await _dio.get<Map<String, dynamic>>('/client/orders/$id');
        final data = res.data?['data'] as Map<String, dynamic>?;
        if (data == null || !mounted) return;
        _applyWsUpdate(OrderUpdateEvent(orderId: id, payload: data));
        final status = data['status'] as String?;
        if (status == 'delivered' || status == 'cancelled') t.cancel();
      } catch (_) {
        // Red intermitente: se reintenta en el siguiente tick.
      }
    });
    _timers.putIfAbsent(id, () => []).add(timer);
  }

  // ── cancelOrder ────────────────────────────────────────────────────────────

  /// Cancela el pedido. Devuelve el motivo si el servidor dijo que no —pasó el
  /// minuto y ya lo aceptaron— y null si quedó cancelado.
  ///
  /// Se espera la respuesta: antes se pintaba «cancelado» primero y el «no»
  /// se tragaba, así que el cliente se iba creyendo que canceló y el
  /// repartidor llegaba con la comida pagada.
  ///
  /// [aceptaCobro]: lo que la persona vio que debería pagar por cancelar fuera
  /// de tiempo. Null = solo si todavía es gratis.
  Future<ResultadoCancelar> cancelOrder(String id, {double? aceptaCobro}) async {
    try {
      await _dio.post<Map<String, dynamic>>(
        '/client/orders/$id/cancel',
        data: {
          'esperaRespuesta': true,
          if (aceptaCobro != null) 'aceptaCobro': aceptaCobro,
        },
      );
    } on DioException catch (e) {
      final data = e.response?.data;
      final motivo = data is Map ? data['error'] : null;
      final cobro = data is Map ? data['cobro'] : null;
      return ResultadoCancelar.no(
        motivo is String && motivo.isNotEmpty
            ? motivo
            : 'No pudimos cancelarlo. Revisa tu conexión: tu pedido sigue en pie.',
        cobro: cobro is num ? cobro.toDouble() : null,
      );
    }
    for (final t in _timers[id] ?? <Timer>[]) {
      t.cancel();
    }
    _timers.remove(id);
    _wsService.unsubscribeOrder(id);
    if (mounted) {
      _updateOrder(id, (o) => o.copyWith(status: CustomerOrderStatus.cancelled));
    }
    return const ResultadoCancelar.ok();
  }

  // ── recogerEnTaquilla ──────────────────────────────────────────────────────

  /// El cliente renuncia a la entrega en la puerta y va por su envío.
  ///
  /// Devuelve el motivo si el servidor lo rechaza —puede haber aparecido un
  /// repartidor justo ahora— y null si quedó cerrado. **No se adelanta el
  /// estado localmente**: si se pintara «entregado» y la petición fallara, el
  /// cliente se quedaría creyendo que renunció cuando el reparto sigue vivo.
  Future<String?> recogerEnTaquilla(String id) async {
    try {
      await _dio.post<Map<String, dynamic>>(
        '/client/orders/$id/recoger-en-taquilla',
      );
    } on DioException catch (e) {
      final data = e.response?.data;
      final motivo = data is Map<String, dynamic> ? data['error'] : null;
      return motivo is String && motivo.isNotEmpty
          ? motivo
          : 'No pudimos registrarlo. Revisa tu conexión.';
    } catch (_) {
      return 'No pudimos registrarlo. Revisa tu conexión.';
    }
    for (final t in _timers[id] ?? <Timer>[]) {
      t.cancel();
    }
    _timers.remove(id);
    _updateOrder(
      id,
      (o) => o.copyWith(
        status: CustomerOrderStatus.delivered,
        deliveredAt: DateTime.now(),
      ),
    );
    return null;
  }

  // ── rateOrder ──────────────────────────────────────────────────────────────

  /// Califica el pedido y **manda la nota al servidor**.
  ///
  /// Antes solo tocaba el estado en memoria: el cliente ponía sus estrellas,
  /// las veía pintadas y la calificación se perdía al cerrar la app. El
  /// negocio nunca se enteraba de nada.
  ///
  /// Devuelve el motivo si el servidor la rechaza, o null si quedó guardada.
  /// La UI se actualiza igual: la estrella que el cliente acaba de tocar no
  /// debe parpadear mientras va la petición.
  Future<String?> rateOrder(String id, int stars, {String? comment}) async {
    _updateOrder(
      id,
      (o) => o.copyWith(
        rating: stars,
        ratingComment: comment,
        ratedAt: DateTime.now(),
      ),
    );
    try {
      await _dio.post<Map<String, dynamic>>(
        '/client/orders/$id/rate',
        data: {'stars': stars, if (comment != null) 'comment': comment},
      );
      return null;
    } on DioException catch (e) {
      final data = e.response?.data;
      if (data is Map && data['error'] is String) return data['error'] as String;
      return 'No se pudo enviar tu calificación. Revisa tu conexión.';
    }
  }

  /// Solicita una propina para el pedido [id]. Devuelve la URL de checkout de
  /// Wompi para abrir el pago, o null si falla. El 100% va al repartidor.
  Future<String?> tipOrder(String id, double amount) async {
    try {
      final res = await _dio.post<Map<String, dynamic>>(
        '/client/orders/$id/tip',
        data: {'amount': amount},
      );
      return (res.data?['data'] as Map<String, dynamic>?)?['paymentUrl'] as String?;
    } catch (_) {
      return null;
    }
  }

  // ── helpers ────────────────────────────────────────────────────────────────

  void _updateOrder(
    String id,
    CustomerOrderEntity Function(CustomerOrderEntity) update,
  ) {
    final updated = [
      for (final o in state.orders)
        if (o.id == id) update(o) else o,
    ];
    state = state.copyWith(orders: updated);
    unawaited(_dataSource.saveOrders(updated));
  }

  @override
  void dispose() {
    // Si muere antes de cargar (p. ej. al cambiar de cuenta), el arranque que
    // espera `cargado` no puede quedarse colgado.
    if (!_cargado.isCompleted) _cargado.complete();
    for (final timers in _timers.values) {
      for (final t in timers) {
        t.cancel();
      }
    }
    _wsSub?.cancel();
    super.dispose();
  }
}

// ── Providers ────────────────────────────────────────────────────────────────

final _ordersDataSourceProvider = Provider<OrdersDataSource>((ref) {
  return OrdersDataSource();
});

final _orderWsServiceProvider = Provider<OrderWsService>((ref) {
  return OrderWsService();
});

final ordersProvider =
    StateNotifierProvider<OrdersNotifier, OrdersState>((ref) {
  return OrdersNotifier(
    ref.read(_ordersDataSourceProvider),
    ref.read(_orderWsServiceProvider),
    ref.read(apiClientProvider),
  );
});

/// Observa un pedido individual por id (para la pantalla de tracking).
final orderByIdProvider =
    Provider.family<CustomerOrderEntity?, String>((ref, id) {
  return ref.watch(ordersProvider).byId(id);
});
