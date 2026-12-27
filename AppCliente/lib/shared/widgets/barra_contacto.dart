import 'package:flutter/material.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/app/theme/contraste.dart';

/// Escribir y llamar en un solo renglón: el campo del chat y, pegado, el
/// teléfono.
///
/// Es el único sitio de la pantalla desde donde se contacta a la otra persona.
/// Antes el chat era un círculo arriba y «Llamar» una pastilla suelta sobre el
/// mapa: dos botones de dos familias para lo mismo.
class BarraContacto extends StatelessWidget {
  const BarraContacto({
    required this.texto,
    required this.onEscribir,
    required this.onLlamar,
    this.noLeidos = 0,
    super.key,
  });

  /// Alto de todo lo que se toca en este bloque (y de las acciones de al lado).
  static const double alto = 44;

  /// «Escríbele a Kevin».
  final String texto;
  final int noLeidos;
  final VoidCallback onEscribir;
  final VoidCallback onLlamar;

  @override
  Widget build(BuildContext context) {
    final verde =
        context.isDarkTheme ? AppColors.primary : AppColors.primaryTexto;
    return Row(
      children: [
        Expanded(
          child: Material(
            color: context.surfaceVariantColor,
            borderRadius: BorderRadius.circular(alto / 2),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: onEscribir,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: alto),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  child: Row(
                    children: [
                      Icon(Icons.chat_bubble_rounded, size: 18, color: verde),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          noLeidos == 0
                              ? texto
                              : noLeidos == 1
                                  ? 'Tienes un mensaje nuevo'
                                  : 'Tienes $noLeidos mensajes nuevos',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: noLeidos == 0
                                ? FontWeight.w500
                                : FontWeight.w700,
                            color: noLeidos == 0
                                ? context.textSecondaryColor
                                : context.textPrimaryColor,
                          ),
                        ),
                      ),
                      if (noLeidos > 0)
                        Badge(
                          backgroundColor: AppColors.primary,
                          textColor: textoSobreMarca,
                          label: Text('$noLeidos'),
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
        const SizedBox(width: 8),
        IconButton(
          tooltip: 'Llamar',
          onPressed: onLlamar,
          style: IconButton.styleFrom(
            fixedSize: const Size.square(alto),
            minimumSize: const Size.square(alto),
            padding: EdgeInsets.zero,
            tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            backgroundColor: context.surfaceVariantColor,
            foregroundColor: verde,
          ),
          icon: const Icon(Icons.call_rounded, size: 20),
        ),
      ],
    );
  }
}
