// Filtro por tipo de comercio, en el home.
//
// POR QUÉ EXISTE. La puerta «Restaurantes» de la rejilla es, por dentro, un
// atajo de filtro (`_filtro = restaurant`): no abre otra pantalla. Era el
// ÚNICO atajo que había, así que el resto de rubros —tiendas de mercancía,
// supermercados, droguerías— solo se alcanzaban desplazándose por la lista
// entera. Con un almacén de ropa y electrodomésticos en el catálogo eso deja
// de ser un detalle: su sección no existía.
//
// Son la MISMA ficha de «¿Qué se te antoja?» (`FichaIlustrada`). Se probaron
// repartiéndose el ancho, con la escena a 136 px, y con dos rubros quedaban más
// grandes que los propios locales que filtran.
//
// Y NO SE DIBUJA UNA CATEGORÍA QUE NO TENGA COMERCIOS. Una tarjeta
// «Droguerías» en una plaza sin droguerías lleva a una lista vacía, que se
// lee como que la app está rota; la lista sale de lo que de verdad llegó.

import 'package:flutter/material.dart';
import 'package:nexum_client/features/businesses/domain/entities/'
    'business_entity.dart';
import 'package:nexum_client/features/businesses/domain/licores.dart';
import 'package:nexum_client/features/businesses/presentation/widgets/'
    'business_visuals.dart';
import 'package:nexum_client/shared/widgets/ficha_ilustrada.dart';

/// Devuelve las categorías presentes en [comercios], en orden fijo.
///
/// El orden es el del enum y no el de llegada: si dependiera de qué comercio
/// cargó primero, las tarjetas cambiarían de sitio entre una apertura y otra
/// y la gente tocaría la equivocada.
///
/// Con una sola categoría devuelve vacío: filtrar por lo único que hay no
/// filtra nada, y la fila solo ocuparía sitio.
List<BusinessCategory> categoriasPresentes(List<BusinessEntity> comercios) {
  final presentes = comercios.map((c) => c.category).toSet();
  // Licores no necesita una licorera: basta que alguien venda qué tomar.
  if (comercios.any(vendeLicor)) presentes.add(BusinessCategory.liquor);
  final ordenadas =
      BusinessCategory.values.where(presentes.contains).toList();
  return ordenadas.length < 2 ? const [] : ordenadas;
}

class FilaCategoriasComercio extends StatelessWidget {
  const FilaCategoriasComercio({
    required this.categorias,
    required this.seleccionada,
    required this.onSeleccionar,
    super.key,
  });

  final List<BusinessCategory> categorias;

  /// Null = todo, que es como abre la pantalla.
  final BusinessCategory? seleccionada;

  /// Recibe null cuando se toca la tarjeta ya activa: se des-elige tocándola
  /// otra vez. Sin eso, quien filtra una vez se queda dentro del filtro. (El
  /// título de la lista tiene además su «Quitar filtro».)
  final ValueChanged<BusinessCategory?> onSeleccionar;

  @override
  Widget build(BuildContext context) {
    if (categorias.isEmpty) return const SizedBox.shrink();
    return FilaFichas(
      fichas: [
        for (final c in categorias)
          TarjetaRubro(
            categoria: c,
            elegida: seleccionada == c,
            onTap: () => onSeleccionar(seleccionada == c ? null : c),
          ),
      ],
    );
  }
}

class TarjetaRubro extends StatelessWidget {
  const TarjetaRubro({
    required this.categoria,
    required this.elegida,
    required this.onTap,
    super.key,
  });

  final BusinessCategory categoria;
  final bool elegida;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => FichaIlustrada(
        ilustracion: categoria.ilustracion,
        nombre: categoria.plural,
        etiqueta: elegida
            ? '${categoria.plural}, elegido. Toca para ver todo'
            : 'Ver ${categoria.plural}',
        elegida: elegida,
        respaldo: Icon(categoria.icon, size: 34, color: categoria.color),
        onTap: onTap,
      );
}
