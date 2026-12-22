import 'dart:async';

import 'package:geolocator/geolocator.dart';

/// Hasta aquí un punto sirve para una puerta: menos que el ancho de una calle.
const double kPrecisionBuenaM = 20;

/// ¿Conviene cambiar la lectura que hay por la nueva?
///
/// La primera lectura del GPS suele ser la de la antena o el wifi, con un error
/// de cientos de metros; quedarse con ella ponía el pin a varias cuadras.
bool mejoraLaLectura({required double? actualM, required double nuevaM}) =>
    actualM == null || nuevaM < actualM;

/// Dónde está el teléfono, afinando mientras llegan lecturas mejores.
///
/// Da primero la última posición conocida, si es reciente (el mapa abre ya en
/// el barrio), y sigue hasta tener [kPrecisionBuenaM] o agotar [limite]. Antes
/// se pedía UNA lectura con tope de ocho segundos: bajo techo no llegaba a
/// tiempo y el mapa se quedaba en el centro de la ciudad sin decir nada.
Stream<Position> ubicacionAfinada({
  Duration limite = const Duration(seconds: 15),
}) async* {
  double? mejor;
  try {
    final ultima = await Geolocator.getLastKnownPosition();
    if (ultima != null &&
        DateTime.now().difference(ultima.timestamp).inMinutes < 3) {
      mejor = ultima.accuracy;
      yield ultima;
    }
  } catch (_) {
    // En web no existe: se sigue con las lecturas en vivo.
  }

  final hasta = DateTime.now().add(limite);
  final lecturas = Geolocator.getPositionStream(
    locationSettings: const LocationSettings(
      accuracy: LocationAccuracy.bestForNavigation,
    ),
  ).timeout(limite, onTimeout: (sink) => sink.close());
  await for (final p in lecturas) {
    if (mejoraLaLectura(actualM: mejor, nuevaM: p.accuracy)) {
      mejor = p.accuracy;
      yield p;
    }
    if ((mejor ?? double.infinity) <= kPrecisionBuenaM || DateTime.now().isAfter(hasta)) return;
  }
}
