import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator_platform_interface/geolocator_platform_interface.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_driver/app/theme/app_theme.dart';
import 'package:nexum_driver/features/active_trip/presentation/providers/active_trip_provider.dart';
import 'package:nexum_driver/features/active_trip/presentation/screens/active_trip_screen.dart';
import 'package:nexum_driver/shared/models/oferta_mapper.dart';
import 'package:nexum_driver/shared/services/location_service.dart';
import 'package:nexum_driver/shared/widgets/vehicle_glyph.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// El vehículo tiene que VERSE en el mapa del servicio en curso.
///
/// Al crecer el panel de abajo (chat, llamar, navegar), la cámara siguió
/// centrando en la pantalla entera y el carro quedó debajo del panel; y
/// «Ubicar» lo dejaba en una esquina. No falla nada ni avisa nadie: hay que
/// medir dónde queda dibujado.
Position _pos(double la, double ln) => Position(
      latitude: la,
      longitude: ln,
      timestamp: DateTime.now(),
      accuracy: 5,
      altitude: 0,
      altitudeAccuracy: 0,
      heading: 0,
      headingAccuracy: 0,
      speed: 0,
      speedAccuracy: 0,
    );

class _Gps extends GeolocatorPlatform {
  final fixes = StreamController<Position>.broadcast();
  final aqui = _pos(7.3790, -72.6440);

  @override
  Future<LocationPermission> checkPermission() async =>
      LocationPermission.always;
  @override
  Future<bool> isLocationServiceEnabled() async => true;
  @override
  Future<Position?> getLastKnownPosition({
    bool forceLocationManager = false,
  }) async =>
      aqui;
  @override
  Future<Position> getCurrentPosition({
    LocationSettings? locationSettings,
  }) async =>
      aqui;
  @override
  Stream<Position> getPositionStream({LocationSettings? locationSettings}) =>
      fixes.stream;
}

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
  final gps = _Gps();
  setUpAll(() async {
    GeolocatorPlatform.instance = gps;
    await _prepararPantalla();
  });

  final mandado = ofertaDeMandado({
    'id': 'e1',
    'category': 'food',
    'description': 'Compra en BETO:\n• 1x Hamburguesa',
    'pickupAddress': 'Parque principal',
    'dropoffAddress': 'Cra. 3 # 2-124, Pamplona',
    'pickupLat': 7.3757,
    'pickupLng': -72.6480,
    'dropoffLat': 7.3720,
    'dropoffLng': -72.6510,
    'serviceFee': 5000,
    'purchaseBudget': 40000,
    'distanceKm': 1.2,
    'etaMinutes': 8,
  })!;

  for (final pantalla in const [Size(390, 844), Size(360, 640)]) {
    for (final fase in ['recogida', 'en_espera', 'en_curso']) {
      testWidgets('$fase en ${pantalla.width.toInt()}×'
          '${pantalla.height.toInt()}', (t) async {
        t.view.physicalSize = pantalla * 2;
        t.view.devicePixelRatio = 2;
        t.view.padding = const FakeViewPadding(top: 94, bottom: 68);
        t.view.viewPadding = const FakeViewPadding(top: 94, bottom: 68);
        addTearDown(t.view.reset);
        SharedPreferences.setMockInitialValues({});
        final c = ProviderContainer();

        await t.runAsync(() async {
          await LocationService().getCurrentLocation();
          LocationService().startTracking();
          await c.read(activeTripProvider.notifier).retomar(mandado, fase);
          await t.pumpWidget(
            UncontrolledProviderScope(
              container: c,
              child: MaterialApp.router(
                theme: AppTheme.darkTheme(),
                routerConfig: GoRouter(
                  routes: [
                    GoRoute(
                      path: '/',
                      builder: (_, __) => const ActiveTripScreen(),
                    ),
                  ],
                ),
              ),
            ),
          );
          Future<void> asentar() async {
            for (var i = 0; i < 4; i++) {
              await t.pump(const Duration(milliseconds: 200));
              await Future<void>.delayed(const Duration(milliseconds: 20));
            }
          }

          final panel = find.byType(BottomSheet);
          final carro = find.byType(VehicleGlyph);
          void seVe(String cuando) {
            expect(carro, findsOneWidget, reason: '$cuando: no se dibuja');
            final p = t.getCenter(carro);
            expect(p.dy, lessThan(t.getRect(panel).top - 20),
                reason: '$cuando: debajo del panel');
            expect(p.dy, greaterThan(100), reason: '$cuando: bajo la barra');
          }

          await asentar();
          seVe('al abrir');

          // Lo pierde de vista con el dedo y toca «Ubicar».
          await t.dragFrom(
            Offset(pantalla.width / 2, 170),
            const Offset(120, 60),
          );
          await asentar();
          await t.tap(find.byIcon(Icons.my_location_rounded));
          await asentar();
          seVe('tras Ubicar');
          final medio = (47 + 56 + t.getRect(panel).top) / 2;
          expect(t.getCenter(carro).dx, closeTo(pantalla.width / 2, 2));
          expect(t.getCenter(carro).dy, closeTo(medio, 3));

          // Y ahí se queda con la siguiente lectura.
          gps.fixes.add(_pos(7.3789, -72.6441));
          await asentar();
          seVe('con el siguiente GPS');
          expect(t.getCenter(carro).dx, closeTo(pantalla.width / 2, 2));
        });
        await t.pumpWidget(const SizedBox());
        c.dispose();
        await t.pump(const Duration(seconds: 20));
      });
    }
  }
}
