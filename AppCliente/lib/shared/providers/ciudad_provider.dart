import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_client/core/network/api_client.dart';
import 'package:nexum_client/core/utils/lista_json.dart';
import 'package:nexum_client/shared/services/ubicacion_conocida.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Una ciudad donde ZIPA opera.
class CiudadZipa {
  const CiudadZipa({required this.slug, required this.nombre, this.departamento});

  factory CiudadZipa.fromJson(Map<String, dynamic> j) => CiudadZipa(
        slug: j['slug'] as String,
        nombre: j['name'] as String,
        departamento: j['department'] as String?,
      );

  final String slug;
  final String nombre;
  final String? departamento;
}

class CiudadesZipa {
  const CiudadesZipa({this.ciudades = const [], this.aqui, this.elegida});

  final List<CiudadZipa> ciudades;

  /// La que opera donde está el teléfono, según el servidor.
  final String? aqui;

  /// La que la persona eligió a mano. Manda sobre [aqui].
  final String? elegida;

  /// Con una sola ciudad no hay nada que elegir ni que filtrar: la app se
  /// comporta exactamente como antes de que existieran varias.
  bool get hayVarias => ciudades.length > 1;

  CiudadZipa? get actual {
    if (ciudades.isEmpty) return null;
    for (final slug in [elegida, aqui]) {
      for (final c in ciudades) {
        if (c.slug == slug) return c;
      }
    }
    return ciudades.first;
  }
}

/// Es del TELÉFONO, no de la cuenta: dice dónde se está mirando, no de quién es.
const claveCiudad = 'zipa_ciudad_elegida';

class CiudadesNotifier extends AsyncNotifier<CiudadesZipa> {
  @override
  Future<CiudadesZipa> build() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final punto = await ubicacionConocida();
      final res = await ref.read(apiClientProvider).get<Map<String, dynamic>>(
        '/client/ciudades',
        queryParameters: {
          if (punto != null) 'lat': punto.$1,
          if (punto != null) 'lng': punto.$2,
        },
      );
      final d = res.data?['data'];
      if (d is! Map) return const CiudadesZipa();
      return CiudadesZipa(
        ciudades: listaDeJson(d['ciudades'], CiudadZipa.fromJson),
        aqui: d['aqui'] is String ? d['aqui'] as String : null,
        elegida: prefs.getString(claveCiudad),
      );
    } catch (_) {
      // Sin red, o un servidor de antes: como si hubiera una sola ciudad.
      return const CiudadesZipa();
    }
  }

  Future<void> elegir(CiudadZipa c) async {
    final s = state.valueOrNull;
    if (s == null) return;
    state = AsyncData(
      CiudadesZipa(ciudades: s.ciudades, aqui: s.aqui, elegida: c.slug),
    );
    final prefs = await SharedPreferences.getInstance();
    // Volver a «donde estoy» es no tener ninguna elegida: así, al viajar, la
    // app cambia de ciudad sola.
    if (c.slug == s.aqui) {
      await prefs.remove(claveCiudad);
    } else {
      await prefs.setString(claveCiudad, c.slug);
    }
  }
}

final ciudadesProvider =
    AsyncNotifierProvider<CiudadesNotifier, CiudadesZipa>(CiudadesNotifier.new);

/// El filtro para pedir los locales, o null si solo hay una ciudad.
final ciudadParaFiltrarProvider = FutureProvider<String?>((ref) async {
  final c = await ref.watch(ciudadesProvider.future);
  return c.hayVarias ? c.actual?.slug : null;
});
