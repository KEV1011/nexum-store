import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_client/core/network/api_client.dart';
import 'package:nexum_client/core/widgets/app_snackbar.dart';
import 'package:nexum_client/features/transport/presentation/screens/trip_chat_screen.dart';
import 'package:nexum_client/shared/services/contacto_servicio.dart';
import 'package:nexum_client/shared/services/transport_ws_service.dart';
import 'package:nexum_client/shared/widgets/barra_contacto.dart';
import 'package:nexum_client/shared/widgets/hoja_contacto.dart';

/// El renglón para escribirle o llamar a quien trae el servicio, con el
/// contador de mensajes sin leer.
///
/// Lo usan el viaje, el envío, el mandado y el pedido: hablan por el mismo canal
/// (`TransportWsService`) y por el mismo hilo del servidor.
///
/// El contador sube con los mensajes que el servidor le entrega a quien NO
/// tiene el chat abierto: sin él, el mandadero escribe desde la tienda «no hay
/// de esa marca» y nadie se entera.
class ContactoDelServicio extends ConsumerStatefulWidget {
  const ContactoDelServicio({
    required this.tipo,
    required this.servicioId,
    required this.nombre,
    required this.rol,
    super.key,
  });

  /// `trip` | `order` | `errand`.
  final String tipo;

  /// El id del servicio: es también el del chat.
  final String servicioId;
  final String? nombre;

  /// «repartidor», «conductor», «mensajero»: lo que se dice sin nombre.
  final String rol;

  @override
  ConsumerState<ContactoDelServicio> createState() =>
      _ContactoDelServicioState();
}

class _ContactoDelServicioState extends ConsumerState<ContactoDelServicio> {
  StreamSubscription<TripChatEvent>? _sub;
  int _sinLeer = 0;

  @override
  void initState() {
    super.initState();
    // El contador vive de esta conexión. En el viaje y el mandado ya está
    // abierta; en el pedido no (ese usa la suya), así que se abre aquí. Es la
    // misma conexión que usará el chat: abrirla no cuesta una segunda.
    unawaited(TransportWsService().connect());
    _sub = TransportWsService().tripChatEvents.listen((event) {
      if (!mounted) return;
      final msg = event.message;
      if (msg == null) return;
      if (event.tripId != null && event.tripId != widget.servicioId) return;
      // Solo los mensajes del otro lado (no los propios). El servidor marca
      // los del pasajero con senderRole 'client'.
      if ((msg['senderRole'] as String?) == 'client') return;
      setState(() => _sinLeer++);
      AppSnackbar.showInfo(
        context,
        'Nuevo mensaje de ${widget.nombre ?? 'tu ${widget.rol}'}',
      );
    });
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  void _llamar() => mostrarHojaContacto(
        context,
        cargar: () => pedirContacto(
          ref.read(apiClientProvider),
          ruta: '/client',
          tipo: widget.tipo,
          id: widget.servicioId,
        ),
      );

  @override
  Widget build(BuildContext context) {
    final primerNombre = widget.nombre?.trim().split(RegExp(r'\s+')).first ?? '';
    return BarraContacto(
      texto: primerNombre.isEmpty
          ? 'Escríbele a tu ${widget.rol}'
          : 'Escríbele a $primerNombre',
      noLeidos: _sinLeer,
      onLlamar: _llamar,
      onEscribir: () {
        setState(() => _sinLeer = 0);
        Navigator.of(context).push(
          MaterialPageRoute<void>(
            builder: (_) => TripChatScreen(
              tripId: widget.servicioId,
              peerName: widget.nombre ??
                  '${widget.rol[0].toUpperCase()}${widget.rol.substring(1)}',
              onLlamar: _llamar,
            ),
          ),
        );
      },
    );
  }
}
