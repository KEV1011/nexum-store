// Las tarjetas de tipo de local del home.
//
// Lo que se vigila aquí son las dos formas en que un filtro miente sin que se
// note: ofrecer un rubro que no tiene un solo comercio (la lista sale vacía y
// se lee como que la app está rota) y cambiar de orden entre una apertura y
// otra (se toca la tarjeta equivocada por costumbre).

import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_client/features/businesses/domain/entities/'
    'business_entity.dart';
import 'package:nexum_client/features/businesses/presentation/widgets/'
    'business_visuals.dart';
import 'package:nexum_client/features/businesses/presentation/widgets/'
    'fila_categorias_comercio.dart';
import 'package:nexum_client/shared/widgets/ficha_ilustrada.dart';

BusinessEntity _negocio(String id, BusinessCategory c) => BusinessEntity(
      id: id,
      name: id,
      category: c,
      rating: null,
      etaMinutes: 20,
      deliveryFee: 3000,
      address: 'Calle 5 # 3-40',
      products: const [],
    );

void main() {
  test('solo salen las categorías que tienen comercios', () {
    final presentes = categoriasPresentes([
      _negocio('a', BusinessCategory.restaurant),
      _negocio('b', BusinessCategory.store),
    ]);
    expect(presentes, [BusinessCategory.restaurant, BusinessCategory.store]);
    expect(presentes.contains(BusinessCategory.pharmacy), isFalse);
  });

  test('el orden es el del enum, no el de llegada', () {
    // Si dependiera de cuál cargó primero, las tarjetas bailarían entre una
    // apertura y otra.
    final a = categoriasPresentes([
      _negocio('a', BusinessCategory.store),
      _negocio('b', BusinessCategory.restaurant),
    ]);
    final b = categoriasPresentes([
      _negocio('c', BusinessCategory.restaurant),
      _negocio('d', BusinessCategory.store),
    ]);
    expect(a, b);
    expect(a.first, BusinessCategory.restaurant);
  });

  test('con una sola categoría no hay fila: filtrar no filtraría nada', () {
    expect(
      categoriasPresentes([
        _negocio('a', BusinessCategory.restaurant),
        _negocio('b', BusinessCategory.restaurant),
      ]),
      isEmpty,
    );
  });

  test('sin comercios tampoco', () {
    expect(categoriasPresentes(const []), isEmpty);
  });

  test('cada categoría tiene plural, y ninguno repite a otro', () {
    final plurales =
        BusinessCategory.values.map((c) => c.plural).toList();
    expect(plurales.toSet().length, plurales.length);
    for (final p in plurales) {
      expect(p.trim(), isNotEmpty);
    }
  });

  test('«other» ya no se llama «Tienda»', () {
    // Era su etiqueta antes de que la mercancía tuviera la suya: dos
    // categorías con el mismo nombre en la misma lista son indistinguibles.
    expect(BusinessCategory.other.label, isNot('Tienda'));
    expect(BusinessCategory.store.label, 'Tienda');
  });

  // `Image.asset` con una ruta mala no lanza nada: cae al icono de línea, que
  // es justo lo que estas tarjetas vinieron a reemplazar.
  test('cada rubro tiene su ilustración, declarada y en las tres densidades',
      () {
    final pubspec = File('pubspec.yaml').readAsStringSync();
    for (final d in ['', '2.0x/', '3.0x/']) {
      expect(pubspec, contains('- assets/rubros/$d\n'));
      for (final c in BusinessCategory.values) {
        final ruta = c.ilustracion.replaceFirst('rubros/', 'rubros/$d');
        expect(File(ruta).existsSync(), isTrue, reason: ruta);
      }
    }
  });

  Future<List<BusinessCategory?>> montar(
    WidgetTester t,
    List<BusinessCategory> categorias, {
    BusinessCategory? elegida,
    double ancho = 390,
    double letra = 1,
  }) async {
    final tocadas = <BusinessCategory?>[];
    t.view
      ..physicalSize = Size(ancho, 800)
      ..devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(
      home: MediaQuery(
        data: MediaQueryData(
          size: Size(ancho, 800),
          textScaler: TextScaler.linear(letra),
        ),
        child: Scaffold(
          body: FilaCategoriasComercio(
            categorias: categorias,
            seleccionada: elegida,
            onSeleccionar: tocadas.add,
          ),
        ),
      ),
    ));
    return tocadas;
  }

  const dos = [BusinessCategory.restaurant, BusinessCategory.liquor];

  testWidgets('tocar una filtra; tocar la elegida lo quita', (t) async {
    var tocadas = await montar(t, dos);
    await t.tap(find.text('Licores'));
    expect(tocadas, [BusinessCategory.liquor]);

    tocadas = await montar(t, dos, elegida: BusinessCategory.liquor);
    await t.tap(find.text('Licores'));
    expect(tocadas, [null]);
  });

  testWidgets('miden lo mismo que las demás fichas, sean dos o siete',
      (t) async {
    for (final cats in [dos, BusinessCategory.values]) {
      await montar(t, cats);
      expect(
        t.getSize(find.byType(TarjetaRubro).first),
        const Size(FichaIlustrada.ancho, FichaIlustrada.alto),
      );
    }
  });

  testWidgets('no se desborda: teléfono angosto y letra grande', (t) async {
    for (final cats in [dos, BusinessCategory.values]) {
      await montar(t, cats, ancho: 320, letra: 1.8);
      await t.pumpAndSettle();
      expect(t.takeException(), isNull);
    }
  });

  // «Quedaron demasiado grandes, no hay armonía»: cada fila tenía su propia
  // tarjeta, con su medida. La medida es de FichaIlustrada y de nadie más.
  test('las tres filas del inicio usan la misma ficha', () {
    for (final f in [
      'lib/features/businesses/presentation/widgets/fila_antojos.dart',
      'lib/features/businesses/presentation/widgets/'
          'fila_categorias_comercio.dart',
      'lib/features/errands/presentation/widgets/fila_categorias_mandado.dart',
    ]) {
      final fuente = File(f).readAsStringSync();
      expect(fuente, contains('FichaIlustrada('), reason: f);
      expect(fuente, contains('FilaFichas('), reason: f);
      expect(fuente, isNot(contains('Image.asset(')), reason: f);
    }
  });
}
