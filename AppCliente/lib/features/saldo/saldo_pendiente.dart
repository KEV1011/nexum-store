// El saldo de quien pidió y no recibió: el repartidor ya había pagado en el
// local, o el conductor ya iba por él. Mientras deba, el servidor no le crea
// ningún servicio. Todo lo decide el servidor (`lib/no-recibido.ts`): aquí solo se
// enseña cuánto es, a dónde se paga y si ya dijo que pagó.

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_client/app/router/app_router.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/app/theme/contraste.dart';
import 'package:nexum_client/core/network/api_client.dart';
import 'package:nexum_client/core/utils/currency_formatter.dart';
import 'package:nexum_client/core/utils/lista_json.dart';
import 'package:nexum_client/core/utils/safe_back.dart';
import 'package:nexum_client/core/widgets/app_snackbar.dart';
import 'package:nexum_client/features/support/presentation/screens/'
    'support_tickets_screen.dart';

class CasoSinPagar {
  const CasoSinPagar({
    required this.ref,
    required this.origen,
    required this.total,
  });

  factory CasoSinPagar.fromJson(Map<String, dynamic> j) => CasoSinPagar(
        ref: j['ref'] as String? ?? '',
        origen: j['origen'] as String? ?? '',
        total: (j['total'] as num).toDouble(),
      );

  final String ref;
  final String origen;
  final double total;
}

class SaldoPendiente {
  const SaldoPendiente({
    required this.total,
    required this.enRevision,
    required this.casos,
    required this.llaveBreb,
    required this.nequi,
  });

  factory SaldoPendiente.fromJson(Map<String, dynamic> j) {
    final pago = j['pago'] is Map ? j['pago'] as Map : const <String, dynamic>{};
    String s(Object? v) => v is String ? v : '';
    return SaldoPendiente(
      total: j['total'] is num ? (j['total'] as num).toDouble() : 0,
      enRevision: j['enRevision'] == true,
      casos: listaDeJson(j['casos'], CasoSinPagar.fromJson),
      llaveBreb: s(pago['llaveBreb']),
      nequi: s(pago['nequi']),
    );
  }

  final double total;

  /// Ya dijo que pagó y ZIPA lo está comprobando.
  final bool enRevision;
  final List<CasoSinPagar> casos;
  final String llaveBreb;
  final String nequi;

  bool get debe => total > 0;
}

final saldoPendienteProvider =
    FutureProvider.autoDispose<SaldoPendiente>((ref) async {
  final res = await ref
      .watch(apiClientProvider)
      .get<Map<String, dynamic>>('/client/saldo-pendiente');
  return SaldoPendiente.fromJson(res.data!['data'] as Map<String, dynamic>);
});

/// Aviso del inicio. Sin deuda —o si no se pudo preguntar— no ocupa nada.
class AvisoSaldoPendiente extends ConsumerWidget {
  const AvisoSaldoPendiente({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(saldoPendienteProvider).valueOrNull;
    if (s == null || !s.debe) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 14),
      child: Material(
        color: AppColors.error.withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(16),
        child: InkWell(
          borderRadius: BorderRadius.circular(16),
          onTap: () => context.push(AppRoutes.saldoPendiente),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Row(
              children: [
                const Icon(
                  Icons.error_outline_rounded,
                  color: AppColors.error,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Tienes ${CurrencyFormatter.format(s.total)} pendientes',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          color: context.textPrimaryColor,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        s.enRevision
                            ? 'Estamos confirmando tu pago.'
                            : 'Págalos para volver a pedir.',
                        style: TextStyle(
                          fontSize: 13,
                          color: context.textSecondaryColor,
                        ),
                      ),
                    ],
                  ),
                ),
                Icon(
                  Icons.chevron_right_rounded,
                  color: context.textSecondaryColor,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class SaldoPendienteScreen extends ConsumerStatefulWidget {
  const SaldoPendienteScreen({super.key});

  @override
  ConsumerState<SaldoPendienteScreen> createState() =>
      _SaldoPendienteScreenState();
}

class _SaldoPendienteScreenState extends ConsumerState<SaldoPendienteScreen> {
  final _referencia = TextEditingController();
  bool _enviando = false;

  @override
  void dispose() {
    _referencia.dispose();
    super.dispose();
  }

  Future<void> _yaPague() async {
    if (_referencia.text.trim().isEmpty) {
      AppSnackbar.showError(
        context,
        'Escribe el número del comprobante o a qué hora pagaste.',
      );
      return;
    }
    setState(() => _enviando = true);
    String? error;
    try {
      await ref.read(apiClientProvider).post<Map<String, dynamic>>(
        '/client/saldo-pendiente/pago',
        data: {'referencia': _referencia.text.trim()},
      );
    } on DioException catch (e) {
      final d = e.response?.data;
      final motivo = d is Map ? d['error'] : null;
      error = motivo is String && motivo.isNotEmpty
          ? motivo
          : 'No pudimos registrarlo. Revisa tu conexión.';
    }
    if (!mounted) return;
    setState(() => _enviando = false);
    if (error != null) {
      AppSnackbar.showError(context, error);
      return;
    }
    ref.invalidate(saldoPendienteProvider);
  }

  void _soporte() => Navigator.of(context).push(
        MaterialPageRoute<void>(builder: (_) => const SupportTicketsScreen()),
      );

  @override
  Widget build(BuildContext context) {
    final saldo = ref.watch(saldoPendienteProvider);
    return Scaffold(
      backgroundColor: context.backgroundColor,
      appBar: AppBar(
        title: const Text('Saldo pendiente'),
        leading: IconButton(
          tooltip: 'Volver',
          icon: const Icon(Icons.arrow_back_rounded),
          onPressed: () => safeBack(context),
        ),
      ),
      body: saldo.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(
          child: TextButton(
            onPressed: () => ref.invalidate(saldoPendienteProvider),
            child: const Text('No pudimos cargarlo. Reintentar'),
          ),
        ),
        data: (s) => s.debe ? _debe(context, s) : _alDia(context),
      ),
    );
  }

  Widget _alDia(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Text(
            'Estás al día. Ya puedes pedir.',
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 16, color: context.textPrimaryColor),
          ),
        ),
      );

  Widget _debe(BuildContext context, SaldoPendiente s) {
    final suave = TextStyle(color: context.textSecondaryColor, height: 1.35);
    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
      children: [
        Text(
          CurrencyFormatter.format(s.total),
          style: TextStyle(
            fontSize: 36,
            fontWeight: FontWeight.w800,
            color: context.textPrimaryColor,
          ),
        ),
        const SizedBox(height: 6),
        Text(
          'Es de un servicio que no recibiste o cancelaste tarde, cuando el '
          'conductor o el repartidor ya habían hecho su parte. Cuando lo '
          'pagues puedes volver a pedir.',
          style: suave,
        ),
        const SizedBox(height: 18),
        for (final c in s.casos)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        c.origen,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontWeight: FontWeight.w600,
                          color: context.textPrimaryColor,
                        ),
                      ),
                      Text(c.ref, style: suave.copyWith(fontSize: 13)),
                    ],
                  ),
                ),
                Text(
                  CurrencyFormatter.format(c.total),
                  style: TextStyle(
                    fontWeight: FontWeight.w700,
                    color: context.textPrimaryColor,
                  ),
                ),
              ],
            ),
          ),
        const Divider(height: 28),
        _Dato(etiqueta: 'Llave Bre-B', valor: s.llaveBreb),
        _Dato(etiqueta: 'Nequi', valor: s.nequi),
        const SizedBox(height: 18),
        if (s.enRevision)
          Text(
            'Ya nos dijiste que pagaste. Lo confirmamos y te avisamos.',
            style: TextStyle(
              fontWeight: FontWeight.w600,
              color: context.textPrimaryColor,
            ),
          )
        else ...[
          TextField(
            controller: _referencia,
            textInputAction: TextInputAction.done,
            decoration: const InputDecoration(
              labelText: 'Comprobante u hora del pago',
            ),
          ),
          const SizedBox(height: 14),
          ElevatedButton(
            onPressed: _enviando ? null : _yaPague,
            style: ElevatedButton.styleFrom(
              backgroundColor: AppColors.primary,
              foregroundColor: textoSobreMarca,
              minimumSize: const Size.fromHeight(52),
            ),
            child: Text(_enviando ? 'Enviando…' : 'Ya pagué'),
          ),
        ],
        const SizedBox(height: 8),
        TextButton(
          onPressed: _soporte,
          child: Text(
            'Hay un error: hablar con soporte',
            style: TextStyle(color: context.primaryTextColor),
          ),
        ),
      ],
    );
  }
}

class _Dato extends StatelessWidget {
  const _Dato({required this.etiqueta, required this.valor});

  final String etiqueta;
  final String valor;

  @override
  Widget build(BuildContext context) {
    if (valor.isEmpty) return const SizedBox.shrink();
    return Row(
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                etiqueta,
                style: TextStyle(
                  fontSize: 13,
                  color: context.textSecondaryColor,
                ),
              ),
              Text(
                valor,
                style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
                  color: context.textPrimaryColor,
                ),
              ),
            ],
          ),
        ),
        IconButton(
          tooltip: 'Copiar $etiqueta',
          icon: const Icon(Icons.copy_rounded, size: 20),
          onPressed: () {
            Clipboard.setData(ClipboardData(text: valor));
            AppSnackbar.showInfo(context, 'Copiado');
          },
        ),
      ],
    );
  }
}
