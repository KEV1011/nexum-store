// El Info.plist no lo compila nadie. El analizador no lo mira, las pruebas de
// widgets tampoco, y un desajuste solo se nota en un iPhone de verdad — o en la
// revisión de Apple, que es peor porque tarda una semana en contestar.
//
// Estas comprobaciones existen porque ya pasó: el plist prometía ubicación en
// segundo plano y no declaraba `UIBackgroundModes`, así que iOS suspendía la
// app al minimizarla, el latido de GPS se cortaba y el conductor salía del
// despacho por frescura con el teléfono en el bolsillo. Nada en pantalla lo
// decía.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';


/// El plist sin sus comentarios.
///
/// Buscar sobre el texto crudo hace que la prueba cuente lo que EXPLICAN los
/// comentarios. Pasó: el plist del cliente documenta por qué se retiró
/// `NSAllowsArbitraryLoads`, y esa mención hizo fallar la comprobación de que
/// no está. Un comentario que describe el peligro no es el peligro.
String _sinComentarios(String plist) =>
    plist.replaceAll(RegExp(r'<!--.*?-->', dotAll: true), '');

void main() {
  final plist =
      _sinComentarios(File('ios/Runner/Info.plist').readAsStringSync());
  final settings = _sinComentarios(
      File('lib/shared/services/location_service.dart').readAsStringSync());

  group('ubicación en segundo plano', () {
    test('declara el modo de fondo `location`', () {
      // Sin esto no hay rastreo con la app minimizada, por mucho permiso que
      // conceda el conductor.
      final modos = RegExp(
        r'<key>UIBackgroundModes</key>\s*<array>(.*?)</array>',
        dotAll: true,
      ).firstMatch(plist);
      expect(modos, isNotNull, reason: 'Falta UIBackgroundModes.');
      expect(modos!.group(1), contains('<string>location</string>'));
    });

    test('el flag de CLLocationManager va emparejado con el modo', () {
      // Los dos, o ninguno: `allowBackgroundLocationUpdates` sin el modo
      // declarado hace que iOS LANCE al arrancar el stream, y el conductor no
      // podría ni conectarse. Esta prueba ata las dos mitades, que viven en
      // archivos distintos y por eso se desincronizan.
      final pideFondo = settings.contains('allowBackgroundLocationUpdates: true');
      final declaraModo = plist.contains('<string>location</string>');
      expect(
        pideFondo,
        declaraModo,
        reason: pideFondo
            ? 'El código pide updates en fondo y el plist no declara el modo.'
            : 'El plist declara el modo y nadie lo usa: o sobra, o falta el flag.',
      );
    });

    test('el indicador azul queda visible', () {
      // Es lo que le dice al conductor que se está compartiendo su posición.
      // Ocultarlo sería justo lo que Apple llama rastreo encubierto.
      expect(settings.contains('showBackgroundLocationIndicator: true'), isTrue);
    });
  });

  group('permisos: ni más ni menos', () {
    test('pide «mientras se usa» aunque declare también la clave de «Siempre»', () {
      // La clave de «Siempre» TIENE que estar: geolocator lleva la llamada a
      // «Siempre» en el binario y Apple revisa el binario, no lo que la app
      // pide. Sin ella el build 19 llegó con ITMS-90683 («Missing purpose
      // string»), que es motivo de rechazo.
      //
      // Y no cambia el diálogo: geolocator (PermissionHandler.m) pide
      // «mientras se usa» SIEMPRE que exista NSLocationWhenInUseUsageDescription
      // y solo cae a «Siempre» cuando esa falta. Por eso lo que se vigila es
      // que las dos estén: quitar la de «mientras se usa» sí convertiría el
      // diálogo en el de «Siempre».
      expect(plist.contains('<key>NSLocationWhenInUseUsageDescription</key>'), isTrue,
          reason: 'Sin esta clave geolocator pediría «Siempre».');
      expect(
        plist.contains('<key>NSLocationAlwaysAndWhenInUseUsageDescription</key>'),
        isTrue,
        reason: 'Sin esta clave Apple marca el build con ITMS-90683.',
      );
    });

    test('cada permiso declarado dice para qué, en español', () {
      for (final clave in [
        'NSLocationWhenInUseUsageDescription',
        'NSLocationAlwaysAndWhenInUseUsageDescription',
        'NSCameraUsageDescription',
        'NSPhotoLibraryUsageDescription',
      ]) {
        final m = RegExp('<key>$clave</key>\\s*<string>([^<]*)</string>')
            .firstMatch(plist);
        expect(m, isNotNull, reason: 'Falta $clave.');
        // Un texto de tres palabras («Para usar el mapa») es de los que Apple
        // devuelve pidiendo que se explique el uso concreto.
        expect(m!.group(1)!.trim().length, greaterThan(40),
            reason: '$clave no explica el uso concreto.');
      }
    });
  });

  test('el aviso de servicio puede despertar la app', () {
    // La app registra `FirebaseMessaging.onBackgroundMessage`; sin este modo
    // iOS jamás lo ejecuta y la oferta de viaje llega muda.
    expect(plist.contains('<string>remote-notification</string>'), isTrue);
  });

  test('declara el cifrado de exportación', () {
    // No rechaza la app, pero sin esto CADA subida a TestFlight se detiene a
    // preguntarlo a mano.
    expect(plist.contains('<key>ITSAppUsesNonExemptEncryption</key>'), isTrue);
  });

  test('no apaga la seguridad de transporte', () {
    // `NSAllowsArbitraryLoads` acepta HTTP plano contra cualquier host.
    expect(plist.contains('NSAllowsArbitraryLoads'), isFalse);
  });
}
