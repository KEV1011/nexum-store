import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_client/core/network/api_client.dart';
import 'package:nexum_client/core/utils/lista_json.dart';
import 'package:nexum_client/features/errands/domain/entities/errand_entity.dart';

/// Los mandados del cliente, para «Mis pedidos».
///
/// La compra a un local que no atiende directo (sin portal o sin pago) se hace
/// como MANDADO, y «Mis pedidos» solo leía la tabla de pedidos: el cliente
/// compraba, recibía y no lo encontraba en ningún historial. Aquí entran todos
/// sus mandados, del más nuevo al más viejo (`GET /client/errands`).
///
/// Un mandado que no se pueda leer se cae él solo (`listaDeJson`) en vez de
/// llevarse la lista entera. Si la petición falla, se devuelve vacío: los
/// pedidos de siempre se siguen viendo, que es lo que había antes.
final comprasPorMandadoProvider =
    FutureProvider.autoDispose<List<ErrandEntity>>((ref) async {
  final dio = ref.watch(apiClientProvider);
  try {
    final res = await dio.get<Map<String, dynamic>>('/client/errands');
    return listaDeJson(res.data?['data'], ErrandEntity.fromServer);
  } catch (_) {
    return const [];
  }
});
