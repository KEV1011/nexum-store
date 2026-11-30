import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:nexum_client/app/theme/zipa_icon.dart';
import 'package:nexum_client/app/theme/zipa_tokens.dart';
import 'package:nexum_client/core/config/api_config.dart';
import 'package:nexum_client/core/utils/currency_formatter.dart';
import 'package:nexum_client/features/businesses/domain/antojos.dart';
import 'package:nexum_client/features/businesses/domain/entities/'
    'business_entity.dart';

/// Un comercio, en una fila.
///
/// Sustituye a la tarjeta de portada grande. El motivo no es estético: con
/// tarjetas de 108 px de foto caben dos comercios en pantalla, así que
/// comparar —que es lo que hace quien tiene hambre— exigía desplazarse arriba
/// y abajo. En fila caben seis, y los tres datos con los que se decide
/// («categoría · tiempo · envío») quedan uno debajo de otro, alineados.
///
/// CERRADO NO DESAPARECE. Un comercio que no está recibiendo pedidos se
/// atenúa y cambia su insignia, pero sigue en la lista: esconderlo hace que
/// alguien piense que cerró para siempre, o que la app está rota porque «ayer
/// estaba y hoy no». Y saber que existe y abre mañana es información útil.
class FilaComercio extends StatelessWidget {
  const FilaComercio({required this.comercio, required this.onTap, super.key});

  final BusinessEntity comercio;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final abierto = comercio.isOpen;

    return Material(
      color: context.zSuperficie,
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        // Sin escala al pulsar, a diferencia del resto: esto vive dentro de
        // una lista que se desplaza, y una fila que se encoge mientras el dedo
        // arrastra se lee como un fallo. La onda del InkWell y la háptica ya
        // confirman el toque.
        onTap: () {
          HapticFeedback.selectionClick();
          onTap();
        },
        borderRadius: BorderRadius.circular(14),
        child: Ink(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: context.zBorde),
          ),
          child: Padding(
            padding: const EdgeInsets.all(10),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                // La foto SÍ se atenúa; el texto no tanto, porque un nombre
                // ilegible no ayuda a nadie a reconocer el sitio.
                Opacity(
                  opacity: abierto ? 1 : 0.45,
                  child: _Miniatura(comercio: comercio),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        comercio.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w700,
                          color: context.zTexto,
                        ),
                      ),
                      const SizedBox(height: 3),
                      Text(
                        _meta(),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 12.5,
                          color: context.zTexto3,
                        ),
                      ),
                      const SizedBox(height: 6),
                      // Abierto NO lleva insignia: con todos los de la lista
                      // abiertos, seis píldoras verdes iguales no dicen nada y
                      // le quitan el sitio a la nota, que sí distingue un local
                      // de otro. Cerrado sí la lleva (y la fila se atenúa).
                      Row(
                        children: [
                          _Nota(
                            rating: comercio.rating,
                            votos: comercio.ratingCount,
                          ),
                          if (!abierto) ...[
                            const SizedBox(width: 8),
                            Flexible(
                              child: _Insignia(
                                abierto: false,
                                motivo: comercio.cerradoMotivo,
                              ),
                            ),
                          ],
                        ],
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 6),
                const ZipaIcon(ZipaIconName.chevron, size: ZipaIconSize.inline),
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// «Restaurante · 25 min · Envío $3.000», con el domicilio gratis dicho con
  /// esa palabra: un «$0» se lee como que falta el dato.
  String _meta() {
    final envio = comercio.deliveryFee <= 0
        ? 'Envío gratis'
        : 'Envío ${CurrencyFormatter.format(comercio.deliveryFee)}';
    return '${comercio.category.label} · ${comercio.etaMinutes} min · $envio';
  }
}

class _Miniatura extends StatelessWidget {
  const _Miniatura({required this.comercio});

  final BusinessEntity comercio;

  @override
  Widget build(BuildContext context) {
    final url = comercio.imageUrl;
    final sinFoto = _SinFoto(ilustracion: ilustracionDeComercio(comercio));
    return ClipRRect(
      borderRadius: BorderRadius.circular(10),
      child: SizedBox(
        width: 76,
        height: 64,
        child: url == null || url.isEmpty
            ? sinFoto
            : Image.network(
                ApiConfig.resolveUrl(url),
                fit: BoxFit.cover,
                errorBuilder: (_, __, ___) => sinFoto,
                loadingBuilder: (context, hijo, progreso) =>
                    progreso == null ? hijo : sinFoto,
              ),
      ),
    );
  }
}

/// La ilustración que ocupa el sitio de la foto que el local no ha subido.
///
/// Lo que vende el local —su antojo («Pieros Pizza» → pizza) o, si no se
/// sabe, su rubro—, en el render 3D de la casa. Antes era un recuadro gris con
/// el icono de «imagen», y con la mayoría de locales sin foto la lista entera
/// se leía como fotos que no cargaron.
///
/// Un dibujo 3D no se confunde con una foto del sitio, que era lo que se
/// quería evitar con el recuadro gris (un degradado con cubiertos sí lo
/// parecía): nadie cree que la pizzería sea una pizza animada.
String ilustracionDeComercio(BusinessEntity c) {
  final antojo = antojoDelLocal(c);
  if (antojo != null) return antojo.ilustracion;
  switch (c.category) {
    case BusinessCategory.restaurant:
      return 'assets/servicios/restaurantes.png';
    case BusinessCategory.supermarket:
      return 'assets/mandados/mercado.png';
    case BusinessCategory.pharmacy:
      return 'assets/mandados/drogueria.png';
    case BusinessCategory.store:
      return 'assets/servicios/tiendas.png';
    case BusinessCategory.other:
      return 'assets/mandados/compras.png';
  }
}

class _SinFoto extends StatelessWidget {
  const _SinFoto({required this.ilustracion});

  final String ilustracion;

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      color: context.zHundida,
      child: Padding(
        padding: const EdgeInsets.all(9),
        child: Image.asset(
          ilustracion,
          fit: BoxFit.contain,
          // Si el archivo faltara, el hueco vuelve a verse como hueco.
          errorBuilder: (_, __, ___) => Center(
            child: ZipaIcon(ZipaIconName.sinFoto, color: context.zTexto3),
          ),
        ),
      ),
    );
  }
}

/// La nota del local, o «Nuevo» si nadie lo ha calificado.
///
/// Sin votos NO se pinta un número: un 0 o unas estrellas vacías se leen como
/// una mala nota, y es otra cosa — todavía nadie opinó. El conteo va al lado
/// porque un 4,9 con dos votos y otro con doscientos no dicen lo mismo.
class _Nota extends StatelessWidget {
  const _Nota({required this.rating, required this.votos});

  final double? rating;
  final int votos;

  @override
  Widget build(BuildContext context) {
    if (rating == null || votos == 0) {
      return Text(
        'Nuevo',
        style: TextStyle(
          fontSize: 12,
          fontWeight: FontWeight.w700,
          color: context.zMarcaTexto,
        ),
      );
    }
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        ZipaIcon(
          ZipaIconName.estrella,
          size: ZipaIconSize.inline,
          color: context.zTexto,
        ),
        const SizedBox(width: 2),
        Text(
          '${rating!.toStringAsFixed(1).replaceAll('.', ',')} ($votos)',
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w700,
            color: context.zTexto,
          ),
        ),
      ],
    );
  }
}

class _Insignia extends StatelessWidget {
  const _Insignia({required this.abierto, this.motivo});

  final bool abierto;
  final String? motivo;

  @override
  Widget build(BuildContext context) {
    final oscuro = Theme.of(context).brightness == Brightness.dark;
    final tinte = abierto ? ZipaTokens.abierto : ZipaTokens.cerrado;
    final fondo = oscuro ? tinte.fondo.oscuro : tinte.fondo.claro;
    final texto = oscuro ? tinte.glifo.oscuro : tinte.glifo.claro;

    // Con motivo se dice el motivo: «Cerrado» a secas deja al cliente sin
    // saber si vuelve en veinte minutos o el lunes.
    final etiqueta = abierto ? 'Abierto' : (motivo ?? 'Cerrado');

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: fondo,
        borderRadius: BorderRadius.circular(20),
      ),
      child: Text(
        etiqueta,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontSize: 11.5,
          fontWeight: FontWeight.w700,
          color: texto,
        ),
      ),
    );
  }
}
