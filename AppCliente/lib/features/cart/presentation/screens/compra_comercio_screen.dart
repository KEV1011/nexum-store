// ── Comprar en un comercio que todavía no es cliente de ZIPA ─────────────────
//
// POR QUÉ ES UNA PANTALLA APARTE Y NO EL CHECKOUT. Una compra así no es un
// pedido: no hay cocina conectada que lo acepte, no hay promoción de la tienda
// que aplicar, no hay envío a otra ciudad ni entrega a la puerta en destino, y
// el precio no es firme. Meterla en el checkout obligaría a apagar la mitad de
// esa pantalla y a explicar en cada pieza por qué no aplica — y la pieza que
// se olvidara apagar le cobraría al cliente algo que nadie va a hacer.
//
// LO QUE SÍ TIENE QUE DECIR, y por eso está escrito en pantalla:
//  · que los precios salieron de SU CARTA y pueden haber cambiado;
//  · que lo que se aprueba es un PRESUPUESTO, no un total;
//  · y que lo que se cobra al final es lo que diga el recibo.

import 'package:nexum_client/features/payments/presentation/widgets/cupon_de_domicilio.dart';
import 'package:nexum_client/shared/widgets/cancelar_servicio.dart';
import 'package:nexum_client/shared/widgets/pedir_celular.dart';
import 'package:nexum_client/features/errands/presentation/providers/errand_provider.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_client/app/router/app_router.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/core/constants/app_constants.dart';
import 'package:nexum_client/core/utils/currency_formatter.dart';
import 'package:nexum_client/core/utils/safe_back.dart';
import 'package:nexum_client/core/widgets/app_snackbar.dart';
import 'package:nexum_client/features/addresses/presentation/providers/'
    'addresses_provider.dart';
import 'package:nexum_client/features/cart/data/envio_api.dart';
import 'package:nexum_client/features/cart/presentation/providers/cart_provider.dart';
import 'package:nexum_client/features/cart/presentation/providers/'
    'domicilio_cotizado_provider.dart';
import 'package:nexum_client/features/cart/presentation/providers/'
    'enviar_pedido.dart';
import 'package:nexum_client/features/cart/presentation/widgets/'
    'cart_summary.dart';
import 'package:nexum_client/features/cart/presentation/widgets/'
    'casilla_estudiante.dart';
import 'package:nexum_client/features/cart/presentation/widgets/'
    'casilla_mayor_edad.dart';
import 'package:nexum_client/features/payments/presentation/providers/'
    'payment_method_provider.dart';
import 'package:nexum_client/features/payments/presentation/widgets/'
    'opcion_metodo_pago.dart';
import 'package:nexum_client/shared/widgets/address_autocomplete_field.dart';

class CompraComercioScreen extends ConsumerStatefulWidget {
  const CompraComercioScreen({super.key});

  @override
  ConsumerState<CompraComercioScreen> createState() =>
      _CompraComercioScreenState();
}

class _CompraComercioScreenState extends ConsumerState<CompraComercioScreen> {
  final _direccion = TextEditingController();
  final _notas = TextEditingController();
  double? _lat;
  double? _lng;
  bool _enviando = false;
  bool _mayorDeEdad = false;
  bool _estudiante = false;
  CuponAplicado? _cupon;

  @override
  void initState() {
    super.initState();
    // La dirección guardada por defecto, igual que en el checkout: quien ya
    // la tiene no la vuelve a escribir.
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
    _notas.dispose();
    super.dispose();
  }

  Future<void> _comprar(CartState cart) async {
    final negocio = cart.business;
    if (negocio == null) return;
    if (_direccion.text.trim().isEmpty) {
      AppSnackbar.showError(context, 'Escribe a dónde lo llevamos.');
      return;
    }
    if (cart.llevaLicor && !_mayorDeEdad) {
      AppSnackbar.showError(context, kFaltaMayorDeEdad);
      return;
    }
    if (!await asegurarCelular(context, ref) || !mounted) return;
    setState(() => _enviando = true);
    final PedidoCreado r;
    try {
      r = await ref.read(enviarPedidoProvider).enviar(
            cart,
            entrega: (texto: _direccion.text.trim(), lat: _lat, lng: _lng),
            metodo: metodoAlRecibir(ref.read(metodoPagoEfectivoProvider)),
            estudiante: _estudiante,
            mayorDeEdad: _mayorDeEdad,
            notas: _notas.text,
            cupon: _cupon?.codigo,
          );
    } catch (e) {
      if (!mounted) return;
      setState(() => _enviando = false);
      AppSnackbar.showError(context, motivoDeEnvio(e));
      return;
    }
    if (!mounted) return;
    ref.read(cartProvider.notifier).clear();
    AppSnackbar.showSuccess(
      context,
      'Pedido enviado. Ya buscamos quién te lo lleve.',
    );
    if (!r.esCompra) {
      context.go(AppRoutes.orderPath(r.id));
      return;
    }
    // Al seguimiento del mandado, que es el de siempre: esta compra ES un
    // mandado, y tener dos pantallas de seguimiento para lo mismo las haría
    // divergir. Pero ese seguimiento lee el mandado ACTIVO del proveedor, y
    // este lo creó el servidor: hay que dárselo antes de ir, o la pantalla
    // se abre vacía, rebota al inicio y el cliente nunca ve su compra.
    final siguiendo =
        await ref.read(errandProvider.notifier).seguirMandado(r.id);
    if (!mounted) return;
    if (!siguiendo) {
      AppSnackbar.showError(
        context,
        'Tu compra quedó pedida, pero no pudimos abrir su seguimiento. '
        'Revisa tu conexión.',
      );
      context.go(AppRoutes.home);
      return;
    }
    context.go(AppRoutes.errandStatus);
  }

  @override
  Widget build(BuildContext context) {
    final cart = ref.watch(cartProvider);
    final negocio = cart.business;
    if (cart.isEmpty || negocio == null) {
      // Se puede llegar aquí con el carrito ya vaciado (atrás y adelante).
      return Scaffold(
        appBar: AppBar(
          leading: IconButton(
            tooltip: 'Volver',
            icon: const Icon(Icons.arrow_back_rounded),
            onPressed: () => safeBack(context, fallback: AppRoutes.home),
          ),
          title: const Text('Tu compra'),
        ),
        body: const Center(child: Text('Tu carrito está vacío.')),
      );
    }

    return Scaffold(
      appBar: AppBar(
        leading: IconButton(
          tooltip: 'Volver',
          icon: const Icon(Icons.arrow_back_rounded),
          onPressed: () => safeBack(context, fallback: AppRoutes.home),
        ),
        title: const Text('Tu pedido'),
      ),
      body: ListView(
        padding: const EdgeInsets.all(AppConstants.spacingM),
        children: [
          // Sin el recuadro ámbar que anunciaba al local como no asociado: lo pidió
          // el dueño de ZIPA, porque genera desconfianza. La compra la sigue
          // haciendo un repartidor; esta pantalla solo deja de anunciarlo.
          Text(
            negocio.name,
            style: TextStyle(
              fontFamily: 'Inter',
              fontSize: 15,
              fontWeight: FontWeight.w800,
              color: context.textPrimaryColor,
            ),
          ),
          const SizedBox(height: AppConstants.spacingS),
          for (final i in cart.items)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${i.quantity} × ${i.product.name}',
                          style: TextStyle(
                            fontFamily: 'Inter',
                            fontSize: 14,
                            color: context.textPrimaryColor,
                          ),
                        ),
                        if (i.notes != null && i.notes!.trim().isNotEmpty)
                          Text(
                            i.notes!.trim(),
                            style: TextStyle(
                              fontFamily: 'Inter',
                              fontSize: 12,
                              color: AppColors.warning,
                            ),
                          ),
                      ],
                    ),
                  ),
                  Text(
                    CurrencyFormatter.format(i.subtotal),
                    style: TextStyle(
                      fontFamily: 'Inter',
                      fontSize: 13,
                      color: context.textSecondaryColor,
                    ),
                  ),
                ],
              ),
            ),

          const SizedBox(height: AppConstants.spacingM),
          // El total se dice de una vez, con el domicilio incluido (pedido del
          // dueño): quien no ve cuánto va a pagar no pide. El domicilio es el
          // de la ficha pública del local, que el servidor ya resuelve con la
          // MISMA regla (`domicilioDeTienda`) con la que cobra esta compra.
          Builder(
            builder: (context) {
              final negocio = cart.business;
              final domicilio = domicilioAMostrar(
                negocio,
                negocio == null
                    ? const AsyncValue<CotizacionEnvio?>.data(null)
                    : ref.watch(
                        domicilioCotizadoProvider((
                          businessId: negocio.id,
                          lat: _lat,
                          lng: _lng,
                        )),
                      ),
                estudiante: _estudiante,
              );
              final total = cart.subtotal + (domicilio.valor ?? 0);
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  CartSummary(
                    subtotal: cart.subtotal,
                    deliveryFee: domicilio.valor,
                    deliveryNota: domicilio.nota,
                    cupon: _cupon?.descuento ?? 0,
                    total: domicilio.valor == null
                        ? null
                        : total - (_cupon?.descuento ?? 0),
                  ),
                  const SizedBox(height: AppConstants.spacingS),
                  CuponDeDomicilio(
                    domicilio: domicilio.valor,
                    total: total,
                    onCambio: (c) => setState(() => _cupon = c),
                  ),
                ],
              );
            },
          ),
          const SizedBox(height: 6),
          Text(
            // Una sola línea, sin el recuadro de advertencia que el dueño pidió
            // retirar: el repartidor paga lo que diga el recibo del local.
            'Si algún precio cambió en el local, se ajusta al recibo.',
            style: TextStyle(
              fontFamily: 'Inter',
              fontSize: 12.5,
              height: 1.35,
              color: context.textSecondaryColor,
            ),
          ),

          const SizedBox(height: AppConstants.spacingL),
          Text(
            '¿A dónde lo llevamos?',
            style: TextStyle(
              fontFamily: 'Inter',
              fontSize: 15,
              fontWeight: FontWeight.w800,
              color: context.textPrimaryColor,
            ),
          ),
          const SizedBox(height: AppConstants.spacingS),
          AddressAutocompleteField(
            controller: _direccion,
            punto: (lat: _lat, lng: _lng),
            label: 'Dirección de entrega',
            hint: 'Carrera 6 # 4-20',
            requiredField: true,
            onPlaceSelected: (p) => setState(() {
              // Con setState: el domicilio depende del punto, y sin repintar
              // la pantalla seguía enseñando el de la dirección anterior.
              _lat = p.lat;
              _lng = p.lng;
            }),
            onManualEdit: () => setState(() {
              // Si la reescribe a mano, el punto anterior deja de valer: es de
              // otra dirección, y mandar al repartidor ahí sería peor que no
              // mandarle ninguno.
              _lat = null;
              _lng = null;
            }),
          ),
          const SizedBox(height: AppConstants.spacingM),
          TextField(
            controller: _notas,
            maxLines: 2,
            decoration: const InputDecoration(
              labelText: 'Indicaciones para el repartidor (opcional)',
              hintText: 'Ej: si no hay pollo, traer costilla',
            ),
          ),

          const SizedBox(height: AppConstants.spacingM),
          // En el centro (hasta 2,5 km) el servidor cobra la tarifa de
          // estudiante; más lejos no aplica y se cobra el tramo normal.
          CasillaEstudiante(
            marcada: _estudiante,
            onCambio: (v) => setState(() => _estudiante = v),
          ),
          if (cart.llevaLicor) ...[
            const SizedBox(height: AppConstants.spacingS),
            CasillaMayorEdad(
              marcada: _mayorDeEdad,
              onCambio: (v) => setState(() => _mayorDeEdad = v),
            ),
          ],
          const SizedBox(height: AppConstants.spacingL),
          Text(
            '¿Cómo le pagas?',
            style: TextStyle(
              fontFamily: 'Inter',
              fontSize: 15,
              fontWeight: FontWeight.w800,
              color: context.textPrimaryColor,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            'Le pagas el total al repartidor cuando te entregue.',
            style: TextStyle(
              fontFamily: 'Inter',
              fontSize: 12.5,
              height: 1.35,
              color: context.textSecondaryColor,
            ),
          ),
          const SizedBox(height: AppConstants.spacingS),
          // La misma lista y la misma opción del checkout, sin el pago en
          // línea (ver `metodoAlRecibir`).
          for (final metodo in ref.watch(metodosDePagoProvider))
            if (!metodo.exigePasarela)
              OpcionMetodoPago(
                metodo: metodo,
                selected:
                    metodoAlRecibir(ref.watch(metodoPagoEfectivoProvider)) == metodo,
                onTap: () {
                  // ignore: discarded_futures — se recuerda en segundo plano.
                  ref.read(metodoPagoProvider.notifier).elegir(metodo);
                },
              ),
          const SizedBox(height: AppConstants.spacingM),
          const AvisoCancelarAntes(),
          const SizedBox(height: AppConstants.spacingL),
        ],
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(AppConstants.spacingM),
          child: SizedBox(
            height: 54,
            child: ElevatedButton(
              onPressed: _enviando ? null : () => _comprar(cart),
              child: _enviando
                  ? const SizedBox(
                      height: 20,
                      width: 20,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: Colors.white,
                      ),
                    )
                  : const Text('Hacer pedido'),
            ),
          ),
        ),
      ),
    );
  }
}
