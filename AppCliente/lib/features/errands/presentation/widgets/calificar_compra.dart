import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/core/widgets/app_snackbar.dart';
import 'package:nexum_client/features/errands/presentation/providers/errand_provider.dart';

/// Las estrellas de un mandado entregado. Si se compró en un local, la nota es
/// del LOCAL y aparece junto a su nombre en la app.
class CalificarCompra extends ConsumerStatefulWidget {
  const CalificarCompra({
    required this.id,
    required this.deQuien,
    this.puesta,
    this.alCalificar,
    super.key,
  });

  final String id;

  /// «BETO», o el nombre del mensajero.
  final String deQuien;

  /// La que ya había puesto. Se puede corregir.
  final int? puesta;
  final VoidCallback? alCalificar;

  @override
  ConsumerState<CalificarCompra> createState() => _CalificarCompraState();
}

class _CalificarCompraState extends ConsumerState<CalificarCompra> {
  late int _estrellas = widget.puesta ?? 0;
  bool _enviando = false;
  late bool _guardada = widget.puesta != null;

  Future<void> _calificar(int n) async {
    if (_enviando) return;
    HapticFeedback.selectionClick().ignore();
    final antes = _estrellas;
    setState(() {
      _estrellas = n;
      _enviando = true;
    });
    final error =
        await ref.read(errandProvider.notifier).calificar(widget.id, n);
    if (!mounted) return;
    setState(() {
      _enviando = false;
      if (error == null) {
        _guardada = true;
      } else {
        // No se guardó: no se enseña como si sí.
        _estrellas = antes;
      }
    });
    if (error != null) {
      AppSnackbar.showError(context, error);
    } else {
      widget.alCalificar?.call();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Text(
          _guardada
              ? '¡Gracias! Tu nota ayuda a otros a elegir.'
              : '¿Cómo estuvo ${widget.deQuien}?',
          textAlign: TextAlign.center,
          style: TextStyle(
            fontSize: 15,
            fontWeight: FontWeight.w700,
            color: context.textPrimaryColor,
          ),
        ),
        const SizedBox(height: 4),
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            for (var i = 1; i <= 5; i++)
              IconButton(
                tooltip: i == 1 ? '1 estrella' : '$i estrellas',
                iconSize: 36,
                color: AppColors.star,
                onPressed: _enviando ? null : () => _calificar(i),
                disabledColor: AppColors.star.withValues(alpha: 0.6),
                icon: Icon(
                  i <= _estrellas
                      ? Icons.star_rounded
                      : Icons.star_outline_rounded,
                ),
              ),
          ],
        ),
      ],
    );
  }
}
