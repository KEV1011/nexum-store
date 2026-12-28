import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_client/core/network/api_client.dart';
import 'package:nexum_client/features/payments/presentation/widgets/fila_cupon.dart';

/// Un cupón ya validado: el código y lo que baja el domicilio.
typedef CuponAplicado = ({String codigo, double descuento});

/// La fila del cupón en un domicilio, una compra o un mandado.
///
/// El cupón baja SOLO el domicilio (`lib/cupon-domicilio.ts` en el servidor),
/// así que se vuelve a preguntar cuando el domicilio cambia: con otra dirección
/// el descuento puede ser otro, y enseñar el viejo prometería un total que no
/// es. Se canjea al crear el pedido, no aquí.
class CuponDeDomicilio extends ConsumerStatefulWidget {
  const CuponDeDomicilio({
    required this.domicilio,
    required this.total,
    required this.onCambio,
    super.key,
  });

  /// Null mientras no se sabe cuánto vale.
  final double? domicilio;

  /// Lo que se pagaría sin cupón (para los que piden un mínimo).
  final double total;
  final ValueChanged<CuponAplicado?> onCambio;

  @override
  ConsumerState<CuponDeDomicilio> createState() => _CuponDeDomicilioState();
}

class _CuponDeDomicilioState extends ConsumerState<CuponDeDomicilio> {
  CuponAplicado? _aplicado;
  String? _error;
  bool _cargando = false;
  int _n = 0;

  @override
  void didUpdateWidget(CuponDeDomicilio old) {
    super.didUpdateWidget(old);
    final a = _aplicado;
    if (a != null &&
        (old.domicilio != widget.domicilio || old.total != widget.total)) {
      // Después de pintar: avisa al padre, que se repinta.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        // ignore: discarded_futures — se resuelve en segundo plano.
        if (mounted) _aplicar(a.codigo);
      });
    }
  }

  Future<void> _aplicar(String codigo) async {
    final domicilio = widget.domicilio;
    if (domicilio == null) {
      setState(() => _error = 'Primero pon tu dirección.');
      return;
    }
    final n = ++_n;
    setState(() {
      _cargando = true;
      _error = null;
    });
    CuponAplicado? nuevo;
    String? error;
    try {
      final r = await ref.read(apiClientProvider).post<Map<String, dynamic>>(
        '/client/promos/validate',
        data: {
          'code': codigo,
          'amount': widget.total,
          'domicilio': domicilio,
          'context': 'order',
        },
      );
      final d = r.data?['data'];
      final desc = d is Map ? d['discount'] : null;
      if (d is Map && desc is num && desc > 0) {
        nuevo = (
          codigo: d['code'] as String? ?? codigo.toUpperCase(),
          descuento: desc.toDouble(),
        );
      } else {
        error = 'Ese código no descuenta nada aquí.';
      }
    } on DioException catch (e) {
      final d = e.response?.data;
      final m = d is Map ? d['error'] : null;
      error = m is String && m.isNotEmpty
          ? m
          : 'No se pudo validar el código. Revisa tu conexión.';
    }
    if (!mounted || n != _n) return;
    setState(() {
      _cargando = false;
      _aplicado = nuevo;
      _error = error;
    });
    widget.onCambio(nuevo);
  }

  @override
  Widget build(BuildContext context) => FilaCupon(
        codigo: _aplicado?.codigo,
        descuento: _aplicado?.descuento.round() ?? 0,
        error: _error,
        cargando: _cargando,
        onAplicar: _aplicar,
        onQuitar: () {
          _n++;
          setState(() {
            _aplicado = null;
            _error = null;
          });
          widget.onCambio(null);
        },
      );
}
