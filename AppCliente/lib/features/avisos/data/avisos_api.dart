/// Los avisos y promociones que ZIPA manda desde el panel.
///
/// El servidor los guarda y solo entrega los vigentes, así que una promoción
/// que ya terminó desaparece sola de la lista.
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_client/core/network/api_client.dart';
import 'package:nexum_client/core/utils/lista_json.dart';
import 'package:nexum_client/shared/widgets/aviso_general.dart';
import 'package:shared_preferences/shared_preferences.dart';

class AvisoZipa {
  const AvisoZipa({required this.id, required this.aviso, required this.fecha});

  factory AvisoZipa.fromJson(Map<String, dynamic> j) => AvisoZipa(
        id: j['id'] as String,
        aviso: AvisoGeneral(
          titulo: j['titulo'] as String? ?? '',
          cuerpo: j['cuerpo'] as String? ?? '',
        ),
        // En hora del teléfono: en UTC un aviso de las 8 p. m. diría «mañana».
        fecha: DateTime.tryParse(j['fecha'] as String? ?? '')?.toLocal(),
      );

  final String id;
  final AvisoGeneral aviso;
  final DateTime? fecha;
}

final avisosProvider = FutureProvider<List<AvisoZipa>>((ref) async {
  final res = await ref
      .watch(apiClientProvider)
      .get<Map<String, dynamic>>('/client/avisos');
  return listaDeJson(res.data?['data'], AvisoZipa.fromJson);
});

const claveAvisosVistos = 'zipa_avisos_vistos';

/// Los avisos que ya se vieron en este teléfono (son los mismos para todos:
/// no dicen nada de la persona).
class AvisosVistos extends StateNotifier<Set<String>?> {
  AvisosVistos() : super(null) {
    _cargar();
  }

  Future<void> _cargar() async {
    try {
      final p = await SharedPreferences.getInstance();
      if (mounted) {
        state = {...?state, ...?p.getStringList(claveAvisosVistos)};
      }
    } catch (_) {
      if (mounted) state ??= const {};
    }
  }

  /// Marca como vistos los que están en pantalla. Solo se guardan esos: los
  /// que ya vencieron no hace falta recordarlos.
  Future<void> marcar(Iterable<String> ids) async {
    state = {...?state, ...ids};
    try {
      final p = await SharedPreferences.getInstance();
      await p.setStringList(claveAvisosVistos, ids.toList());
    } catch (_) {
      // Sin guardar, el punto rojo vuelve la próxima vez: no pasa nada.
    }
  }
}

final avisosVistosProvider =
    StateNotifierProvider<AvisosVistos, Set<String>?>((_) => AvisosVistos());

/// ¿Hay algo sin leer? Mientras no se sepa (sin red, o leyendo el teléfono) no
/// se enciende el punto: uno que no lleva a nada nuevo enseña a ignorarlo.
final hayAvisosNuevosProvider = Provider<bool>((ref) {
  final vistos = ref.watch(avisosVistosProvider);
  final avisos = ref.watch(avisosProvider).valueOrNull;
  if (vistos == null || avisos == null) return false;
  return avisos.any((a) => !vistos.contains(a.id));
});
