// El domicilio se enseña UNA vez, el real: nunca un valor fijo que después
// cambie en la caja.

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_client/features/businesses/domain/entities/business_entity.dart';
import 'package:nexum_client/features/cart/data/envio_api.dart';
import 'package:nexum_client/features/cart/presentation/providers/domicilio_cotizado_provider.dart';

BusinessEntity negocio({bool desde = true, double fee = 5000}) =>
    BusinessEntity(
      id: 'b1',
      name: 'BETO',
      category: BusinessCategory.restaurant,
      rating: null,
      etaMinutes: 25,
      deliveryFee: fee,
      address: 'Calle 5',
      products: const [],
      domicilioDesde: desde,
    );

const cotizado = CotizacionEnvio(
  intercity: false,
  intercityFee: 0,
  deliveryFee: 8000,
  envioTotal: 8000,
  lastMile: false,
  puedeUltimaMilla: false,
  etaMinutes: 25,
);

void main() {
  test('la lista dice «desde» cuando el domicilio depende de la dirección', () {
    expect(negocio().etiquetaDomicilio, contains('Domicilio desde'));
    expect(
      negocio(desde: false, fee: 4000).etiquetaDomicilio,
      startsWith('Envío'),
    );
    expect(negocio(desde: false, fee: 0).etiquetaDomicilio, 'Envío gratis');
  });

  test('mientras se calcula no hay número: «Calculando…»', () {
    final d = domicilioAMostrar(negocio(), const AsyncValue.loading());
    expect(d.valor, isNull);
    expect(d.nota, 'Calculando…');
  });

  test('sin dirección tampoco se inventa un valor', () {
    final d = domicilioAMostrar(negocio(), const AsyncValue.data(null));
    expect(d.valor, isNull);
    expect(d.nota, contains('dirección'));
  });

  test('con la cotización, el valor real (no el «desde» de la lista)', () {
    final d = domicilioAMostrar(negocio(), const AsyncValue.data(cotizado));
    expect(d.valor, 8000);
    expect(d.nota, isNull);
  });

  test('con tarifa fija el valor del local ya es el real', () {
    final d = domicilioAMostrar(
      negocio(desde: false, fee: 4000),
      const AsyncValue.loading(),
    );
    expect(d.valor, 4000);
  });
}
