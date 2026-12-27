import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_driver/features/active_trip/presentation/widgets/acciones_servicio.dart';
import 'package:nexum_driver/features/trip_requests/domain/entities/errand_details.dart';
import 'package:nexum_driver/shared/widgets/barra_contacto.dart';

/// El renglón de contacto y la fila de acciones del servicio en curso.
void main() {
  final toques = <String>[];

  // La letra de verdad: la de las pruebas mide el doble y nada cabría.
  setUpAll(() async {
    final inter = FontLoader('Inter')
      ..addFont(rootBundle.load('assets/fonts/Inter-Bold.ttf'));
    await inter.load();
  });

  Future<void> montar(
    WidgetTester t, {
    double ancho = 390,
    double letra = 1,
    int noLeidos = 0,
  }) async {
    toques.clear();
    await t.pumpWidget(
      MaterialApp(
        theme: ThemeData(fontFamily: 'Inter'),
        home: MediaQuery(
          data: MediaQueryData(textScaler: TextScaler.linear(letra)),
          child: Scaffold(
            body: Center(
              child: SizedBox(
                width: ancho - 32,
                child: AccionesServicio(
                  contacto: BarraContacto(
                    texto: 'Escríbele al cliente',
                    noLeidos: noLeidos,
                    onEscribir: () => toques.add('chat'),
                    onLlamar: () => toques.add('llamar'),
                  ),
                  acciones: [
                    for (final a in ['Navegar', 'Pedido', 'Tiempo'])
                      AccionServicio(
                        icono: Icons.schedule_rounded,
                        texto: a,
                        onTap: () => toques.add(a),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  testWidgets('cada botón hace lo suyo', (t) async {
    await montar(t);
    await t.tap(find.text('Escríbele al cliente'));
    await t.tap(find.byTooltip('Llamar'));
    for (final a in ['Navegar', 'Pedido', 'Tiempo']) {
      await t.tap(find.text(a));
    }
    expect(toques, ['chat', 'llamar', 'Navegar', 'Pedido', 'Tiempo']);
  });

  testWidgets('los mensajes sin leer se ven en el propio renglón', (t) async {
    await montar(t, noLeidos: 2);
    expect(find.text('Tienes 2 mensajes nuevos'), findsOneWidget);
    expect(find.text('2'), findsOneWidget);
  });

  // La queja fue que se veía desparejo: si uno se encoge y el vecino no, vuelve.
  for (final (ancho, letra) in [(390.0, 1.0), (320.0, 1.0), (320.0, 1.3)]) {
    testWidgets('caben parejos a $ancho px con letra ×$letra', (t) async {
      await montar(t, ancho: ancho, letra: letra);
      expect(t.takeException(), isNull);
      final altos = {
        for (final a in ['Navegar', 'Pedido', 'Tiempo'])
          t.getRect(find.text(a)).height.round(),
      };
      expect(altos.length, 1, reason: 'letras de distinto tamaño: $altos');
      expect(
        t.getSize(find.byTooltip('Llamar')).shortestSide,
        greaterThanOrEqualTo(BarraContacto.alto),
      );
    });
  }

  test('la tarjeta dice a dónde se va, no «Cliente»', () {
    String titulo(String d) => ErrandDetails(
          category: ErrandCategory.groceries,
          description: d,
        ).tituloDeRecogida;
    expect(titulo('Compra en BETO:\n• 1x Hamburguesa'), 'BETO');
    expect(titulo('• 2x Leche'), 'Mandado · Mercado');
  });

  test('las dos apps contactan con el mismo renglón', () {
    String leer(String app) => File(
          '../$app/lib/shared/widgets/barra_contacto.dart',
        ).readAsStringSync().replaceAll(RegExp('nexum_(driver|client)'), 'x');
    expect(leer('AppTransport'), leer('AppCliente'));
  });
}
