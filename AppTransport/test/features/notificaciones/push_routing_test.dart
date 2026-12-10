import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_driver/app/router/app_router.dart';
import 'package:nexum_driver/shared/services/push_routing.dart';

/// Una entrada mal puesta en esta tabla manda al conductor al sitio equivocado
/// justo cuando la notificación le pedía hacer algo, y con la mano en el
/// volante. Por eso se prueba.
void main() {
  group('a dónde lleva cada notificación', () {
    test('una solicitud lleva al home, que es donde se pinta la oferta', () {
      for (final t in [
        'trip_request', 'errand_request', 'order_request', 'intercity_request',
        // Cerró la app y hay un servicio cerca: el home lo reconecta solo.
        'servicio_cerca',
      ]) {
        expect(rutaDeNotificacion({'type': t}), AppRoutes.home, reason: t);
      }
    });

    test('los documentos llevan a resolverlos', () {
      // Es lo único que puede dejarlo sin trabajar: el kill-switch documental
      // lo saca del despacho. Llevarlo al home sería dejarlo adivinando.
      expect(rutaDeNotificacion({'type': 'document'}), AppRoutes.verification);
      expect(
        rutaDeNotificacion({'type': 'compliance_update'}),
        AppRoutes.verification,
      );
    });

    test('una cancelación lleva al home, NO al viaje activo', () {
      // El viaje ya no existe; `/active-trip` lo devolvería solo con una
      // pantalla vacía y parecería que la app se rompió.
      expect(rutaDeNotificacion({'type': 'trip_cancelled'}), AppRoutes.home);
    });

    test('los fletes llevan a sus fletes y el pago a la billetera', () {
      expect(
        rutaDeNotificacion({'type': 'freight_new'}),
        AppRoutes.driverFreights,
      );
      expect(rutaDeNotificacion({'type': 'payout'}), AppRoutes.wallet);
    });

    test('la reserva lleva al tablero, no al home', () {
      // Una reserva apartada hace días NO entró por el socket en esta sesión,
      // así que el home no la conoce: el botón de «Iniciar viaje» está en el
      // tablero. Mandarlo al home le dejaría la notificación sin salida.
      expect(
        rutaDeNotificacion({'type': 'reserva_recordatorio'}),
        AppRoutes.reservas,
      );
      expect(
        rutaDeNotificacion({'type': 'reserva_activa'}),
        AppRoutes.reservas,
      );
    });

    test('un puesto vendido lleva al manifiesto, no al home', () {
      // Reportado desde producción: se apartaba una van y el conductor no se
      // enteraba. Ahora llega el aviso, y tocarlo tiene que dejarlo donde
      // están el nombre del pasajero y dónde recogerlo — el home no sabe
      // nada de una salida publicada hace días.
      expect(
        rutaDeNotificacion({'type': 'pooled_booking', 'tripId': 'abc'}),
        AppRoutes.pooledTrips,
      );
    });

    test('un viaje por puestos publicado lleva al tablero donde se toma', () {
      // Reportado: «se solicita un servicio de taxi por puestos y no le sale a
      // ningún conductor». El aviso nuevo no sirve de nada si al tocarlo cae
      // en el inicio: el tablero vive en el cajón lateral, que es justo donde
      // el taxista no iba a mirar.
      expect(
        rutaDeNotificacion({'type': 'pooled_urban_new', 'tripId': 'xyz'}),
        AppRoutes.pooledTrips,
      );
    });

    test('un mensaje del chat no saca al conductor del viaje activo', () {
      // El chat de un viaje, pedido o mandado vive en el viaje activo, que ya
      // está abierto: navegar lo sacaría de la navegación.
      expect(
        rutaDeNotificacion(
          {'type': 'chat_message', 'servicio': 'errand', 'tripId': 'e1'},
        ),
        isNull,
      );
      expect(
        rutaDeNotificacion(
          {'type': 'chat_message', 'servicio': 'pooled', 'tripId': 'p1'},
        ),
        AppRoutes.pooledTrips,
      );
    });

    test('lo que no lleva a ningún sitio devuelve null, no el home', () {
      // Sacar al conductor de lo que estaba haciendo por un aviso que no le
      // pide nada es peor que no navegar.
      expect(rutaDeNotificacion({'type': 'safety_alert'}), isNull);
      expect(rutaDeNotificacion({'type': 'tipo_que_no_existe'}), isNull);
    });

    test('sin tipo no revienta', () {
      // El `data` viene de fuera; una notificación mal formada no puede tumbar
      // el arranque de la app.
      expect(rutaDeNotificacion(<String, dynamic>{}), isNull);
      expect(rutaDeNotificacion({'type': ''}), isNull);
      expect(rutaDeNotificacion({'type': 42}), isNull);
      expect(rutaDeNotificacion({'type': null}), isNull);
    });
  });

  // Al tocar el aviso de una solicitud se le pide al servidor que la vuelva a
  // mandar: la oferta viaja por el socket, no dentro del aviso.
  test('los avisos de solicitud se reconocen; los demás no', () {
    for (final t in [
      'trip_request',
      'errand_request',
      'order_request',
      'intercity_request',
      'servicio_cerca',
    ]) {
      expect(esAvisoDeOferta({'type': t}), isTrue, reason: t);
    }
    for (final t in ['trip_cancelled', 'document', 'chat_message', '']) {
      expect(esAvisoDeOferta({'type': t}), isFalse, reason: t);
    }
    expect(esAvisoDeOferta(const {}), isFalse);
  });
}
