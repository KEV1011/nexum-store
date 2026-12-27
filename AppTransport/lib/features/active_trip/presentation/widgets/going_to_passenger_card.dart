import 'package:flutter/material.dart';
import 'package:nexum_driver/shared/widgets/nota_del_pasajero.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_driver/app/theme/app_colors.dart';
import 'package:nexum_driver/app/theme/adaptive_colors.dart';
import 'package:nexum_driver/core/constants/app_constants.dart';
import 'package:nexum_driver/features/active_trip/domain/entities/active_trip_entity.dart';
import 'package:nexum_driver/features/trip_requests/domain/entities/passenger_entity.dart';
import 'package:nexum_driver/app/theme/contraste.dart';

/// Tarjeta inferior para el estado (a): conductor yendo al punto de recogida.
///
/// Para envíos: muestra el restaurante/local como destino de recogida.
/// Para transporte: muestra al pasajero.
class GoingToPassengerCard extends ConsumerWidget {
  const GoingToPassengerCard({
    super.key,
    required this.trip,
    required this.acciones,
    this.routeProgress = 0.0,
    this.isEnvios = false,
    this.onArrived,
    this.onCancelled,
  });

  final ActiveTripEntity trip;

  /// Contacto y acciones del servicio (ver `acciones_servicio.dart`).
  final Widget acciones;
  final double routeProgress;
  final bool isEnvios;
  final VoidCallback? onArrived;
  final VoidCallback? onCancelled;

  String get _que => isEnvios ? 'entrega' : 'viaje';

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final passenger = trip.request.passenger;
    final theme = Theme.of(context);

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
                semanticsLabel:
                    isEnvios ? 'Avance hacia el local' : 'Avance hacia el pasajero',
                backgroundColor: context.outlineColor,
                valueColor: const AlwaysStoppedAnimation<Color>(
                  AppColors.primary,
                ),
                minHeight: 4,
              ),
            ),
          ),

          const SizedBox(height: AppConstants.spacingM),

          // ── Info row (passenger OR business) ─────────────────────────────
          if (isEnvios)
            _EnviosPickupInfo(trip: trip, theme: theme)
          else
            _PassengerInfo(
              passenger: passenger,
              theme: theme,
            ),

          const SizedBox(height: AppConstants.spacingM),
          acciones,
          const SizedBox(height: AppConstants.spacingM),

          // Lo que el pasajero escribió para encontrarlo. Va encima de la
          // dirección porque suele corregirla («la entrada es por la otra
          // calle»).
          if (!isEnvios && trip.request.passengerNote != null) ...[
            NotaDelPasajero(nota: trip.request.passengerNote!),
            const SizedBox(height: AppConstants.spacingM),
          ],

          // ── Pickup address ───────────────────────────────────────────────
          if (!isEnvios) ...[
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Icon(
                Icons.radio_button_checked,
                color: AppColors.primary,
                size: 20,
              ),
              const SizedBox(width: AppConstants.spacingS),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Punto de recogida',
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: context.textSecondaryColor,
                        letterSpacing: 0.5,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      trip.request.origin.address,
                      style: theme.textTheme.bodyMedium?.copyWith(
                        fontWeight: FontWeight.w600,
                        color: context.textPrimaryColor,
                      ),
                    ),
                    if (trip.request.origin.reference != null) ...[
                      const SizedBox(height: 2),
                      Text(
                        trip.request.origin.reference!,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: context.textSecondaryColor,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: AppConstants.spacingS),
          ],

          // ── Cancel button (text) ─────────────────────────────────────────
          Center(
            child: TextButton(
              onPressed: () => _confirmCancel(context, ref),
              style: TextButton.styleFrom(
                foregroundColor: AppColors.error,
              ),
              child: Text(
                'Cancelar $_que',
                style: const TextStyle(
                  fontWeight: FontWeight.w600,
                  fontSize: 14,
                ),
              ),
            ),
          ),

          const SizedBox(height: AppConstants.spacingS),

          // ── CTA ──────────────────────────────────────────────────────────
          SizedBox(
            width: double.infinity,
            height: 52,
            child: ElevatedButton.icon(
              onPressed: onArrived,
              icon: Icon(
                isEnvios
                    ? Icons.storefront_rounded
                    : Icons.location_on_rounded,
                size: 20,
              ),
              style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.primary,
                foregroundColor: colorDeTextoSobre(AppColors.primary),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(
                    AppConstants.radiusMedium,
                  ),
                ),
                elevation: 2,
              ),
              label: Text(
                isEnvios
                    ? 'Llegué al local'
                    : 'He llegado',
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.bold,
                  letterSpacing: 0.5,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _confirmCancel(BuildContext context, WidgetRef ref) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('¿Cancelar $_que?'),
        content: const Text(
          'Si cancelas, la solicitud será devuelta y podrías recibir una penalización.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('No, continuar'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            style: TextButton.styleFrom(foregroundColor: AppColors.error),
            child: const Text('Sí, cancelar'),
          ),
        ],
      ),
    );

    if (confirmed == true) {
      onCancelled?.call();
    }
  }
}

// ── _PassengerInfo ────────────────────────────────────────────────────────────

class _PassengerInfo extends StatelessWidget {
  const _PassengerInfo({
    required this.passenger,
    required this.theme,
  });

  /// Tipado de verdad: era `dynamic`, y por eso el compilador no pudo
  /// avisar de nada cuando `rating` pasó a poder ser nulo — el error salió
  /// en el CI en vez de aquí. Todos los miembros que se usan existen en
  /// `PassengerEntity` (name, firstName, rating).
  final PassengerEntity passenger;
  final ThemeData theme;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        CircleAvatar(
          radius: 20,
          backgroundColor:
              AppColors.primary.withValues(alpha: 0.15),
          child: Text(
            (passenger.firstName as String).isNotEmpty
                ? (passenger.firstName as String)[0]
                    .toUpperCase()
                : 'P',
            style: const TextStyle(
              color: AppColors.primary,
              fontSize: 16,
              fontWeight: FontWeight.bold,
            ),
          ),
        ),
        const SizedBox(width: AppConstants.spacingM),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                passenger.name as String,
                style: theme.textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.bold,
                  color: context.textPrimaryColor,
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              const SizedBox(height: 2),
              Row(
                children: [
                  const Icon(
                    Icons.star_rounded,
                    color: AppColors.star,
                    size: 16,
                  ),
                  const SizedBox(width: 2),
                  Text(
                    passenger.rating?.toStringAsFixed(1) ?? 'Nuevo',
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: context.textSecondaryColor,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }
}

// ── _EnviosPickupInfo ─────────────────────────────────────────────────────────

class _EnviosPickupInfo extends StatelessWidget {
  const _EnviosPickupInfo({
    required this.trip,
    required this.theme,
  });

  final ActiveTripEntity trip;
  final ThemeData theme;

  @override
  Widget build(BuildContext context) {
    const accent = AppColors.primary;
    final origen = trip.request.origin;
    return Row(
      children: [
        Container(
          width: 40,
          height: 40,
          decoration: BoxDecoration(
            color: accent.withValues(alpha: 0.12),
            borderRadius: BorderRadius.circular(12),
          ),
          child: const Icon(
            Icons.storefront_rounded,
            color: accent,
            size: 20,
          ),
        ),
        const SizedBox(width: AppConstants.spacingM),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                // En un pedido `passenger` ya es el negocio.
                trip.request.isErrand && !trip.request.isOrder
                    ? trip.request.errand!.tituloDeRecogida
                    : trip.request.passenger.name,
                style: theme.textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.bold,
                  color: context.textPrimaryColor,
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              const SizedBox(height: 2),
              // La dirección aquí y no en un bloque aparte: es una sola cosa,
              // «a dónde voy».
              Text(
                origen.reference == null
                    ? origen.address
                    : '${origen.address} · ${origen.reference}',
                style: theme.textTheme.bodySmall?.copyWith(
                  color: context.textSecondaryColor,
                  fontSize: 13,
                ),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
              ),
            ],
          ),
        ),
      ],
    );
  }
}
