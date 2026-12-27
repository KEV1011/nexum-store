/// A quién llamar durante un servicio en curso.
library;

import 'package:dio/dio.dart';

class ContactoServicio {
  const ContactoServicio({
    required this.rotulo,
    required this.telefono,
    this.nombre,
  });

  /// «Cliente», «Quien recibe», «El local»… Lo pone el servidor.
  final String rotulo;
  final String? nombre;
  final String telefono;

  static ContactoServicio? fromJson(Object? j) {
    if (j is! Map) return null;
    final tel = j['telefono'];
    if (tel is! String || tel.replaceAll(RegExp(r'\D'), '').length < 7) {
      return null;
    }
    final nombre = j['nombre'];
    return ContactoServicio(
      rotulo: j['rotulo'] is String ? j['rotulo'] as String : 'Contacto',
      nombre: nombre is String && nombre.trim().isNotEmpty ? nombre.trim() : null,
      telefono: tel,
    );
  }

  Uri get uriLlamada => Uri(scheme: 'tel', path: telefono);

  bool get _esCelular => RegExp(r'^\+573\d{9}$').hasMatch(telefono);

  /// Null si no es un celular: un fijo no tiene WhatsApp.
  Uri? get uriWhatsapp =>
      _esCelular ? Uri.parse('https://wa.me/${telefono.substring(1)}') : null;

  /// «300 111 2233», como se dicta aquí.
  String get telefonoLegible {
    if (!_esCelular) return telefono;
    final n = telefono.substring(3);
    return '${n.substring(0, 3)} ${n.substring(3, 6)} ${n.substring(6)}';
  }
}

class ResultadoContacto {
  const ResultadoContacto(
    this.contactos, {
    this.error,
    this.reintentable = false,
  });

  final List<ContactoServicio> contactos;
  final String? error;

  /// Fue la red: insistir puede servir. Un «ya terminó» no cambia insistiendo.
  final bool reintentable;
}

/// [ruta] es `/client` o `/driver`; [tipo], `trip` | `order` | `errand`.
Future<ResultadoContacto> pedirContacto(
  Dio dio, {
  required String ruta,
  required String tipo,
  required String id,
}) async {
  try {
    final res = await dio.get<Map<String, dynamic>>(
      '$ruta/servicios/$tipo/$id/contacto',
    );
    final lista = res.data?['data'];
    return ResultadoContacto([
      if (lista is List)
        for (final j in lista)
          if (ContactoServicio.fromJson(j) case final c?) c,
    ]);
  } on DioException catch (e) {
    final cuerpo = e.response?.data;
    final motivo = cuerpo is Map ? cuerpo['error'] : null;
    // Un servidor sin la ruta responde en inglés: eso no se le enseña a nadie.
    if (motivo == 'Route not found') {
      return const ResultadoContacto(
        [],
        error: 'Las llamadas todavía no están disponibles. Escríbele por el chat.',
      );
    }
    final deRed = e.response == null || (e.response!.statusCode ?? 500) >= 500;
    return ResultadoContacto(
      const [],
      error: motivo is String && !deRed
          ? motivo
          : 'No pudimos buscar el teléfono. Revisa tu conexión.',
      reintentable: deRed,
    );
  }
}
