/// Las ofertas no se pierden cuando el socket tarda en conectar.
///
/// El panel decía «recibiría la oferta» (en línea, GPS de hace un segundo, a
/// medio kilómetro) y al repartidor no le salía nada. Había dos caminos por
/// los que el home dejaba de escuchar mientras el servidor lo daba en línea:
///
/// 1. Si el PRIMER intento de conexión fallaba, `_connectWs` salía con un
///    `return` antes de arrancar el GPS y de suscribirse a las ofertas. El
///    socket se reconectaba solo y nadie escuchaba.
/// 2. Al volver al home, solo se restauraba «en línea» si el socket estaba
///    conectado en ese instante — no si se estaba reconectando.
///
/// Son reglas sobre el flujo del widget, que no se puede montar aquí sin el
/// socket real; por eso se vigila el fuente.
library;

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  final home = File(
    'lib/features/driver_status/presentation/screens/home_screen.dart',
  ).readAsStringSync();

  test('un primer intento fallido no corta la escucha de ofertas', () {
    final inicio = home.indexOf('if (!connected) {');
    expect(inicio, greaterThan(0), reason: 'no se encontró el manejo del fallo');
    final cierre = home.indexOf('\n    }\n', inicio);
    final bloque = home.substring(inicio, cierre);
    expect(bloque.contains('return'), isFalse,
        reason: 'con un return aquí el GPS y las suscripciones no arrancan');
  });

  test('al volver al home cuenta el socket que se está reconectando', () {
    expect(home.contains('ws.quiereConexion'), isTrue);
  });

  test('cada conexión cancela las escuchas anteriores', () {
    final conectar = home.indexOf('Future<void> _connectWs() async {');
    final escucha = home.indexOf('_wsOrderSub = ', conectar);
    final cancela = home.indexOf('_cancelarEscuchas();', conectar);
    expect(cancela, greaterThan(conectar));
    expect(cancela, lessThan(escucha));
  });

  // Reporte del 28 de diciembre: «en la zona de notificaciones le sale, pero al
  // entrar no está la solicitud», con un encargo en curso y el conductor en el
  // inicio.
  test('en el inicio se enseña el siguiente encargo aunque lleve otro', () {
    expect(home.contains('kEsEncadenado] == true && ref.read(activeTripProvider)'),
        isFalse,
        reason: 'llevar un servicio no es tener su pantalla abierta');
    expect(
      RegExp(r'kEsEncadenado\] == true && _hayServicioEnPantalla').allMatches(home),
      hasLength(2),
    );
  });

  test('una pantalla que nace con el socket ya abierto pide lo pendiente', () {
    final escucha = home.indexOf('_wsReservaSub = DriverWsService()');
    expect(
      home.indexOf('if (yaEstaba) DriverWsService().pedirOfertaVigente();'),
      greaterThan(escucha),
      reason: 'antes de escuchar no sirve: la respuesta se perdería',
    );
  });

  test('tocar el aviso o volver a la app reconecta sin esperar', () {
    final push = File('lib/shared/services/push_notification_service.dart')
        .readAsStringSync();
    expect(push.contains('if (esOferta) DriverWsService().alVolverALaApp();'), isTrue);
    expect(home.contains('onResume: DriverWsService().alVolverALaApp'), isTrue);
  });

  test('esperando en el local sigue diciendo dónde está', () {
    final gps =
        File('lib/shared/services/location_service.dart').readAsStringSync();
    expect(gps.contains('if (ws.activeTripId != null) return;'), isFalse);
    expect(gps.contains('tripId: ws.activeTripId'), isTrue);
  });

  test('sin trayecto por las calles se dibuja una recta y se vuelve a pedir', () {
    final viaje = File(
      'lib/features/active_trip/presentation/screens/active_trip_screen.dart',
    ).readAsStringSync();
    expect(viaje.contains('final corner'), isFalse);
    expect(viaje.contains('_reintentoRuta = Timer('), isTrue);
  });
}
