import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_client/app/router/app_router.dart';
import 'package:nexum_client/core/network/api_client.dart';
import 'package:nexum_client/core/services/push_routing.dart';
import 'package:nexum_client/features/orders/presentation/providers/orders_provider.dart';
import 'package:nexum_client/features/saldo/saldo_pendiente.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Responde siempre lo mismo y guarda lo que se le pidió.
class _Servidor implements HttpClientAdapter {
  _Servidor(this.status, this.cuerpo);
  int status;
  String cuerpo;
  final peticiones = <RequestOptions>[];

  @override
  Future<ResponseBody> fetch(RequestOptions o, _, __) async {
    peticiones.add(o);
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

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => SharedPreferences.setMockInitialValues({}));

  (ProviderContainer, _Servidor) montar(int status, String cuerpo) {
    final c = ProviderContainer();
    addTearDown(c.dispose);
    final s = _Servidor(status, cuerpo);
    c.read(apiClientProvider).httpClientAdapter = s;
    return (c, s);
  }

  test('si el servidor no cancela, se devuelve su motivo', () async {
    final (c, s) = montar(400, '{"success":false,"error":"Ya pasó el minuto"}');
    final motivo = await c.read(ordersProvider.notifier).cancelOrder('o1');
    expect(motivo, 'Ya pasó el minuto');
    final cancelar = s.peticiones.firstWhere((p) => p.path.endsWith('/cancel'));
    // Sin esto el servidor cree que es una app vieja y manda además un aviso.
    expect((cancelar.data as Map)['esperaRespuesta'], isTrue);
  });

  test('si cancela, no hay motivo', () async {
    final (c, _) = montar(200, '{"success":true}');
    expect(await c.read(ordersProvider.notifier).cancelOrder('o1'), isNull);
  });

  test('un rechazo por saldo abre la pantalla; otro 403 no', () async {
    final (c, s) = montar(403, '{"code":"saldo_pendiente","error":"Debes"}');
    final dio = c.read(apiClientProvider);
    await expectLater(dio.post<void>('/client/orders'), throwsA(anything));
    expect(c.read(saldoBloqueadoProvider), 1);
    s.cuerpo = '{"error":"otra cosa"}';
    await expectLater(dio.post<void>('/client/orders'), throwsA(anything));
    expect(c.read(saldoBloqueadoProvider), 1);
  });

  test('lee el saldo y aguanta un caso ilegible', () {
    final s = SaldoPendiente.fromJson({
      'total': 30000,
      'enRevision': false,
      'casos': [
        {'ref': 'NX-1', 'origen': 'BETO', 'total': 30000},
        {'ref': 'roto'},
      ],
      'pago': {'llaveBreb': '@Z', 'nequi': '300'},
    });
    expect(s.debe, isTrue);
    expect(s.casos.single.origen, 'BETO');
    expect(s.llaveBreb, '@Z');
  });

  test('las notificaciones llevan a su sitio', () {
    expect(
      rutaDeNotificacion({'type': 'saldo_pendiente'}),
      AppRoutes.saldoPendiente,
    );
    expect(
      rutaDeNotificacion({'type': 'order_no_cancelado', 'orderId': 'o1'}),
      AppRoutes.orderPath('o1'),
    );
  });

  test('el seguimiento espera la respuesta antes de irse al inicio', () {
    final f = File(
      'lib/features/orders/presentation/screens/order_tracking_screen.dart',
    ).readAsStringSync();
    expect(f, contains('await ref.read(ordersProvider.notifier).cancelOrder('));
    expect(f, contains('avisarQueNoSeCancelo('));
  });
}
