import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_driver/shared/models/oferta_mapper.dart';
import 'package:nexum_driver/shared/widgets/aviso_cedula.dart';

void main() {
  test('la oferta dice si hay que pedir la cédula; sin el dato, no se afirma', () {
    Map<String, dynamic> pedido(Object? cedula) => {
          'id': 'o1', 'orderRef': 'NX-1', 'businessName': 'Licorera La 5ta',
          'businessAddress': 'Calle 6', 'deliveryAddress': 'Cra 9', 'deliveryFee': 5000,
          'itemsCount': 1, 'total': 60000, 'businessLat': 7.37, 'businessLng': -72.64,
          'deliveryLat': 7.38, 'deliveryLng': -72.65,
          if (cedula != null) 'pideCedula': cedula,
        };
    expect(ofertaDePedido(pedido(true))!.pideCedula, isTrue);
    expect(ofertaDePedido(pedido(null))!.pideCedula, isFalse);
    expect(ofertaDePedido(pedido('si'))!.pideCedula, isFalse);
    // Sobrevive a una copia: el viaje activo se copia muchas veces.
    expect(ofertaDePedido(pedido(true))!.copyWith(id: 'x').pideCedula, isTrue);
  });

  Future<bool?> preguntar(WidgetTester t, String boton) async {
    bool? r;
    await t.pumpWidget(MaterialApp(
      home: Builder(
        builder: (c) => TextButton(
          onPressed: () async => r = await confirmarCedula(c),
          child: const Text('entregar'),
        ),
      ),
    ),);
    await t.tap(find.text('entregar'));
    await t.pumpAndSettle();
    await t.tap(find.text(boton));
    await t.pumpAndSettle();
    return r;
  }

  testWidgets('con la cédula revisada se puede entregar', (t) async {
    expect(await preguntar(t, 'Ya la revisé'), isTrue);
  });

  testWidgets('si no es mayor NO se entrega y se dice qué hacer', (t) async {
    await preguntar(t, 'No es mayor');
    expect(find.text('No lo entregues'), findsOneWidget);
    await t.tap(find.text('Entendido'));
    await t.pumpAndSettle();
    expect(find.text('No lo entregues'), findsNothing);
  });
}
