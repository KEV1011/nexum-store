import 'package:flutter/material.dart';
import 'package:nexum_driver/app/theme/app_colors.dart';
import 'package:nexum_driver/app/theme/adaptive_colors.dart';
import 'package:nexum_driver/core/constants/app_constants.dart';
import 'package:nexum_driver/core/utils/currency_formatter.dart';
import 'package:nexum_driver/features/active_trip/domain/entities/active_trip_entity.dart';
import 'package:nexum_driver/app/theme/contraste.dart';

/// Tarjeta inferior para el estado (c): viaje en curso hacia el destino.
///
/// Muestra: destino, tarifa acumulada en tiempo real, tiempo/distancia estimada
/// y CTA "Finalizar viaje" con diálogo de confirmación.
class TripInProgressCard extends StatelessWidget {
  const TripInProgressCard({
    super.key,
    required this.trip,
    required this.acciones,
    this.routeProgress = 0.0,
    this.onFinishTrip,
    this.onNoRecibe,
  });

  final ActiveTripEntity trip;

  /// Contacto y acciones del servicio (ver `acciones_servicio.dart`).
  final Widget acciones;
  final double routeProgress;
  final VoidCallback? onFinishTrip;

  /// «El cliente no recibe». Solo en pedidos y mandados: null lo esconde.
  final VoidCallback? onNoRecibe;

  String get _rotuloDePago {
    final r = trip.request;
    if (!r.isDelivery) return 'El pasajero paga';
    // En una compra el cliente paga ADEMÁS lo del recibo: decir solo el
    // servicio haría que el mensajero cobrara de menos.
    final compra = !r.isOrder && (r.errand?.category.usuallyBuys ?? false);
    return compra ? 'Servicio, aparte de la compra' : 'El cliente paga';
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final remainingMinutes =
        (trip.request.durationMinutes - trip.elapsedTripMinutes)
            .clamp(0, trip.request.durationMinutes);
    final distanceKm = trip.request.distanceKm;

    return Container(
      decoration: BoxDecoration(
        color: context.surfaceColor,
        borderRadius: const BorderRadius.vertical(
          top: Radius.circular(AppConstants.radiusXLarge),
        ),
        boxShadow: const [
          BoxShadow(
            color: AppColors.shadow,
            blurRadius: 16,
            offset: Offset(0, -4),
          ),
        ],
      ),
      padding: const EdgeInsets.fromLTRB(
        AppConstants.spacingM,
        AppConstants.spacingM,
        AppConstants.spacingM,
        AppConstants.spacingL,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // ── Route progress bar ───────────────────────────────────────────
          TweenAnimationBuilder<double>(
            tween: Tween(begin: 0.0, end: routeProgress),
            duration: const Duration(milliseconds: 700),
            curve: Curves.easeOut,
            builder: (_, value, __) => ClipRRect(
              borderRadius: BorderRadius.circular(4),
              child: LinearProgressIndicator(
                value: value,
                semanticsLabel: 'Avance del trayecto',
                backgroundColor: context.outlineColor,
                valueColor:
                    const AlwaysStoppedAnimation<Color>(AppColors.primary),
                minHeight: 4,
              ),
            ),
          ),

          const SizedBox(height: AppConstants.spacingM),

          // ── Paradas acordadas ────────────────────────────────────────────
          //
          // Van ANTES del destino porque van antes en la carretera. Se
          // enseñaban solo en la tarjeta de la oferta: al aceptar
          // desaparecían y el conductor tenía que acordarse de tres desvíos
          // que el pasajero ya pagó. Numeradas igual que en el mapa.
          if (trip.request.stops.isNotEmpty) ...[
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Icon(
                  Icons.alt_route_rounded,
                  color: AppColors.warning,
                  size: 22,
                ),
                const SizedBox(width: AppConstants.spacingS),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        trip.request.stops.length == 1
                            ? 'Pasa por 1 parada'
                            : 'Pasa por ${trip.request.stops.length} paradas',
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: context.textSecondaryColor,
                          letterSpacing: 0.5,
                        ),
                      ),
                      const SizedBox(height: 2),
                      for (final (i, p) in trip.request.stops.indexed)
                        Text(
                          '${i + 1}. ${p.nombre}',
                          style: theme.textTheme.bodyMedium?.copyWith(
                            fontWeight: FontWeight.w600,
                            color: context.textPrimaryColor,
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: AppConstants.spacingM),
          ],

          // ── Destination row ──────────────────────────────────────────────
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Icon(
                Icons.location_on_rounded,
                color: AppColors.destinationMarker,
                size: 22,
              ),
              const SizedBox(width: AppConstants.spacingS),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Destino',
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: context.textSecondaryColor,
                        letterSpacing: 0.5,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      trip.request.destination.address,
                      style: theme.textTheme.bodyMedium?.copyWith(
                        fontWeight: FontWeight.w600,
                        color: context.textPrimaryColor,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),

          const SizedBox(height: AppConstants.spacingM),
          acciones,
          const SizedBox(height: AppConstants.spacingM),

          // ── Lo que paga el pasajero ──────────────────────────────────────
          //
          // Es EL MISMO número que ve el pasajero en su app, y sale del
          // servidor: viene en la oferta (`estimatedFare`), calculado con la
          // tarifa vigente —el decreto municipal cuando es un taxi—.
          //
          // Antes aquí se pintaba `accumulatedFare`, que la app calculaba SOLA
          // con `FareCalculator` y un temporizador cada 30 s. Eran dos fórmulas
          // distintas para el mismo viaje: el pasajero veía 6.350 y el
          // conductor 5.020, con los mismos kilómetros y los mismos minutos. Al
          // final de la carrera esos dos números enfrentados no los arregla
          // nadie, y el que manda es el del servidor.
          //
          // Lo que el conductor GANA no se estima aquí a ojo: lo liquida el
          // servidor al completar y llega con el desglose (neto y comisión) a
          // la pantalla de resumen.
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Expanded(
                child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    _rotuloDePago,
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: context.textSecondaryColor,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    CurrencyFormatter.format(trip.request.estimatedFare),
                    style: TextStyle(
                      fontSize: 22,
                      fontWeight: FontWeight.w800,
                      color: AppColors.primary,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                  // En la puerta es donde se cobra: con un cupón, el número de
                  // arriba no es lo que hay que pedirle al cliente.
                  if (trip.request.avisoDePago != null) ...[
                    const SizedBox(height: 2),
                    Text(
                      trip.request.avisoDePago!,
                      style: theme.textTheme.bodySmall?.copyWith(
                        fontWeight: FontWeight.w700,
                        color: context.textPrimaryColor,
                      ),
                    ),
                  ],
                  const SizedBox(height: 2),
                  Text(
                    'Tu ganancia se liquida al terminar',
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: context.textSecondaryColor,
                    ),
                  ),
                ],
                ),
              ),
              const SizedBox(width: AppConstants.spacingS),

              // Un mandado no trae distancia: con cero decía «Llegando» y
              // «0.0 km» recién salido de la tienda.
              if (distanceKm > 0)
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  _StatChip(
                    icon: Icons.access_time_rounded,
                    label: remainingMinutes <= 0
                        ? 'Llegando'
                        : '~$remainingMinutes min',
                    color: AppColors.info,
                  ),
                  const SizedBox(height: 4),
                  _StatChip(
                    icon: Icons.route_rounded,
                    label: '${distanceKm.toStringAsFixed(1)} km',
                    color: AppColors.secondary,
                  ),
                ],
              ),
            ],
          ),

          const SizedBox(height: AppConstants.spacingM),

          // ── CTA: Finalizar viaje ─────────────────────────────────────────
          SizedBox(
            width: double.infinity,
            height: 52,
            child: ElevatedButton(
              onPressed: () => _confirmFinish(context),
              style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.primary,
                foregroundColor: colorDeTextoSobre(AppColors.primary),
                shape: RoundedRectangleBorder(
                  borderRadius:
                      BorderRadius.circular(AppConstants.radiusMedium),
                ),
                elevation: 2,
              ),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  const Icon(Icons.flag_rounded, size: 20),
                  const SizedBox(width: AppConstants.spacingS),
                  Text(
                    trip.request.isDelivery
                        ? 'Finalizar entrega'
                        : 'Finalizar viaje',
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.bold,
                      letterSpacing: 0.5,
                    ),
                  ),
                ],
              ),
            ),
          ),
          if (onNoRecibe != null)
            Center(
              child: TextButton(
                onPressed: onNoRecibe,
                child: Text(
                  'El cliente no recibe',
                  style: TextStyle(
                    color: context.textSecondaryColor,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }

  Future<void> _confirmFinish(BuildContext context) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(
          trip.request.isDelivery
              ? '¿Finalizar la entrega?'
              : '¿Finalizar el viaje?',
        ),
        content: Text(
          '¿Has llegado al destino?\n\n${trip.request.destination.address}',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancelar'),
          ),
          ElevatedButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            style: ElevatedButton.styleFrom(
              backgroundColor: AppColors.primary,
              foregroundColor: colorDeTextoSobre(AppColors.primary),
            ),
            child: const Text('Confirmar'),
          ),
        ],
      ),
    );

    if (confirmed == true) {
      onFinishTrip?.call();
    }
  }
}

// ── _StatChip ─────────────────────────────────────────────────────────────────

class _StatChip extends StatelessWidget {
  const _StatChip({
    required this.icon,
    required this.label,
    required this.color,
  });

  final IconData icon;
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, size: 14, color: color),
        const SizedBox(width: 4),
        Text(
          label,
          style: TextStyle(
            fontSize: 13,
            fontWeight: FontWeight.w600,
            color: color,
          ),
        ),
      ],
    );
  }
}
