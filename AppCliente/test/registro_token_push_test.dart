import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_client/core/services/push_notification_service.dart';

/// El token del teléfono se registra en el servidor al iniciar sesión. Era UN
/// intento: si el servidor estaba despertando, el pasajero se quedaba sin
/// avisos hasta reabrir la app. Ahora reintenta, pero solo cuando reintentar
/// puede servir.
void main() {
  test('sin respuesta o con el servidor caído, se reintenta', () {
    expect(reintentarRegistroDeToken(null), isTrue);
    expect(reintentarRegistroDeToken(502), isTrue);
    expect(reintentarRegistroDeToken(503), isTrue);
    expect(reintentarRegistroDeToken(429), isTrue);
  });

  test('sin sesión o con el token rechazado, no se insiste', () {
    expect(reintentarRegistroDeToken(401), isFalse);
    expect(reintentarRegistroDeToken(403), isFalse);
    expect(reintentarRegistroDeToken(400), isFalse);
  });
}
