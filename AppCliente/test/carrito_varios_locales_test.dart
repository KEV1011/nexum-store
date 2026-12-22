import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_client/features/businesses/domain/entities/business_entity.dart';
import 'package:nexum_client/features/cart/presentation/providers/cart_provider.dart';

/// Pedir en varios locales a la vez. Antes, agregar algo de un segundo local
/// borraba sin avisar lo elegido en el primero.
ProductEntity plato(String id, double precio) =>
    ProductEntity(id: id, name: id, description: '', price: precio);

BusinessEntity local(String id) => BusinessEntity(
      id: id,
      name: id,
      category: BusinessCategory.restaurant,
      address: '',
      deliveryFee: 5000,
      etaMinutes: 30,
      rating: null,
      products: const [],
    );

void main() {
  late CartNotifier carrito;
  final pizzeria = local('pizzeria');
  final heladeria = local('heladeria');

  setUp(() {
    carrito = CartNotifier()
      ..addProduct(plato('pizza', 30000), pizzeria)
      ..addProduct(plato('helado', 8000), heladeria);
  });

  test('agregar de otro local conserva lo del primero', () {
    expect(carrito.state.locales, hasLength(2));
    expect(carrito.state.de('pizzeria').subtotal, 30000);
    expect(carrito.state.de('heladeria').subtotal, 8000);
    // En primer plano queda el último que se tocó.
    expect(carrito.state.business?.id, 'heladeria');
  });

  test('volver al primer local suma en su carrito, no abre otro', () {
    carrito.addProduct(plato('pizza', 30000), pizzeria);
    expect(carrito.state.locales, hasLength(2));
    expect(carrito.state.de('pizzeria').totalItems, 2);
    expect(carrito.quantityOf('pizza'), 2);
    expect(carrito.quantityOf('helado'), 1);
  });

  test('quitar el último plato de un local quita solo ese local', () {
    carrito.removeOne('helado', businessId: 'heladeria');
    expect(carrito.state.locales, hasLength(1));
    expect(carrito.state.business?.id, 'pizzeria');
    carrito.removeOne('pizza');
    expect(carrito.state.isEmpty, isTrue);
  });

  test('pedir en un local deja intacto el otro', () {
    carrito.clear();
    expect(carrito.state.business?.id, 'pizzeria');
    expect(carrito.state.subtotal, 30000);
    carrito
      ..addProduct(plato('helado', 8000), heladeria)
      ..quitarLocal('pizzeria');
    expect(carrito.state.locales.single.business?.id, 'heladeria');
  });

  test('el carrito de cada local no arrastra a los demás', () {
    for (final c in carrito.state.locales) {
      expect(c.otros, isEmpty);
    }
    carrito.vaciarTodo();
    expect(carrito.state.locales, isEmpty);
  });
}
