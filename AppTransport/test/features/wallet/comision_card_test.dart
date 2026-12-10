import 'package:flutter_test/flutter_test.dart';
import 'package:nexum_driver/app/router/app_router.dart';
import 'package:nexum_driver/features/wallet/presentation/widgets/comision_card.dart';
import 'package:nexum_driver/shared/services/push_routing.dart';

void main() {
  test('lee el estado del cobro y los datos de pago que manda el servidor', () {
    final c = CobroComision.fromJson({
      'deudaTotal': 9000,
      'aPagarHoy': 6000,
      'acumuladoHoy': 3000,
      'enRevision': 2000,
      'fase': 'ventana-abierta',
      'mensaje': 'Paga ahora',
      'ventana': 'Al día siguiente, de 8:00 a 10:00 a. m.',
      'pago': {'llaveBreb': '@PLATA3243144665', 'nequi': '3243144665'},
      'pagos': [
        {'amount': 2000, 'method': 'nequi', 'status': 'REPORTED'},
        'basura',
      ],
    });
    expect(c.llaveBreb, '@PLATA3243144665');
    expect(c.nequi, '3243144665');
    expect(c.porReportar, 7000);
    expect(c.urgente, isTrue);
    expect(c.pagos, hasLength(1)); // uno ilegible no tumba la tarjeta
    expect(c.pagos.first.estadoLegible, 'En revisión');
  });

  test('sin datos no inventa deuda', () {
    final c = CobroComision.fromJson(const {});
    expect(c.debeAlgo, isFalse);
    expect(c.porReportar, 0);
  });

  test('el aviso de la comisión lleva a la billetera', () {
    expect(rutaDeNotificacion({'type': 'comision'}), AppRoutes.wallet);
  });
}
