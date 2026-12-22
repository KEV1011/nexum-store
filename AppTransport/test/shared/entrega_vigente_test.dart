import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_driver/shared/models/entrega_vigente.dart';
import 'package:nexum_driver/shared/models/oferta_mapper.dart';

void main() {
  final pedido = ofertaDePedido({
    'id': 'o1',
    'orderRef': 'NX-1',
    'businessName': 'Pieros',
    'businessAddress': 'Cra 4 # 10-53',
    'deliveryAddress': 'Vieja',
    'deliveryFee': 5000,
    'itemsCount': 1,
    'total': 27000,
    'businessLat': 7.37,
    'businessLng': -72.65,
    'deliveryLat': 7.376,
    'deliveryLng': -72.647,
  })!;

  test('la entrega nueva cambia la dirección, el punto y el domicilio', () {
    final e = EntregaVigente.fromJson({
      'id': 'o1', 'address': 'Nueva', 'lat': 7.38, 'lng': -72.64, 'fee': 8000,
    })!;
    final r = e.aplicarA(pedido)!;
    expect(r.destination.address, 'Nueva');
    expect(r.destination.latitude, 7.38);
    expect(r.estimatedFare, 8000);
    expect(r.origin.address, pedido.origin.address);
  });

  test('la de otro encargo, o la misma, no toca nada', () {
    const otra = EntregaVigente(id: 'o2', direccion: 'Nueva', lat: 1, lng: 1);
    const misma = EntregaVigente(id: 'o1', direccion: 'Vieja', lat: 7.376, lng: -72.647);
    expect(otra.aplicarA(pedido), isNull);
    expect(misma.aplicarA(pedido), isNull);
  });

  test('un mensaje incompleto se ignora', () {
    expect(EntregaVigente.fromJson({'id': 'o1'}), isNull);
    expect(EntregaVigente.fromJson({'address': 'x'}), isNull);
  });
}
