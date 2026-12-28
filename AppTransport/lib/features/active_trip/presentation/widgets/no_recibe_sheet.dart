import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:nexum_driver/app/theme/adaptive_colors.dart';
import 'package:nexum_driver/app/theme/app_colors.dart';
import 'package:nexum_driver/app/theme/contraste.dart';
import 'package:nexum_driver/core/widgets/app_snackbar.dart';
import 'package:nexum_driver/shared/services/no_recibido.dart';

/// Hoja «El cliente no recibe». [enviar] habla con el servidor y devuelve el
/// motivo si falló: la hoja se queda abierta con lo escrito para reintentar.
/// Se cierra con `true` cuando quedó reportado.
class NoRecibeSheet extends StatefulWidget {
  const NoRecibeSheet({
    required this.enviar,
    this.canceloElCliente = false,
    super.key,
  });

  final Future<String?> Function(ReporteNoRecibe) enviar;

  /// El cliente canceló a media compra: solo falta saber cuánto alcanzó a
  /// poner el repartidor. El motivo ya lo tiene el servidor.
  final bool canceloElCliente;

  static Future<bool?> show(
    BuildContext context, {
    required Future<String?> Function(ReporteNoRecibe) enviar,
    bool canceloElCliente = false,
  }) =>
      showModalBottomSheet<bool>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        builder: (_) => NoRecibeSheet(
          enviar: enviar,
          canceloElCliente: canceloElCliente,
        ),
      );

  @override
  State<NoRecibeSheet> createState() => _NoRecibeSheetState();
}

class _NoRecibeSheetState extends State<NoRecibeSheet> {
  MotivoNoRecibe? _motivo;
  final _compra = TextEditingController();
  final _nota = TextEditingController();
  String? _recibo;
  bool _enviando = false;

  @override
  void dispose() {
    _compra.dispose();
    _nota.dispose();
    super.dispose();
  }

  int? get _valor => pesosEscritos(_compra.text);
  bool get _listo =>
      (widget.canceloElCliente || _motivo != null) &&
      _valor != null &&
      !_enviando;

  Future<void> _foto() async {
    try {
      final f = await ImagePicker().pickImage(
        source: ImageSource.camera,
        imageQuality: 80,
        maxWidth: 1280,
      );
      if (f != null && mounted) setState(() => _recibo = f.path);
    } catch (_) {
      if (mounted) AppSnackbar.showError(context, 'No se pudo abrir la cámara.');
    }
  }

  Future<void> _enviar() async {
    setState(() => _enviando = true);
    final error = await widget.enviar(
      ReporteNoRecibe(
        motivo: _motivo,
        compra: _valor!,
        nota: _nota.text,
        reciboPath: _recibo,
      ),
    );
    if (!mounted) return;
    if (error == null) {
      Navigator.of(context).pop(true);
      return;
    }
    setState(() => _enviando = false);
    AppSnackbar.showError(context, error);
  }

  @override
  Widget build(BuildContext context) {
    final suave = TextStyle(color: context.textSecondaryColor, height: 1.35);
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 20, 20, 24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              widget.canceloElCliente
                  ? 'El cliente canceló'
                  : 'El cliente no recibe',
              style: TextStyle(
                fontSize: 20,
                fontWeight: FontWeight.w800,
                color: context.textPrimaryColor,
              ),
            ),
            const SizedBox(height: 4),
            Text(
              widget.canceloElCliente
                  ? 'Si aún no has pagado, no compres. Si ya pagaste, dinos '
                      'cuánto y guarda el recibo: ZIPA lo revisa.'
                  : 'Antes llámalo y espéralo unos minutos. Al reportarlo el '
                      'servicio se cierra y ZIPA lo revisa.',
              style: suave,
            ),
            const SizedBox(height: 14),
            if (!widget.canceloElCliente)
              for (final m in MotivoNoRecibe.values)
              Semantics(
                selected: _motivo == m,
                button: true,
                child: InkWell(
                  borderRadius: BorderRadius.circular(12),
                  onTap: () => setState(() => _motivo = m),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    child: Row(
                      children: [
                        Icon(
                          _motivo == m
                              ? Icons.radio_button_checked_rounded
                              : Icons.radio_button_off_rounded,
                          color: _motivo == m
                              ? AppColors.primary
                              : context.textSecondaryColor,
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Text(
                            m.texto,
                            style: TextStyle(
                              fontSize: 16,
                              color: context.textPrimaryColor,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            const SizedBox(height: 10),
            TextField(
              controller: _compra,
              keyboardType: TextInputType.number,
              inputFormatters: [
                FilteringTextInputFormatter.allow(RegExp('[0-9.]')),
              ],
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                labelText: widget.canceloElCliente
                    ? '¿Cuánto pagaste o te cobra el local?'
                    : '¿Cuánto pusiste en el local?',
                prefixText: r'$ ',
                helperText: 'Escribe 0 si no fue nada',
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _nota,
              maxLength: 300,
              textCapitalization: TextCapitalization.sentences,
              decoration: const InputDecoration(
                labelText: 'Qué pasó (opcional)',
                counterText: '',
              ),
            ),
            const SizedBox(height: 12),
            OutlinedButton.icon(
              onPressed: _enviando ? null : _foto,
              icon: Icon(
                _recibo == null
                    ? Icons.photo_camera_outlined
                    : Icons.check_circle_rounded,
              ),
              label: Text(
                _recibo == null ? 'Foto del recibo' : 'Recibo listo · Cambiar',
              ),
            ),
            const SizedBox(height: 14),
            ElevatedButton(
              onPressed: _listo ? _enviar : null,
              style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.error,
                foregroundColor: colorDeTextoSobre(AppColors.error),
                minimumSize: const Size.fromHeight(52),
              ),
              child: Text(
                _enviando
                    ? 'Enviando…'
                    : widget.canceloElCliente
                        ? 'Enviar'
                        : 'Reportar y cerrar',
              ),
            ),
          ],
        ),
      ),
    );
  }
}
