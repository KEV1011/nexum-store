import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_client/app/theme/app_theme.dart';
import 'package:nexum_client/core/network/api_client.dart';
import 'package:nexum_client/features/account/presentation/providers/client_profile_provider.dart';
import 'package:nexum_client/features/businesses/presentation/providers/businesses_provider.dart';
import 'package:nexum_client/features/errands/domain/encargo.dart';
import 'package:nexum_client/features/errands/domain/entities/errand_entity.dart';
import 'package:nexum_client/features/errands/presentation/screens/errand_booking_screen.dart';
import 'package:nexum_client/shared/providers/ciudad_provider.dart';
import 'package:nexum_client/shared/services/contacto_servicio.dart';
import 'package:nexum_client/shared/widgets/hoja_contacto.dart';
import 'package:nexum_client/shared/widgets/pedir_celular.dart';
import 'package:nexum_client/shared/widgets/selector_ciudad.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Un servidor de mentira que anota lo que se le pide.
class _Servidor implements HttpClientAdapter {
  _Servidor(this.responder);
  final (int, Object?) Function(RequestOptions) responder;
  final pedidos = <RequestOptions>[];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    pedidos.add(options);
    final (codigo, cuerpo) = responder(options);
    return ResponseBody.fromString(jsonEncode(cuerpo), codigo, headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    });
  }

  @override
  void close({bool force = false}) {}
}

Dio _dio(_Servidor s) =>
    Dio(BaseOptions(baseUrl: 'http://prueba'))..httpClientAdapter = s;

Map<String, dynamic> _perfil({required bool falta}) => {
      'id': 'u',
      'name': 'Ana',
      'phone': null,
      if (falta) 'needsPhone': true,
    };

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    // Sin permiso de ubicación: el canal de verdad no existe en la prueba.
    TestWidgetsFlutterBinding.ensureInitialized()
        .defaultBinaryMessenger
        .setMockMethodCallHandler(
          const MethodChannel('flutter.baseflow.com/geolocator'),
          (_) async => 0,
        );
  });

  group('lo que lee el mensajero', () {
    test('un renglón por producto, con su cantidad y sin vacíos', () {
      expect(
        describirLista(const [
          ItemDeCompra(' Leche ', cantidad: 2),
          ItemDeCompra('  '),
          ItemDeCompra('Pan'),
        ]),
        '2 × Leche\n1 × Pan',
      );
      expect(describirLista(const [ItemDeCompra('')]), '');
    });

    test('qué hacer si no hay algo va antes que las notas', () {
      expect(
        notasDelEncargo(siNoHay: SiNoHay.parecido, notas: ' Timbre dañado '),
        'Si no hay algo: trae algo parecido.\nTimbre dañado',
      );
      expect(notasDelEncargo(notas: '  '), isNull);
    });
  });

  test('un celular de aquí, escrito como sea', () {
    for (final t in ['3001234567', '300 123 4567', '+57 300 123 4567']) {
      expect(esCelularColombiano(t), isTrue, reason: t);
    }
    for (final t in ['', '123', '6075681234', '30012345678']) {
      expect(esCelularColombiano(t), isFalse, reason: t);
    }
  });

  Future<_Servidor> montar(WidgetTester t, {required bool faltaCelular}) async {
    var falta = faltaCelular;
    final s = _Servidor((r) {
      if (r.path == '/client/profile' && r.method == 'PUT') falta = false;
      return switch (r.path) {
        '/client/profile' => (200, {'data': _perfil(falta: falta)}),
        '/client/errands/cotizar' => (200, {'data': {'serviceFee': 7000}}),
        '/client/errands/request' => (
            201,
            {'data': {'id': 'e1', 'status': 'searching'}},
          ),
        _ => (404, {'error': 'Route not found'}),
      };
    });
    t.view.physicalSize = const Size(1080, 3600);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    final router = GoRouter(routes: [
      GoRoute(
        path: '/',
        builder: (_, __) => const ErrandBookingScreen(
          categoriaInicial: ErrandCategory.groceries,
        ),
      ),
      GoRoute(path: '/errand/status', builder: (_, __) => const Text('PEDIDO')),
    ]);
    await t.pumpWidget(ProviderScope(
      overrides: [
        apiClientProvider.overrideWithValue(_dio(s)),
        clientProfileProvider.overrideWith((_) => ClientProfileNotifier(_dio(s))),
      ],
      child: MaterialApp.router(
        theme: AppTheme.lightTheme(),
        routerConfig: router,
      ),
    ));
    await t.pumpAndSettle();
    return s;
  }

  Future<void> llenar(WidgetTester t) async {
    await t.enterText(find.byType(TextField).first, 'Leche');
    await t.tap(find.byTooltip('Uno más').first);
    await t.enterText(
      find.widgetWithText(TextFormField, 'Calle, número y barrio'),
      'Calle 5 # 3-40',
    );
    await t.pump(const Duration(seconds: 1));
    await t.pumpAndSettle();
  }

  Map<String, dynamic>? enviado(_Servidor s) => s.pedidos
      .where((r) => r.path == '/client/errands/request')
      .map((r) => r.data as Map<String, dynamic>)
      .firstOrNull;

  testWidgets('manda la lista, qué hacer si no hay y cómo paga', (t) async {
    final s = await montar(t, faltaCelular: false);
    await llenar(t);
    await t.tap(find.text('No lo traigas'));
    await t.pump();
    await t.tap(find.text('Pedir mandado'));
    await t.pump(const Duration(milliseconds: 100));
    await t.pump(const Duration(seconds: 6));

    final cuerpo = enviado(s);
    expect(cuerpo, isNotNull);
    expect(cuerpo!['description'], '2 × Leche');
    expect(cuerpo['notes'], 'Si no hay algo: no lo traigas.');
    expect(cuerpo['paymentMethod'], 'efectivo');
    expect(cuerpo['category'], 'groceries');
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(seconds: 20));
  });

  testWidgets('arranca con la dirección guardada y ya cotizada', (t) async {
    SharedPreferences.setMockInitialValues({
      'nexum_addresses_v1': jsonEncode([
        {'id': 'a', 'alias': 'Casa', 'fullAddress': 'Calle 5 # 3-40', 'isDefault': true, 'lat': 7.37, 'lng': -72.64},
      ]),
    });
    final s = await montar(t, faltaCelular: false);
    await t.pump(const Duration(seconds: 1));
    await t.pumpAndSettle();
    expect(find.text('Calle 5 # 3-40'), findsOneWidget);
    final cot = s.pedidos.lastWhere((r) => r.path == '/client/errands/cotizar');
    expect((cot.data as Map)['dropoffLat'], 7.37);
    expect(find.text(r'$7.000'), findsWidgets);
    await t.pump(const Duration(seconds: 6));
  });

  testWidgets('sin productos no sale nada y se dice qué falta', (t) async {
    final s = await montar(t, faltaCelular: false);
    await t.tap(find.text('Pedir mandado'));
    await t.pump();
    expect(find.text('Escribe al menos un producto.'), findsOneWidget);
    expect(enviado(s), isNull);
    await t.pump(const Duration(seconds: 6));
  });

  testWidgets('sin celular lo pide antes, y al guardarlo sigue solo', (t) async {
    final s = await montar(t, faltaCelular: true);
    await llenar(t);
    await t.tap(find.text('Pedir mandado'));
    await t.pumpAndSettle();
    expect(find.text('¿A qué celular te llamamos?'), findsOneWidget);
    expect(enviado(s), isNull);

    await t.tap(find.text('Guardar y seguir'));
    await t.pump();
    expect(find.text('Escribe los 10 números de tu celular.'), findsOneWidget);

    await t.enterText(find.widgetWithText(TextField, 'Celular'), '300 123 4567');
    await t.tap(find.text('Guardar y seguir'));
    for (var i = 0; i < 10; i++) {
      await t.pump(const Duration(milliseconds: 600));
    }
    expect(enviado(s), isNotNull);
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(seconds: 20));
  });

  group('llamar', () {
    Future<List<Uri>> abrirHoja(WidgetTester t, ResultadoContacto r) async {
      final abiertos = <Uri>[];
      await t.pumpWidget(MaterialApp(
        theme: AppTheme.lightTheme(),
        home: Scaffold(
          body: HojaContacto(
            cargar: () async => r,
            abrir: (u) async {
              abiertos.add(u);
              return true;
            },
          ),
        ),
      ));
      await t.pumpAndSettle();
      return abiertos;
    }

    testWidgets('un celular se puede llamar y escribir por WhatsApp', (t) async {
      final abiertos = await abrirHoja(
        t,
        const ResultadoContacto([
          ContactoServicio(rotulo: 'Tu repartidor', nombre: 'Luis', telefono: '+573001112233'),
        ]),
      );
      expect(find.text('Tu repartidor · Luis'), findsOneWidget);
      expect(find.text('300 111 2233'), findsOneWidget);
      await t.tap(find.text('Llamar'));
      await t.tap(find.text('WhatsApp'));
      expect(abiertos.map((u) => '$u'),
          ['tel:+573001112233', 'https://wa.me/573001112233']);
    });

    testWidgets('un fijo no ofrece WhatsApp', (t) async {
      await abrirHoja(
        t,
        const ResultadoContacto([ContactoServicio(rotulo: 'El local', telefono: '6075681234')]),
      );
      expect(find.text('Llamar'), findsOneWidget);
      expect(find.text('WhatsApp'), findsNothing);
    });

    test('el motivo del servidor se enseña; el de un servidor viejo no', () async {
      final ya = await pedirContacto(
        _dio(_Servidor((_) => (409, {'error': 'Solo se puede llamar en curso.'}))),
        ruta: '/client', tipo: 'order', id: 'x',
      );
      expect(ya.error, 'Solo se puede llamar en curso.');
      expect(ya.reintentable, isFalse);
      final viejo = await pedirContacto(
        _dio(_Servidor((_) => (404, {'error': 'Route not found'}))),
        ruta: '/client', tipo: 'order', id: 'x',
      );
      expect(viejo.error, contains('chat'));
      final caido = await pedirContacto(
        _dio(_Servidor((_) => (503, {'error': 'x'}))),
        ruta: '/client', tipo: 'order', id: 'x',
      );
      expect(caido.reintentable, isTrue);
    });

    test('las dos apps llaman igual', () {
      String leer(String app, String ruta) {
        final aqui = File('../$app/lib/shared/$ruta');
        return aqui.readAsStringSync().replaceAll('nexum_driver', 'nexum_client');
      }
      for (final r in ['services/contacto_servicio.dart', 'widgets/hoja_contacto.dart']) {
        expect(leer('AppTransport', r), leer('AppCliente', r), reason: r);
      }
    });
  });

  group('varias ciudades', () {
    Map<String, dynamic> ciudad(String slug, String nombre) =>
        {'slug': slug, 'name': nombre, 'department': 'Norte de Santander'};

    ({ProviderContainer c, _Servidor s}) armar(List<Map<String, dynamic>> l, {String? aqui}) {
      final s = _Servidor((r) => switch (r.path) {
            '/client/ciudades' => (200, {'data': {'aqui': aqui, 'ciudades': l}}),
            '/client/businesses' => (200, {'data': <Object>[]}),
            _ => (404, {'error': 'Route not found'}),
          });
      final c = ProviderContainer(
        overrides: [apiClientProvider.overrideWithValue(_dio(s))],
      );
      addTearDown(c.dispose);
      return (c: c, s: s);
    }

    Object? filtro(_Servidor s) => s.pedidos
        .lastWhere((r) => r.path == '/client/businesses')
        .queryParameters['ciudad'];

    testWidgets('con una sola, ni selector ni filtro', (t) async {
      await t.runAsync(() async {
        final a = armar([ciudad('pamplona', 'Pamplona')], aqui: 'pamplona');
        await a.c.read(businessesProvider.future);
        expect(filtro(a.s), isNull);
      });
    });

    testWidgets('con dos, manda donde estás y luego lo que elijas', (t) async {
      await t.runAsync(() async {
        final a = armar(
          [ciudad('pamplona', 'Pamplona'), ciudad('ocana', 'Ocaña')],
          aqui: 'ocana',
        );
        a.c.listen(businessesProvider, (_, __) {});
        await a.c.read(businessesProvider.future);
        expect(filtro(a.s), 'ocana');
        final e = a.c.read(ciudadesProvider).value!;
        await a.c.read(ciudadesProvider.notifier).elegir(e.ciudades.first);
        await a.c.read(businessesProvider.future);
        expect(filtro(a.s), 'pamplona');
        expect((await SharedPreferences.getInstance()).getString(claveCiudad), 'pamplona');
      });
    });

    testWidgets('el selector solo aparece con más de una', (t) async {
      for (final (n, esperado) in [(1, findsNothing), (2, findsOneWidget)]) {
        final l = [ciudad('pamplona', 'Pamplona'), ciudad('ocana', 'Ocaña')];
        final a = armar(l.take(n).toList());
        await t.runAsync(() => a.c.read(ciudadesProvider.future));
        await t.pumpWidget(UncontrolledProviderScope(
          container: a.c,
          child: MaterialApp(
            theme: AppTheme.lightTheme(),
            home: const Scaffold(body: SelectorCiudad()),
          ),
        ));
        await t.pump();
        expect(find.text('Pamplona'), esperado, reason: '$n');
      }
    });
  });
}
