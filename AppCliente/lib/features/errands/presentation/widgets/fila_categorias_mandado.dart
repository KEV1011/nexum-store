// Las siete cosas que ZIPA te trae, visibles sin abrir nada.
//
// Existían desde el principio —Farmacia, Mercado, Documentos, Pagos, Comida,
// Compras, Otro— con su pantalla completa, y estaban a CINCO toques: home →
// Movilidad → hoja → Envíos → hoja → «Compra o diligencia». Nadie descubre un
// servicio así. Quien quiere que le traigan algo de la droguería no sabe que
// la app lo hace, y la mitad de la oferta no existe en la práctica.
//
// Por eso van en el home y cada una entra a SU categoría ya elegida: tocar
// «Droguería» y tener que volver a decir «droguería» es preguntar dos veces.

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_client/app/router/app_router.dart';
import 'package:nexum_client/app/theme/zipa_tokens.dart';
import 'package:nexum_client/features/errands/domain/entities/errand_entity.dart';
import 'package:nexum_client/shared/widgets/ficha_ilustrada.dart';

/// Carrusel de categorías de encargo para el home.
class FilaCategoriasMandado extends StatelessWidget {
  const FilaCategoriasMandado({super.key});

  /// «Otro» se queda fuera del carrusel: no comunica nada y ocuparía el sitio
  /// de algo que sí. Sigue disponible dentro de la pantalla del encargo, que
  /// es donde tiene sentido («no era ninguna de esas»).
  static const _visibles = [
    ErrandCategory.pharmacy,
    ErrandCategory.groceries,
    ErrandCategory.food,
    ErrandCategory.payments,
    ErrandCategory.documents,
    ErrandCategory.shopping,
  ];

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 2),
          child: Text(
            '¿Qué te traemos?',
            style: TextStyle(
              fontSize: 17,
              fontWeight: FontWeight.w800,
              color: context.zTexto,
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
          child: Text(
            'Lo compramos, lo recogemos y te lo llevamos',
            style: TextStyle(fontSize: 12.5, color: context.zTexto2),
          ),
        ),
        // Horizontal a propósito: que asome media tarjeta al borde dice «hay
        // más» sin gastar una línea de texto en decirlo.
        FilaFichas(
          fichas: [for (final c in _visibles) _Categoria(categoria: c)],
        ),
      ],
    );
  }
}

/// Ilustraciones 3D de cada categoría (Fluent Emoji de Microsoft, MIT; el
/// aviso de licencia va en `assets/licencias/` y se registra en main.dart).
///
/// Eran glifos planos de Material —los mismos de cualquier app— en lo primero
/// que se ve al bajar por el inicio. Las genera
/// `tools/procesar-ilustraciones-3d.py`; ahí está de qué emoji sale cada una.
const Map<ErrandCategory, String> _ilustraciones = {
  ErrandCategory.pharmacy: 'assets/mandados/drogueria.png',
  ErrandCategory.groceries: 'assets/mandados/mercado.png',
  ErrandCategory.food: 'assets/mandados/comida.png',
  ErrandCategory.payments: 'assets/mandados/pagos.png',
  ErrandCategory.documents: 'assets/mandados/documentos.png',
  ErrandCategory.shopping: 'assets/mandados/compras.png',
};

class _Categoria extends StatelessWidget {
  const _Categoria({required this.categoria});

  final ErrandCategory categoria;

  @override
  Widget build(BuildContext context) => FichaMandado(
        categoria: categoria,
        onTap: () => context.push(AppRoutes.errandBooking, extra: categoria),
      );
}

/// La ficha de una categoría: la misma en el inicio y dentro del mandado, donde
/// además se ve cuál está elegida.
class FichaMandado extends StatelessWidget {
  const FichaMandado({
    required this.categoria,
    required this.onTap,
    this.elegida = false,
    super.key,
  });

  final ErrandCategory categoria;
  final VoidCallback onTap;
  final bool elegida;

  @override
  Widget build(BuildContext context) {
    final nombre = categoria == ErrandCategory.pharmacy
        // «Farmacia» es como se llama el negocio; «Droguería» es como lo llama
        // la gente en Colombia, y es la palabra que busca.
        ? 'Droguería'
        : categoria.label;
    return FichaIlustrada(
      ilustracion: _ilustraciones[categoria] ?? '',
      nombre: nombre,
      etiqueta: nombre,
      elegida: elegida,
      // Si el archivo faltara, el glifo de siempre: un cuadro vacío se lee
      // como app rota.
      respaldo: Icon(categoria.icon, color: categoria.color, size: 30),
      onTap: onTap,
    );
  }
}
