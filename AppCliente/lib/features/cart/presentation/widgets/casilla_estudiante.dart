// «Soy estudiante UP»: domicilio con tarifa de estudiante en el centro.
//
// Corta a propósito: una línea dice qué gana y otra qué tiene que hacer. Más
// texto aburre y se presta a malentendidos. El descuento lo decide el
// servidor (solo cerca del centro) y el repartidor pide el carnet al entregar.

import 'package:flutter/material.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/core/utils/currency_formatter.dart';

class CasillaEstudiante extends StatelessWidget {
  const CasillaEstudiante({
    required this.marcada,
    required this.onCambio,
    super.key,
    this.precio,
  });

  final bool marcada;
  final ValueChanged<bool> onCambio;

  /// El domicilio con tarifa de estudiante. Null cuando aún no se cotizó: se
  /// dice la regla en vez de un precio inventado.
  final double? precio;

  @override
  Widget build(BuildContext context) {
    // Sin cotización (la compra a un local sin portal) se dice la regla:
    // el precio vale en el centro, y prometerlo a secas sería engañoso.
    final valor = precio != null
        ? CurrencyFormatter.format(precio!)
        : r'$4.000 en el centro';
    return Material(
      color: marcada
          ? AppColors.primary.withValues(alpha: 0.08)
          : context.surfaceColor,
      borderRadius: BorderRadius.circular(12),
      child: CheckboxListTile(
        value: marcada,
        onChanged: (v) => onCambio(v ?? false),
        controlAffinity: ListTileControlAffinity.leading,
        contentPadding: const EdgeInsets.symmetric(horizontal: 8),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(12),
          side: BorderSide(
            color: marcada ? AppColors.primary : context.outlineColor,
          ),
        ),
        title: Text(
          'Soy estudiante UP · domicilio a $valor',
          style: TextStyle(
            fontWeight: FontWeight.w700,
            color: context.textPrimaryColor,
          ),
        ),
        subtitle: Text(
          'Muestra tu carnet al recibir.',
          style: TextStyle(color: context.textSecondaryColor),
        ),
      ),
    );
  }
}
