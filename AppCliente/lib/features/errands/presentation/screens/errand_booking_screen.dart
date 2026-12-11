import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/core/services/geo_service.dart';
import 'package:nexum_client/shared/widgets/address_autocomplete_field.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/core/utils/currency_formatter.dart';
import 'package:nexum_client/features/errands/domain/entities/errand_entity.dart';
import 'package:nexum_client/features/errands/presentation/providers/errand_provider.dart';
import 'package:nexum_client/app/theme/contraste.dart';

/// Tarifa base del servicio de encargo (lo que cobra el mensajero).
const double _kBaseServiceFee = 6000;

class ErrandBookingScreen extends ConsumerStatefulWidget {
  const ErrandBookingScreen({super.key, this.categoriaInicial});

  /// Categoría con la que se entra cuando se llega desde el carrusel del home.
  /// Null cuando se entra sin elegir (desde la hoja de envíos): ahí manda el
  /// valor por defecto de siempre.
  final ErrandCategory? categoriaInicial;

  @override
  ConsumerState<ErrandBookingScreen> createState() =>
      _ErrandBookingScreenState();
}

class _ErrandBookingScreenState extends ConsumerState<ErrandBookingScreen> {
  late ErrandCategory _category =
      widget.categoriaInicial ?? ErrandCategory.pharmacy;
  final _descCtrl = TextEditingController();
  final _pickupCtrl = TextEditingController();
  final _dropoffCtrl = TextEditingController();

  /// Coordenadas exactas cuando la dirección se eligió de la lista o del mapa.
  /// Null si se escribió a mano: el backend seguirá recibiendo solo el texto,
  /// igual que hasta ahora.
  PlaceDetails? _pickupPlace;

  /// Lo mismo para la entrega. Sin esto el repartidor no tenía a dónde
  /// navegar al final: el destino caía en el centro de Pamplona.
  PlaceDetails? _dropoffPlace;
  final _budgetCtrl = TextEditingController();
  final _notesCtrl = TextEditingController();
  bool _isSubmitting = false;

  double get _budget {
    final cleaned = _budgetCtrl.text.replaceAll(RegExp(r'[^\d]'), '');
    return double.tryParse(cleaned) ?? 0;
  }

  /// El servicio exacto que cotizó el servidor para estas direcciones. Null
  /// mientras no hay entrega escrita o si no se pudo cotizar (ahí se dice
  /// «Desde», como antes).
  double? _servicio;
  bool _cotizando = false;
  int _cotizacion = 0;
  Timer? _espera;

  double get _servicioMostrado => _servicio ?? _kBaseServiceFee;
  double get _estimatedTotal => _servicioMostrado + _budget;

  String get _recogidaTexto => _pickupCtrl.text.trim().isEmpty
      ? 'A criterio del mensajero'
      : _pickupCtrl.text.trim();

  @override
  void initState() {
    super.initState();
    _pickupCtrl.addListener(_programarCotizacion);
    _dropoffCtrl.addListener(_programarCotizacion);
  }

  /// Vuelve a cotizar un momento después de que se deja de escribir (o al
  /// instante si se eligió de la lista o del mapa).
  void _programarCotizacion({bool ya = false}) {
    _espera?.cancel();
    if (_dropoffCtrl.text.trim().isEmpty) {
      if (_servicio != null || _cotizando) {
        setState(() {
          _servicio = null;
          _cotizando = false;
        });
      }
      return;
    }
    if (!_cotizando) setState(() => _cotizando = true);
    _espera = Timer(Duration(milliseconds: ya ? 0 : 900), _cotizar);
  }

  Future<void> _cotizar() async {
    final n = ++_cotizacion;
    final fee = await ref.read(errandProvider.notifier).cotizar(
          pickupAddress: _recogidaTexto,
          dropoffAddress: _dropoffCtrl.text.trim(),
          pickupLat: _pickupPlace?.lat,
          pickupLng: _pickupPlace?.lng,
          dropoffLat: _dropoffPlace?.lat,
          dropoffLng: _dropoffPlace?.lng,
        );
    // Solo la última respuesta cuenta: una vieja que llega tarde traería el
    // precio de otra dirección.
    if (!mounted || n != _cotizacion) return;
    setState(() {
      _servicio = fee;
      _cotizando = false;
    });
  }

  @override
  void dispose() {
    _espera?.cancel();
    _descCtrl.dispose();
    _pickupCtrl.dispose();
    _dropoffCtrl.dispose();
    _budgetCtrl.dispose();
    _notesCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_descCtrl.text.trim().length < 5) {
      _showError('Describe el encargo con más detalle.');
      return;
    }
    if (_dropoffCtrl.text.trim().isEmpty) {
      _showError('Indica a dónde quieres que te lo lleven.');
      return;
    }
    HapticFeedback.mediumImpact();
    setState(() => _isSubmitting = true);

    final errand = ErrandEntity(
      id: 'ER_${DateTime.now().millisecondsSinceEpoch}',
      category: _category,
      description: _descCtrl.text.trim(),
      pickupAddress: _recogidaTexto,
      dropoffAddress: _dropoffCtrl.text.trim(),
      serviceFee: _servicioMostrado,
      purchaseBudget: _budget > 0 ? _budget : null,
      status: ErrandStatus.searching,
      createdAt: DateTime.now(),
      notes: _notesCtrl.text.trim().isEmpty ? null : _notesCtrl.text.trim(),
    );

    try {
      await ref.read(errandProvider.notifier).createErrand(
            errand,
            pickupLat: _pickupPlace?.lat,
            pickupLng: _pickupPlace?.lng,
            dropoffLat: _dropoffPlace?.lat,
            dropoffLng: _dropoffPlace?.lng,
          );
    } catch (_) {
      if (!mounted) return;
      setState(() => _isSubmitting = false);
      _showError(
        'No se pudo solicitar el mandado. Revisa tu conexión e inténtalo de nuevo.',
      );
      return;
    }
    if (!mounted) return;
    context.go('/errand/status');
  }

  /// El valor exacto si ya se cotizó; «Calculando…» mientras tanto; y
  /// «Desde» solo si no hubo forma de cotizar.
  String _textoServicio(double valor) {
    if (_cotizando) return 'Calculando…';
    final cifra = CurrencyFormatter.format(valor);
    return _servicio == null ? 'Desde $cifra' : cifra;
  }

  void _showError(String msg) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(msg),
        backgroundColor: AppColors.error,
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final accent = _category.color;

    return Scaffold(
      backgroundColor: context.backgroundColor,
      appBar: AppBar(
        title: const Text(
          'Envío: compra o diligencia',
          style: TextStyle(fontWeight: FontWeight.w700),
        ),
        centerTitle: false,
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 120),
        children: [
          // ── Intro ─────────────────────────────────────────────────────────
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: accent.withValues(alpha: 0.08),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: accent.withValues(alpha: 0.2)),
            ),
            child: Row(
              children: [
                Icon(Icons.bolt_rounded, color: accent, size: 22),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    'Dinos qué necesitas y un mensajero lo hace por ti. '
                    'Farmacia, mercado, pagos, recoger algo... lo que sea.',
                    style: TextStyle(
                      fontSize: 12.5,
                      color: context.textSecondaryColor,
                      height: 1.3,
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 18),

          // ── Categoría ─────────────────────────────────────────────────────
          _Label('¿Qué tipo de encargo?'),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: ErrandCategory.values.map((c) {
              final selected = c == _category;
              return GestureDetector(
                onTap: () {
                  HapticFeedback.selectionClick();
                  setState(() => _category = c);
                },
                child: AnimatedContainer(
                  duration: const Duration(milliseconds: 180),
                  padding: const EdgeInsets.symmetric(
                      horizontal: 12, vertical: 9),
                  decoration: BoxDecoration(
                    color: selected ? c.color : context.surfaceColor,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: selected
                          ? c.color
                          : context.outlineColor,
                    ),
                    boxShadow: selected
                        ? [
                            BoxShadow(
                              color: c.color.withValues(alpha: 0.35),
                              blurRadius: 8,
                              offset: const Offset(0, 3),
                            ),
                          ]
                        : null,
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        c.icon,
                        size: 16,
                        color: selected ? Colors.white : c.color,
                      ),
                      const SizedBox(width: 6),
                      Text(
                        c.label,
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: selected
                              ? Colors.white
                              : context.textPrimaryColor,
                        ),
                      ),
                    ],
                  ),
                ),
              );
            }).toList(),
          ),
          const SizedBox(height: 18),

          // ── Descripción ───────────────────────────────────────────────────
          _Label('Describe el encargo'),
          const SizedBox(height: 8),
          Container(
            decoration: BoxDecoration(
              color: context.surfaceColor,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: context.outlineColor),
            ),
            child: TextField(
              controller: _descCtrl,
              maxLines: 4,
              maxLength: 280,
              textCapitalization: TextCapitalization.sentences,
              style: const TextStyle(fontSize: 14, height: 1.4),
              decoration: InputDecoration(
                hintText: _category.hint,
                hintStyle: TextStyle(
                  color: context.textTertiaryColor,
                  fontSize: 13,
                  height: 1.4,
                ),
                contentPadding: const EdgeInsets.all(14),
                border: InputBorder.none,
                counterStyle: TextStyle(
                    fontSize: 10, color: context.textTertiaryColor),
              ),
            ),
          ),
          const SizedBox(height: 14),

          // ── Direcciones ───────────────────────────────────────────────────
          _Label('Recogida y entrega'),
          const SizedBox(height: 8),
          // Con sugerencias de Google y opción de marcar el punto en el mapa:
          // "frente a la cancha" no es una dirección que nadie encuentre.
          AddressAutocompleteField(
            controller: _pickupCtrl,
            label: 'Recogida',
            hint: 'Dónde se hace el encargo (opcional)',
            requiredField: false,
            onPlaceSelected: (p) {
              _pickupPlace = p;
              _programarCotizacion(ya: true);
            },
            onManualEdit: () => _pickupPlace = null,
          ),
          const SizedBox(height: 8),
          AddressAutocompleteField(
            controller: _dropoffCtrl,
            label: 'Entrega',
            hint: 'Tu dirección de entrega',
            requiredField: true,
            onPlaceSelected: (p) {
              _dropoffPlace = p;
              _programarCotizacion(ya: true);
            },
            onManualEdit: () => _dropoffPlace = null,
          ),
          const SizedBox(height: 18),

          // ── Presupuesto (si la categoría implica comprar) ──────────────────
          if (_category.usuallyBuys) ...[
            _Label('Presupuesto para compras'),
            const SizedBox(height: 4),
            // Es un TOPE, no un anticipo. Decía «te devolvemos lo que sobre»,
            // y eso solo sería cierto si el cliente hubiera entregado plata por
            // adelantado — cosa que no pasa: paga al final el servicio más lo
            // que costó de verdad. Prometer una devolución que nunca llega es
            // de lo que peor sienta cuando toca pagar.
            Text(
              'El máximo que autorizas gastar. Al recibir pagas el servicio '
              'más lo que costó de verdad, nunca más de este tope.',
              style: TextStyle(fontSize: 11.5, color: context.textSecondaryColor),
            ),
            const SizedBox(height: 10),
            Container(
              decoration: BoxDecoration(
                color: context.surfaceColor,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: context.outlineColor),
              ),
              child: TextField(
                controller: _budgetCtrl,
                keyboardType: TextInputType.number,
                onChanged: (_) => setState(() {}),
                style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w800,
                  color: context.textPrimaryColor,
                ),
                decoration: InputDecoration(
                  prefixText: '\$ ',
                  prefixStyle: TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w800,
                    color: context.textSecondaryColor,
                  ),
                  hintText: '0',
                  hintStyle: TextStyle(color: context.textTertiaryColor),
                  contentPadding:
                      EdgeInsets.symmetric(horizontal: 14, vertical: 14),
                  border: InputBorder.none,
                ),
              ),
            ),
            const SizedBox(height: 18),
          ],

          // ── Notas ─────────────────────────────────────────────────────────
          _AddressField(
            controller: _notesCtrl,
            hint: 'Notas extra para el mensajero (opcional)',
            icon: Icons.sticky_note_2_rounded,
            iconColor: context.textTertiaryColor,
            maxLines: 2,
          ),
          const SizedBox(height: 18),

          // ── Resumen de costos ─────────────────────────────────────────────
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: context.surfaceColor,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: context.outlineColor),
            ),
            child: Column(
              children: [
                // El servicio lo calcula el servidor según la distancia, el
                // sector y la hora, con la misma cuenta con la que cobra.
                _CostRow(
                  label: 'Servicio del mensajero',
                  value: _textoServicio(_servicioMostrado),
                ),
                if (_budget > 0) ...[
                  const SizedBox(height: 6),
                  _CostRow(
                    label: 'Presupuesto de compras',
                    value: CurrencyFormatter.format(_budget),
                  ),
                ],
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 10),
                  child: Divider(height: 1),
                ),
                _CostRow(
                  label: _budget > 0 ? 'Total estimado' : 'Total',
                  value: _textoServicio(_estimatedTotal),
                  isBold: true,
                ),
                if (_servicio == null && !_cotizando) ...[
                  const SizedBox(height: 6),
                  Text(
                    _dropoffCtrl.text.trim().isEmpty
                        ? 'El servicio se calcula con tu dirección de entrega.'
                        : 'No pudimos calcular el valor exacto ahora; '
                            'lo verás al confirmar.',
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: context.textSecondaryColor,
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 20),
          // CTA "Pedir envío" en el CUERPO (antes vivía en bottomNavigationBar,
          // que el teclado tapaba al llenar los campos → "desaparecía").
          SizedBox(
            height: 52,
            child: ElevatedButton(
              onPressed: _isSubmitting || _cotizando ? null : _submit,
              style: ElevatedButton.styleFrom(
                backgroundColor: accent,
                foregroundColor: colorDeTextoSobre(accent),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
              ),
              child: _isSubmitting
                  ? const SizedBox(
                      width: 22,
                      height: 22,
                      child: CircularProgressIndicator(
                        strokeWidth: 2.4,
                        color: Colors.white,
                      ),
                    )
                  : Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        const Icon(Icons.send_rounded, size: 20),
                        const SizedBox(width: 8),
                        Text(
                          'Pedir envío',
                          style: theme.textTheme.titleSmall?.copyWith(
                            color: Colors.white,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                    ),
            ),
          ),
        ],
      ),
    );
  }
}

// ── Sub-widgets ───────────────────────────────────────────────────────────────

class _Label extends StatelessWidget {
  const _Label(this.text);
  final String text;

  @override
  Widget build(BuildContext context) {
    return Text(
      text,
      style: TextStyle(
        fontSize: 14,
        fontWeight: FontWeight.w700,
        color: context.textPrimaryColor,
      ),
    );
  }
}

class _AddressField extends StatelessWidget {
  const _AddressField({
    required this.controller,
    required this.hint,
    required this.icon,
    required this.iconColor,
    this.maxLines = 1,
  });

  final TextEditingController controller;
  final String hint;
  final IconData icon;
  final Color iconColor;
  final int maxLines;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: context.surfaceColor,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: context.outlineColor),
      ),
      child: TextField(
        controller: controller,
        maxLines: maxLines,
        textCapitalization: TextCapitalization.sentences,
        style: const TextStyle(fontSize: 14),
        decoration: InputDecoration(
          hintText: hint,
          hintStyle: TextStyle(
            color: context.textTertiaryColor,
            fontSize: 13,
          ),
          prefixIcon: Icon(icon, size: 20, color: iconColor),
          contentPadding:
              const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
          border: InputBorder.none,
        ),
      ),
    );
  }
}

class _CostRow extends StatelessWidget {
  const _CostRow({
    required this.label,
    required this.value,
    this.isBold = false,
  });

  final String label;
  final String value;
  final bool isBold;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(
          label,
          style: TextStyle(
            fontSize: isBold ? 15 : 13,
            fontWeight: isBold ? FontWeight.w700 : FontWeight.w500,
            color:
                isBold ? context.textPrimaryColor : context.textSecondaryColor,
          ),
        ),
        Text(
          value,
          style: TextStyle(
            fontSize: isBold ? 17 : 13,
            fontWeight: isBold ? FontWeight.w800 : FontWeight.w600,
            color: isBold ? AppColors.primary : context.textPrimaryColor,
          ),
        ),
      ],
    );
  }
}
