import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_client/features/cart/data/compra_api.dart';
import 'package:nexum_client/features/cart/presentation/providers/cart_provider.dart';
import 'package:nexum_client/features/orders/presentation/providers/orders_provider.dart';
import 'package:nexum_client/features/payments/presentation/providers/payment_method_provider.dart';

/// Lo que se creó: un pedido al portal del local, o la compra que hace un
/// repartidor. Cada uno se sigue en su pantalla.
typedef PedidoCreado = ({String id, bool esCompra});

typedef EntregaPedido = ({String texto, double? lat, double? lng});

/// Envía el carrito de UN local por el camino que le corresponde.
///
/// La app puede tener un dato viejo de si el local atiende directo —lo cargó
/// antes de que entrara al portal, o antes de que se pusiera al día—. En los
/// dos sentidos el servidor lo dice con un código y el mismo carrito sale por
/// el otro camino: el cliente no lee un rechazo que no puede resolver.
class EnviarPedido {
  const EnviarPedido(this._ref);

  final Ref _ref;

  Future<PedidoCreado> enviar(
    CartState cart, {
    required EntregaPedido entrega,
    required MetodoPago metodo,
    bool estudiante = false,
    bool mayorDeEdad = false,
    String? notas,
    String? cupon,
  }) async {
    final comprar = cart.business?.claimed == false;
    try {
      return await (comprar
          ? _comprar(
              cart, entrega, metodo, estudiante, mayorDeEdad, notas, cupon)
          : _pedir(cart, entrega, metodo, estudiante, mayorDeEdad, cupon));
    } on PedirDirecto {
      return _pedir(cart, entrega, metodo, estudiante, mayorDeEdad, cupon);
    } on ComprarPorMandado {
      return _comprar(
          cart, entrega, metodo, estudiante, mayorDeEdad, notas, cupon);
    }
  }

  Future<PedidoCreado> _pedir(
    CartState cart,
    EntregaPedido e,
    MetodoPago metodo,
    bool estudiante,
    bool mayorDeEdad,
    String? cupon,
  ) async {
    final id = await _ref.read(ordersProvider.notifier).placeOrder(
          cart: cart,
          deliveryAddress: e.texto,
          deliveryLat: e.lat,
          deliveryLng: e.lng,
          paymentMethod: metodo.valorApi,
          estudianteUP: estudiante,
          mayorDeEdad: mayorDeEdad,
          promoCode: cupon,
        );
    return (id: id, esCompra: false);
  }

  Future<PedidoCreado> _comprar(
    CartState cart,
    EntregaPedido e,
    MetodoPago metodo,
    bool estudiante,
    bool mayorDeEdad,
    String? notas,
    String? cupon,
  ) async {
    final r = await _ref.read(compraApiProvider).comprar(
          businessId: cart.business!.id,
          items: lineasDeCompra([
            for (final i in cart.items)
              (
                productId: i.product.id,
                quantity: i.quantity,
                opciones: i.optionsSummary,
                notas: i.notes,
              ),
          ]),
          direccion: e.texto,
          lat: e.lat,
          lng: e.lng,
          notas: notas,
          metodoPago: metodo.valorApi,
          estudianteUP: estudiante,
          mayorDeEdad: mayorDeEdad,
          promoCode: cupon,
        );
    return (id: r.errandId, esCompra: true);
  }
}

final enviarPedidoProvider = Provider<EnviarPedido>(EnviarPedido.new);

/// El motivo de un envío fallido, en palabras para el cliente.
String motivoDeEnvio(Object e) {
  final t = e is CompraError
      ? e.motivo
      : e is Exception
          ? e.toString().replaceFirst('Exception: ', '')
          : '';
  return t.isEmpty ? 'No se pudo enviar. Revisa tu conexión.' : t;
}

/// Estos pedidos se pagan al recibir: el pago en línea cobra un monto fijo por
/// adelantado y aquí el total sale del recibo, o son varios cobros distintos.
MetodoPago metodoAlRecibir(MetodoPago m) =>
    m.exigePasarela ? MetodoPago.efectivo : m;
