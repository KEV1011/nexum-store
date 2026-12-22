import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_client/features/businesses/domain/antojos.dart';
import 'package:nexum_client/features/businesses/domain/entities/business_entity.dart';
import 'package:nexum_client/features/businesses/presentation/widgets/precio_producto.dart';
import 'package:nexum_client/features/businesses/presentation/widgets/product_tile.dart';
import 'package:nexum_client/features/cart/presentation/providers/cart_provider.dart';
import 'package:nexum_client/features/cart/presentation/widgets/casilla_mayor_edad.dart';

ProductEntity _p(String n, {bool alcohol = false, String? unidad, String cat = 'General'}) =>
    ProductEntity(
      id: n,
      name: n,
      description: '',
      price: 24000,
      category: cat,
      alcohol: alcohol,
      unidad: unidad,
    );

BusinessEntity _local(BusinessCategory c, List<ProductEntity> p) => BusinessEntity(
      id: c.name,
      name: 'Local',
      category: c,
      rating: null,
      etaMinutes: 30,
      deliveryFee: 5000,
      address: 'Calle 5',
      products: p,
    );

void main() {
  final cerveza = _p('Cerveza', alcohol: true);
  final hielo = _p('Hielo');

  test('la casilla sale solo si lo pedido lleva licor', () {
    final n = CartNotifier();
    final licorera = _local(BusinessCategory.liquor, [cerveza, hielo]);
    n.addProduct(hielo, licorera);
    expect(n.state.llevaLicor, isFalse);
    n.addProduct(cerveza, licorera);
    expect(n.state.llevaLicor, isTrue);
  });

  test('con dos locales, solo la pide el que lleva licor', () {
    final n = CartNotifier()
      ..addProduct(cerveza, _local(BusinessCategory.liquor, [cerveza]))
      ..addProduct(_p('Arepa'), _local(BusinessCategory.restaurant, []));
    expect(n.state.locales.map((c) => c.llevaLicor), containsAll([true, false]));
  });

  test('la carnicería y la licorera no salen en «¿Qué se te antoja?»', () {
    final pollo = _p('Pollo entero', cat: 'Pollo');
    final papas = _p('Salchipapa', cat: 'Pasabocas');
    expect(
      antojosPresentes([
        _local(BusinessCategory.butcher, [pollo]),
        _local(BusinessCategory.liquor, [papas]),
      ]),
      isEmpty,
    );
    // Contraprueba: el mismo producto en un restaurante sí sale.
    expect(antojosPresentes([_local(BusinessCategory.restaurant, [papas])]), isNotEmpty);
  });

  testWidgets('la carta avisa +18 y dice la medida', (t) async {
    await t.pumpWidget(MaterialApp(
      home: Scaffold(
        body: Column(children: [
          ProductTile(product: cerveza, quantity: 0, onAdd: () {}, onRemove: () {}),
          ProductTile(product: _p('Lomo', unidad: 'libra'), quantity: 0, onAdd: () {}, onRemove: () {}),
        ]),
      ),
    ),);
    expect(find.byType(InsigniaMayorDeEdad), findsOneWidget);
    expect(find.textContaining('/ libra', findRichText: true), findsOneWidget);
  });

  testWidgets('la casilla dice que hace falta la cédula', (t) async {
    var marcada = false;
    await t.pumpWidget(MaterialApp(
      home: Scaffold(body: CasillaMayorEdad(marcada: false, onCambio: (v) => marcada = v)),
    ),);
    expect(find.textContaining('cédula'), findsOneWidget);
    await t.tap(find.byType(CheckboxListTile));
    expect(marcada, isTrue);
  });
}
