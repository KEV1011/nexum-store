import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/core/network/api_client.dart';
import 'package:nexum_client/shared/services/contacto_servicio.dart';
import 'package:nexum_client/shared/widgets/hoja_contacto.dart';

/// Botón de llamar a quien trae el servicio. Va al lado del [BotonChat].
class BotonLlamar extends ConsumerWidget {
  const BotonLlamar({
    required this.tipo,
    required this.servicioId,
    required this.tooltip,
    super.key,
  });

  /// `trip` | `order` | `errand`.
  final String tipo;
  final String servicioId;
  final String tooltip;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return IconButton(
      style: IconButton.styleFrom(
        backgroundColor: AppColors.primaryContainer,
        foregroundColor: AppColors.primaryDim,
      ),
      tooltip: tooltip,
      icon: const Icon(Icons.call_rounded),
      onPressed: () => mostrarHojaContacto(
        context,
        cargar: () => pedirContacto(
          ref.read(apiClientProvider),
          ruta: '/client',
          tipo: tipo,
          id: servicioId,
        ),
      ),
    );
  }
}
