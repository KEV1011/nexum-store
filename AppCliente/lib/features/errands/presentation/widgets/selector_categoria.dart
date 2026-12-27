import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:nexum_client/app/theme/zipa_tokens.dart';
import 'package:nexum_client/features/errands/domain/entities/errand_entity.dart';
import 'package:nexum_client/features/errands/presentation/widgets/fila_categorias_mandado.dart';

/// Las mismas categorías dentro del mandado, donde ya no se está explorando
/// sino llenando un formulario: una fila baja, para que lo primero que se vea
/// sea lo que hay que escribir.
class SelectorCategoria extends StatelessWidget {
  const SelectorCategoria({
    required this.categorias,
    required this.elegida,
    required this.onElegir,
    super.key,
  });

  final List<ErrandCategory> categorias;
  final ErrandCategory elegida;
  final ValueChanged<ErrandCategory> onElegir;

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 16),
        child: Row(
          children: [
            for (final (i, c) in categorias.indexed) ...[
              if (i > 0) const SizedBox(width: 8),
              _pastilla(context, c),
            ],
          ],
        ),
      );

  Widget _pastilla(BuildContext context, ErrandCategory c) {
    final marcada = c == elegida;
    return Semantics(
      button: true,
      selected: marcada,
      child: Material(
        color: context.zHundida,
        shape: StadiumBorder(
          side: BorderSide(
            color: marcada ? ZipaTokens.marca : Colors.transparent,
            width: 2,
          ),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () {
            HapticFeedback.selectionClick();
            onElegir(c);
          },
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: Row(
                children: [
                  Image.asset(
                    ilustracionesDeMandado[c] ?? '',
                    width: 22,
                    height: 22,
                    errorBuilder: (_, __, ___) =>
                        Icon(c.icon, size: 18, color: c.color),
                  ),
                  const SizedBox(width: 7),
                  Text(
                    nombreDeMandado(c),
                    style: TextStyle(
                      fontSize: 13.5,
                      fontWeight: marcada ? FontWeight.w800 : FontWeight.w600,
                      color: context.zTexto,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
