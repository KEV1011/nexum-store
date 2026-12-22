// El domicilio real de un pedido, calculado apenas se sabe la dirección.
//
// Con el cobro por distancia el domicilio depende de a dónde va el pedido. Si
// la pantalla enseñara primero un valor fijo y luego el calculado, el cliente
// vería un precio que cambia solo — y lo leería como un cobro de más. Aquí se
// pregunta al servidor (la MISMA función con la que cobra la caja) en cuanto
// hay dirección, y mientras tanto se dice «Calculando…», nunca un número.

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_client/features/businesses/domain/entities/business_entity.dart';
import 'package:nexum_client/features/cart/data/envio_api.dart';

typedef ConsultaDomicilio = ({String businessId, double? lat, double? lng});

final domicilioCotizadoProvider = FutureProvider.autoDispose
    .family<CotizacionEnvio?, ConsultaDomicilio>((ref, q) async {
      if (q.lat == null || q.lng == null) return null;
      return ref
          .read(envioApiProvider)
          .cotizar(businessId: q.businessId, lat: q.lat, lng: q.lng);
    });

/// Qué enseñar en el renglón «Domicilio»: el valor, o por qué todavía no hay.
class DomicilioAMostrar {
  const DomicilioAMostrar(this.valor, this.nota, {this.motivo});

  /// Null = todavía no se sabe; entonces se enseña [nota].
  final double? valor;
  final String? nota;

  /// Por qué no se puede entregar ahí, completo.
  final String? motivo;
}

/// Decide el renglón del domicilio. Con tarifa fija (el local no cobra por
/// distancia) el valor del local ya es el real y se enseña tal cual.
DomicilioAMostrar domicilioAMostrar(
  BusinessEntity? negocio,
  AsyncValue<CotizacionEnvio?> cotizacion, {
  bool estudiante = false,
}) {
  if (negocio == null) return const DomicilioAMostrar(0, null);
  if (!negocio.domicilioDesde) {
    return DomicilioAMostrar(negocio.deliveryFee, null);
  }
  return cotizacion.when(
    loading: () => const DomicilioAMostrar(null, 'Calculando…'),
    error: (_, __) =>
        const DomicilioAMostrar(null, 'Se calcula con tu dirección'),
    data: (q) {
      if (q == null) {
        return const DomicilioAMostrar(null, 'Se calcula con tu dirección');
      }
      if (!q.puedePedir) {
        return DomicilioAMostrar(null, 'Revisa tu dirección', motivo: q.rechazo);
      }
      return DomicilioAMostrar(
        estudiante ? q.deliveryFeeEstudiante ?? q.deliveryFee : q.deliveryFee,
        null,
      );
    },
  );
}
