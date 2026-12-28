import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_client/app/router/app_router.dart';
import 'package:nexum_client/core/services/push_routing.dart';

/// Si esta tabla se equivoca, el pasajero toca «Tu conductor llegó» y aterriza
/// en cualquier parte, con el taxi esperándolo en la puerta.
void main() {
  group('a dónde lleva cada notificación', () {
    test('el pedido de la mesa abre SU pantalla con el código de la carta', () {
      expect(
        rutaDeNotificacion({
          'type': 'mesa_ready',
          'orderId': 'ord1',
          'codigo': 'ABC123',
        }),
        '/carta/ABC123/pedido/ord1',
      );
      // Sin el código no se puede consultar: a la lista de pedidos del local.
      expect(
        rutaDeNotificacion({'type': 'mesa_preparing', 'orderId': 'ord1'}),
        '/pedidos-en-el-local',
      );
    });

    test('el viaje por puestos lleva a SU pantalla; sin id, a la lista', () {
      for (final t in [
        'pooled_urban_tomado',
        'pooled_urban_iniciado',
        'pooled_urban_terminado',
        'pooled_urban_cancelado',
      ]) {
        expect(
          rutaDeNotificacion({'type': t, 'tripId': 'p1'}),
          '/puesto-urbano/viaje/p1',
        );
        expect(rutaDeNotificacion({'type': t}), AppRoutes.puestoUrbano);
      }
    });

    test('el viaje en curso lleva al seguimiento, con su id', () {
      const id = 'trip_abc123';
      for (final t in ['trip_accepted', 'trip_arrived', 'trip_in_progress']) {
        expect(
          rutaDeNotificacion({'type': t, 'tripId': id}),
          AppRoutes.transportTrackingPath(id),
          reason: t,
        );
      }
    });

    test('sin tripId cae al home en vez de romper la ruta paramétrica', () {
      // `/transport/tracking/:id` sin id no existe: navegar ahí dejaría al
      // usuario en una pantalla de error por una notificación mal formada.
      expect(rutaDeNotificacion({'type': 'trip_arrived'}), AppRoutes.home);
      expect(
        rutaDeNotificacion({'type': 'trip_arrived', 'tripId': ''}),
        AppRoutes.home,
      );
    });

    // «¿Todo bien en tu viaje?»: al seguimiento CON la pregunta abierta. Si
    // solo llevara al seguimiento, el pasajero tendría que buscar dónde
    // contestar justo cuando algo puede estar mal.
    test('el «¿Todo bien?» abre el seguimiento con la pregunta', () {
      expect(
        rutaDeNotificacion({'type': 'safety_check', 'tripId': 't1'}),
        '${AppRoutes.transportTrackingPath('t1')}?revisar=1',
      );
      expect(rutaDeNotificacion({'type': 'safety_check'}), AppRoutes.home);
    });

    test('un viaje terminado NO lleva al seguimiento', () {
      // No tiene nada que enseñar y el mapa saldría congelado.
      for (final t in ['trip_completed', 'trip_cancelled', 'trip_no_driver']) {
        expect(rutaDeNotificacion({'type': t, 'tripId': 'x'}), AppRoutes.home,
            reason: t);
      }
    });

    test('el pedido en curso lleva a su detalle; el entregado, al home', () {
      expect(
        rutaDeNotificacion({'type': 'order_in_transit', 'orderId': 'o1'}),
        AppRoutes.orderPath('o1'),
      );
      expect(
        rutaDeNotificacion({'type': 'order_delivered', 'orderId': 'o1'}),
        AppRoutes.home,
      );
    });

    test('mandados, intermunicipal y fletes van a los suyos', () {
      expect(
        rutaDeNotificacion({'type': 'errand_accepted'}),
        AppRoutes.errandStatus,
      );
      expect(
        rutaDeNotificacion({'type': 'errand_delivered', 'errandId': 'e1'}),
        '${AppRoutes.errandStatus}?id=e1',
      );
      expect(
        rutaDeNotificacion({'type': 'intercity_update'}),
        AppRoutes.intercityStatus,
      );
      expect(
        rutaDeNotificacion({'type': 'freight_completed'}),
        AppRoutes.freight,
      );
    });

    test('el recordatorio de la reserva lleva al seguimiento de SU viaje', () {
      // Ahí se ve la hora reservada, el conductor que la apartó y el punto de
      // recogida: lo que el pasajero quiere comprobar al leer «tu viaje es a
      // las 6:00». Sin tripId se cae al home en vez de romper la ruta.
      expect(
        rutaDeNotificacion({'type': 'reserva_recordatorio', 'tripId': 't1'}),
        AppRoutes.transportTrackingPath('t1'),
      );
      expect(
        rutaDeNotificacion({'type': 'reserva_recordatorio'}),
        AppRoutes.home,
      );
    });

    test('un mensaje del chat lleva a la pantalla de SU servicio', () {
      // Ahí está el botón del chat con el contador de no leídos.
      expect(
        rutaDeNotificacion(
            {'type': 'chat_message', 'servicio': 'envio', 'tripId': 't1'}),
        AppRoutes.transportTrackingPath('t1'),
      );
      expect(
        rutaDeNotificacion(
            {'type': 'chat_message', 'servicio': 'errand', 'tripId': 'e1'}),
        AppRoutes.errandStatus,
      );
      expect(
        rutaDeNotificacion({
          'type': 'chat_message',
          'servicio': 'order',
          'tripId': 'o1',
          'orderId': 'o1',
        }),
        AppRoutes.orderPath('o1'),
      );
      expect(
        rutaDeNotificacion(
            {'type': 'chat_message', 'servicio': 'pooled', 'tripId': 'p1'}),
        AppRoutes.puestoViajePath('p1'),
      );
      // Sin id no se puede armar la ruta: al inicio, nunca una ruta rota.
      expect(rutaDeNotificacion({'type': 'chat_message', 'servicio': 'trip'}),
          AppRoutes.home);
    });

    test('los avisos de un servicio en curso abren ESE servicio', () {
      for (final t in ['trip_searching', 'trip_reassigning', 'trip_reservado']) {
        expect(
          rutaDeNotificacion({'type': t, 'tripId': 't1'}),
          AppRoutes.transportTrackingPath('t1'),
          reason: t,
        );
      }
      for (final t in ['order_at_hub', 'order_reassigning']) {
        expect(
          rutaDeNotificacion({'type': t, 'orderId': 'o1'}),
          AppRoutes.orderPath('o1'),
          reason: t,
        );
      }
      expect(
        rutaDeNotificacion({'type': 'errand_eta', 'errandId': 'e1'}),
        AppRoutes.errandStatus,
      );
    });

    test('lo desconocido devuelve null y no mueve al usuario', () {
      expect(rutaDeNotificacion({'type': 'promo_del_mes'}), isNull);
      expect(rutaDeNotificacion(<String, dynamic>{}), isNull);
      expect(rutaDeNotificacion({'type': 7}), isNull);
    });
  });
}
