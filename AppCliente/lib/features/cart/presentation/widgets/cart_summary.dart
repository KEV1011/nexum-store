import 'package:flutter/material.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/core/constants/app_constants.dart';
import 'package:nexum_client/core/utils/currency_formatter.dart';

/// Resumen de costos (subtotal + domicilio + total) reutilizable.
class CartSummary extends StatelessWidget {
  const CartSummary({
    required this.subtotal,
    required this.deliveryFee,
    required this.total,
    this.intercityFee = 0,
    this.intercityLabel,
    this.deliveryNota,
    this.cupon = 0,
    super.key,
  });

  final double subtotal;

  /// Null mientras no se sabe (se calcula con la dirección): se enseña
  /// [deliveryNota] en vez de un número que luego cambie.
  final double? deliveryFee;

  /// Null cuando el domicilio todavía no se sabe.
  final double? total;

  /// «Calculando…», «Se calcula con tu dirección».
  final String? deliveryNota;

  /// Lo que baja el cupón de ZIPA. [total] ya viene con él restado.
  final double cupon;

  /// Flete a otra ciudad. Va en su PROPIA línea y no sumado al domicilio:
  /// son dos servicios distintos con dos destinatarios distintos —la
  /// transportadora y el repartidor—, y el cliente tiene derecho a ver por
  /// qué paga cada peso.
  final double intercityFee;

  /// «Envío a Bucaramanga». Null cuando no hay flete.
  final String? intercityLabel;

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;

    return Container(
      padding: const EdgeInsets.all(AppConstants.spacingM),
      decoration: BoxDecoration(
        color: isDark ? AppColors.cardDark : context.cardColor2,
        borderRadius: BorderRadius.circular(AppConstants.radiusMedium),
        border: Border.all(
          color: isDark ? AppColors.outlineDark : context.outlineColor,
        ),
      ),
      child: Column(
        children: [
          _Row(label: 'Subtotal', value: subtotal),
          const SizedBox(height: AppConstants.spacingS),
          if (intercityFee > 0) ...[
            _Row(label: intercityLabel ?? 'Envío', value: intercityFee),
            const SizedBox(height: AppConstants.spacingS),
          ],
          // Con flete y sin última milla el domicilio es CERO y aun así se
          // muestra: un renglón en cero dice «no te estamos cobrando esto»,
          // que es justo lo que la gente quiere comprobar.
          _Row(label: 'Domicilio', value: deliveryFee, nota: deliveryNota),
          if (cupon > 0) ...[
            const SizedBox(height: AppConstants.spacingS),
            _Row(label: 'Cupón', value: cupon, resta: true),
          ],
          const Padding(
            padding: EdgeInsets.symmetric(vertical: AppConstants.spacingS),
            child: Divider(height: 1),
          ),
          _Row(
            label: 'Total',
            value: deliveryFee == null ? null : total,
            nota: '—',
            emphasize: true,
          ),
        ],
      ),
    );
  }
}

class _Row extends StatelessWidget {
  const _Row({
    required this.label,
    required this.value,
    this.nota,
    this.emphasize = false,
    this.resta = false,
  });

  final String label;
  final double? value;
  final String? nota;
  final bool emphasize;

  /// El signo va delante del peso: «−$4.000».
  final bool resta;

  @override
  Widget build(BuildContext context) {
    final style = TextStyle(
      fontFamily: 'Inter',
      fontSize: emphasize ? 16 : 14,
      fontWeight: emphasize ? FontWeight.w700 : FontWeight.w500,
      color: emphasize ? null : context.textSecondaryColor,
    );

    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(label, style: style),
        Text(
          value == null
              ? (nota ?? '—')
              : '${resta ? '−' : ''}${CurrencyFormatter.format(value!)}',
          style: style,
        ),
      ],
    );
  }
}
