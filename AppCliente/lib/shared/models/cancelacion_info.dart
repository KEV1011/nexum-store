/// Hasta cuándo se puede cancelar gratis un pedido, un mandado o un viaje, y cuánto
/// costaría después. Lo calcula el servidor (`lib/cancelacion-cliente.ts`) con
/// la misma regla con la que cobra: aquí solo corre el reloj.
library;

enum ModoCancelacion { gratis, conCobro, no }

/// Lo que se le dice antes de pedir, cuando todavía no hay un servicio del que
/// leerlo. Una prueba lo compara con el del servidor.
const int kMinutosGratisParaCancelar = 5;
const int kMinutosGratisViaje = 2;

class CancelacionInfo {
  const CancelacionInfo({
    required this.modo,
    this.gratisHasta,
    this.cobro = 0,
    this.minutosGratis = kMinutosGratisParaCancelar,
  });

  /// Null si el servidor no lo manda (uno anterior a esta regla).
  static CancelacionInfo? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final modo = switch (raw['modo']) {
      'gratis' => ModoCancelacion.gratis,
      'con_cobro' => ModoCancelacion.conCobro,
      'no' => ModoCancelacion.no,
      _ => null,
    };
    if (modo == null) return null;
    final hasta = raw['gratisHasta'];
    final cobro = raw['cobro'];
    final min = raw['minutosGratis'];
    return CancelacionInfo(
      modo: modo,
      gratisHasta: hasta is String ? DateTime.tryParse(hasta) : null,
      cobro: cobro is num ? cobro.toDouble() : 0,
      minutosGratis: min is num ? min.toInt() : kMinutosGratisParaCancelar,
    );
  }

  final ModoCancelacion modo;

  /// Null en modo gratis = nadie lo ha aceptado: no corre ningún reloj.
  final DateTime? gratisHasta;

  /// Lo que tendría que pagar si cancela fuera de tiempo.
  final double cobro;
  final int minutosGratis;

  /// Cuánto queda gratis. Null si no hay reloj; cero si ya se acabó.
  Duration? restante(DateTime ahora) {
    final h = gratisHasta;
    if (modo != ModoCancelacion.gratis || h == null) return null;
    final d = h.difference(ahora);
    return d.isNegative ? Duration.zero : d;
  }

  bool esGratis(DateTime ahora) =>
      modo == ModoCancelacion.gratis && restante(ahora) != Duration.zero;
}

/// Lo que respondió el servidor al intentar cancelar.
class ResultadoCancelar {
  const ResultadoCancelar.ok()
      : motivo = null,
        cobro = null;
  const ResultadoCancelar.no(String this.motivo, {this.cobro});

  /// Null = quedó cancelado.
  final String? motivo;

  /// Con valor, se puede cancelar pagando esto (cambió mientras decidía).
  final double? cobro;

  bool get cancelado => motivo == null;
}

/// «4:07». Los segundos se ven porque es una cuenta atrás.
String relojCorto(Duration d) =>
    '${d.inMinutes}:${(d.inSeconds % 60).toString().padLeft(2, '0')}';
