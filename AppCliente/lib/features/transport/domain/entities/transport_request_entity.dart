// `export` re-expone la clase a quien importe este archivo, pero NO la trae
// a este ámbito: hace falta el import además del export.
import 'package:latlong2/latlong.dart';

import 'package:nexum_client/core/utils/eta_vivo.dart';
import 'package:nexum_client/shared/models/cancelacion_info.dart';
import 'package:nexum_client/shared/models/driver_card_info.dart';
import 'package:nexum_client/features/transport/domain/entities/'
    'trip_stop_entity.dart';

export 'package:nexum_client/shared/models/driver_card_info.dart';

/// Respuesta del endpoint GET /client/trips/estimate.
class FareEstimate {
  const FareEstimate({
    required this.baseFare,
    required this.suggestedFare,
    required this.surgeMultiplier,
    required this.isSurge,
    required this.demand,
    required this.supply,
  });

  factory FareEstimate.fromJson(Map<String, dynamic> json) => FareEstimate(
        baseFare: (json['baseFare'] as num).toDouble(),
        suggestedFare: (json['suggestedFare'] as num).toDouble(),
        surgeMultiplier: (json['surgeMultiplier'] as num).toDouble(),
        isSurge: json['isSurge'] as bool,
        demand: (json['demand'] as num).toInt(),
        supply: (json['supply'] as num).toInt(),
      );

  final double baseFare;
  final double suggestedFare;
  final double surgeMultiplier;
  final bool isSurge;
  final int demand;
  final int supply;
}

/// Tipos de servicio de transporte ofrecidos al cliente.
enum TransportServiceType {
  transporte,
  moto,
  envios;

  String get label => switch (this) {
        TransportServiceType.transporte => 'Transporte',
        TransportServiceType.moto => 'Moto',
        TransportServiceType.envios => 'Envíos',
      };

  String get description => switch (this) {
        TransportServiceType.transporte => 'Carro o taxi, cómodo y seguro',
        TransportServiceType.moto => 'Mototaxi rápido y económico',
        TransportServiceType.envios => 'Paquetes, compras y diligencias',
      };

  double get baseFare => switch (this) {
        TransportServiceType.transporte => 4000,
        TransportServiceType.moto => 3000,
        TransportServiceType.envios => 5000,
      };

  double get perKmRate => switch (this) {
        TransportServiceType.transporte => 900,
        TransportServiceType.moto => 600,
        TransportServiceType.envios => 800,
      };

  double estimateFare(double distanceKm) => baseFare + distanceKm * perKmRate;
}

/// Estado del viaje o envío en tiempo real.
/// AL AÑADIR UN VALOR AQUÍ: buscar TODOS los `switch` sobre este enum
/// (`grep -rn "TransportStatus\." lib/`). Los `switch` de EXPRESIÓN son
/// exhaustivos y sin el caso nuevo NO compilan — y como no hay Flutter en el
/// entorno de desarrollo, eso se descubre en el CI, no antes. Ya pasó con
/// `_statusIcon` de la pantalla de seguimiento.
enum TransportStatus {
  /// Reservado para más tarde. Todavía no se le ofrece a ningún conductor: el
  /// servidor empieza a buscar con antelación para que a la hora acordada el
  /// carro esté en la puerta.
  ///
  /// OJO con el nombre: el estado que llega del servidor se busca por el
  /// NOMBRE del valor del enum (ver `_applyTripUpdate`). Llamarlo «programado»
  /// hacía que 'scheduled' no casara con nada y el viaje se quedara con el
  /// estado anterior, en silencio.
  scheduled,
  searching,
  accepted,
  arriving,
  arrived,
  inProgress,
  completed,
  cancelled;

  String get label => switch (this) {
        TransportStatus.scheduled => 'Viaje reservado',
        TransportStatus.searching => 'Buscando conductor...',
        TransportStatus.accepted => 'Conductor asignado',
        TransportStatus.arriving => 'Conductor en camino',
        TransportStatus.arrived => 'Conductor llegó',
        TransportStatus.inProgress => 'En trayecto',
        TransportStatus.completed => 'Completado',
        TransportStatus.cancelled => 'Cancelado',
      };

  bool get isActive =>
      this != TransportStatus.completed && this != TransportStatus.cancelled;

  bool get isCompleted => this == TransportStatus.completed;

  bool get isCancelled => this == TransportStatus.cancelled;

  bool get canCancel =>
      this == TransportStatus.scheduled ||
      this == TransportStatus.searching ||
      this == TransportStatus.accepted ||
      this == TransportStatus.arriving;

  int get step => switch (this) {
        // Antes del primer paso: todavía no ha empezado nada.
        TransportStatus.scheduled => 0,
        TransportStatus.searching => 0,
        TransportStatus.accepted ||
        TransportStatus.arriving =>
          1,
        TransportStatus.arrived => 2,
        TransportStatus.inProgress => 3,
        TransportStatus.completed => 4,
        TransportStatus.cancelled => 0,
      };
}

/// Solicitud de transporte o envío realizada por el cliente.
class TransportRequestEntity {
  const TransportRequestEntity({
    required this.id,
    required this.requestRef,
    required this.serviceType,
    this.deliveryPin,
    this.boardingPin,
    this.passengerNote,
    this.driverId,
    this.promoDiscount = 0,
    this.totalPasajero,
    required this.originAddress,
    required this.destinationAddress,
    required this.estimatedFare,
    this.finalFare,
    required this.distanceKm,
    required this.etaMinutes,
    required this.status,
    required this.createdAt,
    this.driverName,
    this.driverPhone,
    this.maskedPhone,
    this.contactChannel,
    this.driverVehicle,
    this.driverVehicleType,
    this.stops = const [],
    this.driverCard,
    this.scheduledFor,
    this.acceptedAt,
    this.completedAt,
    this.recipientName,
    this.recipientPhone,
    this.packageDescription,
    this.rating,
    this.ratingComment,
    this.driverLat,
    this.driverLng,
    this.originLat,
    this.originLng,
    this.destLat,
    this.destLng,
    this.terminandoOtroViaje = false,
    this.cancelacion,
  });

  factory TransportRequestEntity.fromJson(Map<String, dynamic> json) =>
      TransportRequestEntity(
        id: json['id'] as String,
        requestRef: json['requestRef'] as String,
        // Parsing defensivo: el backend usa 'taxi'/'particular' para el
        // servicio que la app llama 'transporte', y 'mandado' viaja como envío.
        deliveryPin: json['deliveryPin'] as String?,
        boardingPin: json['boardingPin'] as String?,
        passengerNote: json['passengerNote'] as String?,
        driverId: json['driverId'] as String?,
        promoDiscount: (json['promoDiscount'] as num?)?.round() ?? 0,
        totalPasajero: (json['totalPasajero'] as num?)?.toDouble(),
        serviceType: TransportServiceType.values.firstWhere(
          (e) => e.name == json['serviceType'],
          orElse: () => switch (json['serviceType']) {
            'taxi' || 'particular' => TransportServiceType.transporte,
            'mandado' => TransportServiceType.envios,
            _ => TransportServiceType.transporte,
          },
        ),
        originAddress: json['originAddress'] as String,
        destinationAddress: json['destinationAddress'] as String,
        estimatedFare: (json['estimatedFare'] as num).toDouble(),
        finalFare: (json['finalFare'] as num?)?.toDouble(),
        distanceKm: (json['distanceKm'] as num).toDouble(),
        etaMinutes: json['etaMinutes'] as int,
        status: TransportStatus.values.firstWhere(
          (e) => e.name == json['status'],
          orElse: () => switch (json['status']) {
            'in_progress' => TransportStatus.inProgress,
            _ => TransportStatus.searching,
          },
        ),
        createdAt: DateTime.parse(json['createdAt'] as String),
        driverName: json['driverName'] as String?,
        driverPhone: json['driverPhone'] as String?,
        maskedPhone: json['maskedPhone'] as String?,
        contactChannel: json['contactChannel'] as String?,
        driverVehicle: json['driverVehicle'] as String?,
        driverVehicleType: json['driverVehicleType'] as String?,
        stops: ((json['stops'] as List<dynamic>?) ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(TripStopEntity.fromJson)
            // Sin nombre no se puede ni anunciar: una parada que el pasajero
            // no sabe nombrar no le dice nada al conductor.
            .where((p) => p.nombre.isNotEmpty)
            .toList(),
        driverCard: DriverCardInfo.fromJson(json),
        scheduledFor: json['scheduledFor'] != null
            ? DateTime.parse(json['scheduledFor'] as String)
            : null,
        acceptedAt: json['acceptedAt'] != null
            ? DateTime.parse(json['acceptedAt'] as String)
            : null,
        completedAt: json['completedAt'] != null
            ? DateTime.parse(json['completedAt'] as String)
            : null,
        recipientName: json['recipientName'] as String?,
        recipientPhone: json['recipientPhone'] as String?,
        packageDescription: json['packageDescription'] as String?,
        rating: json['rating'] as int?,
        ratingComment: json['ratingComment'] as String?,
        driverLat: (json['driverLat'] as num?)?.toDouble(),
        driverLng: (json['driverLng'] as num?)?.toDouble(),
        originLat: (json['originLat'] as num?)?.toDouble(),
        originLng: (json['originLng'] as num?)?.toDouble(),
        destLat: (json['destLat'] as num?)?.toDouble(),
        destLng: (json['destLng'] as num?)?.toDouble(),
        terminandoOtroViaje: json['driverFinishingOtherTrip'] == true,
        cancelacion: CancelacionInfo.fromJson(json['cancelacion']),
      );

  final String id;
  final String requestRef;
  final TransportServiceType serviceType;

  /// PIN que dicta quien RECIBE el envío. Solo lo genera el backend para
  /// ENVIOS: sin él el repartidor no puede cerrar la entrega, y es lo que
  /// prueba que el paquete llegó a su destinatario.
  final String? deliveryPin;

  /// Código de abordaje: cuatro dígitos que el pasajero le dice al conductor
  /// para que pueda iniciar el viaje. Si quien te recoge no te lo pide, no es
  /// tu conductor. Solo llega en las vistas propias del pasajero.
  final String? boardingPin;

  /// Hasta cuándo se cancela gratis y cuánto cuesta después. Null con un
  /// servidor anterior a esta regla: entonces no cuesta nada.
  final CancelacionInfo? cancelacion;

  /// La indicación que el pasajero le dejó al conductor al pedir.
  final String? passengerNote;

  /// Id del conductor asignado. Sirve para abrir su perfil público.
  final String? driverId;

  /// Lo que descuenta el cupón, en pesos. 0 = sin cupón.
  ///
  /// NO sale del bolsillo del conductor: su liquidación es la misma que sin
  /// cupón. Lo pone la plataforma.
  final int promoDiscount;

  /// Lo que el pasajero paga de verdad = tarifa − descuento, según el
  /// SERVIDOR. Es la cifra que se cobra: la de aquí es la que manda, no la
  /// resta que pudiera hacer la app con su vista previa del cupón.
  final double? totalPasajero;
  final String originAddress;
  final String destinationAddress;
  /// Lo que se estimó al pedir el viaje. Es una previsión, no un cobro.
  final double estimatedFare;

  /// Lo que se cobró de verdad, sellado por el backend al completar el viaje.
  ///
  /// Null mientras el viaje no termina. El backend lo calcula y lo mandaba
  /// desde hace tiempo en el DTO, pero la app no lo leía: al terminar el viaje
  /// el pasajero seguía viendo la ESTIMACIÓN del principio, que se calcula con
  /// otra fórmula y por tanto casi nunca coincide con lo que paga.
  final double? finalFare;

  /// El importe que hay que enseñar: lo que paga el pasajero si el servidor
  /// ya lo dijo, el cobrado si no, y la estimación mientras tanto.
  ///
  /// `totalPasajero` va PRIMERO porque es el único que trae restado el cupón.
  /// Sin él, el seguimiento enseñaba la tarifa completa bajo la etiqueta
  /// «Total cobrado» a quien había pagado menos: la pantalla de pedir ya usaba
  /// la cifra correcta —con su comentario explicando que prometer un precio y
  /// cobrar otro no se puede—, así que las dos pantallas del mismo viaje se
  /// contradecían. Y pagando en efectivo, el pasajero le habría dado al
  /// conductor lo que leyó aquí.
  double get displayFare => totalPasajero ?? finalFare ?? estimatedFare;
  final double distanceKm;
  final int etaMinutes;
  final TransportStatus status;
  final DateTime createdAt;
  final String? driverName;
  final String? driverPhone;
  final String? maskedPhone;
  final String? contactChannel;
  final String? driverVehicle;

  /// Tipo REAL del vehículo asignado (PARTICULAR|TAXI|MOTO|TURBO|CAMION|MULA)
  /// — decide el ícono ilustrado del mapa.
  final String? driverVehicleType;

  /// Paradas intermedias del trayecto, en orden, **con su punto** cuando se
  /// eligió en el mapa: es lo que permite dibujarlas. Ver `TripStopEntity`.
  final List<TripStopEntity> stops;

  /// Foto, calificación, verificación y placa del conductor asignado.
  /// Null mientras se busca conductor.
  final DriverCardInfo? driverCard;
  /// Para cuándo lo reservó el pasajero. Null = viaje inmediato.
  ///
  /// El servidor siempre lo mandó y la app lo tiraba: sin esto, quien
  /// reservaba un taxi para las 6:00 no podía ver a qué hora era su propio
  /// viaje en ninguna pantalla.
  final DateTime? scheduledFor;

  final DateTime? acceptedAt;
  final DateTime? completedAt;
  final String? recipientName;
  final String? recipientPhone;
  final String? packageDescription;
  final int? rating;
  final String? ratingComment;
  final double? driverLat;
  final double? driverLng;
  // Coordenadas reales del origen/destino resueltas por el autocompletado.
  // Null = el cliente escribió texto libre; el mapa cae a una posición
  // aproximada por hash de la dirección.
  final double? originLat;
  final double? originLng;
  final double? destLat;
  final double? destLng;

  /// Viaje encadenado: el conductor ya aceptó, pero sigue terminando otro
  /// viaje con un pasajero a bordo cerca de su destino. Sin decirlo, el carro
  /// yendo hacia otro lado en el mapa se lee como que no viene.
  final bool terminandoOtroViaje;

  bool get isActive => status.isActive;
  bool get isCompleted => status.isCompleted;
  bool get isCancelled => status.isCancelled;
  bool get isRated => rating != null;

  TransportRequestEntity copyWith({
    String? id,
    String? requestRef,
    TransportServiceType? serviceType,
    String? deliveryPin,
    String? boardingPin,
    String? passengerNote,
    String? driverId,
    int? promoDiscount,
    double? totalPasajero,
    String? originAddress,
    String? destinationAddress,
    double? estimatedFare,
    double? finalFare,
    double? distanceKm,
    int? etaMinutes,
    TransportStatus? status,
    DateTime? createdAt,
    String? driverName,
    String? driverPhone,
    String? maskedPhone,
    String? contactChannel,
    String? driverVehicle,
    String? driverVehicleType,
    List<TripStopEntity>? stops,
    DriverCardInfo? driverCard,
    DateTime? scheduledFor,
    DateTime? acceptedAt,
    DateTime? completedAt,
    String? recipientName,
    String? recipientPhone,
    String? packageDescription,
    int? rating,
    String? ratingComment,
    double? driverLat,
    double? driverLng,
    double? originLat,
    double? originLng,
    double? destLat,
    double? destLng,
    bool? terminandoOtroViaje,
    CancelacionInfo? cancelacion,
    /// Borra la ficha del conductor. Para cuando el servicio vuelve a buscar
    /// porque el conductor lo soltó: con el `??` de siempre, la ficha del que
    /// se fue seguiría en pantalla debajo de «Buscando conductor».
    bool sinConductor = false,
  }) {
    return TransportRequestEntity(
      id: id ?? this.id,
      requestRef: requestRef ?? this.requestRef,
      serviceType: serviceType ?? this.serviceType,
      deliveryPin: deliveryPin ?? this.deliveryPin,
      boardingPin: boardingPin ?? this.boardingPin,
      passengerNote: passengerNote ?? this.passengerNote,
      driverId: sinConductor ? null : (driverId ?? this.driverId),
      promoDiscount: promoDiscount ?? this.promoDiscount,
      totalPasajero: totalPasajero ?? this.totalPasajero,
      originAddress: originAddress ?? this.originAddress,
      destinationAddress: destinationAddress ?? this.destinationAddress,
      estimatedFare: estimatedFare ?? this.estimatedFare,
      finalFare: finalFare ?? this.finalFare,
      distanceKm: distanceKm ?? this.distanceKm,
      etaMinutes: etaMinutes ?? this.etaMinutes,
      status: status ?? this.status,
      createdAt: createdAt ?? this.createdAt,
      driverName: sinConductor ? null : (driverName ?? this.driverName),
      driverPhone: sinConductor ? null : (driverPhone ?? this.driverPhone),
      maskedPhone: sinConductor ? null : (maskedPhone ?? this.maskedPhone),
      contactChannel: sinConductor ? null : (contactChannel ?? this.contactChannel),
      driverVehicle: sinConductor ? null : (driverVehicle ?? this.driverVehicle),
      driverVehicleType: sinConductor ? null : (driverVehicleType ?? this.driverVehicleType),
      stops: stops ?? this.stops,
      driverCard: sinConductor ? null : (driverCard ?? this.driverCard),
      scheduledFor: scheduledFor ?? this.scheduledFor,
      acceptedAt: sinConductor ? null : (acceptedAt ?? this.acceptedAt),
      completedAt: completedAt ?? this.completedAt,
      recipientName: recipientName ?? this.recipientName,
      recipientPhone: recipientPhone ?? this.recipientPhone,
      packageDescription: packageDescription ?? this.packageDescription,
      rating: rating ?? this.rating,
      ratingComment: ratingComment ?? this.ratingComment,
      driverLat: sinConductor ? null : (driverLat ?? this.driverLat),
      driverLng: sinConductor ? null : (driverLng ?? this.driverLng),
      originLat: originLat ?? this.originLat,
      originLng: originLng ?? this.originLng,
      destLat: destLat ?? this.destLat,
      destLng: destLng ?? this.destLng,
      terminandoOtroViaje: !sinConductor &&
          (terminandoOtroViaje ?? this.terminandoOtroViaje),
      cancelacion: cancelacion ?? this.cancelacion,
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'requestRef': requestRef,
        'serviceType': serviceType.name,
        'originAddress': originAddress,
        'destinationAddress': destinationAddress,
        'estimatedFare': estimatedFare,
        if (finalFare != null) 'finalFare': finalFare,
        'distanceKm': distanceKm,
        'etaMinutes': etaMinutes,
        'status': status.name,
        'createdAt': createdAt.toIso8601String(),
        // Sin esto el PIN del envío se perdía al cerrar la app: se guardaba el
        // viaje pero no el dato que permite cerrar la entrega.
        if (deliveryPin != null) 'deliveryPin': deliveryPin,
        // Igual que el PIN del envío: si se pierde al cerrar la app, el
        // pasajero se queda sin el código justo cuando llega el carro.
        if (boardingPin != null) 'boardingPin': boardingPin,
        if (passengerNote != null) 'passengerNote': passengerNote,
        if (terminandoOtroViaje) 'driverFinishingOtherTrip': true,
        if (driverId != null) 'driverId': driverId,
        if (promoDiscount > 0) 'promoDiscount': promoDiscount,
        if (totalPasajero != null) 'totalPasajero': totalPasajero,
        if (driverName != null) 'driverName': driverName,
        if (driverPhone != null) 'driverPhone': driverPhone,
        if (maskedPhone != null) 'maskedPhone': maskedPhone,
        if (contactChannel != null) 'contactChannel': contactChannel,
        if (driverVehicle != null) 'driverVehicle': driverVehicle,
        if (driverVehicleType != null) 'driverVehicleType': driverVehicleType,
        // La ficha se aplana en las MISMAS claves del backend, para que
        // `fromJson` la reconstruya igual venga de la API o del disco.
        if (driverCard != null) ...driverCard!.toJson(),
        if (scheduledFor != null)
          'scheduledFor': scheduledFor!.toIso8601String(),
        if (acceptedAt != null) 'acceptedAt': acceptedAt!.toIso8601String(),
        if (completedAt != null) 'completedAt': completedAt!.toIso8601String(),
        if (recipientName != null) 'recipientName': recipientName,
        if (recipientPhone != null) 'recipientPhone': recipientPhone,
        if (packageDescription != null) 'packageDescription': packageDescription,
        if (rating != null) 'rating': rating,
        if (ratingComment != null) 'ratingComment': ratingComment,
        if (driverLat != null) 'driverLat': driverLat,
        if (driverLng != null) 'driverLng': driverLng,
        if (originLat != null) 'originLat': originLat,
        if (originLng != null) 'originLng': originLng,
        if (destLat != null) 'destLat': destLat,
        if (destLng != null) 'destLng': destLng,
      };
}

/// El ETA que se le enseña a la persona.
extension TransportEtaVivo on TransportRequestEntity {
  /// ¿Va el pasajero (o el paquete) ya dentro del vehículo?
  bool get aBordo => status == TransportStatus.inProgress;

  /// A dónde se dirige el conductor AHORA: al punto de recogida mientras va
  /// por el pasajero, al destino cuando ya lo lleva.
  LatLng? get _objetivo {
    if (aBordo) {
      return (destLat != null && destLng != null)
          ? LatLng(destLat!, destLng!)
          : null;
    }
    return (originLat != null && originLng != null)
        ? LatLng(originLat!, originLng!)
        : null;
  }

  /// Minutos que faltan de verdad, recalculados con cada posición que llega
  /// del conductor.
  ///
  /// Cae al ETA del servidor cuando todavía no hay posición —buscando
  /// conductor, o el GPS aún sin fijar—, que es exactamente lo que se mostraba
  /// antes y sigue siendo lo mejor que se puede decir en ese momento.
  int get etaVivoMin {
    final conductor = (driverLat != null && driverLng != null)
        ? LatLng(driverLat!, driverLng!)
        : null;
    return etaEnVivoMin(
          conductor: conductor,
          destino: _objetivo,
          aBordo: aBordo,
          etaTotalMin: etaMinutes,
          distanciaTotalKm: distanceKm,
        ) ??
        etaMinutes;
  }
}
