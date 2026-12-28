import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_client/features/errands/presentation/widgets/calificar_compra.dart';
import 'package:nexum_client/app/router/app_router.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/core/constants/app_constants.dart';
import 'package:nexum_client/core/utils/currency_formatter.dart';
import 'package:nexum_client/core/utils/date_formatter.dart';
import 'package:nexum_client/features/errands/domain/entities/errand_entity.dart';
import 'package:nexum_client/features/errands/presentation/providers/errand_provider.dart';
import 'package:nexum_client/features/orders/presentation/providers/compras_por_mandado_provider.dart';

/// Lo que «Mis pedidos» dice de un mandado, sacado de su descripción.
///
/// La compra a un local la arma el servidor como «Compra en BETO:» seguida de
/// una línea «• 2 × Hamburguesa …» por producto (`listaDeCompra`). De ahí sale
/// el nombre del local y cuántos productos lleva. Un mandado escrito a mano no
/// tiene esa forma y se nombra por su categoría.
class ResumenMandado {
  const ResumenMandado({required this.titulo, required this.productos});

  factory ResumenMandado.de(ErrandEntity e) {
    final lineas = e.description.split('\n');
    final m = _compra.firstMatch(lineas.first.trim());
    if (m == null) {
      return ResumenMandado(
        titulo: 'Mandado · ${e.category.label}',
        productos: null,
      );
    }
    final productos =
        lineas.where((l) => l.trimLeft().startsWith('•')).length;
    return ResumenMandado(titulo: m.group(1)!.trim(), productos: productos);
  }

  /// El local donde se compró, o null si no salió de una carta.
  static String? local(ErrandEntity e) {
    final r = ResumenMandado.de(e);
    return r.productos == null ? null : r.titulo;
  }

  /// El nombre del local, o «Mandado · Mercado» si no es una compra a un local.
  final String titulo;

  /// Cuántas líneas de producto trae; null si no es una lista de compra.
  final int? productos;

  static final _compra = RegExp(r'^Compra en (.+?):\s*$');
}

/// Un mandado en «Mis pedidos», con la misma forma que la tarjeta de un pedido.
class CompraPorMandadoCard extends ConsumerWidget {
  const CompraPorMandadoCard({required this.mandado, super.key});

  final ErrandEntity mandado;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final resumen = ResumenMandado.de(mandado);
    // El total solo se dice cuando se conoce: mientras el repartidor no haya
    // registrado lo que pagó en la caja, cualquier cifra sería una invención.
    final total = mandado.actualPurchaseCost != null
        ? CurrencyFormatter.format(mandado.actualTotal)
        : null;

    return Material(
      color: isDark ? AppColors.cardDark : context.cardColor2,
      borderRadius: BorderRadius.circular(AppConstants.radiusMedium),
      child: InkWell(
        onTap: () => _abrir(context, ref),
        borderRadius: BorderRadius.circular(AppConstants.radiusMedium),
        child: Container(
          padding: const EdgeInsets.all(AppConstants.spacingM),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(AppConstants.radiusMedium),
            border: Border.all(
              color: isDark ? AppColors.outlineDark : context.outlineColor,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      resumen.titulo,
                      style: const TextStyle(
                        fontFamily: 'Inter',
                        fontSize: 15,
                        fontWeight: FontWeight.w700,
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  _Estado(status: mandado.status),
                ],
              ),
              const SizedBox(height: 4),
              Text(
                DateFormatter.formatRelativeDate(mandado.createdAt),
                style: TextStyle(
                  fontFamily: 'Inter',
                  fontSize: 13,
                  color: context.textSecondaryColor,
                ),
              ),
              const SizedBox(height: AppConstants.spacingS),
              Row(
                children: [
                  Icon(
                    Icons.shopping_bag_outlined,
                    size: 15,
                    color: context.textSecondaryColor,
                  ),
                  const SizedBox(width: 4),
                  Expanded(
                    child: Text(
                      resumen.productos != null
                          ? '${resumen.productos} producto(s)'
                          : mandado.category.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontFamily: 'Inter',
                        fontSize: 13,
                        color: context.textSecondaryColor,
                      ),
                    ),
                  ),
                  if (mandado.status == ErrandStatus.delivered &&
                      mandado.rating == null &&
                      resumen.productos != null)
                    Padding(
                      padding: const EdgeInsets.only(right: 10),
                      child: Text(
                        'Calificar',
                        style: TextStyle(
                          fontFamily: 'Inter',
                          fontSize: 13,
                          fontWeight: FontWeight.w700,
                          color: context.primaryTextColor,
                        ),
                      ),
                    ),
                  if (total != null)
                    Text(
                      total,
                      style: const TextStyle(
                        fontFamily: 'Inter',
                        fontSize: 15,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  /// Abierto: a su seguimiento, el mismo al que lleva el checkout. Terminado:
  /// el detalle en una hoja — el seguimiento es para algo que está pasando.
  Future<void> _abrir(BuildContext context, WidgetRef ref) async {
    if (mandado.isActive) {
      final ok =
          await ref.read(errandProvider.notifier).seguirMandado(mandado.id);
      if (!context.mounted) return;
      if (ok) {
        await context.push(AppRoutes.errandStatus);
      } else {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('No pudimos abrir el pedido. Revisa tu conexión.'),
          ),
        );
      }
      return;
    }
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => _DetalleMandado(
        mandado: mandado,
        alCalificar: () => ref.invalidate(comprasPorMandadoProvider),
      ),
    );
  }
}

class _Estado extends StatelessWidget {
  const _Estado({required this.status});

  final ErrandStatus status;

  @override
  Widget build(BuildContext context) {
    final (label, bg, fg) = switch (status) {
      ErrandStatus.cancelled => (
          'Cancelado',
          AppColors.errorContainer,
          AppColors.error,
        ),
      ErrandStatus.delivered => (
          'Entregado',
          context.surfaceVariantColor,
          context.textSecondaryColor,
        ),
      _ => ('En curso', AppColors.primaryContainer, AppColors.primaryDim),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontFamily: 'Inter',
          fontSize: 11,
          fontWeight: FontWeight.w700,
          color: fg,
        ),
      ),
    );
  }
}

/// El detalle de un mandado terminado: lo que se pidió, a dónde y cuánto.
class _DetalleMandado extends StatelessWidget {
  const _DetalleMandado({required this.mandado, this.alCalificar});

  final ErrandEntity mandado;
  final VoidCallback? alCalificar;

  @override
  Widget build(BuildContext context) {
    final resumen = ResumenMandado.de(mandado);
    // Las líneas de la lista, sin el título (va arriba) ni la nota final
    // dirigida al repartidor sobre cómo pagar en la caja.
    final lineas = mandado.description
        .split('\n')
        .skip(resumen.productos != null ? 1 : 0)
        .where((l) => l.trim().isNotEmpty)
        .where((l) => resumen.productos == null || l.trimLeft().startsWith('•'))
        .toList();
    final estilo2 = TextStyle(
      fontFamily: 'Inter',
      fontSize: 13,
      color: context.textSecondaryColor,
    );

    Widget fila(String etiqueta, String valor, {bool fuerte = false}) =>
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Row(
            children: [
              Expanded(child: Text(etiqueta, style: estilo2)),
              Text(
                valor,
                style: TextStyle(
                  fontFamily: 'Inter',
                  fontSize: fuerte ? 15 : 13,
                  fontWeight: fuerte ? FontWeight.w700 : FontWeight.w600,
                ),
              ),
            ],
          ),
        );

    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(
          AppConstants.spacingL,
          0,
          AppConstants.spacingL,
          AppConstants.spacingL,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    resumen.titulo,
                    style: const TextStyle(
                      fontFamily: 'Inter',
                      fontSize: 18,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                _Estado(status: mandado.status),
              ],
            ),
            const SizedBox(height: 4),
            Text(DateFormatter.formatRelativeDate(mandado.createdAt),
                style: estilo2),
            const SizedBox(height: AppConstants.spacingM),
            for (final l in lineas)
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Text(
                  l.trim(),
                  style: const TextStyle(fontFamily: 'Inter', fontSize: 14),
                ),
              ),
            const SizedBox(height: AppConstants.spacingS),
            Text('Entrega en ${mandado.dropoffAddress}', style: estilo2),
            const Divider(height: AppConstants.spacingL),
            if (mandado.actualPurchaseCost != null)
              fila(
                'Compra',
                CurrencyFormatter.format(mandado.actualPurchaseCost!),
              ),
            fila('Domicilio', CurrencyFormatter.format(mandado.serviceFee)),
            if (mandado.couponDiscount > 0)
              fila(
                'Cupón',
                '−${CurrencyFormatter.format(mandado.couponDiscount)}',
              ),
            if (mandado.actualPurchaseCost != null)
              fila('Total', CurrencyFormatter.format(mandado.actualTotal),
                  fuerte: true),
            if (mandado.messengerName != null) ...[
              const SizedBox(height: AppConstants.spacingS),
              Text('Lo llevó ${mandado.messengerName}', style: estilo2),
            ],
            // La nota de una compra le llega al local: es lo que le arma sus
            // estrellas, y la mayoría de los locales venden así.
            if (mandado.status == ErrandStatus.delivered &&
                ResumenMandado.local(mandado) != null) ...[
              const Divider(height: AppConstants.spacingL),
              CalificarCompra(
                id: mandado.id,
                deQuien: resumen.titulo,
                puesta: mandado.rating,
                alCalificar: alCalificar,
              ),
            ],
          ],
        ),
      ),
    );
  }
}
