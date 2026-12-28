import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_client/app/theme/app_theme.dart';
import 'package:nexum_client/features/transport/domain/entities/transport_request_entity.dart';
import 'package:nexum_client/features/transport/presentation/providers/transport_provider.dart';
import 'package:nexum_client/features/transport/presentation/screens/transport_tracking_screen.dart';
import 'package:nexum_client/shared/widgets/vehicle_glyph.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// «Ubicar» en el viaje del pasajero: el botón se dibujaba DEBAJO de la ficha
/// (nadie podía tocarlo) y con el conductor lejos no movía nada.

/// Sin red ni disco: la carpeta de las teselas no contesta nunca. Con el
/// cliente de prueba cada tesela lanza un error, a veces ya terminada la
/// prueba, y la tumba por algo que no se está midiendo. Y con la letra de la
/// app: la de prueba es mucho más ancha y desborda botones que en el teléfono
/// caben.
Future<void> _prepararPantalla() async {
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      .setMockMethodCallHandler(
    const MethodChannel('plugins.flutter.io/path_provider'),
    (_) => Completer<String>().future,
  );
  final inter = FontLoader('Inter');
  for (final peso in ['Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold']) {
    inter.addFont(rootBundle.load('assets/fonts/Inter-$peso.ttf'));
  }
  await inter.load();
}

void main() {
  setUpAll(_prepararPantalla);

  TransportRequestEntity viaje(double lat, double lng) =>
      TransportRequestEntity.fromJson({
        'id': 't1',
        'requestRef': 'ZP-1',
        'serviceType': 'particular',
        'originAddress': 'Calle 5 # 3-40',
        'destinationAddress': 'Terminal de Transportes',
        'originLat': 7.3757,
        'originLng': -72.6480,
        'destLat': 7.3720,
        'destLng': -72.6510,
        'estimatedFare': 6500,
        'distanceKm': 2.1,
        'etaMinutes': 9,
        'status': 'accepted',
        'createdAt': '2026-12-28T15:00:00Z',
        'driverName': 'Raúl Pérez',
        'driverVehicle': 'Kia Picanto',
        'driverVehicleType': 'TAXI',
      }).copyWith(driverLat: lat, driverLng: lng);

  final casos = {
    'cerca': viaje(7.3790, -72.6440),
    'lejos': viaje(7.4060, -72.6300),
  };
  for (final caso in casos.entries) {
    for (final pantalla in const [Size(390, 844), Size(360, 640)]) {
      testWidgets('${caso.key} en ${pantalla.width.toInt()}×'
          '${pantalla.height.toInt()}', (t) async {
        SharedPreferences.setMockInitialValues({});
        t.view.physicalSize = pantalla * 2;
        t.view.devicePixelRatio = 2;
        t.view.padding = const FakeViewPadding(top: 94, bottom: 68);
        addTearDown(t.view.reset);
        await t.runAsync(() async {
          await t.pumpWidget(
            ProviderScope(
              overrides: [
                transportByIdProvider
                    .overrideWith((ref, id) => caso.value),
              ],
              child: MaterialApp(
                theme: AppTheme.lightTheme(),
                home: const TransportTrackingScreen(requestId: 't1'),
              ),
            ),
          );
          Future<void> asentar() async {
            for (var i = 0; i < 4; i++) {
              await t.pump(const Duration(milliseconds: 200));
              await Future<void>.delayed(const Duration(milliseconds: 20));
            }
          }

          await asentar();
          final hoja = pantalla.height * 0.48;
          final carro = find.byType(VehicleGlyph);
          expect(t.getCenter(carro).dy, lessThan(hoja),
              reason: 'al abrir, el conductor queda bajo la ficha');

          await t.dragFrom(
            Offset(pantalla.width / 2, 200),
            const Offset(100, 50),
          );
          await asentar();
          final boton = find.byTooltip('Ubicar a tu conductor').hitTestable();
          expect(boton, findsOneWidget, reason: 'tapado por la ficha');
          await t.tap(boton);
          await asentar();
          final p = t.getCenter(carro);
          expect(p.dx, closeTo(pantalla.width / 2, 2));
          expect(p.dy, greaterThan(140));
          expect(p.dy, lessThan(hoja - 20));
        });
        await t.pumpWidget(const SizedBox());
        await t.pump(const Duration(seconds: 20));
      });
    }
  }
}
