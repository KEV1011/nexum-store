import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_client/app/theme/app_theme.dart';
import 'package:nexum_client/features/account/presentation/providers/client_profile_provider.dart';
import 'package:nexum_client/features/addresses/domain/entities/address_entity.dart';
import 'package:nexum_client/features/addresses/presentation/providers/addresses_provider.dart';
import 'package:nexum_client/features/businesses/domain/entities/business_entity.dart';
import 'package:nexum_client/features/cart/data/compra_api.dart';
import 'package:nexum_client/features/cart/data/envio_api.dart';
import 'package:nexum_client/features/cart/presentation/providers/cart_provider.dart';
import 'package:nexum_client/features/cart/presentation/providers/domicilio_cotizado_provider.dart';
import 'package:nexum_client/features/cart/presentation/providers/enviar_pedido.dart';
import 'package:nexum_client/features/cart/presentation/screens/pedido_varios_screen.dart';
import 'package:nexum_client/features/payments/presentation/providers/payment_method_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Pedir en varios locales: cada uno es un pedido y paga su domicilio. Lo que
/// no puede pasar es que, si uno falla, el cliente repita los que ya salieron.
class _Envio implements EnviarPedido {
  final enviados = <String>[];
  String? falla;

  @override
  Future<PedidoCreado> enviar(
    CartState cart, {
    required EntregaPedido entrega,
    required MetodoPago metodo,
    bool estudiante = false,
    bool mayorDeEdad = false,
    String? notas,
    String? cupon,
  }) async {
    final id = cart.business!.id;
    if (id == falla) throw CompraError('Agotado.');
    enviados.add(id);
    return (id: id, esCompra: false);
  }
}

class _PerfilConCelular extends ClientProfileNotifier {
  _PerfilConCelular() : super(Dio(BaseOptions(baseUrl: 'http://nadie'))) {
    state = const ClientProfile(name: 'Ana', phone: '+573001112233');
  }

  @override
  Future<void> refresh() async {}
}

BusinessEntity _local(String id) => BusinessEntity(
      id: id,
      name: id,
      category: BusinessCategory.restaurant,
      address: '',
      deliveryFee: 5000,
      etaMinutes: 30,
      rating: null,
      products: const [],
      domicilioDesde: true,
    );

void main() {
  testWidgets('cobra un domicilio por local y no repite lo que ya salió',
      (t) async {
    SharedPreferences.setMockInitialValues({});
    t.view.physicalSize = const Size(390, 844);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);

    final envio = _Envio()..falla = 'Heladería';
    final carrito = CartNotifier();
    for (final (local, precio) in [('Heladería', 9000.0), ('Pizzería', 26000.0)]) {
      carrito.addProduct(
        ProductEntity(id: local, name: 'plato', description: '', price: precio),
        _local(local),
      );
    }

    final router = GoRouter(
      initialLocation: '/varios',
      routes: [
        GoRoute(path: '/varios', builder: (_, __) => const PedidoVariosScreen()),
        GoRoute(path: '/home', builder: (_, __) => const Text('inicio')),
      ],
    );
    await t.pumpWidget(
      ProviderScope(
        overrides: [
        // Con celular en la cuenta: aquí se prueba el pedido, no esa pregunta.
        clientProfileProvider.overrideWith((_) => _PerfilConCelular()),
          cartProvider.overrideWith((_) => carrito),
          enviarPedidoProvider.overrideWithValue(envio),
          defaultAddressProvider.overrideWithValue(
            const AddressEntity(
              id: 'a',
              alias: 'Casa',
              fullAddress: 'Calle 9 # 8-62',
              lat: 7.37,
              lng: -72.65,
            ),
          ),
          domicilioCotizadoProvider.overrideWith(
            (_, q) async => CotizacionEnvio(
              intercity: false,
              intercityFee: 0,
              deliveryFee: q.businessId == 'Heladería' ? 6000 : 5000,
              envioTotal: 0,
              lastMile: false,
              puedeUltimaMilla: false,
              etaMinutes: 30,
            ),
          ),
        ],
        child: MaterialApp.router(
          theme: AppTheme.darkTheme(),
          routerConfig: router,
        ),
      ),
    );
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);

    // 9.000 + 6.000 + 26.000 + 5.000
    final boton = find.textContaining(r'$46.000');
    expect(boton, findsOneWidget);

    await t.tap(boton);
    await t.pumpAndSettle();
    expect(envio.enviados, ['Pizzería']);
    expect(carrito.state.locales.single.business!.id, 'Heladería');

    // Reintenta: solo sale el que faltaba.
    envio.falla = null;
    await t.pumpAndSettle(const Duration(seconds: 5));
    await t.tap(find.textContaining('Pedir todo'));
    await t.pumpAndSettle();
    expect(envio.enviados, ['Pizzería', 'Heladería']);
    expect(carrito.state.isEmpty, isTrue);
    expect(find.text('inicio'), findsOneWidget);
  });
}
