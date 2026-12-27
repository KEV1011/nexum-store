import 'package:geolocator/geolocator.dart';

/// Dónde está el teléfono, SIN pedir permiso ni hacer esperar.
///
/// Es para afinar (qué ciudad se enseña), no para pedir un servicio: si no hay
/// permiso o tarda, devuelve null y la pantalla sigue.
Future<(double, double)?> ubicacionConocida() async {
  try {
    final permiso = await Geolocator.checkPermission();
    if (permiso != LocationPermission.always &&
        permiso != LocationPermission.whileInUse) {
      return null;
    }
    final ultima = await Geolocator.getLastKnownPosition();
    if (ultima != null) return (ultima.latitude, ultima.longitude);
    final p = await Geolocator.getCurrentPosition(
      locationSettings:
          const LocationSettings(accuracy: LocationAccuracy.low),
    ).timeout(const Duration(seconds: 4));
    return (p.latitude, p.longitude);
  } catch (_) {
    return null;
  }
}
