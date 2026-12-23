// Filtro por tipo de comercio, en el home.
//
// POR QUÉ EXISTE. La puerta «Restaurantes» de la rejilla es, por dentro, un
// atajo de filtro (`_filtro = restaurant`): no abre otra pantalla. Era el
// ÚNICO atajo que había, así que el resto de rubros —tiendas de mercancía,
// supermercados, droguerías— solo se alcanzaban desplazándose por la lista
// entera. Con un almacén de ropa y electrodomésticos en el catálogo eso deja
// de ser un detalle: su sección no existía.
//
// Son TARJETAS con una escena 3D, como las de «¿Qué se te antoja?»: el dueño y
// su equipo pidieron este estilo (referencia: la home de Rappi). Antes eran
// píldoras con un icono de línea de 16 px que no decía qué se vende ahí.
//
// Y NO SE DIBUJA UNA CATEGORÍA QUE NO TENGA COMERCIOS. Una tarjeta
// «Droguerías» en una plaza sin droguerías lleva a una lista vacía, que se
// lee como que la app está rota; la lista sale de lo que de verdad llegó.

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:nexum_client/app/theme/zipa_tokens.dart';
import 'package:nexum_client/features/businesses/domain/entities/'
    'business_entity.dart';
import 'package:nexum_client/features/businesses/presentation/widgets/'
    'business_visuals.dart';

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
  final ordenadas =
      BusinessCategory.values.where(presentes.contains).toList();
  return ordenadas.length < 2 ? const [] : ordenadas;
}

class FilaCategoriasComercio extends StatelessWidget {
  const FilaCategoriasComercio({
    required this.categorias,
    required this.seleccionada,
    required this.onSeleccionar,
    this.compacta = false,
    super.key,
  });

  final List<BusinessCategory> categorias;

  /// Null = todo, que es como abre la pantalla.
  final BusinessCategory? seleccionada;

  /// Recibe null cuando se toca la tarjeta ya activa: se des-elige tocándola
  /// otra vez. Sin eso, quien filtra una vez se queda dentro del filtro. (El
  /// título de la lista tiene además su «Quitar filtro».)
  final ValueChanged<BusinessCategory?> onSeleccionar;

  /// Con resultados en pantalla la fila se encoge: lo que se quiere ver es la
  /// lista, no el filtro.
  final bool compacta;

  /// Hasta aquí las tarjetas se reparten el ancho; con más, se desplazan.
  static const int _caben = 3;

  @override
  Widget build(BuildContext context) {
    if (categorias.isEmpty) return const SizedBox.shrink();

    final caben = categorias.length <= _caben;
    TarjetaRubro tarjeta(BusinessCategory c) => TarjetaRubro(
          categoria: c,
          elegida: seleccionada == c,
          // En la fila que se desplaza, la letra a la que cabe el nombre más
          // largo («Supermercados»): si no, unos salían más chicos que otros.
          letra: caben && !compacta ? 14.5 : 12.5,
          onTap: () => onSeleccionar(seleccionada == c ? null : c),
        );

    return AnimatedContainer(
      duration: const Duration(milliseconds: 180),
      height: compacta ? 92 : 136,
      child: caben
          ? Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (final (i, c) in categorias.indexed) ...[
                    if (i > 0) const SizedBox(width: 12),
                    Expanded(child: tarjeta(c)),
                  ],
                ],
              ),
            )
          : ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 16),
              itemCount: categorias.length,
              separatorBuilder: (_, __) => const SizedBox(width: 10),
              // 112: en un teléfono de 360 la cuarta asoma cortada, que es lo
              // que dice que la fila se desplaza.
              itemBuilder: (_, i) =>
                  SizedBox(width: 112, child: tarjeta(categorias[i])),
            ),
    );
  }
}

class TarjetaRubro extends StatefulWidget {
  const TarjetaRubro({
    required this.categoria,
    required this.elegida,
    required this.onTap,
    this.letra = 14.5,
    super.key,
  });

  final BusinessCategory categoria;
  final bool elegida;
  final double letra;
  final VoidCallback onTap;

  @override
  State<TarjetaRubro> createState() => _TarjetaRubroState();
}

class _TarjetaRubroState extends State<TarjetaRubro> {
  bool _pulsada = false;

  @override
  Widget build(BuildContext context) {
    final c = widget.categoria;
    final elegida = widget.elegida;
    final oscuro = Theme.of(context).brightness == Brightness.dark;
    // El tinte del rubro, muy bajo: da temperatura a la tarjeta sin competir
    // con la ilustración, que es la que tiene que verse.
    final fondo = Color.alphaBlend(
      c.color.withValues(alpha: oscuro ? 0.20 : 0.09),
      context.zSuperficie,
    );

    return Semantics(
      button: true,
      selected: elegida,
      label: elegida
          ? '${c.plural}, elegido. Toca para ver todo'
          : 'Ver ${c.plural}',
      excludeSemantics: true,
      child: GestureDetector(
        onTapDown: (_) => setState(() => _pulsada = true),
        onTapCancel: () => setState(() => _pulsada = false),
        onTap: () {
          setState(() => _pulsada = false);
          HapticFeedback.selectionClick();
          widget.onTap();
        },
        child: AnimatedScale(
          scale: _pulsada ? 0.96 : 1,
          duration: const Duration(milliseconds: 110),
          curve: Curves.easeOut,
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 160),
            decoration: BoxDecoration(
              color: fondo,
              borderRadius: BorderRadius.circular(24),
              // La elegida se marca con el borde y no con el fondo: la
              // ilustración tiene que seguir leyéndose igual.
              border: Border.all(
                color: elegida ? ZipaTokens.marca : Colors.transparent,
                width: 2,
              ),
            ),
            padding: const EdgeInsets.fromLTRB(6, 8, 6, 9),
            child: Column(
              children: [
                Expanded(
                  child: Image.asset(
                    c.ilustracion,
                    fit: BoxFit.contain,
                    // Sin el archivo, el icono de siempre: la tarjeta sigue
                    // sirviendo.
                    errorBuilder: (_, __, ___) =>
                        Icon(c.icon, size: 36, color: c.color),
                  ),
                ),
                const SizedBox(height: 4),
                // Se encoge para caber: un nombre cortado obliga a adivinar.
                FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    c.plural,
                    maxLines: 1,
                    style: TextStyle(
                      fontSize: widget.letra,
                      fontWeight: elegida ? FontWeight.w800 : FontWeight.w700,
                      color: context.zTexto,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
