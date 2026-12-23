// «¿Qué vas a tomar?»: los tipos de licor.
//
// Los nombres salen de las cartas reales de los locales, que es donde esto se
// equivoca sin avisar: el producto existe y no aparece en su sección, o un
// capuchino con Baileys sale a quien busca una botella.

import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_client/features/businesses/domain/antojos.dart';
import 'package:nexum_client/features/businesses/domain/entities/'
    'business_entity.dart';
import 'package:nexum_client/features/businesses/domain/iconos_plato.dart';
import 'package:nexum_client/features/businesses/domain/licores.dart';
import 'package:nexum_client/features/businesses/presentation/providers/'
    'businesses_provider.dart';
import 'package:nexum_client/features/businesses/presentation/screens/'
    'businesses_screen.dart';
import 'package:nexum_client/features/businesses/presentation/widgets/'
    'fila_antojos.dart';
import 'package:nexum_client/features/businesses/presentation/widgets/'
    'fila_categorias_comercio.dart';
import 'package:nexum_client/shared/widgets/ficha_ilustrada.dart';
import 'package:shared_preferences/shared_preferences.dart';

ProductEntity _p(
  String nombre, [
  String seccion = 'General',
  bool alcohol = true,
  bool alPagar = false,
]) =>
    ProductEntity(
      id: '$seccion/$nombre',
      name: nombre,
      description: '',
      price: 5000,
      category: seccion,
      alcohol: alcohol,
      suggestAsAddon: alPagar,
    );

BusinessEntity _local(
  String nombre,
  List<ProductEntity> productos, [
  BusinessCategory categoria = BusinessCategory.restaurant,
]) =>
    BusinessEntity(
      id: nombre,
      name: nombre,
      category: categoria,
      rating: null,
      etaMinutes: 30,
      deliveryFee: 5000,
      address: 'Calle 5',
      products: productos,
    );

void main() {
  group('de qué tipo es', () {
    const casos = <(String, String), String?>{
      // Lo dice el nombre.
      ('Cerveza Club Colombia', 'BEBIDAS'): 'cervezas',
      ('Cer. Aguila', 'Cervezas'): 'cervezas',
      ('Michelada picante', 'Michelada+ valor de la cerveza'): 'cervezas',
      ('Limonada de cerveza', 'Granizados y limonadas'): 'cervezas',
      ('Copa Vino Caliente', 'Bebidas calientes'): 'vinos',
      ('Aguardiente Antioqueño sin azúcar 750 ml', 'Licores'): 'aguardiente',
      ('Media de ron Medellín añejo', 'Licores'): 'ron',
      ("Whisky Buchanan's 12 años", 'Licores'): 'whisky',
      ('Tequila José Cuervo', 'Licores'): 'tequila',
      ('Ginebra Gordon’s', 'Licores'): 'ginebra',
      ('Vino espumoso rosado', 'Vinos'): 'champana',
      // Lo dice la marca.
      ('Poker six pack', 'Promos'): 'cervezas',
      ('Antioqueño tapa azul', 'Licores'): 'aguardiente',
      ('Viejo de Caldas 375', 'Licores'): 'ron',
      ('Old Parr 12 años', 'Licores'): 'whisky',
      ('Smirnoff lulo', 'Licores'): 'vodka',
      ('Gato negro 9 vidas', 'VINOS'): 'vinos',
      // Lo dice la sección.
      ('9 lives carmenére', 'VINOS'): 'vinos',
      ('Maracuyá', 'Micheladas'): 'cervezas',
      ('Dimple 15', 'Whiskys'): 'whisky',
      ('La Pantera', 'Cocteles'): 'cocteles',
      // Gana lo primero y lo más largo.
      ('Crema de whisky', 'Licores'): 'otros_licores',
      ('Whisky sour', 'Bebidas'): 'cocteles',
      ('Gin & tonic', 'Cocktails'): 'cocteles',
      ('Vodka lulo', 'Cócteles'): 'cocteles',
      ('Licor de café', 'Licores'): 'otros_licores',
      // Una sección con dos tipos no aclara nada.
      ('Reserva especial', 'Rones y whiskys'): null,
      // Café, malteada o postre con licor: no es licor para pedir.
      ('Capuchino Baileys', 'Especiales y con licor'): null,
      ('Carajillo', 'Especiales y con licor'): null,
      ('Whisky', 'Malteadas'): null,
      ('CHOCOLATE & BAILEYS', 'MALTEADAS'): null,
      ("Frappé Café + Baileys' + Chantilly", 'Frappes'): null,
      ('Capuccino licor', 'BEBIDAS EN LECHE'): null,
    };
    casos.forEach((caso, tipo) {
      test('${caso.$1} · ${caso.$2}', () {
        expect(licorDeProducto(_p(caso.$1, caso.$2))?.clave, tipo);
      });
    });

    test('lo que no es licor no se mira: «Corona» también es una papa', () {
      expect(licorDeProducto(_p('Papa Corona', 'Papas', false)), isNull);
      expect(licorDeProducto(_p('Cerveza sin alcohol', 'Cervezas', false)),
          isNull);
    });
  });

  test('en una licorera nada se pierde: lo desconocido va a «Otros»', () {
    final raro = _p('Tapetusa artesanal');
    expect(
      licoresDe(_local('La Cava', [raro], BusinessCategory.liquor),
          'otros_licores'),
      [raro],
    );
    // En un restaurante la misma duda no se convierte en licor.
    expect(licoresDe(_local('Bar', [raro])), isEmpty);
  });

  test('las cervezas marcadas «se ofrece al pagar» sí cuentan', () {
    // Así las tienen casi todos los restaurantes.
    final b = _local('Koiccos', [_p('Cerveza Poker', 'BEBIDAS', true, true)]);
    expect(platosDelAntojo(b, 'cervezas'), hasLength(1));
    expect(buscarEnComercio(b, 'poker').platos, hasLength(1));
  });

  test('buscar «whisky» encuentra el que solo dice la marca', () {
    final b = _local(
      'La Cava',
      [_p('Old Parr 12 años', 'Licores'), _p('Poker', 'Cervezas')],
      BusinessCategory.liquor,
    );
    expect(
      buscarEnComercio(b, 'whisky').platos.map((p) => p.name),
      ['Old Parr 12 años'],
    );
  });

  test('solo salen los tipos que alguien vende, en orden fijo', () {
    final hay = licoresPresentes([
      _local('A', [_p('Mojito', 'Cocteles')]),
      _local('B', [_p('Vino tinto'), _p('Cerveza Poker')]),
    ]);
    expect(hay.map((t) => t.clave), ['cervezas', 'vinos', 'cocteles']);
    expect(licoresPresentes([_local('C', [_p('Pizza', 'Pizzas', false)])]),
        isEmpty);
  });

  test('Licores aparece aunque no haya licorera, si alguien vende', () {
    final pizzeria = _local('P', [_p('Cerveza Poker')]);
    expect(categoriasPresentes([pizzeria]),
        [BusinessCategory.restaurant, BusinessCategory.liquor]);
    expect(categoriasPresentes([_local('P', const [])]), isEmpty);
    // Un capuchino con Baileys no convierte a la cafetería en licorera.
    expect(vendeLicor(_local('Café', [_p('Capuchino Baileys')])), isFalse);
  });

  test('el dibujo de una botella es el de su tipo', () {
    expect(iconoDePlato(_p('Vodka de fresa', 'Licores')),
        'assets/licores/vodka.png');
    expect(iconoDePlato(_p('Crema de whisky', 'Licores')),
        'assets/licores/otros_licores.png');
  });

  test('cada tipo tiene su ilustración, declarada y en tres densidades', () {
    final pubspec = File('pubspec.yaml').readAsStringSync();
    for (final d in ['', '2.0x/', '3.0x/']) {
      expect(pubspec, contains('- assets/licores/$d\n'));
      for (final t in kLicores) {
        final ruta = t.ilustracion.replaceFirst('licores/', 'licores/$d');
        expect(File(ruta).existsSync(), isTrue, reason: ruta);
      }
    }
    final claves = [...kAntojos, ...kLicores].map((a) => a.clave).toList();
    expect(claves.toSet().length, claves.length);
  });

  // Reporte del 23 de diciembre: al tocar Licores se caía a mitad de la lista.
  testWidgets('al elegir un rubro la lista abre desde arriba', (t) async {
    SharedPreferences.setMockInitialValues({});
    t.view
      ..physicalSize = const Size(520, 900)
      ..devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(ProviderScope(
      overrides: [
        businessesProvider.overrideWith((ref) async => [
              for (var i = 0; i < 14; i++)
                _local('Local $i', [_p('Cerveza Poker'), _p('Vino tinto')]),
            ]),
      ],
      child: const MaterialApp(home: BusinessesScreen()),
    ));
    await t.pump(const Duration(milliseconds: 100));
    final licores = find.widgetWithText(FichaIlustrada, 'Licores');
    final lista = find.descendant(
      of: find.byType(CustomScrollView),
      matching: find.byType(Scrollable),
    );
    double posicion() =>
        t.state<ScrollableState>(lista.first).position.pixels;
    await t.scrollUntilVisible(licores, 200, scrollable: lista.first);
    // A media pantalla, que es donde se toca (pegada al borde no se alcanza).
    t.state<ScrollableState>(lista.first).position.jumpTo(posicion() - 300);
    await t.pump();
    expect(posicion(), greaterThan(0));

    await t.tap(licores);
    await t.pump(const Duration(milliseconds: 300));
    expect(posicion(), 0);
    expect(find.text('¿Qué vas a tomar?').hitTestable(), findsOneWidget);
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(seconds: 10));
  });

  testWidgets('en la app: Licores → Cervezas → solo quien vende cerveza',
      (t) async {
    SharedPreferences.setMockInitialValues({});
    t.view
      // Más ancho que un teléfono: la letra de relleno de las pruebas lo es.
      ..physicalSize = const Size(520, 2600)
      ..devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(ProviderScope(
      overrides: [
        businessesProvider.overrideWith((ref) async => [
              _local('Vacía', const [], BusinessCategory.liquor),
              _local('Burger', [_p('Hamburguesa', 'Hamburguesas', false)]),
              _local('Hierbabuena', [_p('Cerveza Poker'), _p('Vino tinto')]),
              _local('Cócteles Bar', [_p('Mojito', 'Cocteles')]),
            ]),
      ],
      child: const MaterialApp(home: BusinessesScreen()),
    ));
    await t.pump(const Duration(milliseconds: 100));

    Finder ficha(String nombre) => find.widgetWithText(FichaIlustrada, nombre);
    expect(find.text('¿Qué se te antoja?'), findsOneWidget);
    await t.tap(ficha('Licores'));
    await t.pump(const Duration(milliseconds: 300));

    expect(find.text('¿Qué vas a tomar?'), findsOneWidget);
    expect(find.text('¿Qué se te antoja?'), findsNothing);
    expect(
      t.widgetList<TarjetaAntojo>(find.byType(TarjetaAntojo))
          .map((f) => f.antojo.nombre),
      ['Cervezas', 'Vinos', 'Cócteles'],
    );
    // Quien no vende nada de tomar no sale, y la licorera sin productos va al
    // final.
    expect(find.text('Burger'), findsNothing);
    expect(t.getTopLeft(find.text('Vacía')).dy,
        greaterThan(t.getTopLeft(find.text('Cócteles Bar')).dy));

    await t.tap(ficha('Cervezas'));
    await t.pump(const Duration(milliseconds: 300));
    expect(find.text('Hierbabuena'), findsOneWidget);
    expect(find.text('Cerveza Poker'), findsOneWidget);
    expect(find.text('Vino tinto'), findsNothing);
    expect(find.text('Cócteles Bar'), findsNothing);
    expect(find.text('Vacía'), findsNothing);

    // Tocarla otra vez vuelve a Licores, no saca de la sección.
    await t.tap(ficha('Cervezas'));
    await t.pump(const Duration(milliseconds: 300));
    expect(find.text('¿Qué vas a tomar?'), findsOneWidget);
    expect(find.text('Cócteles Bar'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(seconds: 10));
  });
}
