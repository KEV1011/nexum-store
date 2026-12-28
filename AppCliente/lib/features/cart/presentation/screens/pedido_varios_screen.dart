import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_client/shared/widgets/cancelar_servicio.dart';
import 'package:nexum_client/shared/widgets/pedir_celular.dart';
import 'package:nexum_client/app/router/app_router.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/core/constants/app_constants.dart';
import 'package:nexum_client/core/utils/currency_formatter.dart';
import 'package:nexum_client/core/utils/safe_back.dart';
import 'package:nexum_client/core/widgets/app_snackbar.dart';
import 'package:nexum_client/features/addresses/presentation/providers/addresses_provider.dart';
import 'package:nexum_client/features/cart/presentation/providers/cart_provider.dart';
import 'package:nexum_client/features/cart/presentation/providers/domicilio_cotizado_provider.dart';
import 'package:nexum_client/features/cart/presentation/providers/enviar_pedido.dart';
import 'package:nexum_client/features/cart/presentation/widgets/casilla_estudiante.dart';
import 'package:nexum_client/features/cart/presentation/widgets/casilla_mayor_edad.dart';
import 'package:nexum_client/features/orders/presentation/providers/compras_por_mandado_provider.dart';
import 'package:nexum_client/features/payments/presentation/providers/payment_method_provider.dart';
import 'package:nexum_client/features/payments/presentation/widgets/opcion_metodo_pago.dart';
import 'package:nexum_client/features/shell/presentation/providers/shell_provider.dart';
import 'package:nexum_client/shared/widgets/address_autocomplete_field.dart';

/// Pedir en varios locales de una vez, a la misma dirección.
///
/// Son pedidos SEPARADOS: cada local cocina lo suyo, cada uno tiene su
/// repartidor y paga su propio domicilio. Lo único común es a dónde van y cómo
/// se pagan, y por eso eso se pregunta una sola vez.
class PedidoVariosScreen extends ConsumerStatefulWidget {
  const PedidoVariosScreen({super.key});

  @override
  ConsumerState<PedidoVariosScreen> createState() => _PedidoVariosScreenState();
}

class _PedidoVariosScreenState extends ConsumerState<PedidoVariosScreen> {
  final _direccion = TextEditingController();
  double? _lat;
  double? _lng;
  bool _mayorDeEdad = false;
  bool _estudiante = false;
  bool _enviando = false;

  @override
  void initState() {
    super.initState();
    final guardada = ref.read(defaultAddressProvider);
    if (guardada != null) {
      _direccion.text = guardada.fullAddress;
      _lat = guardada.lat;
      _lng = guardada.lng;
    }
  }

  @override
  void dispose() {
    _direccion.dispose();
    super.dispose();
  }

  DomicilioAMostrar _domicilio(CartState c) => domicilioAMostrar(
        c.business,
        ref.watch(
          domicilioCotizadoProvider(
            (businessId: c.business!.id, lat: _lat, lng: _lng),
          ),
        ),
        estudiante: _estudiante,
      );

  Future<void> _pedirTodo(List<CartState> locales) async {
    if (locales.any((c) => c.llevaLicor) && !_mayorDeEdad) {
      AppSnackbar.showError(context, kFaltaMayorDeEdad);
      return;
    }
    if (!await asegurarCelular(context, ref) || !mounted) return;
    setState(() => _enviando = true);
    final fallos = <String>[];
    var hechos = 0;
    // Uno tras otro. El que sale se quita del carrito EN EL ACTO: si el
    // siguiente falla y el cliente vuelve a tocar «Pedir», no se repite.
    for (final c in locales) {
      try {
        await ref.read(enviarPedidoProvider).enviar(
              c,
              entrega: (texto: _direccion.text.trim(), lat: _lat, lng: _lng),
              metodo: metodoAlRecibir(ref.read(metodoPagoEfectivoProvider)),
              estudiante: _estudiante,
              mayorDeEdad: _mayorDeEdad,
            );
        hechos++;
        ref.read(cartProvider.notifier).quitarLocal(c.business!.id);
      } catch (e) {
        fallos.add('${c.business!.name}: ${motivoDeEnvio(e)}');
      }
      if (!mounted) return;
    }
    if (hechos > 0) ref.invalidate(comprasPorMandadoProvider);
    setState(() => _enviando = false);
    if (fallos.isNotEmpty) {
      AppSnackbar.showError(
        context,
        '${hechos > 0 ? 'Los demás ya quedaron pedidos. ' : ''}'
        '${fallos.join('\n')}',
      );
      return;
    }
    AppSnackbar.showSuccess(
      context,
      'Listo: $hechos pedidos enviados. Sigue cada uno aquí.',
    );
    ref.read(shellTabProvider.notifier).state = kTabPedidos;
    context.go(AppRoutes.home);
  }

  @override
  Widget build(BuildContext context) {
    final locales = ref.watch(cartProvider).locales;
    final domicilios = [for (final c in locales) _domicilio(c)];
    // Un solo total, y solo cuando se sabe entero.
    final total = domicilios.any((d) => d.valor == null)
        ? null
        : [
            for (final (i, c) in locales.indexed)
              c.subtotal + domicilios[i].valor!,
          ].fold<double>(0, (a, b) => a + b);
    final puedePedir = !_enviando &&
        locales.isNotEmpty &&
        total != null &&
        _direccion.text.trim().isNotEmpty;

    return Scaffold(
      appBar: AppBar(
        leading: IconButton(
          tooltip: 'Volver',
          icon: const Icon(Icons.arrow_back_rounded),
          onPressed: () => safeBack(context, fallback: AppRoutes.home),
        ),
        title: Text(
          locales.length == 1 ? 'Tu pedido' : 'Tus ${locales.length} pedidos',
        ),
      ),
      body: ListView(
        padding: const EdgeInsets.all(AppConstants.spacingM),
        children: [
          for (final (i, c) in locales.indexed) ...[
            _ResumenLocal(cart: c, domicilio: domicilios[i]),
            const SizedBox(height: AppConstants.spacingS),
          ],
          Text(
            'Cada local paga su propio domicilio.',
            style: TextStyle(
              fontFamily: 'Inter',
              fontSize: 12.5,
              color: context.textSecondaryColor,
            ),
          ),
          const SizedBox(height: AppConstants.spacingL),
          const _Titulo('¿A dónde los llevamos?'),
          AddressAutocompleteField(
            controller: _direccion,
            label: 'Dirección de entrega',
            hint: 'Carrera 6 # 4-20',
            requiredField: true,
            punto: (lat: _lat, lng: _lng),
            onPlaceSelected: (p) => setState(() {
              _lat = p.lat;
              _lng = p.lng;
            }),
            onManualEdit: () => setState(() {
              _lat = null;
              _lng = null;
            }),
          ),
          const SizedBox(height: AppConstants.spacingM),
          CasillaEstudiante(
            marcada: _estudiante,
            onCambio: (v) => setState(() => _estudiante = v),
          ),
          if (locales.any((c) => c.llevaLicor)) ...[
            const SizedBox(height: AppConstants.spacingS),
            CasillaMayorEdad(
              marcada: _mayorDeEdad,
              onCambio: (v) => setState(() => _mayorDeEdad = v),
            ),
          ],
          const SizedBox(height: AppConstants.spacingL),
          const _Titulo('¿Cómo pagas?'),
          Text(
            'Le pagas a cada repartidor cuando te entregue.',
            style: TextStyle(
              fontFamily: 'Inter',
              fontSize: 12.5,
              color: context.textSecondaryColor,
            ),
          ),
          const SizedBox(height: AppConstants.spacingS),
          for (final m in ref.watch(metodosDePagoProvider))
            if (!m.exigePasarela)
              OpcionMetodoPago(
                metodo: m,
                selected:
                    metodoAlRecibir(ref.watch(metodoPagoEfectivoProvider)) == m,
                onTap: () {
                  // ignore: discarded_futures — se recuerda en segundo plano.
                  ref.read(metodoPagoProvider.notifier).elegir(m);
                },
              ),
          const SizedBox(height: AppConstants.spacingM),
          const AvisoCancelarAntes(),
        ],
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(AppConstants.spacingM),
          child: SizedBox(
            height: 54,
            child: ElevatedButton(
              onPressed: puedePedir ? () => _pedirTodo(locales) : null,
              child: _enviando
                  ? const SizedBox(
                      height: 20,
                      width: 20,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : Text(
                      total == null
                          ? 'Pedir todo'
                          : 'Pedir todo  •  ${CurrencyFormatter.format(total)}',
                    ),
            ),
          ),
        ),
      ),
    );
  }
}

class _Titulo extends StatelessWidget {
  const _Titulo(this.texto);

  final String texto;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: AppConstants.spacingS),
      child: Text(
        texto,
        style: TextStyle(
          fontFamily: 'Inter',
          fontSize: 15,
          fontWeight: FontWeight.w800,
          color: context.textPrimaryColor,
        ),
      ),
    );
  }
}

class _ResumenLocal extends StatelessWidget {
  const _ResumenLocal({required this.cart, required this.domicilio});

  final CartState cart;
  final DomicilioAMostrar domicilio;

  @override
  Widget build(BuildContext context) {
    final gris = TextStyle(
      fontFamily: 'Inter',
      fontSize: 13,
      color: context.textSecondaryColor,
    );
    Widget fila(String a, String b, [TextStyle? estilo]) => Padding(
          padding: const EdgeInsets.only(top: 4),
          child: Row(
            children: [
              Expanded(child: Text(a, style: estilo ?? gris)),
              const SizedBox(width: 8),
              Text(b, style: estilo ?? gris),
            ],
          ),
        );

    return Container(
      padding: const EdgeInsets.all(AppConstants.spacingM),
      decoration: BoxDecoration(
        color: context.surfaceColor,
        borderRadius: BorderRadius.circular(AppConstants.radiusMedium),
        border: Border.all(color: context.outlineColor),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          fila(
            cart.business?.name ?? '',
            domicilio.valor == null
                ? ''
                : CurrencyFormatter.format(cart.subtotal + domicilio.valor!),
            TextStyle(
              fontFamily: 'Inter',
              fontSize: 15,
              fontWeight: FontWeight.w800,
              color: context.textPrimaryColor,
            ),
          ),
          for (final i in cart.items)
            fila(
              '${i.quantity} × ${i.product.name}'
              '${i.optionsSummary == null ? '' : ' · ${i.optionsSummary}'}',
              CurrencyFormatter.format(i.subtotal),
            ),
          fila(
            'Domicilio',
            domicilio.valor == null
                ? domicilio.nota ?? ''
                : CurrencyFormatter.format(domicilio.valor!),
          ),
          if (domicilio.motivo != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                domicilio.motivo!,
                style: const TextStyle(
                  fontFamily: 'Inter',
                  fontSize: 12.5,
                  color: AppColors.error,
                ),
              ),
            ),
        ],
      ),
    );
  }
}
