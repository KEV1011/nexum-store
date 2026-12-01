import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_client/app/router/app_router.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/core/constants/app_constants.dart';
import 'package:nexum_client/core/utils/currency_formatter.dart';
import 'package:nexum_client/core/utils/date_formatter.dart';
import 'package:nexum_client/core/widgets/empty_state.dart';
import 'package:nexum_client/features/errands/domain/entities/errand_entity.dart';
import 'package:nexum_client/features/orders/domain/entities/'
    'customer_order_entity.dart';
import 'package:nexum_client/features/orders/presentation/providers/'
    'compras_por_mandado_provider.dart';
import 'package:nexum_client/features/orders/presentation/providers/'
    'orders_provider.dart';
import 'package:nexum_client/features/orders/presentation/widgets/'
    'compra_por_mandado_card.dart';
import 'package:nexum_client/features/orders/presentation/widgets/'
    'rating_bottom_sheet.dart';
import 'package:nexum_client/shared/widgets/skeleton_loader.dart';

/// Pestaña "Pedidos": activos arriba, historial debajo.
///
/// Junta dos cosas: los pedidos a locales que atienden por la app y los
/// MANDADOS, que es como se hace la compra a un local sin portal o sin pago.
/// Antes solo salían los primeros y esas compras no aparecían en ningún lado.
class OrdersScreen extends ConsumerWidget {
  const OrdersScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(ordersProvider);
    final mandados =
        ref.watch(comprasPorMandadoProvider).valueOrNull ?? const [];

    return Scaffold(
      appBar: AppBar(title: const Text('Mis pedidos')),
      body: state.isLoading
          ? _buildLoading()
          : RefreshIndicator(
              onRefresh: () => ref.refresh(comprasPorMandadoProvider.future),
              child: state.orders.isEmpty && mandados.isEmpty
                  ? LayoutBuilder(
                      builder: (context, c) => SingleChildScrollView(
                        physics: const AlwaysScrollableScrollPhysics(),
                        child: SizedBox(
                          height: c.maxHeight,
                          child: const _EmptyOrders(),
                        ),
                      ),
                    )
                  : _buildList(context, state, mandados),
            ),
    );
  }

  Widget _buildLoading() {
    return ListView.separated(
      padding: const EdgeInsets.all(AppConstants.spacingM),
      itemCount: 4,
      separatorBuilder: (_, __) =>
          const SizedBox(height: AppConstants.spacingM),
      itemBuilder: (_, __) => const SkeletonLoader(child: SkeletonTripTile()),
    );
  }

  Widget _buildList(
    BuildContext context,
    OrdersState state,
    List<ErrandEntity> mandados,
  ) {
    // Pedidos y mandados en una sola lista, ordenada por fecha: para quien
    // pidió, los dos son «un pedido», y no tiene por qué saber cuál es cuál.
    List<Widget> juntar(
      List<CustomerOrderEntity> pedidos,
      List<ErrandEntity> compras,
    ) {
      final filas = <(DateTime, Widget)>[
        for (final o in pedidos) (o.createdAt, _OrderCard(order: o)),
        for (final e in compras)
          (e.createdAt, CompraPorMandadoCard(mandado: e)),
      ]..sort((a, b) => b.$1.compareTo(a.$1));
      return [
        for (final f in filas)
          Padding(
            padding: const EdgeInsets.only(bottom: AppConstants.spacingM),
            child: f.$2,
          ),
      ];
    }

    final enCurso = juntar(
      state.active,
      mandados.where((e) => e.isActive).toList(),
    );
    final historial = juntar(
      state.past,
      mandados.where((e) => !e.isActive).toList(),
    );

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(AppConstants.spacingM),
      children: [
        if (enCurso.isNotEmpty) ...[
          const _SectionLabel(label: 'En curso'),
          ...enCurso,
        ],
        if (historial.isNotEmpty) ...[
          const _SectionLabel(label: 'Historial'),
          ...historial,
        ],
      ],
    );
  }
}

class _SectionLabel extends StatelessWidget {
  const _SectionLabel({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: AppConstants.spacingS),
      child: Text(
        label,
        style: const TextStyle(
          fontFamily: 'Inter',
          fontSize: 16,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
  }
}

class _OrderCard extends StatelessWidget {
  const _OrderCard({required this.order});

  final CustomerOrderEntity order;

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;

    return Material(
      color: isDark ? AppColors.cardDark : context.cardColor2,
      borderRadius: BorderRadius.circular(AppConstants.radiusMedium),
      child: InkWell(
        onTap: () => context.push(AppRoutes.orderPath(order.id)),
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
                      order.businessName,
                      style: const TextStyle(
                        fontFamily: 'Inter',
                        fontSize: 15,
                        fontWeight: FontWeight.w700,
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  _StatusBadge(order: order),
                ],
              ),
              const SizedBox(height: 4),
              Text(
                '${order.orderRef}  •  '
                '${DateFormatter.formatRelativeDate(order.createdAt)}',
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
                  Text(
                    '${order.lines.length} producto(s)',
                    style: TextStyle(
                      fontFamily: 'Inter',
                      fontSize: 13,
                      color: context.textSecondaryColor,
                    ),
                  ),
                  const Spacer(),
                  Text(
                    CurrencyFormatter.format(order.total),
                    style: const TextStyle(
                      fontFamily: 'Inter',
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
              if (order.hasFullCustody || order.isRated) ...[
                const SizedBox(height: AppConstants.spacingS),
                Row(
                  children: [
                    if (order.hasFullCustody) ...[
                      const Icon(
                        Icons.verified_user_rounded,
                        size: 14,
                        color: AppColors.primary,
                      ),
                      const SizedBox(width: 4),
                      const Text(
                        'Custodia verificada',
                        style: TextStyle(
                          fontFamily: 'Inter',
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          color: AppColors.primary,
                        ),
                      ),
                      if (order.isRated)
                        const SizedBox(width: AppConstants.spacingM),
                    ],
                    if (order.isRated)
                      RatingDisplay(rating: order.rating!, small: true),
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _StatusBadge extends StatelessWidget {
  const _StatusBadge({required this.order});

  final CustomerOrderEntity order;

  @override
  Widget build(BuildContext context) {
    final (label, bg, fg) = switch (true) {
      _ when order.isCancelled => (
          'Cancelado',
          AppColors.errorContainer,
          AppColors.error,
        ),
      _ when order.isDelivered => (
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

class _EmptyOrders extends StatelessWidget {
  const _EmptyOrders();

  @override
  Widget build(BuildContext context) {
    return EmptyState(
      icon: Icons.receipt_long_outlined,
      title: 'Aún no tienes pedidos',
      message: 'Haz tu primer pedido y aparecerá aquí.',
      actionLabel: 'Explorar negocios',
      onAction: () => context.go(AppRoutes.home),
    );
  }
}
