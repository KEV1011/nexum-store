import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_client/features/errands/domain/entities/errand_entity.dart';
import 'package:nexum_client/features/orders/presentation/widgets/compra_por_mandado_card.dart';

ErrandEntity _mandado(String descripcion, {String cat = 'food'}) =>
    ErrandEntity.fromServer({
      'id': 'e1',
      'category': cat,
      'description': descripcion,
      'pickupAddress': 'Calle 5',
      'dropoffAddress': 'Carrera 7',
      'serviceFee': 4000,
      'status': 'delivered',
      'createdAt': '2026-11-30T20:00:00Z',
    });

void main() {
  test('la compra a un local se nombra por el local y cuenta sus productos',
      () {
    // La forma exacta que arma el servidor (`listaDeCompra`).
    final r = ResumenMandado.de(_mandado(
      'Compra en BETO:\n'
      '• 2 × Hamburguesa — aprox. \$36.000\n'
      '• 1 × Gaseosa (sin hielo) — aprox. \$4.000\n'
      '\n'
      'Los precios son aproximados (salieron de su carta). Paga lo que diga '
      'la caja, guarda el recibo y registra el total real.',
    ));
    expect(r.titulo, 'BETO');
    expect(r.productos, 2);
  });

  test('un mandado escrito a mano se nombra por su categoría', () {
    final r = ResumenMandado.de(
      _mandado('Recoger un sobre donde mi mamá', cat: 'documents'),
    );
    expect(r.titulo, 'Mandado · Documentos');
    expect(r.productos, isNull);
  });

  test('un local con dos puntos en el nombre no se corta', () {
    final r = ResumenMandado.de(
      _mandado('Compra en Café: La Esquina:\n• 1 × Tinto'),
    );
    expect(r.titulo, 'Café: La Esquina');
    expect(r.productos, 1);
  });
}
