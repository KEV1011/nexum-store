import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_client/core/utils/franja_mapa.dart';

void main() {
  test('el centro queda entre los botones y el panel', () {
    const f = FranjaMapa(alto: 844, arriba: 100, abajo: 440);
    // Visible de 100 a 404: su centro es 252, o sea 170 por encima del medio.
    expect(844 / 2 + f.desvio.dy, 252);
  });

  test('un panel casi entero no manda el vehículo fuera de la pantalla', () {
    const f = FranjaMapa(alto: 640, arriba: 100, abajo: 600);
    expect(640 / 2 + f.desvio.dy, greaterThan(100));
    expect(f.margen, isNull, reason: 'sin sitio, se centra el vehículo');
  });

  test('con sitio, el encuadre no deja nada bajo el panel', () {
    const f = FranjaMapa(alto: 844, arriba: 100, abajo: 440);
    expect(f.margen!.bottom, greaterThan(440));
    expect(f.margen!.top, greaterThan(100));
  });

  test('las dos apps tienen el mismo archivo', () {
    String leer(String app) =>
        File('../$app/lib/core/utils/franja_mapa.dart').readAsStringSync();
    expect(leer('AppCliente'), leer('AppTransport'));
  });
}
