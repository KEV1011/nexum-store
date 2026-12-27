import 'package:flutter/material.dart';
import 'package:nexum_driver/app/theme/adaptive_colors.dart';
import 'package:nexum_driver/app/theme/app_colors.dart';
import 'package:nexum_driver/app/theme/contraste.dart';
import 'package:nexum_driver/shared/services/contacto_servicio.dart';
import 'package:url_launcher/url_launcher.dart';

/// Hoja para llamar a la otra persona del servicio.
///
/// El teléfono se pide AL ABRIRLA y no antes: el servidor solo lo entrega a
/// quien es parte del servicio y mientras está en curso. La app no lo guarda.
Future<void> mostrarHojaContacto(
  BuildContext context, {
  required Future<ResultadoContacto> Function() cargar,
}) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (_) => HojaContacto(cargar: cargar),
  );
}

class HojaContacto extends StatefulWidget {
  const HojaContacto({required this.cargar, this.abrir, super.key});

  final Future<ResultadoContacto> Function() cargar;

  /// Quién abre el marcador o WhatsApp. Se cambia en las pruebas.
  final Future<bool> Function(Uri)? abrir;

  @override
  State<HojaContacto> createState() => _HojaContactoState();
}

class _HojaContactoState extends State<HojaContacto> {
  ResultadoContacto? _r;
  String? _fallo;

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  Future<void> _cargar() async {
    setState(() => _r = null);
    final r = await widget.cargar();
    if (mounted) setState(() => _r = r);
  }

  Future<void> _abrir(Uri uri, String queHacer) async {
    var abierto = false;
    try {
      abierto = await (widget.abrir?.call(uri) ??
          launchUrl(uri, mode: LaunchMode.externalApplication));
    } catch (_) {
      abierto = false;
    }
    if (!abierto && mounted) setState(() => _fallo = queHacer);
  }

  @override
  Widget build(BuildContext context) {
    final r = _r;
    return SafeArea(
      top: false,
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (r == null)
              const Padding(
                padding: EdgeInsets.all(28),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (r.contactos.isEmpty) ...[
              Text(
                r.error ?? 'Esa persona no dejó un teléfono. Escríbele por el chat.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 15, color: context.textPrimaryColor),
              ),
              if (r.reintentable) ...[
                const SizedBox(height: 14),
                OutlinedButton(
                  onPressed: _cargar,
                  child: const Text('Intentar de nuevo'),
                ),
              ],
            ] else ...[
              for (final c in r.contactos) _persona(context, c),
              Text(
                _fallo ??
                    'Solo puedes ver este número mientras el servicio está en curso.',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 12.5,
                  color: _fallo == null
                      ? context.textSecondaryColor
                      : AppColors.error,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _persona(BuildContext context, ContactoServicio c) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            c.nombre == null ? c.rotulo : '${c.rotulo} · ${c.nombre}',
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w800,
              color: context.textPrimaryColor,
            ),
          ),
          Text(
            c.telefonoLegible,
            style: TextStyle(fontSize: 14, color: context.textSecondaryColor),
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: FilledButton.icon(
                  style: FilledButton.styleFrom(
                    minimumSize: const Size(0, 44),
                    shape: const StadiumBorder(),
                    textStyle: const TextStyle(
                      fontSize: 14.5,
                      fontWeight: FontWeight.w700,
                    ),
                    backgroundColor: AppColors.primary,
                    foregroundColor: textoSobreMarca,
                  ),
                  onPressed: () => _abrir(
                    c.uriLlamada,
                    'No pudimos abrir el teléfono. Marca ${c.telefonoLegible}.',
                  ),
                  icon: const Icon(Icons.call_rounded, size: 18),
                  label: const Text('Llamar'),
                ),
              ),
              if (c.uriWhatsapp != null) ...[
                const SizedBox(width: 10),
                Expanded(
                  child: OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      minimumSize: const Size(0, 44),
                    shape: const StadiumBorder(),
                    textStyle: const TextStyle(
                      fontSize: 14.5,
                      fontWeight: FontWeight.w700,
                    ),
                      // Neutro: la acción principal es llamar.
                      foregroundColor: context.textPrimaryColor,
                      side: BorderSide(color: context.outlineColor),
                    ),
                    onPressed: () => _abrir(
                      c.uriWhatsapp!,
                      'No pudimos abrir WhatsApp. Usa «Llamar».',
                    ),
                    icon: const Icon(Icons.chat_outlined, size: 18),
                    label: const Text('WhatsApp'),
                  ),
                ),
              ],
            ],
          ),
        ],
      ),
    );
  }
}
