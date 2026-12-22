import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_client/app/router/app_router.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/core/constants/app_constants.dart';
import 'package:nexum_client/core/utils/currency_formatter.dart';
import 'package:nexum_client/features/addresses/presentation/providers/'
    'addresses_provider.dart';
import 'package:nexum_client/features/cart/data/envio_api.dart';
import 'package:nexum_client/features/cart/presentation/providers/'
    'cart_provider.dart';
import 'package:nexum_client/features/cart/presentation/providers/'
    'domicilio_cotizado_provider.dart';
import 'package:nexum_client/features/cart/presentation/widgets/'
    'acompana_tu_pedido.dart';
import 'package:nexum_client/features/cart/presentation/widgets/'
    'cart_summary.dart';

/// Pantalla del carrito: revisión de ítems antes del checkout.
class CartScreen extends ConsumerWidget {
  const CartScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final cart = ref.watch(cartProvider);
    final notifier = ref.read(cartProvider.notifier);
    final locales = cart.locales;
    final total = _total(ref, locales);

    return Scaffold(
      appBar: AppBar(
        title: const Text('Tu carrito'),
        actions: [
          if (!cart.isEmpty)
            TextButton(
              onPressed: notifier.vaciarTodo,
              child: const Text('Vaciar'),
            ),
        ],
      ),
      body: cart.isEmpty ? const _EmptyCart() : _CartContent(locales: locales),
      bottomNavigationBar: cart.isEmpty
          ? null
          : _CheckoutBar(
              total: total,
              locales: locales.length,
              // Un comercio que todavía no es cliente nuestro no tiene a
              // nadie al otro lado para aceptar el pedido: su camino es la
              // compra por mandado, que NO es un checkout (no hay promoción
              // que aplicar, ni envío a otra ciudad, ni precio firme). Con
              // varios locales, una sola pantalla los pide todos.
              onCheckout: () => context.push(
                locales.length > 1
                    ? AppRoutes.pedidoVarios
                    : cart.business?.claimed == false
                        ? AppRoutes.compraComercio
                        : AppRoutes.checkout,
              ),
            ),
    );
  }
}

/// Todo lo que se va a pagar, o null si el domicilio de algún local todavía no
/// se sabe: no se enseña un total que cambie.
double? _total(WidgetRef ref, List<CartState> locales) {
  double total = 0;
  for (final c in locales) {
    final d = _domicilio(ref, c).valor;
    if (d == null) return null;
    total += c.subtotal + d;
  }
  return total;
}

/// El domicilio real con la dirección guardada, o por qué todavía no hay.
DomicilioAMostrar _domicilio(WidgetRef ref, CartState cart) {
  final negocio = cart.business;
  final direccion = ref.watch(defaultAddressProvider);
  final cotizacion = negocio == null
      ? const AsyncValue<CotizacionEnvio?>.data(null)
      : ref.watch(
          domicilioCotizadoProvider((
            businessId: negocio.id,
            lat: direccion?.lat,
            lng: direccion?.lng,
          )),
        );
  return domicilioAMostrar(negocio, cotizacion);
}

class _CartContent extends StatelessWidget {
  const _CartContent({required this.locales});

  final List<CartState> locales;

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.all(AppConstants.spacingM),
      children: [
        for (final c in locales) ...[
          _LocalDelCarrito(cart: c, variosLocales: locales.length > 1),
          const SizedBox(height: AppConstants.spacingL),
        ],
        OutlinedButton.icon(
          onPressed: () => context.go(AppRoutes.home),
          icon: const Icon(Icons.add_business_rounded, size: 20),
          label: const Text('Agregar de otro local'),
        ),
        const SizedBox(height: 6),
        Text(
          'Cada local es un pedido aparte y paga su propio domicilio.',
          textAlign: TextAlign.center,
          style: TextStyle(
            fontFamily: 'Inter',
            fontSize: 12.5,
            color: context.textSecondaryColor,
          ),
        ),
      ],
    );
  }
}

/// Lo pedido en un local: sus líneas y lo que cuesta con su domicilio.
class _LocalDelCarrito extends ConsumerWidget {
  const _LocalDelCarrito({required this.cart, required this.variosLocales});

  final CartState cart;
  final bool variosLocales;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final notifier = ref.read(cartProvider.notifier);
    final domicilio = _domicilio(ref, cart);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _BusinessBanner(name: cart.business?.name ?? ''),
        const SizedBox(height: AppConstants.spacingM),
        ...cart.items.map(
          (item) => Padding(
            padding: const EdgeInsets.only(bottom: AppConstants.spacingS),
            child: _CartLine(
              item: item,
              onAdd: () => notifier.addProduct(
                item.product,
                cart.business!,
                selectedOptions: item.selectedOptions,
                notes: item.notes,
              ),
              onRemove: () => notifier.removeOne(
                item.lineId,
                businessId: cart.business?.id,
              ),
            ),
          ),
        ),
        // Lo que el local ofrece antes de cerrar. Va DESPUÉS de las líneas y
        // ANTES del resumen: después del total se lee como un error de orden
        // —«¿esto ya está sumado?»— y arriba estorba a quien solo revisa. Con
        // varios locales no se ofrece: alargaría cada sección.
        if (cart.business != null && !variosLocales)
          AcompanaTuPedido(business: cart.business!),
        const SizedBox(height: AppConstants.spacingM),
        CartSummary(
          subtotal: cart.subtotal,
          deliveryFee: domicilio.valor,
          deliveryNota: domicilio.nota,
          total: domicilio.valor == null
              ? null
              : cart.subtotal + domicilio.valor!,
        ),
      ],
    );
  }
}

class _BusinessBanner extends StatelessWidget {
  const _BusinessBanner({required this.name});

  final String name;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(AppConstants.spacingM),
      decoration: BoxDecoration(
        color: AppColors.primaryContainer,
        borderRadius: BorderRadius.circular(AppConstants.radiusMedium),
      ),
      child: Row(
        children: [
          const Icon(
            Icons.storefront_rounded,
            color: AppColors.primaryDim,
            size: 20,
          ),
          const SizedBox(width: AppConstants.spacingS),
          Expanded(
            child: Text(
              name,
              style: const TextStyle(
                fontFamily: 'Inter',
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: AppColors.primaryDim,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _CartLine extends StatelessWidget {
  const _CartLine({
    required this.item,
    required this.onAdd,
    required this.onRemove,
  });

  final CartItem item;
  final VoidCallback onAdd;
  final VoidCallback onRemove;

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
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  item.product.name,
                  style: const TextStyle(
                    fontFamily: 'Inter',
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                if (item.optionsSummary != null) ...[
                  const SizedBox(height: 2),
                  Text(
                    item.optionsSummary!,
                    style: TextStyle(
                      fontFamily: 'Inter',
                      fontSize: 12,
                      color: context.textSecondaryColor,
                    ),
                  ),
                ],
                const SizedBox(height: 2),
                Text(
                  CurrencyFormatter.format(item.unitPrice),
                  style: TextStyle(
                    fontFamily: 'Inter',
                    fontSize: 13,
                    color: context.textSecondaryColor,
                  ),
                ),
              ],
            ),
          ),
          Row(
            children: [
              IconButton(
                // La etiqueta SIGUE al icono: con una unidad el botón vacía
                // la línea, con varias quita una sola. Una etiqueta fija
                // mentiría en uno de los dos casos, y TalkBack solo lee la
                // etiqueta, no el icono.
                tooltip: item.quantity == 1 ? 'Quitar del carrito' : 'Quitar uno',
                onPressed: onRemove,
                icon: Icon(
                  item.quantity == 1
                      ? Icons.delete_outline_rounded
                      : Icons.remove_circle_outline_rounded,
                  color: context.textSecondaryColor,
                ),
              ),
              Text(
                '${item.quantity}',
                style: const TextStyle(
                  fontFamily: 'Inter',
                  fontSize: 15,
                  fontWeight: FontWeight.w700,
                ),
              ),
              IconButton(
                tooltip: 'Agregar uno',
                onPressed: onAdd,
                icon: const Icon(
                  Icons.add_circle_rounded,
                  color: AppColors.primary,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _CheckoutBar extends StatelessWidget {
  const _CheckoutBar({
    required this.total,
    required this.onCheckout,
    this.locales = 1,
  });

  final int locales;

  /// Null mientras el domicilio se calcula: no se enseña un total que cambie.
  final double? total;
  final VoidCallback onCheckout;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.all(AppConstants.spacingM),
        child: SizedBox(
          height: 54,
          child: ElevatedButton(
            onPressed: onCheckout,
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(
                  '${locales > 1 ? 'Pedir en $locales locales' : 'Continuar'}'
                  '${total == null ? '' : '  •  '}',
                ),
                if (total != null) Text(CurrencyFormatter.format(total!)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _EmptyCart extends StatelessWidget {
  const _EmptyCart();

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(
            Icons.shopping_cart_outlined,
            size: 64,
            color: context.textTertiaryColor,
          ),
          const SizedBox(height: AppConstants.spacingM),
          const Text(
            'Tu carrito está vacío',
            style: TextStyle(
              fontFamily: 'Inter',
              fontSize: 16,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: AppConstants.spacingXS),
          Text(
            'Agrega productos desde un negocio',
            style: TextStyle(color: context.textSecondaryColor),
          ),
          const SizedBox(height: AppConstants.spacingL),
          OutlinedButton(
            onPressed: () => context.go(AppRoutes.home),
            child: const Text('Explorar negocios'),
          ),
        ],
      ),
    );
  }
}
