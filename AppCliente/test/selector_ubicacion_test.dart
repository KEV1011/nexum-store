import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:nexum_client/core/services/geo_service.dart';
import 'package:nexum_client/core/ubicacion/ubicacion_precisa.dart';
import 'package:nexum_client/shared/services/cambio_entrega.dart';
import 'package:nexum_client/shared/widgets/google_map_tiles.dart';
import 'package:nexum_client/shared/widgets/map_location_picker.dart';

class _Geo extends GeoService {
  _Geo() : super(Dio());

  @override
  Future<String?> reverseGeocode(double lat, double lng) async =>
      'Calle 7, Pamplona';

  @override
  Future<List<LugarCercano>> lugaresCercanos(double lat, double lng) async =>
      const [
        LugarCercano(
          nombre: 'Hospital San Juan de Dios',
          lat: 7.38,
          lng: -72.64,
          metros: 80,
        ),
      ];
}

void main() {
  Future<List<PickedPlace?>> montar(WidgetTester t, {LatLng? punto, String? texto}) async {
    final salida = <PickedPlace?>[];
    t.view.physicalSize = const Size(390, 844);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(
      ProviderScope(
        overrides: [
          geoServiceProvider.overrideWithValue(_Geo()),
          mapTileTicketProvider.overrideWith((ref) async => null),
        ],
        child: MaterialApp(
          home: Builder(
            builder: (c) => TextButton(
              onPressed: () async => salida.add(
                await MapLocationPicker.show(
                  c,
                  title: 'Origen',
                  initial: punto,
                  texto: texto,
                ),
              ),
              child: const Text('abrir'),
            ),
          ),
        ),
      ),
    );
    await t.tap(find.text('abrir'));
    for (var i = 0; i < 8; i++) {
      await t.pump(const Duration(milliseconds: 100));
    }
    return salida;
  }

  testWidgets('sin GPS no propone el centro de la ciudad ni deja confirmarlo',
      (t) async {
    await montar(t);
    final boton = t.widget<FilledButton>(find.byType(FilledButton));
    expect(boton.onPressed, isNull);
    expect(find.text('Calle 7, Pamplona'), findsNothing);
  });

  testWidgets('el botón de ubicarme no queda tapado por la hoja', (t) async {
    await montar(t, punto: const LatLng(7.37, -72.65), texto: 'Mi casa');
    final gps = t.getRect(find.byType(FloatingActionButton));
    final hoja = t.getRect(find.byType(TextField));
    expect(gps.bottom, lessThan(hoja.top));
    expect(t.takeException(), isNull);
  });

  testWidgets('se reabre en el punto que ya tenía, con su texto', (t) async {
    final salida =
        await montar(t, punto: const LatLng(7.37, -72.65), texto: 'Casa, apto 2');
    expect(find.text('Casa, apto 2'), findsWidgets);
    await t.tap(find.text('Confirmar esta dirección'));
    await t.pumpAndSettle();
    expect(salida.single!.address, 'Casa, apto 2');
    expect(salida.single!.lat, 7.37);
  });

  testWidgets('tocar un lugar conocido lleva el pin y la dirección ahí',
      (t) async {
    final salida =
        await montar(t, punto: const LatLng(7.37, -72.65), texto: 'Casa');
    await t.tap(find.textContaining('Hospital San Juan de Dios'));
    await t.pump(const Duration(milliseconds: 100));
    await t.tap(find.text('Confirmar esta dirección'));
    await t.pumpAndSettle();
    expect(salida.single!.address, 'Hospital San Juan de Dios');
    expect(salida.single!.lat, 7.38);
  });

  test('del GPS se queda la lectura más precisa', () {
    expect(mejoraLaLectura(actualM: null, nuevaM: 800), isTrue);
    expect(mejoraLaLectura(actualM: 800, nuevaM: 15), isTrue);
    expect(mejoraLaLectura(actualM: 15, nuevaM: 60), isFalse);
  });

  test('cambiar la entrega siempre dice cuánto cuesta', () {
    expect(preguntaDeCambio(actual: 5000, nuevo: 8000),
        r'El domicilio pasa de $5.000 a $8.000.');
    expect(preguntaDeCambio(actual: 5000, nuevo: 5000),
        r'El domicilio sigue en $5.000.');
  });
}
