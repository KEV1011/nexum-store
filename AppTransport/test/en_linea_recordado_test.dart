import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_driver/features/auth/data/datos_de_cuenta.dart';
import 'package:nexum_driver/shared/services/en_linea_recordado.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// La app recuerda que el conductor estaba EN LÍNEA al cerrarse y, al abrirla
/// (por ejemplo tocando el aviso de un servicio cerca), se vuelve a conectar
/// sola. Antes arrancaba siempre «Desconectado» y la búsqueda se iba mientras
/// el conductor buscaba el botón.
void main() {
  test('se recuerda al conectarse y se olvida al desconectarse', () async {
    SharedPreferences.setMockInitialValues({});
    expect(await estabaEnLinea(), isFalse);
    await recordarEnLinea(enLinea: true);
    expect(await estabaEnLinea(), isTrue);
    await recordarEnLinea(enLinea: false);
    expect(await estabaEnLinea(), isFalse);
  });

  test('es dato de la CUENTA: otro conductor no entra conectado', () {
    expect(clavesDeCuenta, contains(claveQuiereEnLinea));
  });

  final home = File(
    'lib/features/driver_status/presentation/screens/home_screen.dart',
  ).readAsStringSync();

  test('el inicio lo restaura al abrir la app', () {
    expect(home, contains('_restaurarEnLineaRecordado()'));
  });

  test('se recuerda con el botón y se olvida si el servidor lo bloquea', () {
    expect(home, contains('recordarEnLinea(enLinea: goingOnline)'));
    expect(home, contains('recordarEnLinea(enLinea: false)'));
  });
}
