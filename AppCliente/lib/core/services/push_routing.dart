/// A qué pantalla lleva cada notificación cuando el pasajero la toca.
///
/// Hasta ahora no llevaba a ninguna: la app registraba los mensajes de FCM pero
/// no escuchaba `onMessageOpenedApp` ni `getInitialMessage`. Tocar «Tu conductor
/// llegó» abría la app donde se hubiera quedado, y el pasajero tenía que
/// buscarse el viaje solo, con el taxi esperando en la puerta.
///
/// Vive suelto y probado porque es una tabla de decisiones: se lee entera de un
/// vistazo y una entrada mal puesta deja al usuario perdido justo cuando la
/// notificación le pedía que hiciera algo.
library;

import 'package:nexum_client/app/router/app_router.dart';

/// La ruta para un `data` de FCM, o null si esa notificación no lleva a ningún
/// sitio concreto (la app se queda donde está).
String? rutaDeNotificacion(Map<String, dynamic> data) {
  final tipo = data['type'];
  if (tipo is! String || tipo.isEmpty) return null;

  final tripId = data['tripId'];
  final orderId = data['orderId'];

  switch (tipo) {
    // El viaje en curso: al seguimiento, que es donde está el mapa, el
    // conductor y el estado. Sin `tripId` no se puede armar la ruta —es
    // paramétrica— así que se cae al home en vez de romper la navegación.
    case 'trip_accepted':
    case 'trip_arrived':
    case 'trip_in_progress':
    case 'trip_searching':
    case 'trip_reassigning':
    case 'trip_reservado':
    case 'trip_reserva_liberada':
      return tripId is String && tripId.isNotEmpty
          ? AppRoutes.transportTrackingPath(tripId)
          : AppRoutes.home;

    // «¿Todo bien en tu viaje?» tras una detención o un desvío: al seguimiento
    // con la pregunta abierta, que es lo que la notificación pide contestar.
    case 'safety_check':
      return tripId is String && tripId.isNotEmpty
          ? '${AppRoutes.transportTrackingPath(tripId)}?revisar=1'
          : AppRoutes.home;

    // Ya terminó: el seguimiento de un viaje cerrado no tiene nada que enseñar.
    case 'trip_completed':
    case 'trip_cancelled':
    case 'trip_no_driver':
      return AppRoutes.home;

    // «Tu viaje es a las 6:00», media hora antes. Al seguimiento: ahí se ve la
    // hora reservada, el conductor que apartó y el punto de recogida, que es
    // lo que el pasajero quiere comprobar al leerlo.
    case 'reserva_recordatorio':
      return tripId is String && tripId.isNotEmpty
          ? AppRoutes.transportTrackingPath(tripId)
          : AppRoutes.home;

    // Mensaje nuevo en el chat del servicio: a la pantalla de ESE servicio,
    // que es donde está el botón del chat con su contador. Sin id se cae al
    // inicio en vez de romper la ruta paramétrica.
    case 'chat_message':
      final servicio = data['servicio'];
      final ok = tripId is String && tripId.isNotEmpty;
      switch (servicio) {
        case 'errand':
          return AppRoutes.errandStatus;
        case 'order':
          return orderId is String && orderId.isNotEmpty
              ? AppRoutes.orderPath(orderId)
              : AppRoutes.home;
        case 'pooled':
          return ok ? AppRoutes.puestoViajePath(tripId) : AppRoutes.puestoUrbano;
        default:
          return ok ? AppRoutes.transportTrackingPath(tripId) : AppRoutes.home;
      }

    // Debe un servicio que no recibió, o ya quedó al día.
    case 'saldo_pendiente':
      return AppRoutes.saldoPendiente;

    case 'order_no_cancelado':
    case 'order_accepted':
    case 'order_preparing':
    case 'order_ready':
    case 'order_in_transit':
    case 'order_eta':
    case 'order_reassigning':
    case 'order_intercity_transit':
    case 'order_at_hub':
    case 'order_no_driver_hub':
      return orderId is String && orderId.isNotEmpty
          ? AppRoutes.orderPath(orderId)
          : AppRoutes.home;

    case 'order_delivered':
    case 'order_cancelled':
    case 'order_no_driver':
      return AppRoutes.home;

    // El pedido hecho en la mesa con la app: a SU pantalla, con el código de
    // la carta, que es lo que la ruta necesita para consultarlo.
    case 'mesa_preparing':
    case 'mesa_ready':
      final codigo = data['codigo'];
      return orderId is String &&
              orderId.isNotEmpty &&
              codigo is String &&
              codigo.isNotEmpty
          ? AppRoutes.mesaPedidoPath(codigo, orderId)
          : AppRoutes.pedidosMesa;

    // Entregado ya no es el mandado activo: sin su id la pantalla no tendría
    // qué abrir y las estrellas que pide el aviso no saldrían.
    case 'errand_delivered':
      final id = data['errandId'];
      return id is String && id.isNotEmpty
          ? '${AppRoutes.errandStatus}?id=${Uri.encodeQueryComponent(id)}'
          : AppRoutes.errandStatus;

    case 'errand_accepted':
    case 'errand_eta':
    case 'errand_reassigning':
    case 'errand_cancelled':
    case 'errand_no_driver':
      return AppRoutes.errandStatus;

    // Viaje por puestos urbano: lo tomó un taxista, arrancó, terminó (para
    // calificar) o se canceló. Todos a SU pantalla, que es donde se ve el
    // estado, el mapa y el chat; sin id, a la lista de viajes por puestos.
    case 'pooled_urban_tomado':
    case 'pooled_urban_iniciado':
    case 'pooled_urban_terminado':
    case 'pooled_urban_cancelado':
      return tripId is String && tripId.isNotEmpty
          ? AppRoutes.puestoViajePath(tripId)
          : AppRoutes.puestoUrbano;

    // Viaje por puestos urbano: lo tomó un taxista, arrancó, terminó (para
    // calificar) o se canceló. Todos a SU pantalla, que es donde se ve el
    // estado, el mapa y el chat; sin id, a la lista de viajes por puestos.
    case 'pooled_urban_tomado':
    case 'pooled_urban_iniciado':
    case 'pooled_urban_terminado':
    case 'pooled_urban_cancelado':
      return tripId is String && tripId.isNotEmpty
          ? AppRoutes.puestoViajePath(tripId)
          : AppRoutes.puestoUrbano;

    case 'intercity_update':
    case 'intercity_cancelled':
    case 'intercity_no_driver':
      return AppRoutes.intercityStatus;

    case 'freight_accepted':
    case 'freight_in_progress':
    case 'freight_completed':
    case 'freight_reopened':
    case 'freight_cancelled':
      return AppRoutes.freight;

    default:
      return null;
  }
}
