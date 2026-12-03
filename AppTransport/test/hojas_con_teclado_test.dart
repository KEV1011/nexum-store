import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// Las hojas de prueba de recogida y de entrega dejan sitio al teclado.
///
/// EL FALLO, reportado con captura en iPhone y Android: en «Prueba del
/// mandado» el teclado numérico tapaba el campo del costo y el botón de
/// confirmar, y no había forma de bajar hasta ellos — el scroll de la hoja
/// medía lo mismo con teclado que sin él. Y el teclado numérico del iPhone no
/// trae botón para cerrarlo, así que el conductor quedaba encerrado.
///
/// Estas dos hojas no usan el marco `envolverHoja`/`HojaDeslizable` (tienen
/// cabecera fija y su propio scroll), así que la regla general de
/// `hojas_deslizables_test` no las mira. Se vigilan aquí las tres piezas:
/// el relleno del teclado, arrastrar para bajarlo y tocar fuera para cerrarlo.
void main() {
  const hojas = [
    'lib/features/active_trip/presentation/widgets/pickup_proof_sheet.dart',
    'lib/features/active_trip/presentation/widgets/delivery_proof_sheet.dart',
  ];

  for (final ruta in hojas) {
    final nombre = ruta.split('/').last;
    final fuente = File(ruta).readAsStringSync();

    test('$nombre sube con el teclado', () {
      expect(fuente, contains('MediaQuery.viewInsetsOf(context).bottom'));
    });

    test('$nombre baja el teclado al arrastrar', () {
      expect(fuente, contains('ScrollViewKeyboardDismissBehavior.onDrag'));
    });

    test('$nombre cierra el teclado al tocar fuera de cada campo', () {
      final campos = RegExp(r'TextField\(').allMatches(fuente).length;
      final conCierre = RegExp(r'onTapOutside:').allMatches(fuente).length;
      expect(campos, greaterThan(0));
      expect(conCierre, campos);
    });
  }
}
