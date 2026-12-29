/// El aviso que ZIPA manda a todos desde el panel («Aviso a todos»), LEGIBLE.
///
/// EL FALLO QUE CIERRA. El texto de una promoción solo existía dentro de la
/// notificación. Al tocarla, el teléfono la borraba, la app se abría en la
/// pantalla en la que estuviera y el mensaje ya no estaba en ninguna parte:
/// la persona sabía que le habían escrito algo y no tenía cómo leerlo.
///
/// Este archivo es IDÉNTICO en las dos apps salvo el nombre del paquete.
library;

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_client/app/router/app_router.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/app/theme/contraste.dart';
import 'package:nexum_client/shared/widgets/hoja_deslizable.dart';

class AvisoGeneral {
  const AvisoGeneral({required this.titulo, required this.cuerpo});

  /// El aviso que trae una notificación, o null si no es un aviso general o
  /// llegó sin texto (una hoja en blanco sería peor que nada).
  static AvisoGeneral? desde(
    Map<String, dynamic> data, {
    String? titulo,
    String? cuerpo,
  }) {
    if (data['type'] != 'aviso_general') return null;
    final t = (titulo ?? '').trim();
    final c = (cuerpo ?? '').trim();
    if (t.isEmpty && c.isEmpty) return null;
    return AvisoGeneral(titulo: t, cuerpo: c);
  }

  final String titulo;
  final String cuerpo;
}

/// Enseña el aviso en cuanto la app esté en una pantalla de verdad.
///
/// Con la app cerrada se llama antes de que exista el árbol de widgets, y una
/// hoja abierta sobre la pantalla de arranque se iría con ella al pasar al
/// inicio. Si en medio minuto no se llega, se abandona en silencio.
Future<void> mostrarAvisoGeneral(AvisoGeneral aviso) async {
  for (var i = 0; i < 120; i++) {
    final ctx = rootNavigatorKey.currentContext;
    if (ctx != null && ctx.mounted) {
      final ruta = GoRouter.of(ctx)
          .routerDelegate
          .currentConfiguration
          .uri
          .path;
      if (ruta.isNotEmpty && ruta != AppRoutes.splash) {
        await showModalBottomSheet<void>(
          context: ctx,
          useRootNavigator: true,
          isScrollControlled: true,
          backgroundColor: Colors.transparent,
          builder: (_) => HojaAvisoGeneral(aviso: aviso),
        );
        return;
      }
    }
    await Future<void>.delayed(const Duration(milliseconds: 250));
  }
}

class HojaAvisoGeneral extends StatelessWidget {
  const HojaAvisoGeneral({required this.aviso, super.key});

  final AvisoGeneral aviso;

  @override
  Widget build(BuildContext context) {
    return HojaDeslizable(
      children: [
        // Sin límite de renglones: que se lea entero es la razón de la hoja.
        if (aviso.titulo.isNotEmpty)
          Text(
            aviso.titulo,
            style: TextStyle(
              fontFamily: 'Inter',
              fontSize: 22,
              height: 1.2,
              fontWeight: FontWeight.w800,
              color: context.textPrimaryColor,
            ),
          ),
        if (aviso.cuerpo.isNotEmpty) ...[
          const SizedBox(height: 10),
          Text(
            aviso.cuerpo,
            style: TextStyle(
              fontFamily: 'Inter',
              fontSize: 16,
              height: 1.45,
              color: context.textSecondaryColor,
            ),
          ),
        ],
        const SizedBox(height: 22),
        SizedBox(
          width: double.infinity,
          child: FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: AppColors.primary,
              foregroundColor: textoSobreMarca,
            ),
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('Entendido'),
          ),
        ),
      ],
    );
  }
}
