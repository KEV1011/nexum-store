import 'package:flutter/material.dart';
import 'package:nexum_driver/app/theme/adaptive_colors.dart';
import 'package:nexum_driver/app/theme/app_colors.dart';
import 'package:nexum_driver/shared/widgets/barra_contacto.dart';

/// Una acción del servicio en curso: navegar, ver la lista, avisar el tiempo.
class AccionServicio {
  const AccionServicio({
    required this.icono,
    required this.texto,
    required this.onTap,
    this.detalle,
  });

  final IconData icono;
  final String texto;

  /// Lo que lee TalkBack cuando el texto corto no basta.
  final String? detalle;
  final VoidCallback onTap;
}

/// Contacto y acciones del servicio, dentro del panel de abajo y en las tres
/// fases.
///
/// Flotaban sobre el mapa, una debajo de otra y cada una con su color: con el
/// botón de llamar ya eran tres pastillas tapando las calles, más el chat y el
/// reloj arriba quitándole el sitio al estado («Yend…»).
class AccionesServicio extends StatelessWidget {
  const AccionesServicio({
    required this.contacto,
    required this.acciones,
    super.key,
  });

  final BarraContacto contacto;
  final List<AccionServicio> acciones;

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        contacto,
        if (acciones.isNotEmpty) ...[
          const SizedBox(height: 8),
          Row(
            children: [
              for (final (i, a) in acciones.indexed) ...[
                if (i > 0) const SizedBox(width: 8),
                Expanded(child: _boton(context, a)),
              ],
            ],
          ),
        ],
      ],
    );
  }

  Widget _boton(BuildContext context, AccionServicio a) => Semantics(
        button: true,
        label: a.detalle ?? a.texto,
        excludeSemantics: true,
        child: Material(
          color: context.surfaceVariantColor,
          borderRadius: BorderRadius.circular(BarraContacto.alto / 2),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: a.onTap,
            child: SizedBox(
              height: BarraContacto.alto,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 4),
                // Se encoge antes que partirse: en un teléfono angosto o con la
                // letra grande, tres botones comparten el ancho.
                // Con tope de letra, para que los tres queden del mismo tamaño y
                // no uno encogido al lado de otro que sí cupo.
                child: MediaQuery.withClampedTextScaling(
                  maxScaleFactor: 1.1,
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Row(
                      children: [
                        Icon(
                          a.icono,
                          size: 18,
                          color: context.isDarkTheme
                              ? AppColors.primary
                              : AppColors.primaryTexto,
                        ),
                        const SizedBox(width: 6),
                        Text(
                          a.texto,
                          style: TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w700,
                            color: context.textPrimaryColor,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
}
