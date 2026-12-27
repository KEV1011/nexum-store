import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/features/account/presentation/providers/client_profile_provider.dart';

/// Antes de pedir un servicio: que haya a dónde llamar.
///
/// Quien entra con Google o Apple no tiene teléfono en la cuenta, y el
/// repartidor se quedaba en la puerta sin forma de avisar. Devuelve `true` si
/// se puede seguir. Si no se sabe (sin red, servidor de antes), se sigue: no
/// poder preguntar no puede dejar a nadie sin su pedido.
Future<bool> asegurarCelular(BuildContext context, WidgetRef ref) async {
  var perfil = ref.read(clientProfileProvider);
  if (perfil == null) {
    // Todavía no ha llegado (o falló al abrir): se espera un momento.
    await ref
        .read(clientProfileProvider.notifier)
        .refresh()
        .timeout(const Duration(seconds: 4), onTimeout: () {});
    if (!context.mounted) return false;
    perfil = ref.read(clientProfileProvider);
  }
  if (perfil == null || !perfil.needsPhone) return true;
  return await pedirCelular(context) ?? false;
}

Future<bool?> pedirCelular(BuildContext context) => showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => const _HojaCelular(),
    );

/// Diez dígitos que empiezan por 3, con o sin +57 y espacios.
bool esCelularColombiano(String texto) {
  final d = texto.replaceAll(RegExp(r'\D'), '');
  final local = d.length == 12 && d.startsWith('57') ? d.substring(2) : d;
  return RegExp(r'^3\d{9}$').hasMatch(local);
}

class _HojaCelular extends ConsumerStatefulWidget {
  const _HojaCelular();

  @override
  ConsumerState<_HojaCelular> createState() => _HojaCelularState();
}

class _HojaCelularState extends ConsumerState<_HojaCelular> {
  late final _campo = TextEditingController(
    text: ref.read(clientProfileProvider)?.contactPhone?.replaceFirst('+57', ''),
  );
  String? _error;
  bool _guardando = false;

  @override
  void dispose() {
    _campo.dispose();
    super.dispose();
  }

  Future<void> _guardar() async {
    if (!esCelularColombiano(_campo.text)) {
      setState(() => _error = 'Escribe los 10 números de tu celular.');
      return;
    }
    setState(() {
      _guardando = true;
      _error = null;
    });
    final error = await ref
        .read(clientProfileProvider.notifier)
        .updateContactPhone(_campo.text);
    if (!mounted) return;
    if (error == null) {
      Navigator.of(context).pop(true);
    } else {
      setState(() {
        _guardando = false;
        _error = error;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      top: false,
      child: SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(
          20, 0, 20, 20 + MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              '¿A qué celular te llamamos?',
              style: TextStyle(
                fontSize: 19,
                fontWeight: FontWeight.w800,
                color: context.textPrimaryColor,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              'Tu conductor o repartidor podrá verlo solo mientras tu servicio '
              'está en curso.',
              style: TextStyle(fontSize: 14, color: context.textSecondaryColor),
            ),
            const SizedBox(height: 16),
            TextField(
              controller: _campo,
              autofocus: true,
              keyboardType: TextInputType.phone,
              autofillHints: const [AutofillHints.telephoneNumber],
              inputFormatters: [
                FilteringTextInputFormatter.allow(RegExp(r'[\d +]')),
              ],
              onSubmitted: (_) => _guardar(),
              decoration: InputDecoration(
                labelText: 'Celular',
                hintText: '300 123 4567',
                errorText: _error,
              ),
            ),
            const SizedBox(height: 16),
            FilledButton(
              style: FilledButton.styleFrom(minimumSize: const Size(0, 52)),
              onPressed: _guardando ? null : _guardar,
              child: Text(_guardando ? 'Guardando…' : 'Guardar y seguir'),
            ),
          ],
        ),
      ),
    );
  }
}
