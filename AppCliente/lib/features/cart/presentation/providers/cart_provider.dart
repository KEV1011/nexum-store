import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_client/features/businesses/domain/entities/'
    'business_entity.dart';

/// Una línea del carrito: producto + opciones elegidas + cantidad.
///
/// Dos veces el mismo producto con opciones distintas (ej: "Hamburguesa Grande"
/// y "Hamburguesa Mediana") son líneas SEPARADAS, distinguidas por `lineId`.
class CartItem {
  const CartItem({
    required this.product,
    required this.quantity,
    this.selectedOptions = const [],
    this.notes,
  });

  final ProductEntity product;
  final int quantity;

  /// Opciones elegidas (tamaño, adiciones, quitar). Vacío = producto simple.
  final List<ProductOptionEntity> selectedOptions;

  /// Nota para la cocina: "sin cebolla", "bien cocida".
  final String? notes;

  /// Los ids que viajan al servidor. Él recalcula el precio con ellos: lo que
  /// se cobra sale del catálogo, no de esta pantalla.
  List<String> get optionIds =>
      selectedOptions.map((o) => o.id).toList(growable: false);

  /// Identificador de la línea: para productos sin opciones ni nota es el id
  /// del producto (compatibilidad); si no, id + firma de opciones y nota.
  ///
  /// La nota entra en la firma a propósito: dos hamburguesas iguales, una «sin
  /// cebolla» y otra normal, son dos líneas distintas para la cocina.
  String get lineId {
    if (selectedOptions.isEmpty && notes == null) return product.id;
    final ids = selectedOptions.map((o) => o.id).toList()..sort();
    return '${product.id}|${ids.join(',')}|${notes ?? ''}';
  }

  /// Precio unitario = precio base + suma de los deltas de las opciones.
  double get unitPrice =>
      product.price +
      selectedOptions.fold(0.0, (sum, o) => sum + o.priceDelta);

  double get subtotal => unitPrice * quantity;

  /// Resumen legible de las opciones (ej: "Grande · +Queso · Sin cebolla").
  String? get optionsSummary => selectedOptions.isEmpty
      ? null
      : selectedOptions.map((o) => o.name).join(' · ');

  CartItem copyWith({int? quantity}) {
    return CartItem(
      product: product,
      quantity: quantity ?? this.quantity,
      selectedOptions: selectedOptions,
      notes: notes,
    );
  }
}

/// Estado del carrito: ítems + negocio asociado.
///
/// Cada carrito es de UN negocio, pero puede haber varios a la vez: pedir la
/// pizza en un local y el postre en otro. Antes, agregar algo de otro local
/// borraba lo que ya había sin avisar. `items`/`business` son los del local
/// que se está armando; [otros] guarda los demás. Cada local es un pedido
/// aparte, con su propio domicilio.
class CartState {
  const CartState({
    this.items = const [],
    this.business,
    this.otros = const [],
  });

  final List<CartItem> items;
  final BusinessEntity? business;
  final List<CartState> otros;

  /// Todos los locales con algo pedido, cada uno como su propio carrito.
  List<CartState> get locales => [
        if (items.isNotEmpty) CartState(items: items, business: business),
        ...otros,
      ];

  /// Lo pedido en ese local (vacío si nada), esté o no en primer plano.
  CartState de(String businessId) => locales.firstWhere(
        (c) => c.business?.id == businessId,
        orElse: () => const CartState(),
      );

  int get totalItems =>
      items.fold(0, (sum, item) => sum + item.quantity);

  double get subtotal =>
      items.fold(0.0, (sum, item) => sum + item.subtotal);

  double get deliveryFee => business?.deliveryFee ?? 0;

  double get total => subtotal + deliveryFee;

  bool get isEmpty => items.isEmpty;

  /// Algo de lo pedido AQUÍ es licor: hay que confirmar la mayoría de edad.
  bool get llevaLicor => items.any((i) => i.product.alcohol);

  CartState copyWith({
    List<CartItem>? items,
    BusinessEntity? business,
    List<CartState>? otros,
  }) {
    return CartState(
      items: items ?? this.items,
      business: business ?? this.business,
      otros: otros ?? this.otros,
    );
  }
}

class CartNotifier extends StateNotifier<CartState> {
  CartNotifier() : super(const CartState());

  /// Agrega un producto al carrito, opcionalmente con opciones elegidas. Si es
  /// de otro negocio, ese pasa a primer plano y lo que había se conserva. Las líneas se distinguen por `lineId`
  /// (mismo producto con opciones distintas = líneas separadas).
  void addProduct(
    ProductEntity product,
    BusinessEntity business, {
    List<ProductOptionEntity> selectedOptions = const [],
    int quantity = 1,
    String? notes,
  }) {
    final newItem = CartItem(
      product: product,
      quantity: quantity,
      selectedOptions: selectedOptions,
      notes: notes,
    );

    if (state.business?.id != business.id) _traer(business);

    final index = state.items.indexWhere((i) => i.lineId == newItem.lineId);

    if (index == -1) {
      state = state.copyWith(
        items: [...state.items, newItem],
        business: business,
      );
    } else {
      // La línea ya estaba: se suma la cantidad pedida, no una unidad.
      final updated = [...state.items];
      updated[index] = updated[index]
          .copyWith(quantity: updated[index].quantity + quantity);
      state = state.copyWith(items: updated, business: business);
    }
  }

  /// Pone en primer plano el carrito de [business] y guarda el que estaba.
  void _traer(BusinessEntity business) {
    state = CartState(
      items: state.de(business.id).items,
      business: business,
      otros: [
        for (final c in state.locales)
          if (c.business?.id != business.id) c,
      ],
    );
  }

  /// Quita una unidad de la línea indicada (por `lineId`; para productos simples
  /// coincide con el id del producto). Sin [businessId], del local en primer
  /// plano.
  void removeOne(String lineId, {String? businessId}) {
    final id = businessId ?? state.business?.id;
    _ponerLocales([
      for (final c in state.locales)
        if (c.business?.id != id)
          c
        else
          c.copyWith(
            items: [
              for (final i in c.items)
                if (i.lineId != lineId)
                  i
                else if (i.quantity > 1)
                  i.copyWith(quantity: i.quantity - 1),
            ],
          ),
    ]);
  }

  /// Quita un local entero (ya se pidió, o el cliente se arrepintió).
  void quitarLocal(String businessId) => _ponerLocales([
        for (final c in state.locales)
          if (c.business?.id != businessId) c,
      ]);

  /// El primero con algo pedido queda en primer plano; los vacíos se van.
  void _ponerLocales(List<CartState> locales) {
    final vivos = locales.where((c) => c.items.isNotEmpty).toList();
    state = vivos.isEmpty
        ? const CartState()
        : vivos.first.copyWith(otros: vivos.sublist(1));
  }

  /// Cantidad total del producto en el carrito (sumando todas sus variantes).
  int quantityOf(String productId) {
    return state.locales
        .expand((c) => c.items)
        .where((i) => i.product.id == productId)
        .fold(0, (sum, i) => sum + i.quantity);
  }

  /// Vacía el local en primer plano. Los demás quedan: pedir en uno no puede
  /// borrar lo que se tenía elegido en otro.
  void clear() {
    final id = state.business?.id;
    if (id == null) {
      state = const CartState();
    } else {
      quitarLocal(id);
    }
  }

  /// Vacía todo.
  void vaciarTodo() => state = const CartState();
}

final cartProvider =
    StateNotifierProvider<CartNotifier, CartState>((ref) {
  return CartNotifier();
});
