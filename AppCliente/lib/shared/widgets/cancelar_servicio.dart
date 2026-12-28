import 'dart:async';

import 'package:flutter/material.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/app/theme/contraste.dart';
import 'package:nexum_client/core/utils/currency_formatter.dart';
import 'package:nexum_client/features/orders/presentation/widgets/no_se_cancelo.dart';
import 'package:nexum_client/shared/models/cancelacion_info.dart';

/// Se lee ANTES de pedir: que se entere al querer cancelar ya es tarde.
class AvisoCancelarAntes extends StatelessWidget {
  const AvisoCancelarAntes({this.viaje = false, super.key});

  /// Taxi, particular, moto o envío: menos tiempo y se paga la mínima.
  final bool viaje;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(Icons.timer_outlined, size: 18, color: context.textSecondaryColor),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            viaje
                ? 'Cancela gratis hasta $kMinutosGratisViaje minutos después '
                    'de que te lo acepten. Luego pagas la carrera mínima.'
                : 'Cancela gratis hasta $kMinutosGratisParaCancelar minutos '
                    'después de que lo acepten. Luego pagas lo que ya se '
                    'compró más el domicilio.',
            style: TextStyle(
              fontSize: 13,
              height: 1.35,
              color: context.textSecondaryColor,
            ),
          ),
        ),
      ],
    );
  }
}

/// El renglón de cancelar en el seguimiento: el reloj corre a la vista y,
/// cuando se acaba, dice cuánto cuesta antes de tocarlo.
class CancelarServicio extends StatefulWidget {
  const CancelarServicio({
    required this.info,
    required this.cosa,
    required this.onCancelar,
    super.key,
  });

  final CancelacionInfo info;

  /// «pedido», «mandado» o «viaje».
  final String cosa;
  final VoidCallback onCancelar;

  @override
  State<CancelarServicio> createState() => _CancelarServicioState();
}

class _CancelarServicioState extends State<CancelarServicio> {
  Timer? _reloj;

  @override
  void initState() {
    super.initState();
    _arrancar();
  }

  @override
  void didUpdateWidget(CancelarServicio old) {
    super.didUpdateWidget(old);
    _arrancar();
  }

  void _arrancar() {
    _reloj?.cancel();
    final r = widget.info.restante(DateTime.now());
    if (r == null || r == Duration.zero) return;
    _reloj = Timer.periodic(const Duration(seconds: 1), (t) {
      if (!mounted) return;
      if (widget.info.restante(DateTime.now()) == Duration.zero) t.cancel();
      setState(() {});
    });
  }

  @override
  void dispose() {
    _reloj?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final info = widget.info;
    if (info.modo == ModoCancelacion.no) return const SizedBox.shrink();
    final ahora = DateTime.now();
    final queda = info.restante(ahora);
    final gratis = info.esGratis(ahora);
    final texto = !gratis
        ? widget.cosa == 'viaje'
            ? 'Tu conductor ya salió por ti. Si cancelas, pagas '
                '${CurrencyFormatter.format(info.cobro)}.'
            : 'Ya se está haciendo tu ${widget.cosa}. Si cancelas, pagas lo '
                'que ya se compró más el domicilio: hasta '
                '${CurrencyFormatter.format(info.cobro)}.'
        : queda == null
            ? 'Puedes cancelar gratis mientras nadie lo haya aceptado.'
            : 'Te quedan ${relojCorto(queda)} para cancelar gratis.';
    // Un renglón y no un botón grande: que se sepa cuánto tiempo queda, sin
    // invitar a cancelar.
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 4, 4, 4),
      decoration: BoxDecoration(
        color: context.surfaceColor,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: context.outlineColor),
      ),
      child: Row(
        children: [
          Icon(
            gratis ? Icons.timer_outlined : Icons.info_outline_rounded,
            size: 20,
            color: context.textSecondaryColor,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Text(
                texto,
                style: TextStyle(
                  fontSize: 13.5,
                  height: 1.35,
                  color: context.textPrimaryColor,
                ),
              ),
            ),
          ),
          TextButton(
            onPressed: widget.onCancelar,
            style: TextButton.styleFrom(
              foregroundColor: AppColors.error,
              minimumSize: const Size(48, 48),
            ),
            child: const Text('Cancelar'),
          ),
        ],
      ),
    );
  }
}

/// Pregunta, cancela y, si el servidor dice que ahora cuesta, vuelve a
/// preguntar con ese valor: nadie queda debiendo algo que no vio.
///
/// [cancelar] recibe lo que la persona aceptó pagar, o null si es gratis.
/// Devuelve true solo si quedó cancelado.
Future<bool> confirmarCancelacion(
  BuildContext context, {
  required CancelacionInfo? info,
  required String cosa,
  required Future<ResultadoCancelar> Function(double? aceptaCobro) cancelar,
}) async {
  double? cobro = info != null &&
          info.modo != ModoCancelacion.no &&
          !info.esGratis(DateTime.now())
      ? info.cobro
      : null;
  while (true) {
    final si = await showDialog<bool>(
      context: context,
      builder: (ctx) => _DialogoCancelar(cosa: cosa, cobro: cobro),
    );
    if (si != true || !context.mounted) return false;
    final r = await cancelar(cobro);
    if (!context.mounted) return r.cancelado;
    if (r.cancelado) return true;
    final nuevo = r.cobro;
    if (nuevo != null && nuevo != cobro) {
      cobro = nuevo;
      continue;
    }
    await avisarQueNoSeCancelo(context, r.motivo!);
    return false;
  }
}

class _DialogoCancelar extends StatelessWidget {
  const _DialogoCancelar({required this.cosa, required this.cobro});

  final String cosa;
  final double? cobro;

  @override
  Widget build(BuildContext context) {
    final valor = cobro;
    return AlertDialog(
      title: Text('¿Cancelar tu $cosa?'),
      content: Text(
        valor == null
            ? 'No te cuesta nada.'
            : cosa == 'viaje'
                ? 'Tu conductor ya gastó tiempo y gasolina en ir por ti. Si '
                    'cancelas, quedas debiendo '
                    '${CurrencyFormatter.format(valor)} y no podrás pedir hasta '
                    'pagarlos. ZIPA lo revisa antes de cobrarte.'
                : 'Ya pasó el tiempo gratis y tu $cosa ya se está haciendo. Si '
                    'cancelas, quedas debiendo lo que ya se compró más el '
                    'domicilio, hasta '
                    '${CurrencyFormatter.format(valor)}, y no podrás pedir '
                    'hasta pagarlos. ZIPA lo revisa antes de cobrarte.',
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(false),
          style: TextButton.styleFrom(foregroundColor: context.primaryTextColor),
          child: const Text('No, lo quiero'),
        ),
        if (valor == null)
          TextButton(
            onPressed: () => Navigator.of(context).pop(true),
            style: TextButton.styleFrom(foregroundColor: AppColors.error),
            child: const Text('Sí, cancelar'),
          )
        else
          TextButton(
            onPressed: () => Navigator.of(context).pop(true),
            style: TextButton.styleFrom(
              backgroundColor: AppColors.error,
              foregroundColor: colorDeTextoSobre(AppColors.error),
            ),
            child: const Text('Cancelar y pagar'),
          ),
      ],
    );
  }
}
