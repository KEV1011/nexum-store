import 'package:flutter/material.dart';
import 'package:nexum_driver/core/network/dio_client.dart';
import 'package:nexum_driver/features/trip_requests/domain/entities/trip_request_entity.dart';
import 'package:nexum_driver/shared/services/contacto_servicio.dart';
import 'package:nexum_driver/shared/widgets/hoja_contacto.dart';

/// Cómo llama el servidor a este servicio. Un pedido también lleva `errand`
/// (el detalle de la compra), así que el pedido se mira PRIMERO.
({String tipo, String id}) servicioDe(TripRequestEntity r) => (
      tipo: r.isOrder ? 'order' : (r.isErrand ? 'errand' : 'trip'),
      id: r.orderId ?? r.id,
    );

/// Abre la hoja con el teléfono del cliente (y del local, en un pedido).
Future<void> llamarEnServicio(BuildContext context, TripRequestEntity r) {
  final s = servicioDe(r);
  return mostrarHojaContacto(
    context,
    cargar: () => pedirContacto(
      DioClient().dio,
      ruta: '/driver',
      tipo: s.tipo,
      id: s.id,
    ),
  );
}
