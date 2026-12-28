import 'package:nexum_client/shared/models/cancelacion_info.dart';
import 'package:nexum_client/shared/models/driver_card_info.dart';
import 'package:flutter/material.dart';
import 'package:nexum_client/app/theme/app_colors.dart';

// ── Categorías de encargo (Envíos) ──────────────────────────────────────────────────────

enum ErrandCategory {
  pharmacy,
  groceries,
  documents,
  payments,
  food,
  shopping,
  other;

  String get label => switch (this) {
        ErrandCategory.pharmacy => 'Farmacia',
        ErrandCategory.groceries => 'Mercado',
        ErrandCategory.documents => 'Documentos',
        ErrandCategory.payments => 'Pagos',
        ErrandCategory.food => 'Comida',
        ErrandCategory.shopping => 'Compras',
        ErrandCategory.other => 'Otro',
      };

  String get hint => switch (this) {
        ErrandCategory.pharmacy =>
          'Ej: Acetaminofén 500mg x10, alcohol y curitas en la Farmatodo',
        ErrandCategory.groceries =>
          'Ej: 1 docena de huevos, leche, pan y arroz del Éxito',
        ErrandCategory.documents =>
          'Ej: Recoger un sobre donde mi mamá y traerlo a mi casa',
        ErrandCategory.payments =>
          'Ej: Pagar la factura de energía en Efecty',
        ErrandCategory.food =>
          'Ej: Recoger un almuerzo donde Doña Rosa',
        ErrandCategory.shopping =>
          'Ej: Comprar un cargador en la tienda del centro',
        ErrandCategory.other =>
          'Describe el encargo con el mayor detalle posible',
      };

  IconData get icon => switch (this) {
        ErrandCategory.pharmacy => Icons.local_pharmacy_rounded,
        ErrandCategory.groceries => Icons.shopping_basket_rounded,
        ErrandCategory.documents => Icons.description_rounded,
        ErrandCategory.payments => Icons.receipt_long_rounded,
        ErrandCategory.food => Icons.restaurant_rounded,
        ErrandCategory.shopping => Icons.shopping_bag_rounded,
        ErrandCategory.other => Icons.more_horiz_rounded,
      };

  Color get color => switch (this) {
        ErrandCategory.pharmacy => const Color(0xFF0EA5E9),
        ErrandCategory.groceries => const Color(0xFF16A34A),
        ErrandCategory.documents => const Color(0xFF7C3AED),
        ErrandCategory.payments => const Color(0xFFD97706),
        ErrandCategory.food => const Color(0xFFE11D48),
        ErrandCategory.shopping => const Color(0xFF2563EB),
        ErrandCategory.other => const Color(0xFF64748B),
      };

  /// Indica si el encargo típicamente implica comprar productos
  /// (y por tanto requiere presupuesto).
  bool get usuallyBuys => switch (this) {
        ErrandCategory.pharmacy ||
        ErrandCategory.groceries ||
        ErrandCategory.food ||
        ErrandCategory.shopping =>
          true,
        ErrandCategory.documents ||
        ErrandCategory.payments ||
        ErrandCategory.other =>
          false,
      };
}

// ── Estado del encargo ─────────────────────────────────────────────────────────

enum ErrandStatus {
  searching,
  accepted,
  shopping,
  onTheWay,
  delivered,
  cancelled;

  String get label => switch (this) {
        ErrandStatus.searching => 'Buscando quién lo haga...',
        ErrandStatus.accepted => 'Mensajero asignado',
        ErrandStatus.shopping => 'Haciendo tu encargo',
        ErrandStatus.onTheWay => 'En camino a entregarte',
        ErrandStatus.delivered => 'Entregado',
        ErrandStatus.cancelled => 'Cancelado',
      };

  String get description => switch (this) {
        ErrandStatus.searching =>
          'Buscando un mensajero cercano para tu envío...',
        ErrandStatus.accepted =>
          'Va camino al sitio para hacer tu encargo',
        ErrandStatus.shopping =>
          'Comprando / gestionando lo que pediste',
        ErrandStatus.onTheWay => 'Llevando todo hasta tu dirección',
        ErrandStatus.delivered => '¡Envío completado!',
        ErrandStatus.cancelled => 'El envío fue cancelado',
      };

  Color get color => switch (this) {
        ErrandStatus.searching => AppColors.warning,
        ErrandStatus.accepted => AppColors.info,
        ErrandStatus.shopping => AppColors.secondary,
        ErrandStatus.onTheWay => AppColors.primary,
        ErrandStatus.delivered => AppColors.success,
        ErrandStatus.cancelled => AppColors.error,
      };

  IconData get icon => switch (this) {
        ErrandStatus.searching => Icons.search_rounded,
        ErrandStatus.accepted => Icons.directions_run_rounded,
        ErrandStatus.shopping => Icons.shopping_cart_rounded,
        ErrandStatus.onTheWay => Icons.two_wheeler_rounded,
        ErrandStatus.delivered => Icons.check_circle_rounded,
        ErrandStatus.cancelled => Icons.cancel_rounded,
      };

  int get step => switch (this) {
        ErrandStatus.searching => 0,
        ErrandStatus.accepted => 1,
        ErrandStatus.shopping => 2,
        ErrandStatus.onTheWay => 3,
        ErrandStatus.delivered => 4,
        ErrandStatus.cancelled => 0,
      };

  bool get isActive =>
      this != ErrandStatus.delivered && this != ErrandStatus.cancelled;

  bool get canCancel =>
      this == ErrandStatus.searching || this == ErrandStatus.accepted;

  /// Se puede corregir a dónde lo llevan hasta que el repartidor sale con él
  /// (`estadosEditables` en `lib/cambio-entrega.ts`; el servidor decide).
  bool get entregaEditable => canCancel || this == ErrandStatus.shopping;
}

// ── Entidad principal ─────────────────────────────────────────────────────────

class ErrandEntity {
  const ErrandEntity({
    required this.id,
    required this.category,
    required this.description,
    required this.pickupAddress,
    required this.dropoffAddress,
    required this.serviceFee,
    required this.status,
    required this.createdAt,
    this.purchaseBudget,
    this.notes,
    this.messengerName,
    this.messengerPhone,
    this.messengerRating,
    this.actualPurchaseCost,
    this.rating,
    this.deliveryPin,
    this.driverCard,
    this.sinRepartidor = false,
    this.dropoffLat,
    this.dropoffLng,
    this.couponDiscount = 0,
    this.businessId,
    this.cancelacion,
  });

  /// El mandado tal como lo devuelve el servidor (`GET /client/errands/:id`).
  ///
  /// Existe para la compra en un comercio que todavía no es cliente: ese
  /// mandado lo crea el servidor, no esta app, y antes la pantalla de
  /// seguimiento se abría sin él, rebotaba al inicio y el cliente nunca veía
  /// su pedido. Lo que no venga se queda en su valor neutro: no se inventa.
  factory ErrandEntity.fromServer(Map<String, dynamic> j) {
    final cat = j['category'] as String? ?? 'other';
    return ErrandEntity(
      id: j['id'] as String,
      category: ErrandCategory.values.firstWhere(
        (c) => c.name == cat,
        orElse: () => ErrandCategory.other,
      ),
      description: j['description'] as String? ?? '',
      pickupAddress: j['pickupAddress'] as String? ?? '',
      dropoffAddress: j['dropoffAddress'] as String? ?? '',
      serviceFee: (j['serviceFee'] as num?)?.toDouble() ?? 0,
      purchaseBudget: (j['purchaseBudget'] as num?)?.toDouble(),
      status: estadoDeMandado(j['status'] as String?) ?? ErrandStatus.searching,
      createdAt: DateTime.tryParse(j['createdAt'] as String? ?? '')?.toLocal() ?? DateTime.now(),
      notes: j['notes'] as String?,
      messengerName: j['driverName'] as String?,
      messengerPhone: j['driverPhone'] as String?,
      messengerRating: (j['driverRating'] as num?)?.toDouble(),
      actualPurchaseCost: (j['actualPurchaseCost'] as num?)?.toDouble(),
      deliveryPin: j['deliveryPin'] as String?,
      driverCard: DriverCardInfo.fromJson(j),
      sinRepartidor: j['sinRepartidor'] == true,
      dropoffLat: (j['dropoffLat'] as num?)?.toDouble(),
      dropoffLng: (j['dropoffLng'] as num?)?.toDouble(),
      couponDiscount: (j['couponDiscount'] as num?)?.toDouble() ?? 0,
      businessId: j['businessId'] as String?,
      rating: (j['rating'] as num?)?.toInt(),
      cancelacion: CancelacionInfo.fromJson(j['cancelacion']),
    );
  }

  final String id;
  final ErrandCategory category;
  final String description;
  final String pickupAddress;
  final String dropoffAddress;

  /// El punto de entrega. Null si la dirección se escribió a mano.
  final double? dropoffLat;
  final double? dropoffLng;

  /// Tarifa del servicio (lo que cobra el mensajero por hacer el encargo).
  final double serviceFee;

  /// Cupón de ZIPA: baja solo el servicio. NO está restado en [serviceFee].
  final double couponDiscount;

  /// El local al que se le compró: la nota del cliente le llega a él.
  final String? businessId;

  /// Hasta cuándo se cancela gratis. Null con un servidor anterior.
  final CancelacionInfo? cancelacion;

  /// Presupuesto máximo que el cliente autoriza para compras.
  final double? purchaseBudget;
  final ErrandStatus status;
  final DateTime createdAt;
  final String? notes;
  final String? messengerName;
  final String? messengerPhone;
  final double? messengerRating;

  /// Lo que efectivamente costaron las compras (lo reporta el mensajero).
  final double? actualPurchaseCost;

  /// Calificación que puso el cliente (1-5), o null si no ha calificado.
  final int? rating;

  /// PIN de 4 dígitos que el cliente dicta al mandadero para recibir el
  /// encargo. En los mandados la custodia se prueba SOLO en la entrega: se
  /// recoge en establecimientos que no están registrados en la plataforma y no
  /// tendrían forma de dar un PIN.
  final String? deliveryPin;

  /// Foto, calificación, verificación y placa del mandadero asignado.
  /// Null mientras el mandado no tiene quién lo haga.
  final DriverCardInfo? driverCard;

  /// La búsqueda se agotó y nadie lo tomó: la pantalla deja de decir
  /// «buscando» y ofrece volver a buscar o cancelar.
  final bool sinRepartidor;

  bool get hasMessenger => messengerName != null;
  bool get isActive => status.isActive;
  bool get isRated => rating != null;
  bool get hasBudget => purchaseBudget != null && purchaseBudget! > 0;

  /// Total estimado a pagar: tarifa de servicio + presupuesto de compras.
  double get estimatedTotal =>
      serviceFee - couponDiscount + (purchaseBudget ?? 0);

  /// Total real (si ya se conoce el costo de compra).
  double get actualTotal =>
      serviceFee -
      couponDiscount +
      (actualPurchaseCost ?? purchaseBudget ?? 0);

  ErrandEntity copyWith({
    String? id,
    ErrandCategory? category,
    String? description,
    String? pickupAddress,
    String? dropoffAddress,
    double? serviceFee,
    double? purchaseBudget,
    ErrandStatus? status,
    DateTime? createdAt,
    String? notes,
    String? messengerName,
    String? messengerPhone,
    double? messengerRating,
    double? actualPurchaseCost,
    int? rating,
    String? deliveryPin,
    DriverCardInfo? driverCard,
    bool? sinRepartidor,
    double? dropoffLat,
    double? dropoffLng,
    double? couponDiscount,
    String? businessId,
    CancelacionInfo? cancelacion,
    /// Borra la ficha del conductor. Para cuando el servicio vuelve a buscar
    /// porque el conductor lo soltó: con el `??` de siempre, la ficha del que
    /// se fue seguiría en pantalla debajo de «Buscando conductor».
    bool sinConductor = false,
  }) =>
      ErrandEntity(
        id: id ?? this.id,
        category: category ?? this.category,
        description: description ?? this.description,
        pickupAddress: pickupAddress ?? this.pickupAddress,
        dropoffAddress: dropoffAddress ?? this.dropoffAddress,
        serviceFee: serviceFee ?? this.serviceFee,
        purchaseBudget: purchaseBudget ?? this.purchaseBudget,
        status: status ?? this.status,
        createdAt: createdAt ?? this.createdAt,
        notes: notes ?? this.notes,
        messengerName: sinConductor ? null : (messengerName ?? this.messengerName),
        messengerPhone: sinConductor ? null : (messengerPhone ?? this.messengerPhone),
        messengerRating: sinConductor ? null : (messengerRating ?? this.messengerRating),
        actualPurchaseCost: actualPurchaseCost ?? this.actualPurchaseCost,
        rating: rating ?? this.rating,
        deliveryPin: deliveryPin ?? this.deliveryPin,
        driverCard: sinConductor ? null : (driverCard ?? this.driverCard),
        sinRepartidor: sinRepartidor ?? this.sinRepartidor,
        dropoffLat: dropoffLat ?? this.dropoffLat,
        dropoffLng: dropoffLng ?? this.dropoffLng,
        couponDiscount: couponDiscount ?? this.couponDiscount,
        businessId: businessId ?? this.businessId,
        cancelacion: cancelacion ?? this.cancelacion,
      );
}

/// El estado del mandado según el servidor, o null si no se reconoce.
ErrandStatus? estadoDeMandado(String? raw) => switch (raw) {
      'searching' => ErrandStatus.searching,
      'accepted' => ErrandStatus.accepted,
      'shopping' => ErrandStatus.shopping,
      'on_the_way' => ErrandStatus.onTheWay,
      'delivered' => ErrandStatus.delivered,
      'cancelled' => ErrandStatus.cancelled,
      _ => null,
    };
