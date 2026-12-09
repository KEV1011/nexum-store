import 'package:flutter/material.dart';

import 'package:nexum_driver/app/theme/adaptive_colors.dart';
import 'package:nexum_driver/app/theme/app_colors.dart';
import 'package:nexum_driver/core/constants/app_constants.dart';
import 'package:nexum_driver/core/utils/currency_formatter.dart';
import 'package:nexum_driver/features/trip_requests/domain/entities/errand_details.dart';

/// Abre el detalle del encargo (lista de la compra o productos del pedido) en
/// una hoja. Se usa en el viaje activo: la oferta lo enseña antes de aceptar,
/// pero en el local es cuando más falta hace saber qué pedir.
Future<void> mostrarDetalleEncargo(BuildContext context, ErrandDetails errand) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (ctx) => SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.of(ctx).size.height * 0.8,
        ),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(
            AppConstants.spacingM,
            0,
            AppConstants.spacingM,
            AppConstants.spacingL,
          ),
          child: DetalleEncargoCard(errand: errand),
        ),
      ),
    ),
  );
}

/// El detalle del encargo: qué comprar (mandado) o qué recoger (pedido a un
/// negocio, producto por producto), el presupuesto autorizado y las notas del
/// cliente. La misma tarjeta en la oferta y en el viaje activo: antes solo
/// existía en la oferta y, al aceptar, el repartidor ya no podía volver a ver
/// qué tenía que pedir en el mostrador.
class DetalleEncargoCard extends StatelessWidget {
  const DetalleEncargoCard({required this.errand, super.key});

  final ErrandDetails errand;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final accent = errand.category.color;

    return Container(
      padding: const EdgeInsets.all(AppConstants.spacingM),
      decoration: BoxDecoration(
        color: accent.withValues(alpha: 0.06),
        borderRadius: BorderRadius.circular(AppConstants.radiusMedium),
        border: Border.all(color: accent.withValues(alpha: 0.25)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                padding: const EdgeInsets.all(7),
                decoration: BoxDecoration(
                  color: accent.withValues(alpha: 0.14),
                  borderRadius: BorderRadius.circular(9),
                ),
                child: Icon(errand.category.icon, size: 17, color: accent),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  errand.titulo ?? errand.category.label,
                  style: TextStyle(
                    fontWeight: FontWeight.w700,
                    fontSize: 14,
                    color: accent,
                  ),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              const SizedBox(width: 8),
              if (errand.hasBudget)
                Container(
                  padding: const EdgeInsets.symmetric(
                      horizontal: 8, vertical: 4),
                  decoration: BoxDecoration(
                    color: accent,
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    'Hasta ${CurrencyFormatter.format(errand.purchaseBudget!)}',
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 10),
          Text(
            errand.description,
            style: theme.textTheme.bodyMedium?.copyWith(
              height: 1.35,
              // Del TEMA y no fijo: la oferta va sobre una tarjeta oscura en
              // modo oscuro, y con el oscuro fijo la lista de la compra era
              // texto negro sobre fondo negro.
              color: context.textPrimaryColor,
            ),
          ),
          if (errand.notes != null) ...[
            const SizedBox(height: 8),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(Icons.sticky_note_2_rounded,
                    size: 14, color: context.textSecondaryColor),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    errand.notes!,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: context.textSecondaryColor,
                      fontStyle: FontStyle.italic,
                    ),
                  ),
                ),
              ],
            ),
          ],
          if (errand.hasBudget) ...[
            const SizedBox(height: 10),
            Row(
              children: [
                Icon(Icons.account_balance_wallet_rounded,
                    size: 13, color: accent),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    'El cliente paga las compras aparte. '
                    'Guarda el comprobante.',
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: AppColors.textSecondary,
                      fontSize: 11,
                    ),
                  ),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}
