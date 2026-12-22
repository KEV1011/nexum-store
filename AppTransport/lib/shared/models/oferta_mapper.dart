/// Traducción de las ofertas crudas del despacho a la entidad que pintan las
/// pantallas.
///
/// Vivían dentro de `home_screen`, que era su único consumidor. Dejaron de
/// serlo con los viajes encadenados: ahora la oferta también puede llegar con
/// el conductor a mitad de otro servicio, y quien la enseña entonces es la
/// pantalla del viaje activo. Copiarlas allí habría dejado dos versiones del
/// mismo mapeo destinadas a separarse en cuanto una de las dos se tocara.
library;

import 'package:nexum_driver/core/constants/map_constants.dart';
import 'package:nexum_driver/features/trip_requests/domain/entities/trip_request_entity.dart';
import 'package:nexum_driver/features/trip_requests/domain/entities/errand_details.dart';
import 'package:nexum_driver/features/trip_requests/domain/entities/passenger_entity.dart';
import 'package:nexum_driver/shared/models/location_model.dart';

TripRequestEntity? ofertaDeViaje(Map<String, dynamic> t) {
  try {
    final p = t['passenger'] as Map<String, dynamic>;
    final o = t['origin'] as Map<String, dynamic>;
    final d = t['destination'] as Map<String, dynamic>;
    final name = p['name'] as String;
    return TripRequestEntity(
      id: t['id'] as String,
      passenger: PassengerEntity(
        id: (p['id'] as String?) ?? '',
        name: name,
        rating: (p['rating'] as num?)?.toDouble(),
        totalTrips: 0,
        verified: (p['verified'] as bool?) ?? false,
        photoUrl:
            'https://ui-avatars.com/api/?name=${Uri.encodeComponent(name)}'
            '&background=00C853&color=fff&size=128',
      ),
      origin: LocationModel(
        latitude: (o['lat'] as num).toDouble(),
        longitude: (o['lng'] as num).toDouble(),
        address: o['address'] as String,
      ),
      destination: LocationModel(
        latitude: (d['lat'] as num).toDouble(),
        longitude: (d['lng'] as num).toDouble(),
        address: d['address'] as String,
      ),
      distanceKm: (t['distanceKm'] as num).toDouble(),
      durationMinutes: (t['estimatedMinutes'] as num).toInt(),
      estimatedFare: (t['estimatedFare'] as num).toDouble(),
      distanceToPickupKm: 0.5,
      etaToPickupMinutes: 3,
      requestedAt: DateTime.now(),
      serviceType: t['serviceType'] as String?,
      // Lo decide el backend: solo es «autorizada» si el decreto
      // municipal está cargado de verdad.
      tarifaRegulada: (t['tarifaRegulada'] as bool?) ?? false,
      paymentMethod: t['paymentMethod'] as String?,
      // El aviso ya redactado por el servidor. Si el backend es anterior a
      // este campo, la entidad lo compone con su propia tabla.
      paymentNote: t['paymentNote'] as String?,
      // Con su punto cuando lo hay: el conductor las necesita DIBUJADAS en
      // el mapa, no solo enumeradas. Una parada sin nombre se descarta —sin
      // nombre no se puede ni anunciar—, pero una sin coordenadas se
      // conserva: se enseña en la lista aunque no se pueda pintar.
      stops: ((t['stops'] as List<dynamic>?) ?? const [])
          .whereType<Map<String, dynamic>>()
          .map(TripStopEntity.fromJson)
          .where((s) => s.nombre.isNotEmpty)
          .toList(),
      // `is` y no `as`: un valor raro no puede tumbar la oferta entera por un
      // aviso que, si falta, simplemente no se pide.
      requiresBoardingPin: t['requiresBoardingPin'] == true,
      passengerNote: _notaLimpia(t['passengerNote']),
    );
  } catch (_) {
    return null;
  }
}

String _tituloDePedido(Object? ref, String negocio) {
  final r = ref is String ? ref.trim() : '';
  return r.isEmpty ? 'Pedido · $negocio' : 'Pedido $r · $negocio';
}

/// Lo que hay que recoger, un producto por renglón: «2× Hamburguesa sencilla»,
/// con sus opciones («Grande · +Queso») y la nota de cocina debajo.
///
/// Devuelve null si el servidor no mandó la lista (versión anterior) o si no
/// se pudo leer ningún producto: entonces la oferta dice cuántos son, como
/// antes, en vez de enseñar una lista vacía.
String? descripcionDePedido(Object? items) {
  if (items is! List) return null;
  final renglones = <String>[];
  for (final it in items) {
    if (it is! Map) continue;
    final nombre = it['name'];
    if (nombre is! String || nombre.trim().isEmpty) continue;
    final q = it['quantity'];
    final cantidad = q is num && q > 0 ? q.toInt() : 1;
    final opciones = it['options'];
    final nota = it['notes'];
    final b = StringBuffer('$cantidad× ${nombre.trim()}');
    if (opciones is String && opciones.trim().isNotEmpty) {
      b.write(' · ${opciones.trim()}');
    }
    if (nota is String && nota.trim().isNotEmpty) {
      b.write('\n   «${nota.trim()}»');
    }
    renglones.add(b.toString());
  }
  return renglones.isEmpty ? null : renglones.join('\n');
}

/// Un punto que de verdad lo es: dos números y no (0,0) («falta el dato»).
(double, double)? _punto(Object? lat, Object? lng) {
  if (lat is! num || lng is! num) return null;
  if (lat == 0 && lng == 0) return null;
  return (lat.toDouble(), lng.toDouble());
}

/// La nota del pasajero, o null si no hay nada que leer.
String? _notaLimpia(Object? v) {
  if (v is! String) return null;
  final limpia = v.trim();
  return limpia.isEmpty ? null : limpia;
}

/// Build a [TripRequestEntity] from a raw `order_request` (entrega de pedido
/// a negocio). Origen = el negocio donde recoger; destino = dirección de
/// entrega; tarifa = el domicilio que gana el repartidor.
TripRequestEntity? ofertaDePedido(Map<String, dynamic> o) {
  try {
    const double fallbackLat = MapConstants.pamplonaCenterLat;
    const double fallbackLng = MapConstants.pamplonaCenterLng;
    final businessName = o['businessName'] as String? ?? 'Negocio';
    final itemsCount = (o['itemsCount'] as num?)?.toInt() ?? 0;
    // Coordenadas reales del backend: negocio (recogida) y entrega. La entrega
    // cae al negocio si el pedido no trajo coords de destino.
    final bizLat = (o['businessLat'] as num?)?.toDouble() ?? fallbackLat;
    final bizLng = (o['businessLng'] as num?)?.toDouble() ?? fallbackLng;
    final delLat = (o['deliveryLat'] as num?)?.toDouble() ?? bizLat;
    final delLng = (o['deliveryLng'] as num?)?.toDouble() ?? bizLng;

    return TripRequestEntity(
      id: o['id'] as String,
      orderId: o['id'] as String,
      passenger: PassengerEntity(
        id: '',
        name: businessName,
        // Sin nota: el negocio no se califica desde esta pantalla y un 5,0
        // escrito a mano es un dato inventado en la oferta.
        rating: null,
        totalTrips: 0,
        photoUrl: '',
      ),
      origin: LocationModel(
        latitude: bizLat,
        longitude: bizLng,
        address: o['businessAddress'] as String? ?? businessName,
      ),
      destination: LocationModel(
        latitude: delLat,
        longitude: delLng,
        address: o['deliveryAddress'] as String? ?? '',
      ),
      distanceKm: 0,
      durationMinutes: 0,
      estimatedFare: (o['deliveryFee'] as num?)?.toDouble() ?? 0,
      distanceToPickupKm: 0.5,
      etaToPickupMinutes: 3,
      requestedAt: DateTime.now(),
      // Con qué le pagan al llegar. Lo redacta el servidor desde su catálogo
      // («Te paga por Nequi», «Ya pagado en la app»): el repartidor aceptaba
      // sin saber si tenía que cobrar en la puerta.
      paymentNote: o['paymentNote'] as String?,
      pideCedula: o['pideCedula'] == true,
      errand: ErrandDetails(
        category: ErrandCategory.shopping,
        titulo: _tituloDePedido(o['orderRef'], businessName),
        description: descripcionDePedido(o['items']) ??
            '$itemsCount producto(s) de $businessName',
      ),
    );
  } catch (_) {
    return null;
  }
}

/// Build a [TripRequestEntity] (with [ErrandDetails]) from a raw errand
/// JSON map received via WS. Sin coordenadas de recogida marca
/// `recogidaSinPunto` en vez de inventar el centro de Pamplona.
TripRequestEntity? ofertaDeMandado(Map<String, dynamic> e) {
  try {
    const double pamplonaCenterLat = MapConstants.pamplonaCenterLat;
    const double pamplonaCenterLng = MapConstants.pamplonaCenterLng;

    final categoryStr = e['category'] as String? ?? 'other';
    final category = ErrandCategory.values.firstWhere(
      (c) => c.name == categoryStr,
      orElse: () => ErrandCategory.other,
    );

    final recogida = _punto(e['pickupLat'], e['pickupLng']);
    final entrega = _punto(e['dropoffLat'], e['dropoffLng']);

    final errand = ErrandDetails(
      category: category,
      description: e['description'] as String? ?? '',
      purchaseBudget:
          e['purchaseBudget'] != null ? (e['purchaseBudget'] as num).toDouble() : null,
      notes: e['notes'] as String?,
    );

    return TripRequestEntity(
      id: e['id'] as String,
      passenger: const PassengerEntity(
        id: '',
        name: 'Cliente',
        rating: null,
        totalTrips: 0,
        photoUrl: '',
      ),
      // El punto REAL del local y el de entrega, cuando el servidor los
      // manda. Sin punto de recogida —mandado «a criterio del mensajero» o
      // dirección escrita a mano que no se pudo ubicar— YA NO se cae al
      // centro de Pamplona: el repartidor veía el «local» en el Pasaje La
      // Curia y navegaba hasta allá. Se ancla en la entrega (o al revés) y se
      // marca `recogidaSinPunto`, que oculta el pin y el «Navegar a
      // recogida»; la dirección sigue escrita en la tarjeta.
      origin: LocationModel(
        latitude: recogida?.$1 ?? entrega?.$1 ?? pamplonaCenterLat,
        longitude: recogida?.$2 ?? entrega?.$2 ?? pamplonaCenterLng,
        address: e['pickupAddress'] as String? ?? '',
      ),
      destination: LocationModel(
        latitude: entrega?.$1 ?? recogida?.$1 ?? pamplonaCenterLat,
        longitude: entrega?.$2 ?? recogida?.$2 ?? pamplonaCenterLng,
        address: e['dropoffAddress'] as String? ?? '',
      ),
      recogidaSinPunto: recogida == null,
      distanceKm: 0,
      durationMinutes: 0,
      estimatedFare:
          e['serviceFee'] != null ? (e['serviceFee'] as num).toDouble() : 0,
      distanceToPickupKm: 0.5,
      etaToPickupMinutes: 3,
      requestedAt: DateTime.now(),
      errand: errand,
      // Con qué le paga el cliente al entregar («Te paga por Nequi»), igual
      // que en un pedido. Una compra a un local sin portal la paga el
      // repartidor en el mostrador y se la devuelven al llegar: saberlo antes
      // de aceptar decide si necesita llevar efectivo.
      paymentNote: e['paymentNote'] as String?,
      pideCedula: e['pideCedula'] == true,
    );
  } catch (_) {
    return null;
  }
}
