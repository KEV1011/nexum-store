import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_client/core/network/api_client.dart';
import 'package:nexum_client/features/errands/presentation/widgets/calificar_compra.dart';
import 'package:nexum_client/features/payments/presentation/widgets/cupon_de_domicilio.dart';
import 'package:nexum_client/features/transport/domain/entities/transport_request_entity.dart';
import 'package:nexum_client/features/transport/presentation/providers/transport_provider.dart';
import 'package:nexum_client/shared/models/cancelacion_info.dart';
import 'package:nexum_client/shared/widgets/cancelar_servicio.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _Servidor implements HttpClientAdapter {
  _Servidor(this.responder);
  final (int, String) Function(RequestOptions) responder;
  final peticiones = <RequestOptions>[];

  @override
  Future<ResponseBody> fetch(RequestOptions o, _, __) async {
    peticiones.add(o);
    final (status, cuerpo) = responder(o);
    return ResponseBody.fromString(
      cuerpo,
      status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

/// Un Dio pelado: el de la app lee el token del almacén seguro, que en una
/// prueba no contesta.
Widget _app(Widget hijo, [_Servidor? s]) {
  final dio = Dio(BaseOptions(baseUrl: 'http://x'));
  if (s != null) dio.httpClientAdapter = s;
  return ProviderScope(
    overrides: [apiClientProvider.overrideWithValue(dio)],
    child: MaterialApp(home: Scaffold(body: hijo)),
  );
}

void main() {
  group('hasta cuándo se cancela gratis', () {
    final ahora = DateTime.utc(2026, 12, 28, 15);

    test('lee lo del servidor; de uno viejo, nada', () {
      final i = CancelacionInfo.fromJson({
        'modo': 'gratis',
        'gratisHasta': '2026-12-28T15:04:07.000Z',
        'cobro': 25000,
        'minutosGratis': 5,
      })!;
      expect(relojCorto(i.restante(ahora)!), '4:07');
      expect(i.esGratis(ahora), isTrue);
      expect(i.esGratis(ahora.add(const Duration(minutes: 5))), isFalse);
      expect(CancelacionInfo.fromJson(null), isNull);
      expect(CancelacionInfo.fromJson({'modo': 'otro'}), isNull);
    });

    test('sin aceptar no corre el reloj y sigue gratis', () {
      final i = CancelacionInfo.fromJson({'modo': 'gratis'})!;
      expect(i.restante(ahora), isNull);
      expect(i.esGratis(ahora), isTrue);
    });

    test('los minutos que anuncia la app son los del servidor', () {
      final ts = File('../backend/src/lib/cancelacion-cliente.ts');
      expect(
        ts.readAsStringSync(),
        contains('MINUTOS_GRATIS = $kMinutosGratisParaCancelar;'),
      );
      expect(
        ts.readAsStringSync(),
        contains('MINUTOS_GRATIS_VIAJE = $kMinutosGratisViaje;'),
      );
    });
  });

  testWidgets('fuera de tiempo dice cuánto cuesta ANTES de tocar', (t) async {
    await t.pumpWidget(_app(CancelarServicio(
      info: const CancelacionInfo(modo: ModoCancelacion.conCobro, cobro: 25000),
      cosa: 'pedido',
      onCancelar: () {},
    )));
    expect(
      find.textContaining(r'ya se compró más el domicilio: hasta $25.000'),
      findsOneWidget,
    );
    expect(find.text('Cancelar'), findsOneWidget);
  });

  group('cancelar un viaje', () {
    late _Servidor s;
    Future<TransportNotifier> conViaje((int, String) respuesta) async {
      SharedPreferences.setMockInitialValues({
        'nexum_transport_v1': [
          jsonEncode({
            'id': 't1',
            'requestRef': 'ZP-1',
            'serviceType': 'moto',
            'originAddress': 'A',
            'destinationAddress': 'B',
            'estimatedFare': 6500,
            'distanceKm': 2.1,
            'etaMinutes': 9,
            'status': 'completed',
            'createdAt': '2026-12-28T15:00:00Z',
          }),
        ],
      });
      s = _Servidor((_) => respuesta);
      final dio = Dio(BaseOptions(baseUrl: 'http://x'))..httpClientAdapter = s;
      final c = ProviderContainer(
        overrides: [apiClientProvider.overrideWithValue(dio)],
      );
      addTearDown(c.dispose);
      final n = c.read(transportProvider.notifier);
      await n.cargado;
      return n;
    }

    test('siempre dice cuánto acepta pagar, aunque sea cero', () async {
      final n = await conViaje((200, '{"success":true,"data":{"cobro":0}}'));
      expect((await n.cancelRequest('t1')).cancelado, isTrue);
      expect((s.peticiones.last.data as Map)['aceptaCobro'], 0);
    });

    test('si ya cuesta, NO se enseña cancelado y trae el valor', () async {
      final n = await conViaje(
        (409, '{"error":"Tu conductor ya va en camino.","cobro":5000}'),
      );
      final r = await n.cancelRequest('t1');
      expect(r.cancelado, isFalse);
      expect(r.cobro, 5000);
      // ignore: invalid_use_of_protected_member
      expect(n.state.byId('t1')!.status, isNot(TransportStatus.cancelled));
    });

    testWidgets('el renglón dice que paga por la ida', (t) async {
      await t.pumpWidget(_app(CancelarServicio(
        info: const CancelacionInfo(
          modo: ModoCancelacion.conCobro,
          cobro: 5000,
        ),
        cosa: 'viaje',
        onCancelar: () {},
      )));
      expect(find.textContaining(r'pagas $5.000'), findsOneWidget);
    });
  });

  testWidgets('si el valor subió, se vuelve a preguntar con el nuevo',
      (t) async {
    final aceptados = <double?>[];
    bool? fin;
    await t.pumpWidget(_app(Builder(
      builder: (context) => TextButton(
        onPressed: () async => fin = await confirmarCancelacion(
          context,
          info: const CancelacionInfo(modo: ModoCancelacion.gratis),
          cosa: 'pedido',
          cancelar: (c) async {
            aceptados.add(c);
            return c == null
                ? const ResultadoCancelar.no('Ya no es gratis', cobro: 20000)
                : const ResultadoCancelar.ok();
          },
        ),
        child: const Text('x'),
      ),
    )));
    await t.tap(find.text('x'));
    await t.pumpAndSettle();
    await t.tap(find.text('Sí, cancelar'));
    await t.pumpAndSettle();
    expect(fin, isNull);
    expect(find.textContaining(r'$20.000'), findsOneWidget);
    await t.tap(find.text('Cancelar y pagar'));
    await t.pumpAndSettle();
    expect(aceptados, [null, 20000]);
    expect(fin, isTrue);
  });

  testWidgets('el cupón se pide contra el domicilio y se recalcula si cambia',
      (t) async {
    final s = _Servidor((o) {
      final d = (o.data as Map)['domicilio'] as double;
      return (200, '{"data":{"code":"MITAD","discount":${d / 2}}}');
    });
    CuponAplicado? c;
    Widget con(double d) => _app(
          CuponDeDomicilio(
            domicilio: d,
            total: 20000 + d,
            onCambio: (x) => c = x,
          ),
          s,
        );
    await t.pumpWidget(con(5000));
    await t.tap(find.text('Agregar código del cupón'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField), 'mitad');
    await t.tap(find.text('Aplicar'));
    await t.pumpAndSettle();
    expect(c, (codigo: 'MITAD', descuento: 2500.0));
    await t.pumpWidget(con(8000));
    await t.pumpAndSettle();
    expect(c?.descuento, 4000);
  });

  testWidgets('la nota de una compra viaja; si falla no se enseña guardada',
      (t) async {
    final s = _Servidor((_) => (400, '{"error":"Todavía no te lo entregan"}'));
    await t.pumpWidget(
      _app(const CalificarCompra(id: 'e1', deQuien: 'BETO'), s),
    );
    expect(find.text('¿Cómo estuvo BETO?'), findsOneWidget);
    await t.tap(find.byTooltip('4 estrellas'));
    await t.pump();
    await t.pump(const Duration(milliseconds: 200));
    final p = s.peticiones.firstWhere((p) => p.path.endsWith('/errands/e1/rate'));
    expect((p.data as Map)['stars'], 4);
    expect(find.text('Todavía no te lo entregan'), findsOneWidget);
    expect(find.textContaining('Gracias'), findsNothing);
    await t.pump(const Duration(seconds: 6));
  });

  test('ningún local dice «Nuevo» por no tener votos', () {
    for (final f in [
      'screens/business_detail_screen.dart',
      'widgets/carrusel_destacados.dart',
      'widgets/fila_comercio.dart',
    ]) {
      final s = File('lib/features/businesses/presentation/$f').readAsStringSync();
      expect(s.contains("'Nuevo'"), isFalse, reason: f);
    }
  });
}
