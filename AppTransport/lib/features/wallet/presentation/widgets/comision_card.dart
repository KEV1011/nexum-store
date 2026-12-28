import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import 'package:nexum_driver/app/theme/adaptive_colors.dart';
import 'package:nexum_driver/app/theme/app_colors.dart';
import 'package:nexum_driver/core/network/dio_client.dart';
import 'package:nexum_driver/core/utils/currency_formatter.dart';
import 'package:nexum_driver/core/utils/lista_json.dart';
import 'package:nexum_driver/core/widgets/app_snackbar.dart';
import 'package:nexum_driver/shared/widgets/hoja_deslizable.dart';

/// La comisión que el conductor cobró de su mano y le paga a ZIPA al día
/// siguiente, de 8 a 10 a. m., a la llave Bre-B o al Nequi de ZIPA. El estado
/// y los datos de pago los manda el servidor (`GET /driver/comision`): si
/// cambian la llave o el horario, la app no se queda con los viejos.
class CobroComision {
  const CobroComision({
    required this.deudaTotal,
    required this.aPagarHoy,
    required this.acumuladoHoy,
    required this.enRevision,
    required this.fase,
    required this.mensaje,
    required this.llaveBreb,
    required this.nequi,
    required this.ventana,
    this.pagos = const [],
  });

  factory CobroComision.fromJson(Map<String, dynamic> j) {
    final pago =
        j['pago'] is Map ? j['pago'] as Map : const <String, dynamic>{};
    double n(Object? v) => v is num ? v.toDouble() : 0;
    return CobroComision(
      deudaTotal: n(j['deudaTotal']),
      aPagarHoy: n(j['aPagarHoy']),
      acumuladoHoy: n(j['acumuladoHoy']),
      enRevision: n(j['enRevision']),
      fase: j['fase'] as String? ?? 'al-dia',
      mensaje: j['mensaje'] as String? ?? '',
      llaveBreb: pago['llaveBreb'] as String? ?? '',
      nequi: pago['nequi'] as String? ?? '',
      ventana: j['ventana'] as String? ?? '',
      pagos: listaDeJson(j['pagos'], PagoComision.fromJson),
    );
  }

  final double deudaTotal;
  final double aPagarHoy;
  final double acumuladoHoy;
  final double enRevision;

  /// 'al-dia' | 'antes-de-la-ventana' | 'ventana-abierta' | 'vencida'
  final String fase;
  final String mensaje;
  final String llaveBreb;
  final String nequi;
  final String ventana;
  final List<PagoComision> pagos;

  /// Lo que aún puede reportar: lo que debe menos lo que ya está en revisión.
  double get porReportar => (deudaTotal - enRevision).clamp(0, double.infinity);

  bool get debeAlgo => deudaTotal > 0;
  bool get urgente => fase == 'ventana-abierta' || fase == 'vencida';
}

class PagoComision {
  const PagoComision({
    required this.amount,
    required this.method,
    required this.status,
    this.rejectionReason,
  });

  factory PagoComision.fromJson(Map<String, dynamic> j) => PagoComision(
        amount: (j['amount'] as num).toDouble(),
        method: j['method'] as String? ?? '',
        status: j['status'] as String? ?? 'REPORTED',
        rejectionReason: j['rejectionReason'] as String?,
      );

  final double amount;
  final String method;
  final String status;
  final String? rejectionReason;

  /// Cómo entró. Los tres últimos los anota ZIPA, no el conductor.
  String get medio => switch (method) {
        'breb' => 'Bre-B',
        'efectivo' => 'Efectivo',
        'condonado' => 'Perdonada por ZIPA',
        'compensacion' => 'Compra que te reconoció ZIPA',
        _ => 'Nequi',
      };

  String get estadoLegible => switch (status) {
        'APPROVED' => 'Confirmado',
        'REJECTED' => 'Rechazado',
        _ => 'En revisión',
      };
}

final cobroComisionProvider =
    FutureProvider.autoDispose<CobroComision>((ref) async {
  final res = await DioClient().get<Map<String, dynamic>>('/driver/comision');
  return CobroComision.fromJson(res.data!['data'] as Map<String, dynamic>);
});

/// Tarjeta de la billetera: cuánto toca pagar, a dónde, y «Ya pagué».
/// No se dibuja si no debe nada ni tiene pagos recientes que enseñar.
class ComisionCard extends ConsumerWidget {
  const ComisionCard({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final cobro = ref.watch(cobroComisionProvider);
    return cobro.when(
      loading: () => const SizedBox.shrink(),
      // Si falla, la billetera ya dice cuánto debe; no se tapa con un error.
      error: (_, __) => const SizedBox.shrink(),
      data: (c) {
        if (!c.debeAlgo && c.pagos.isEmpty) return const SizedBox.shrink();
        final acento =
            c.fase == 'vencida' ? AppColors.error : AppColors.primary;
        return Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: context.surfaceColor,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: c.urgente ? acento : context.outlineColor,
              width: c.urgente ? 1.5 : 1,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(Icons.receipt_long_rounded, color: acento, size: 20),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Comisión de ZIPA',
                      style: TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 15,
                        color: context.textPrimaryColor,
                      ),
                    ),
                  ),
                  if (c.aPagarHoy > 0)
                    Text(
                      CurrencyFormatter.format(c.aPagarHoy),
                      style: TextStyle(
                        fontWeight: FontWeight.w900,
                        fontSize: 16,
                        color: acento,
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 6),
              Text(
                c.mensaje,
                style: TextStyle(color: context.textPrimaryColor, height: 1.3),
              ),
              if (c.ventana.isNotEmpty) ...[
                const SizedBox(height: 2),
                Text(
                  'Se paga: ${c.ventana.toLowerCase()}',
                  style: TextStyle(
                    color: context.textSecondaryColor,
                    fontSize: 12,
                  ),
                ),
              ],
              if (c.debeAlgo) ...[
                const SizedBox(height: 10),
                _DatoDePago(etiqueta: 'Llave Bre-B', valor: c.llaveBreb),
                const SizedBox(height: 6),
                _DatoDePago(etiqueta: 'Nequi', valor: c.nequi),
                const SizedBox(height: 10),
                if (c.porReportar > 0)
                  SizedBox(
                    width: double.infinity,
                    child: FilledButton.icon(
                      onPressed: () => _reportar(context, ref, c),
                      icon: const Icon(Icons.check_circle_rounded, size: 18),
                      label: const Text('Ya pagué'),
                    ),
                  ),
              ],
              for (final p in c.pagos.take(3)) ...[
                const SizedBox(height: 6),
                Text(
                  '${CurrencyFormatter.format(p.amount)} · '
                  '${p.medio} · '
                  '${p.estadoLegible}'
                  '${p.rejectionReason != null ? ' — ' : ''}'
                  '${p.rejectionReason ?? ''}',
                  style: TextStyle(
                    color: p.status == 'REJECTED'
                        ? AppColors.error
                        : context.textSecondaryColor,
                    fontSize: 12,
                  ),
                ),
              ],
            ],
          ),
        );
      },
    );
  }

  Future<void> _reportar(
    BuildContext context,
    WidgetRef ref,
    CobroComision c,
  ) async {
    final enviado = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _ReportarPagoSheet(cobro: c),
    );
    if (enviado ?? false) {
      ref.invalidate(cobroComisionProvider);
      if (context.mounted) {
        AppSnackbar.showSuccess(
          context,
          'Pago reportado. Te avisamos cuando lo confirmemos.',
        );
      }
    }
  }
}

class _DatoDePago extends StatelessWidget {
  const _DatoDePago({required this.etiqueta, required this.valor});

  final String etiqueta;
  final String valor;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Expanded(
          child: Text.rich(
            TextSpan(
              text: '$etiqueta: ',
              style: TextStyle(color: context.textSecondaryColor),
              children: [
                TextSpan(
                  text: valor,
                  style: TextStyle(
                    color: context.textPrimaryColor,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ),
          ),
        ),
        IconButton(
          tooltip: 'Copiar $etiqueta',
          icon: const Icon(Icons.copy_rounded, size: 18),
          onPressed: () {
            Clipboard.setData(ClipboardData(text: valor));
            AppSnackbar.showInfo(context, '$etiqueta copiada');
          },
        ),
      ],
    );
  }
}

class _ReportarPagoSheet extends StatefulWidget {
  const _ReportarPagoSheet({required this.cobro});

  final CobroComision cobro;

  @override
  State<_ReportarPagoSheet> createState() => _ReportarPagoSheetState();
}

class _ReportarPagoSheetState extends State<_ReportarPagoSheet> {
  late final TextEditingController _monto;
  final _referencia = TextEditingController();
  String _metodo = 'breb';
  XFile? _foto;
  bool _enviando = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final sugerido = widget.cobro.aPagarHoy > 0
        ? widget.cobro.aPagarHoy
        : widget.cobro.porReportar;
    _monto = TextEditingController(text: sugerido.round().toString());
  }

  @override
  void dispose() {
    _monto.dispose();
    _referencia.dispose();
    super.dispose();
  }

  Future<void> _elegirFoto() async {
    final f = await ImagePicker().pickImage(
      source: ImageSource.gallery,
      maxWidth: 1600,
      imageQuality: 80,
    );
    if (f != null && mounted) setState(() => _foto = f);
  }

  Future<void> _enviar() async {
    final monto = int.tryParse(_monto.text.replaceAll(RegExp('[^0-9]'), ''));
    if (monto == null || monto <= 0) {
      setState(() => _error = 'Escribe cuánto pagaste.');
      return;
    }
    setState(() {
      _enviando = true;
      _error = null;
    });
    try {
      final datos = <String, dynamic>{
        'amount': monto,
        'method': _metodo,
        if (_referencia.text.trim().isNotEmpty)
          'reference': _referencia.text.trim(),
      };
      if (_foto != null) {
        datos['file'] = MultipartFile.fromBytes(
          await _foto!.readAsBytes(),
          filename: 'comprobante.jpg',
          contentType: DioMediaType('image', 'jpeg'),
        );
      }
      await DioClient().dio.post<Map<String, dynamic>>(
            '/driver/comision/pagos',
            data: FormData.fromMap(datos),
          );
      if (mounted) Navigator.of(context).pop(true);
    } on DioException catch (e) {
      final cuerpo = e.response?.data;
      setState(() {
        _enviando = false;
        _error = cuerpo is Map && cuerpo['error'] is String
            ? cuerpo['error'] as String
            : 'No se pudo reportar el pago. Revisa tu conexión.';
      });
    } catch (_) {
      setState(() {
        _enviando = false;
        _error = 'No se pudo reportar el pago. Inténtalo de nuevo.';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    // Desliza: con el teclado abierto la hoja no se corta (regla de la app).
    return HojaDeslizable(
      children: [
        Text(
          'Reportar pago de comisión',
          style: TextStyle(
            fontWeight: FontWeight.w800,
            fontSize: 17,
            color: context.textPrimaryColor,
          ),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _monto,
          keyboardType: TextInputType.number,
          decoration: const InputDecoration(
            labelText: '¿Cuánto pagaste?',
            prefixText: r'$ ',
          ),
        ),
        const SizedBox(height: 10),
        SegmentedButton<String>(
          segments: const [
            ButtonSegment(value: 'breb', label: Text('Bre-B')),
            ButtonSegment(value: 'nequi', label: Text('Nequi')),
          ],
          selected: {_metodo},
          onSelectionChanged: (s) => setState(() => _metodo = s.first),
        ),
        const SizedBox(height: 10),
        TextField(
          controller: _referencia,
          maxLength: 120,
          decoration: const InputDecoration(
            labelText: 'Número de comprobante o referencia (opcional)',
          ),
        ),
        TextButton.icon(
          onPressed: _enviando ? null : _elegirFoto,
          icon: const Icon(Icons.photo_rounded),
          label: Text(
            _foto == null
                ? 'Adjuntar foto del comprobante (opcional)'
                : 'Foto adjunta (tocar para cambiar)',
          ),
        ),
        if (_error != null) ...[
          const SizedBox(height: 4),
          Text(_error!, style: const TextStyle(color: AppColors.error)),
        ],
        const SizedBox(height: 10),
        SizedBox(
          width: double.infinity,
          child: FilledButton(
            onPressed: _enviando ? null : _enviar,
            child: Text(_enviando ? 'Enviando…' : 'Reportar pago'),
          ),
        ),
      ],
    );
  }
}
