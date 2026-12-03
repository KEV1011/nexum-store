import 'package:shared_preferences/shared_preferences.dart';

/// ¿El conductor estaba EN LÍNEA cuando se cerró la app?
///
/// POR QUÉ EXISTE. Al cerrar la app el servidor lo saca del despacho y, si
/// hay un servicio cerca sin nadie en línea, le manda un aviso para que la
/// abra. Pero la app arrancaba siempre «Desconectado»: quien tocaba el aviso
/// llegaba a un inicio apagado, tenía que encontrar y tocar «Conectarse», y
/// para entonces la búsqueda —que solo insiste un rato— ya se había ido.
///
/// Se recuerda al conectarse y se olvida al tocar «Desconectarse» (o si el
/// servidor no lo deja conectarse). Al abrir la app, si lo recordado es «en
/// línea», se vuelve a conectar solo — con las mismas comprobaciones que el
/// botón. Es dato de la CUENTA: al cerrar sesión se borra (ver
/// `datos_de_cuenta.dart`), o el siguiente conductor entraría conectado.
const claveQuiereEnLinea = 'zipa_quiere_en_linea';

Future<void> recordarEnLinea({required bool enLinea}) async {
  try {
    final p = await SharedPreferences.getInstance();
    if (enLinea) {
      await p.setBool(claveQuiereEnLinea, true);
    } else {
      await p.remove(claveQuiereEnLinea);
    }
  } catch (_) {
    // Sin almacén, como antes: arranca desconectado.
  }
}

Future<bool> estabaEnLinea() async {
  try {
    final p = await SharedPreferences.getInstance();
    return p.getBool(claveQuiereEnLinea) ?? false;
  } catch (_) {
    return false;
  }
}
