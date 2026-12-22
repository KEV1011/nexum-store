import 'package:nexum_driver/features/trip_requests/domain/entities/trip_request_entity.dart';
import 'package:nexum_driver/shared/models/location_model.dart';

/// A dónde se lleva un encargo AHORA, según el servidor.
class EntregaVigente {
  const EntregaVigente({
    required this.id,
    required this.direccion,
    this.lat,
    this.lng,
    this.domicilio,
  });

  /// Null si el mensaje no dice de qué encargo es o a dónde va.
  static EntregaVigente? fromJson(Map<String, dynamic> j) {
    final id = j['id'];
    final direccion = j['address'];
    if (id is! String || direccion is! String) return null;
    return EntregaVigente(
      id: id,
      direccion: direccion,
      lat: (j['lat'] as num?)?.toDouble(),
      lng: (j['lng'] as num?)?.toDouble(),
      domicilio: (j['fee'] as num?)?.toDouble(),
    );
  }

  final String id;
  final String direccion;
  final double? lat;
  final double? lng;
  final double? domicilio;

  /// La solicitud con esta entrega, o null si no es suya o ya la tiene.
  TripRequestEntity? aplicarA(TripRequestEntity r) {
    if (id != (r.orderId ?? r.id)) return null;
    final d = r.destination;
    if (d.address == direccion &&
        (lat == null || (d.latitude == lat && d.longitude == lng))) {
      return null;
    }
    return r.copyWith(
      destination: LocationModel(
        latitude: lat ?? d.latitude,
        longitude: lng ?? d.longitude,
        address: direccion,
      ),
      estimatedFare: domicilio,
    );
  }
}
