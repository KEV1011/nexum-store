import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_driver/app/router/app_router.dart';
import 'package:nexum_driver/shared/widgets/aviso_general.dart';

/// Tocar «Tu domicilio a $5.000» abría la app y el mensaje desaparecía: el
/// texto solo vivía en la notificación, que el teléfono borra al tocarla.
void main() {
  test('solo el aviso general trae texto que enseñar', () {
    final a = AvisoGeneral.desde(
      const {'type': 'aviso_general'},
      titulo: ' Promo ',
      cuerpo: 'Domicilio a 5.000',
    );
    expect(a?.titulo, 'Promo');
    expect(a?.cuerpo, 'Domicilio a 5.000');
    expect(
      AvisoGeneral.desde(const {'type': 'trip_accepted'}, titulo: 'x'),
      isNull,
    );
    expect(AvisoGeneral.desde(const {'type': 'aviso_general'}), isNull);
  });

  testWidgets('espera a salir del arranque y enseña el texto ENTERO',
      (tester) async {
    final router = GoRouter(
      navigatorKey: rootNavigatorKey,
      routes: [
        GoRoute(path: AppRoutes.splash, builder: (_, __) => const Text('arranque')),
        GoRoute(path: '/home', builder: (_, __) => const Text('inicio')),
      ],
    );
    addTearDown(router.dispose);
    await tester.pumpWidget(MaterialApp.router(routerConfig: router));

    final cuerpo = 'Cerca o lejos, en toda Pamplona pagas lo mismo. ' * 3;
    final abierto = mostrarAvisoGeneral(
      AvisoGeneral(titulo: 'Tu domicilio a 5.000', cuerpo: cuerpo),
    );
    await tester.pump(const Duration(seconds: 1));
    expect(find.text(cuerpo), findsNothing);

    router.go('/home');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pumpAndSettle();
    expect(find.text('Tu domicilio a 5.000'), findsOneWidget);
    final texto = tester.widget<Text>(find.text(cuerpo));
    expect(texto.maxLines, isNull);

    await tester.tap(find.text('Entendido'));
    await tester.pumpAndSettle();
    expect(find.text(cuerpo), findsNothing);
    await abierto;
  });

  test('el aviso con la app abierta se puede tocar y no se corta', () {
    final s = File('lib/shared/services/push_notification_service.dart').readAsStringSync();
    expect(s, contains('onDidReceiveNotificationResponse:'));
    expect('payload: payload'.allMatches(s).length, 2);
    expect('styleInformation: entero'.allMatches(s).length, 2);
  });

  test('las dos apps enseñan el aviso igual', () {
    String leer(String app) {
      final f = File('../$app/lib/shared/widgets/aviso_general.dart');
      return f
          .readAsStringSync()
          .replaceAll('nexum_client', 'P')
          .replaceAll('nexum_driver', 'P');
    }

    expect(leer('AppCliente'), leer('AppTransport'));
  });
}
