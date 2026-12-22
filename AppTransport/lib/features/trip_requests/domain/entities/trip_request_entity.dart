import 'package:nexum_driver/features/trip_requests/domain/entities/errand_details.dart';
import 'package:nexum_driver/features/trip_requests/domain/entities/passenger_entity.dart';
import 'package:nexum_driver/shared/models/location_model.dart';

/// Estado de una solicitud de viaje entrante.
enum TripRequestStatus {
  pending,   // Aún disponible para el conductor
  accepted,  // El conductor la aceptó
  rejected,  // El conductor la rechazó
  expired,   // Tiempo de respuesta agotado
}

/// Entidad de dominio que representa una solicitud de viaje entrante.
/// Es el punto de partida para la transición al viaje activo.
/// Una parada intermedia del trayecto.
///
/// El punto es opcional a propósito: el pasajero puede escribir «donde la
/// panadería» sin elegir de las sugerencias, y eso sigue siendo una parada
/// válida que hay que mostrarle al conductor — solo que no se puede dibujar.
/// Inventarle una coordenada la pintaría en un sitio que nadie eligió.
class TripStopEntity {
  const TripStopEntity({required this.nombre, this.lat, this.lng});

  factory TripStopEntity.fromJson(Map<String, dynamic> j) => TripStopEntity(
        nombre: j['name']?.toString() ?? '',
        lat: (j['lat'] as num?)?.toDouble(),
        lng: (j['lng'] as num?)?.toDouble(),
      );

  final String nombre;
  final double? lat;
  final double? lng;

  /// Se puede dibujar en el mapa.
  bool get tienePunto => lat != null && lng != null;
}

class TripRequestEntity {
  const TripRequestEntity({
    required this.id,
    required this.passenger,
    required this.origin,
    required this.destination,
    required this.distanceKm,
    required this.durationMinutes,
    required this.estimatedFare,
    required this.distanceToPickupKm,
    required this.etaToPickupMinutes,
    this.status = TripRequestStatus.pending,
    this.requestedAt,
    this.errand,
    this.orderId,
    this.serviceType,
    this.tarifaRegulada = false,
    this.paymentMethod,
    this.paymentNote,
    this.pideCedula = false,
    this.stops = const [],
    this.requiresBoardingPin = false,
    this.passengerNote,
    this.recogidaSinPunto = false,
  });

  /// Identificador único de la solicitud.
  final String id;

  /// Pasajero que solicita el viaje.
  final PassengerEntity passenger;

  /// Punto de recogida del pasajero.
  final LocationModel origin;

  /// Destino final del pasajero.
  final LocationModel destination;

  /// Distancia total del viaje en kilómetros.
  final double distanceKm;

  /// Duración estimada del viaje en minutos.
  final int durationMinutes;

  /// Tarifa estimada en COP.
  final double estimatedFare;

  /// Distancia del conductor al punto de recogida (km).
  final double distanceToPickupKm;

  /// Tiempo estimado del conductor al punto de recogida (minutos).
  final int etaToPickupMinutes;

  /// Estado actual de la solicitud.
  final TripRequestStatus status;

  /// Momento en que se generó la solicitud.
  final DateTime? requestedAt;

  /// Detalle del mandado, presente solo cuando la solicitud corresponde
  /// al modo Mandado (el cliente describe una vuelta a realizar).
  final ErrandDetails? errand;

  /// Id del PEDIDO a negocio cuando la solicitud es una entrega de pedido
  /// (despacho real de domicilios). Los estados de estas solicitudes viajan
  /// por `order_status` (at_pickup/in_transit/delivered), no por trip_status.
  final String? orderId;

  /// Tipo de servicio del backend (TAXI | MOTO | PARTICULAR | ENVIOS | MANDADO).
  final String? serviceType;

  /// Cómo pagará el pasajero. Los valores los define el backend en
  /// `lib/metodos-pago.ts` (efectivo, nequi, daviplata, bancolombia,
  /// transferencia, en_linea).
  /// Null = efectivo (oferta de un backend anterior a este campo).
  final String? paymentMethod;

  /// Paradas intermedias, en orden. Llegan en la OFERTA: tres desvíos
  /// cambian el viaje que se está aceptando, y después ya no se puede
  /// rechazar.
  ///
  /// Llevan su punto en el mapa cuando el pasajero lo eligió de las
  /// sugerencias. Antes aquí solo viajaba el nombre —«las coordenadas ya las
  /// usó el servidor para medir y cobrar»— y esa decisión estaba mal: el
  /// conductor leía «Pasa por: Éxito» y tenía que adivinar cuál, sin verlo
  /// dibujado en el trayecto que ya tiene delante.
  final List<TripStopEntity> stops;

  /// Para iniciar el viaje hay que teclear el código que tiene el PASAJERO.
  ///
  /// Llega el AVISO, nunca el código: si esta app pudiera leerlo, no probaría
  /// nada. Es lo que impide que alguien se suba al carro equivocado —y que un
  /// conductor se lleve a quien no es—. Falso en viajes anteriores a esto.
  final bool requiresBoardingPin;

  /// Lo que el pasajero le escribió («Estoy en la portería del edificio
  /// azul»). Null si no escribió nada.
  final String? passengerNote;

  bool get isPending => status == TripRequestStatus.pending;
  bool get isAccepted => status == TripRequestStatus.accepted;

  /// Indica si esta solicitud es un mandado.
  bool get isErrand => errand != null;

  /// Indica si esta solicitud es la entrega de un pedido a negocio.
  bool get isOrder => orderId != null;

  /// Indica si es un ENVÍO (paquetería): requiere foto de recogida y entrega.
  bool get isEnvios => serviceType == 'ENVIOS';

  /// Cualquier entrega (envío, pedido o mandado) → flujo con prueba de foto.
  bool get isDelivery => isEnvios || isOrder || isErrand;

  /// Nombre del servicio ofrecido, para que el conductor sepa QUÉ está
  /// aceptando. Null cuando un viaje no lo trae (una oferta de un backend
  /// anterior), y entonces se cae al modo del conductor.
  ///
  /// Importa desde que el pasajero elige categoría: un taxi y un particular se
  /// cobran con tarifas distintas —la del taxi la fija el decreto municipal—,
  /// así que "viaje" a secas ya no dice lo suficiente.
  ///
  /// Un pedido y un mandado se nombran por lo que son: sin esto caían al MODO
  /// del conductor y la oferta de una compra en un local decía «Pasajero».
  String? get servicioEtiqueta => isOrder
      ? 'Pedido'
      : isErrand
          ? 'Mandado'
          : switch (serviceType) {
        'TAXI' => 'Taxi',
        'PARTICULAR' => 'Particular',
        'MOTO' => 'Moto',
        'ENVIOS' => 'Envío',
        _ => null,
      };

  /// La tarifa de este servicio la fija una autoridad, no la plataforma.
  ///
  /// Lo dice el SERVIDOR, no esta app. Antes se deducía de que el servicio
  /// fuera TAXI, y eso solo es cierto si el operador cargó el decreto
  /// municipal: sin él, el taxi cobra con nuestra tabla y enseñar «Tarifa
  /// autorizada» sería decirle al conductor que el precio es el oficial
  /// cuando lo estamos poniendo nosotros.
  final bool tarifaRegulada;

  /// El aviso ya redactado por el servidor, cuando lo manda.
  ///
  /// Se prefiere al de aquí abajo porque el catálogo de métodos vive en el
  /// backend: si allí se añade una billetera, esta app —que puede llevar meses
  /// sin actualizarse en el teléfono de un conductor— seguiría enseñando un
  /// hueco en blanco justo donde debería decir cómo le van a pagar.
  final String? paymentNote;

  /// Lleva licor: se entrega solo a un mayor de 18, viéndole la cédula.
  final bool pideCedula;

  /// La recogida NO tiene un punto en el mapa: un mandado «a criterio del
  /// mensajero», o una dirección escrita a mano que no se pudo ubicar. Antes
  /// se pintaba en el centro de Pamplona (el Pasaje La Curia) y el repartidor
  /// navegaba hasta allá; ahora no se dibuja ni se ofrece navegar a ella: la
  /// dirección va escrita en la tarjeta.
  final bool recogidaSinPunto;

  /// Cómo cobra el conductor, en una línea. Null = no hay nada que aclarar
  /// (efectivo es lo que ya espera cualquiera).
  String? get avisoDePago =>
      paymentNote ??
      switch (paymentMethod) {
        'nequi' => 'Te paga por Nequi',
        'daviplata' => 'Te paga por Daviplata',
        'bancolombia' => 'Te paga por Bancolombia',
        'transferencia' => 'Te paga por transferencia',
        'en_linea' => 'Ya pagado en la app',
        _ => null,
      };

  TripRequestEntity copyWith({
    String? id,
    PassengerEntity? passenger,
    LocationModel? origin,
    LocationModel? destination,
    double? distanceKm,
    int? durationMinutes,
    double? estimatedFare,
    double? distanceToPickupKm,
    int? etaToPickupMinutes,
    TripRequestStatus? status,
    DateTime? requestedAt,
    ErrandDetails? errand,
    String? orderId,
    String? serviceType,
    bool? tarifaRegulada,
    String? paymentMethod,
    String? paymentNote,
    bool? pideCedula,
    List<TripStopEntity>? stops,
    bool? requiresBoardingPin,
    String? passengerNote,
    bool? recogidaSinPunto,
  }) {
    return TripRequestEntity(
      id: id ?? this.id,
      passenger: passenger ?? this.passenger,
      origin: origin ?? this.origin,
      destination: destination ?? this.destination,
      distanceKm: distanceKm ?? this.distanceKm,
      durationMinutes: durationMinutes ?? this.durationMinutes,
      estimatedFare: estimatedFare ?? this.estimatedFare,
      distanceToPickupKm: distanceToPickupKm ?? this.distanceToPickupKm,
      etaToPickupMinutes: etaToPickupMinutes ?? this.etaToPickupMinutes,
      status: status ?? this.status,
      requestedAt: requestedAt ?? this.requestedAt,
      errand: errand ?? this.errand,
      orderId: orderId ?? this.orderId,
      serviceType: serviceType ?? this.serviceType,
      tarifaRegulada: tarifaRegulada ?? this.tarifaRegulada,
      paymentMethod: paymentMethod ?? this.paymentMethod,
      paymentNote: paymentNote ?? this.paymentNote,
      pideCedula: pideCedula ?? this.pideCedula,
      stops: stops ?? this.stops,
      requiresBoardingPin: requiresBoardingPin ?? this.requiresBoardingPin,
      passengerNote: passengerNote ?? this.passengerNote,
      recogidaSinPunto: recogidaSinPunto ?? this.recogidaSinPunto,
    );
  }

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is TripRequestEntity &&
          runtimeType == other.runtimeType &&
          id == other.id;

  @override
  int get hashCode => id.hashCode;

  @override
  String toString() =>
      'TripRequestEntity(id: $id, passenger: ${passenger.name}, '
      'fare: $estimatedFare, distance: ${distanceKm}km)';
}
