import 'package:flutter/painting.dart';

/// La parte del mapa que de verdad se VE.
///
/// El mapa ocupa toda la pantalla, pero los botones le tapan un trozo por
/// arriba y el panel otro, bastante mayor, por abajo. Centrar «en el mapa» deja
/// el vehículo en el centro de la PANTALLA, que en un mandado queda debajo del
/// panel: pasó el 27 de diciembre, al crecer el panel con el chat y las
/// acciones. Todo lo que mueva la cámara pasa por aquí.
///
/// IDÉNTICO en las dos apps (hay prueba).
class FranjaMapa {
  const FranjaMapa({
    required this.alto,
    required this.arriba,
    required double abajo,
  }) : _abajo = abajo;

  /// Alto del mapa.
  final double alto;

  /// Lo que tapan los botones de arriba.
  final double arriba;
  final double _abajo;

  /// Lo que tapa el panel. Con tope: un panel abierto casi entero no deja
  /// franja, y sin él el vehículo acabaría debajo de los botones de arriba.
  double get abajo => _abajo.clamp(0, alto * 0.75);

  /// Cuánto hay que correr un punto para que quede en el centro de lo visible
  /// (el `offset` de `MapController.move`).
  Offset get desvio => Offset(0, (arriba - abajo) / 2);

  /// Margen para encuadrar varios puntos sin que ninguno quede tapado, o null
  /// si no hay sitio: entonces se centra el vehículo y ya.
  EdgeInsets? get margen {
    // 48 arriba: la gota de un pin mide eso y crece hacia arriba de su punto.
    final m = EdgeInsets.fromLTRB(56, arriba + 48, 56, abajo + 28);
    return alto - m.vertical < 60 ? null : m;
  }
}
