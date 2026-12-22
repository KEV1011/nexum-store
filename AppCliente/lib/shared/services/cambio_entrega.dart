import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:latlong2/latlong.dart';
import 'package:nexum_client/core/network/api_client.dart';
import 'package:nexum_client/core/utils/currency_formatter.dart';
import 'package:nexum_client/core/widgets/app_snackbar.dart';
import 'package:nexum_client/shared/widgets/map_location_picker.dart';

/// Lo que se está siguiendo: un pedido a un local o un envío/compra.
enum TipoEntrega { orders, errands }

/// La pregunta que se le hace al cliente antes de aplicar el cambio. Siempre
/// dice el valor: nadie paga un domicilio que no vio.
String preguntaDeCambio({required double actual, required double nuevo}) {
  final n = CurrencyFormatter.format(nuevo);
  return nuevo == actual
      ? 'El domicilio sigue en $n.'
      : 'El domicilio pasa de ${CurrencyFormatter.format(actual)} a $n.';
}

/// Corrige a dónde se lleva un pedido que ya se hizo: marcar el punto, ver lo
/// que cuesta y confirmar. Devuelve la entrega nueva, o null si no cambió.
Future<PickedPlace?> cambiarEntrega(
  BuildContext context,
  WidgetRef ref, {
  required TipoEntrega tipo,
  required String id,
  required String direccion,
  double? lat,
  double? lng,
}) async {
  final nuevo = await MapLocationPicker.show(
    context,
    title: 'Dirección de entrega',
    initial: lat != null && lng != null ? LatLng(lat, lng) : null,
    texto: direccion,
  );
  if (nuevo == null || !context.mounted) return null;

  final dio = ref.read(apiClientProvider);
  final ruta = '/client/${tipo.name}/$id/entrega';
  final punto = {'address': nuevo.address, 'lat': nuevo.lat, 'lng': nuevo.lng};
  try {
    final q = await dio.post<Map<String, dynamic>>(
      '$ruta/cotizar',
      data: punto,
    );
    final data = q.data!['data'] as Map<String, dynamic>;
    final actual = (data['actual'] as num).toDouble();
    final valor = (data['nuevo'] as num).toDouble();
    if (!context.mounted) return null;
    final si = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('¿Cambiar la entrega?'),
        content: Text(
          '${nuevo.address}\n\n'
          '${preguntaDeCambio(actual: actual, nuevo: valor)}',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('No, dejarla'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Sí, cambiar'),
          ),
        ],
      ),
    );
    if (si != true) return null;
    await dio.post<Map<String, dynamic>>(
      ruta,
      data: {...punto, 'aceptado': data['nuevo']},
    );
    if (context.mounted) {
      AppSnackbar.showSuccess(context, 'Listo, lo llevamos a la dirección nueva.');
    }
    return nuevo;
  } on DioException catch (e) {
    final cuerpo = e.response?.data;
    final motivo = cuerpo is Map ? cuerpo['error'] : null;
    if (context.mounted) {
      AppSnackbar.showError(
        context,
        motivo is String
            ? motivo
            : 'No pudimos cambiar la dirección. Revisa tu conexión.',
      );
    }
    return null;
  }
}
