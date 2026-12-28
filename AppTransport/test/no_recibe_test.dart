import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_driver/features/active_trip/presentation/widgets/no_recibe_sheet.dart';
import 'package:nexum_driver/shared/services/no_recibido.dart';

void main() {
  test('el punto separa miles; vacío no es cero', () {
    expect(pesosEscritos('25.000'), 25000);
    expect(pesosEscritos('0'), 0);
    expect(pesosEscritos(''), isNull);
  });

  testWidgets('no se envía sin motivo ni valor, y si el servidor dice que no '
      'la hoja sigue abierta con lo escrito', (t) async {
    t.view.physicalSize = const Size(800, 2000);
    t.view.devicePixelRatio = 2;
    addTearDown(t.view.reset);
    final enviados = <ReporteNoRecibe>[];
    var respuesta = 'Ese servicio no está asignado a ti.' as String?;
    bool? cierre;
    await t.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (c) => Scaffold(
            body: TextButton(
              onPressed: () async => cierre = await NoRecibeSheet.show(
                c,
                enviar: (r) async {
                  enviados.add(r);
                  return respuesta;
                },
              ),
              child: const Text('abrir'),
            ),
          ),
        ),
      ),
    );
    await t.tap(find.text('abrir'));
    await t.pumpAndSettle();
    ElevatedButton boton() => t.widget(find.byType(ElevatedButton));
    expect(boton().onPressed, isNull);
    await t.tap(find.text('No contesta'));
    await t.pump();
    expect(boton().onPressed, isNull, reason: 'falta cuánto puso');
    await t.enterText(find.byType(TextField).first, '25.000');
    await t.pump();
    await t.tap(find.text('Reportar y cerrar'));
    await t.pump();
    await t.pump(const Duration(seconds: 1));
    expect(cierre, isNull);
    expect(find.text('25.000'), findsOneWidget);
    respuesta = null;
    await t.tap(find.text('Reportar y cerrar'));
    await t.pumpAndSettle(const Duration(seconds: 6));
    expect(cierre, isTrue);
    expect(enviados.last.compra, 25000);
    expect(enviados.last.motivo?.clave, 'no_contesta');
  });

  testWidgets('si canceló el cliente, solo se pregunta cuánto puso', (t) async {
    t.view.physicalSize = const Size(800, 2000);
    t.view.devicePixelRatio = 2;
    addTearDown(t.view.reset);
    ReporteNoRecibe? enviado;
    await t.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NoRecibeSheet(
            canceloElCliente: true,
            enviar: (r) async {
              enviado = r;
              return 'sin red';
            },
          ),
        ),
      ),
    );
    expect(find.text('El cliente canceló'), findsOneWidget);
    expect(find.text('No contesta'), findsNothing);
    await t.enterText(find.byType(TextField).first, '0');
    await t.pump();
    await t.tap(find.text('Enviar'));
    await t.pump();
    expect(enviado?.compra, 0);
    expect(enviado?.motivo, isNull);
    await t.pump(const Duration(seconds: 6));
  });
}
