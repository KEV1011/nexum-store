import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:nexum_client/features/avisos/data/avisos_api.dart';
import 'package:nexum_client/features/avisos/presentation/avisos_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// La promoción solo existía en la notificación: al irse, no quedaba en
/// ninguna parte. Ahora se queda en «Avisos» y la campana lo dice.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(() => initializeDateFormatting('es_CO'));

  final aviso = AvisoZipa.fromJson(const {
    'id': 'a1',
    'titulo': 'Tu domicilio a 5.000',
    'cuerpo': 'Cerca o lejos, en toda Pamplona pagas lo mismo.',
    'fecha': '2026-12-30T01:00:00.000Z',
  });

  test('el punto se enciende con uno nuevo y se apaga al leerlo', () async {
    SharedPreferences.setMockInitialValues({});
    final c = ProviderContainer(
      overrides: [avisosProvider.overrideWith((_) async => [aviso])],
    );
    addTearDown(c.dispose);
    // Sin saber todavía qué se leyó, no se enciende.
    expect(c.read(hayAvisosNuevosProvider), isFalse);
    c.read(avisosVistosProvider);
    await c.read(avisosProvider.future);
    await Future<void>.delayed(Duration.zero);
    expect(c.read(hayAvisosNuevosProvider), isTrue);

    await c.read(avisosVistosProvider.notifier).marcar(['a1']);
    expect(c.read(hayAvisosNuevosProvider), isFalse);

    // Y sigue leído al volver a abrir la app.
    final otra = ProviderContainer(
      overrides: [avisosProvider.overrideWith((_) async => [aviso])],
    );
    addTearDown(otra.dispose);
    otra.read(avisosVistosProvider);
    await otra.read(avisosProvider.future);
    await Future<void>.delayed(Duration.zero);
    expect(otra.read(hayAvisosNuevosProvider), isFalse);
  });

  testWidgets('la pantalla lo enseña entero y lo deja leído', (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(
      ProviderScope(
        overrides: [avisosProvider.overrideWith((_) async => [aviso])],
        child: const MaterialApp(home: AvisosScreen()),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.text('Tu domicilio a 5.000'), findsOneWidget);
    final cuerpo = tester.widget<Text>(find.text(aviso.aviso.cuerpo));
    expect(cuerpo.maxLines, isNull);
    final p = await SharedPreferences.getInstance();
    expect(p.getStringList(claveAvisosVistos), ['a1']);
  });

  testWidgets('sin avisos lo dice; sin red también, y no es lo mismo',
      (tester) async {
    SharedPreferences.setMockInitialValues({});
    Future<void> montar(Future<List<AvisoZipa>> Function() f) async {
      await tester.pumpWidget(
        ProviderScope(
          key: UniqueKey(),
          overrides: [avisosProvider.overrideWith((_) => f())],
          child: const MaterialApp(home: AvisosScreen()),
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
    }

    await montar(() async => const []);
    expect(find.text('No hay avisos por ahora'), findsOneWidget);
    await montar(() async => throw Exception('sin red'));
    expect(find.text('No pudimos cargar los avisos'), findsOneWidget);
  });
}
