/// «El cliente no recibe»: el repartidor llegó con la compra ya pagada y nadie
/// contesta, o no la quieren. Se lo dice a ZIPA y el servicio se cierra.
///
/// Los motivos y los valores los valida el servidor (`lib/no-recibido.ts`).
/// Repetir el envío no crea dos casos, así que ante un corte se reintenta.
library;

import 'dart:async';

import 'package:dio/dio.dart';
import 'package:image_picker/image_picker.dart';

import 'package:nexum_driver/core/network/dio_client.dart';

enum MotivoNoRecibe {
  noContesta('no_contesta', 'No contesta'),
  noLoQuiso('no_lo_quiso', 'No lo quiso recibir'),
  direccion('direccion', 'La dirección está mal y no aparece');

  const MotivoNoRecibe(this.clave, this.texto);
  final String clave;
  final String texto;
}

class ReporteNoRecibe {
  const ReporteNoRecibe({
    required this.motivo,
    required this.compra,
    this.nota = '',
    this.reciboPath,
  });

  /// Null cuando fue el cliente quien canceló: el servidor ya sabe por qué.
  final MotivoNoRecibe? motivo;

  /// Lo que puso en el local, en pesos.
  final int compra;
  final String nota;
  final String? reciboPath;
}

/// Lo que escribió la persona, en pesos. El punto separa miles; null si no
/// hay un número (vacío no es lo mismo que cero).
int? pesosEscritos(String texto) {
  final solo = texto.replaceAll(RegExp('[^0-9]'), '');
  return solo.isEmpty ? null : int.tryParse(solo);
}

/// Devuelve el motivo si no se pudo, o null si quedó reportado.
Future<String?> reportarNoRecibe({
  required String servicioId,
  required bool esPedido,
  required ReporteNoRecibe reporte,
}) async {
  const sinRed = 'No pudimos enviarlo. Revisa tu conexión e inténtalo otra vez.';
  for (var intento = 1; intento <= 3; intento++) {
    try {
      final path = reporte.reciboPath;
      // El FormData se consume al enviarse: se arma en cada intento.
      final form = FormData.fromMap({
        if (reporte.motivo != null) 'motivo': reporte.motivo!.clave,
        'compra': '${reporte.compra}',
        if (reporte.nota.trim().isNotEmpty) 'nota': reporte.nota.trim(),
        if (path != null)
          'file': MultipartFile.fromBytes(
            await XFile(path).readAsBytes(),
            filename: 'recibo.jpg',
            contentType: DioMediaType('image', 'jpeg'),
          ),
      });
      await DioClient().dio.post<Map<String, dynamic>>(
            '/driver/servicios/${esPedido ? 'order' : 'errand'}/$servicioId/no-recibido',
            data: form,
          );
      return null;
    } on DioException catch (e) {
      final res = e.response;
      if (res != null && (res.statusCode ?? 500) < 500) {
        final d = res.data;
        final motivo = d is Map ? d['error'] : null;
        return motivo is String && motivo.isNotEmpty ? motivo : sinRed;
      }
    } catch (_) {
      return 'No pudimos leer la foto. Tómala otra vez.';
    }
    if (intento < 3) {
      await Future<void>.delayed(Duration(milliseconds: 500 * intento));
    }
  }
  return sinRed;
}
