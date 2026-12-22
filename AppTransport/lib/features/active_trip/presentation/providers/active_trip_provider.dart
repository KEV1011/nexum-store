import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_driver/features/active_trip/data/datasources/active_trip_datasource.dart';
import 'package:nexum_driver/features/active_trip/data/repositories/active_trip_repository_impl.dart';
import 'package:nexum_driver/features/active_trip/domain/entities/active_trip_entity.dart';
import 'package:nexum_driver/features/active_trip/domain/usecases/arrive_at_passenger_usecase.dart';
import 'package:nexum_driver/features/active_trip/domain/usecases/finish_trip_usecase.dart';
import 'package:nexum_driver/features/active_trip/domain/usecases/start_trip_usecase.dart';
import 'package:nexum_driver/features/trip_requests/domain/entities/trip_request_entity.dart';
import 'package:nexum_driver/shared/models/entrega_vigente.dart';
import 'package:nexum_driver/shared/models/trip_model.dart';
import 'package:nexum_driver/shared/services/driver_ws_service.dart';

// ── Infrastructure providers ─────────────────────────────────────────────────

final _activeTripDataSourceProvider = Provider<ActiveTripDataSource>((ref) {
  return ActiveTripDataSource();
});

final _activeTripRepositoryProvider =
    Provider<ActiveTripRepositoryImpl>((ref) {
  return ActiveTripRepositoryImpl(
    dataSource: ref.watch(_activeTripDataSourceProvider),
  );
});

final _arriveAtPassengerUseCaseProvider =
    Provider<ArriveAtPassengerUseCase>((ref) {
  return ArriveAtPassengerUseCase(ref.watch(_activeTripRepositoryProvider));
});

final _startTripUseCaseProvider = Provider<StartTripUseCase>((ref) {
  return StartTripUseCase(ref.watch(_activeTripRepositoryProvider));
});

final _finishTripUseCaseProvider = Provider<FinishTripUseCase>((ref) {
  return FinishTripUseCase(ref.watch(_activeTripRepositoryProvider));
});

// ── ActiveTripNotifier ────────────────────────────────────────────────────────

/// Notifier que gestiona el ciclo de vida completo de un viaje activo.
///
/// Estados posibles del viaje:
///   null        → sin viaje activo
///   toPickup    → conductor yendo al punto de recogida
///   waiting     → conductor esperando al pasajero
///   inProgress  → viaje en curso hacia el destino
class ActiveTripNotifier extends StateNotifier<ActiveTripEntity?> {
  ActiveTripNotifier({
    required ActiveTripRepositoryImpl repository,
    required ArriveAtPassengerUseCase arriveAtPassengerUseCase,
    required StartTripUseCase startTripUseCase,
    required FinishTripUseCase finishTripUseCase,
  })  : _repository = repository,
        _arriveAtPassengerUseCase = arriveAtPassengerUseCase,
        _startTripUseCase = startTripUseCase,
        _finishTripUseCase = finishTripUseCase,
        super(null);

  final ActiveTripRepositoryImpl _repository;
  final ArriveAtPassengerUseCase _arriveAtPassengerUseCase;
  final StartTripUseCase _startTripUseCase;
  final FinishTripUseCase _finishTripUseCase;

  /// Timer que actualiza la tarifa acumulada y los minutos transcurridos
  /// cada 30 segundos mientras el viaje está en progreso.
  Timer? _fareAccumulationTimer;

  /// Timer secundario que incrementa los segundos de espera (state: waiting).
  Timer? _waitingTimer;

  // ── beginTrip ─────────────────────────────────────────────────────────────

  /// Inicia el viaje activo desde una solicitud aceptada.
  ///
  /// Transiciona de null → [ActiveTripState.toPickup].
  Future<void> beginTrip(TripRequestEntity request) async {
    // La oferta pudo salir antes de que el cliente corrigiera la entrega: el
    // servidor manda la vigente al aceptar, y es la que vale.
    final vigente = DriverWsService().entregaDe(request.orderId ?? request.id);
    final entity = await _repository
        .startNavigationToPickup(vigente?.aplicarA(request) ?? request);
    state = entity;
  }

  /// El cliente corrigió la entrega del encargo en pantalla. Devuelve si de
  /// verdad cambió algo (para avisarle al repartidor solo entonces).
  bool aplicarEntrega(EntregaVigente e) {
    final actual = state;
    final nueva = actual == null ? null : e.aplicarA(actual.request);
    if (nueva == null) return false;
    state = actual!.copyWith(request: nueva);
    return true;
  }

  // ── retomar ───────────────────────────────────────────────────────────────

  /// Vuelve a un servicio que quedó abierto cuando la app se cerró, en la
  /// fase en que iba según el servidor: 'recogida', 'en_espera' o 'en_curso'.
  ///
  /// Sin esto, retomar un viaje con el pasajero ya a bordo lo mostraría
  /// «yendo a recoger» y el conductor tendría que repetir pasos que el
  /// servidor ya dio por hechos — y que rechazaría.
  Future<void> retomar(TripRequestEntity request, String fase) async {
    await beginTrip(request);
    if (fase == 'en_espera' || fase == 'en_curso') await arrivedAtPassenger();
    if (fase == 'en_curso') await startTrip();
  }

  // ── arrivedAtPassenger ────────────────────────────────────────────────────

  /// Registra que el conductor llegó al punto de recogida.
  ///
  /// Transiciona [ActiveTripState.toPickup] → [ActiveTripState.waiting].
  /// Inicia el cronómetro de espera.
  Future<void> arrivedAtPassenger() async {
    final current = state;
    if (current == null) return;

    final updated = await _arriveAtPassengerUseCase(current);
    state = updated;

    _startWaitingTimer();
  }

  // ── startTrip ─────────────────────────────────────────────────────────────

  /// Inicia el viaje con el pasajero a bordo.
  ///
  /// Transiciona [ActiveTripState.waiting] → [ActiveTripState.inProgress].
  /// Detiene el timer de espera e inicia la acumulación de tarifa.
  Future<void> startTrip() async {
    final current = state;
    if (current == null) return;

    _stopWaitingTimer();

    final updated = await _startTripUseCase(current);
    state = updated;

    _startFareAccumulationTimer();
  }

  // ── confirmPickupAndStart ──────────────────────────────────────────────────

  /// (Envíos) Registra la prueba de recogida (foto del pedido en el local)
  /// y luego inicia el viaje hacia el cliente.
  ///
  /// Persiste [photoPath] y [orderRef] en la entidad para que viajen hasta
  /// el [TripModel] final y queden en el historial / comprobante.
  Future<void> confirmPickupAndStart({
    required String photoPath,
    String? orderRef,
  }) async {
    final current = state;
    if (current == null) return;

    _stopWaitingTimer();

    // Adjuntar la prueba de recogida antes de transicionar.
    final withProof = current.copyWith(
      pickupPhotoPath: photoPath,
      pickupOrderRef: orderRef,
    );

    final updated = await _startTripUseCase(withProof);
    state = updated;

    _startFareAccumulationTimer();
  }

  // ── finishTrip ────────────────────────────────────────────────────────────

  /// Finaliza el viaje activo y retorna el [TripModel] con la tarifa real.
  ///
  /// Detiene todos los timers y establece el estado a null.
  Future<TripModel> finishTrip() async {
    final current = state;
    if (current == null) {
      throw StateError('No hay viaje activo para finalizar');
    }

    _stopFareAccumulationTimer();
    _stopWaitingTimer();

    final tripModel = await _finishTripUseCase(current);
    state = null;

    return tripModel;
  }

  // ── Timers ─────────────────────────────────────────────────────────────────

  /// Lleva la cuenta de los minutos del viaje, para el «~N min» que falta.
  ///
  /// Ya NO calcula tarifa. Lo hacía con `FareCalculator.calculateFare` cada 30
  /// segundos, y eso era una segunda fórmula de precios viviendo dentro del
  /// teléfono del conductor: el mismo viaje salía a 6.350 en la app del
  /// pasajero —el precio del servidor, el del decreto cuando es un taxi— y a
  /// 5.020 aquí. El precio lo pone el servidor y viene en la oferta; la
  /// ganancia la liquida el servidor al completar.
  void _startFareAccumulationTimer() {
    _stopFareAccumulationTimer();

    _fareAccumulationTimer = Timer.periodic(
      const Duration(seconds: 30),
      (_) {
        final current = state;
        if (current == null || !current.isInProgress) {
          _stopFareAccumulationTimer();
          return;
        }

        state = current.copyWith(
          elapsedTripMinutes: current.elapsedTripMinutes + 1,
        );
      },
    );
  }

  /// Inicia el timer de espera del pasajero (incrementa cada segundo).
  void _startWaitingTimer() {
    _stopWaitingTimer();

    _waitingTimer = Timer.periodic(
      const Duration(seconds: 1),
      (_) {
        final current = state;
        if (current == null || !current.isWaiting) {
          _stopWaitingTimer();
          return;
        }

        state = current.copyWith(
          waitingSeconds: current.waitingSeconds + 1,
        );
      },
    );
  }

  void _stopFareAccumulationTimer() {
    _fareAccumulationTimer?.cancel();
    _fareAccumulationTimer = null;
  }

  void _stopWaitingTimer() {
    _waitingTimer?.cancel();
    _waitingTimer = null;
  }

  @override
  void dispose() {
    _stopFareAccumulationTimer();
    _stopWaitingTimer();
    super.dispose();
  }
}

// ── Public providers ──────────────────────────────────────────────────────────

/// Proveedor principal del viaje activo.
///
/// Retorna null cuando no hay viaje en curso, o la [ActiveTripEntity]
/// que representa el estado actual del viaje.
final activeTripProvider =
    StateNotifierProvider<ActiveTripNotifier, ActiveTripEntity?>((ref) {
  return ActiveTripNotifier(
    repository: ref.watch(_activeTripRepositoryProvider),
    arriveAtPassengerUseCase: ref.watch(_arriveAtPassengerUseCaseProvider),
    startTripUseCase: ref.watch(_startTripUseCaseProvider),
    finishTripUseCase: ref.watch(_finishTripUseCaseProvider),
  );
});

/// Proveedor derivado: retorna `true` si hay un viaje activo en curso.
final hasActiveTripProvider = Provider<bool>((ref) {
  return ref.watch(activeTripProvider) != null;
});
