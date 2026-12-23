import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:nexum_client/app/theme/zipa_icon.dart';
import 'package:nexum_client/app/theme/zipa_tokens.dart';

/// Una de las cuatro puertas de ZIPA, en la rejilla de la home.
///
/// El tinte de categoría vive SOLO aquí y en los badges. Antes estas tarjetas
/// eran dos rectángulos con degradado a sangre —naranja y azul— compitiendo
/// entre sí y con el verde de marca: con tres acentos, ninguno significaba
/// nada. Por eso el color sigue acotado al tinte de la categoría y el verde de
/// marca no aparece: eso no cambia.
///
/// La puerta es BAJA: nombre arriba, ilustración abajo a la derecha. Se probó
/// con la ilustración a 84 px, centrada, y las cuatro se comían media pantalla
/// («quedaron demasiado grandes, no hay armonía»); además tres de los archivos
/// miden 64 px y a ese tamaño salían borrosos. No subir de 64.
///
/// Va una ilustración a color, no el glifo pintado. Se
/// empezó con todo dibujado a mano para no depender de archivos, y el glifo
/// sigue ahí como respaldo, pero en pantalla un taxi ilustrado se reconoce
/// antes que una silueta de un solo tono y comunica a qué huele cada puerta.
///
/// Las cuatro ilustraciones son las de la MARCA, en `assets/`. Dos puertas
/// llegaron a dibujarse a mano porque di por hecho que no existían archivos
/// para ellas; existían —`servicios/restaurantes.png` y `categorias/bus.png`—
/// y el dibujo terminó tapando el icono propio de ZIPA. Antes de dibujar un
/// glifo de servicio: mirar en `assets/`.
///
/// El subtítulo va acotado a tres palabras a propósito. En una rejilla de dos
/// columnas, una frase más larga parte en tres líneas y descuadra la fila
/// entera; y si se deja en una línea con puntos suspensivos, no dice nada.
class TarjetaServicio extends StatefulWidget {
  const TarjetaServicio({
    required this.icono,
    required this.tinte,
    required this.titulo,
    required this.subtitulo,
    required this.onTap,
    this.ilustracion,
    this.proximamente = false,
    super.key,
  });

  /// La puerta se anuncia pero el servicio todavía no está abierto.
  ///
  /// Se dibuja apagada y con una píldora «Próximamente» en vez de retirarse:
  /// esconderla haría que el servicio no existiera para quien abre la app, y
  /// dejarla normal llevaría a un formulario que nadie puede atender. El
  /// `onTap` sigue siendo obligatorio porque tiene que EXPLICAR por qué no se
  /// puede todavía — un toque que no hace nada es lo que este repositorio ya
  /// barrió una vez.
  final bool proximamente;

  final ZipaIconName icono;

  /// Ilustración a color que reemplaza al glifo dentro del cuadro.
  ///
  /// El glifo sigue siendo obligatorio aunque haya ilustración: si el archivo
  /// falta o no carga, la puerta se dibuja igual en vez de dejar un cuadro
  /// vacío en la primera pantalla de la app.
  ///
  /// Hoy las cuatro puertas la llevan, y así debe seguir: una ilustración a
  /// color al lado de un glifo monocromo canta, y se vio en cuanto se montó
  /// solo la de Envíos. O todas, o ninguna.
  final String? ilustracion;

  final ZipaTinte tinte;
  final String titulo;

  /// Tres palabras como mucho.
  final String subtitulo;

  final VoidCallback onTap;

  @override
  State<TarjetaServicio> createState() => _TarjetaServicioState();
}

class _TarjetaServicioState extends State<TarjetaServicio> {
  bool _pulsada = false;

  @override
  Widget build(BuildContext context) {
    final pronto = widget.proximamente;
    final oscuro = Theme.of(context).brightness == Brightness.dark;
    final fondoIcono = oscuro
        ? widget.tinte.fondo.oscuro
        : widget.tinte.fondo.claro;
    final glifo = oscuro ? widget.tinte.glifo.oscuro : widget.tinte.glifo.claro;

    return AnimatedScale(
      scale: _pulsada ? 0.97 : 1,
      duration: const Duration(milliseconds: 110),
      curve: Curves.easeOut,
      child: Material(
        color: context.zSuperficie,
        borderRadius: BorderRadius.circular(20),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () {
            HapticFeedback.selectionClick();
            widget.onTap();
          },
          onTapDown: (_) => setState(() => _pulsada = true),
          onTapCancel: () => setState(() => _pulsada = false),
          onTapUp: (_) => setState(() => _pulsada = false),
          child: Ink(
            decoration: BoxDecoration(
              // Plana y del tinte de su puerta, sin borde ni degradado: el
              // color separa una de otra y la ilustración es la que destaca.
              color: Color.alphaBlend(
                fondoIcono.withValues(alpha: oscuro ? 0.85 : 0.70),
                context.zSuperficie,
              ),
            ),
            // Sin marca de agua. Se probó un glifo enorme y casi transparente
            // asomando por la esquina y en pantalla NO se lee como decoración:
            // se lee como una mancha recortada, como si algo se hubiera
            // dibujado mal. Un adorno que hace dudar de si la app está rota
            // resta más de lo que suma, y el velo del tinte ya da el cuerpo
            // que buscaba.
            child: Padding(
              padding: const EdgeInsets.fromLTRB(14, 12, 8, 6),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    widget.titulo,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 14.5,
                      fontWeight: FontWeight.w800,
                      color: pronto ? context.zTexto2 : context.zTexto,
                    ),
                  ),
                  const SizedBox(height: 1),
                  Text(
                    widget.subtitulo,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 11.5, color: context.zTexto2),
                  ),
                  // «Pronto» va abajo, al lado del dibujo: en la fila del
                  // título le robaba el sitio y «Intermunicipal» salía cortado.
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      if (pronto)
                        const Padding(
                          padding: EdgeInsets.only(bottom: 8),
                          child: _Pronto(),
                        ),
                      const Spacer(),
                      Opacity(
                        opacity: pronto ? 0.55 : 1,
                        child: SizedBox(
                          width: _ladoDibujo,
                          height: _ladoDibujo,
                          child: Center(child: _dibujo(glifo)),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  static const double _ladoDibujo = 52;

  Widget _dibujo(Color glifo) {
    final respaldo = Transform.scale(
      scale: 1.45,
      child: ZipaIcon(widget.icono, color: glifo),
    );
    if (widget.ilustracion == null) return respaldo;
    // `errorBuilder` vuelve al glifo si el archivo falta — una puerta sin
    // icono en la primera pantalla es peor que un icono monocromo.
    return Image.asset(
      widget.ilustracion!,
      width: _ladoDibujo,
      height: _ladoDibujo,
      fit: BoxFit.contain,
      errorBuilder: (_, __, ___) => respaldo,
    );
  }
}

/// La píldora de un servicio que se anuncia pero aún no abre.
class _Pronto extends StatelessWidget {
  const _Pronto();

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: context.zBorde,
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        'PRONTO',
        style: TextStyle(
          fontSize: 8.5,
          fontWeight: FontWeight.w800,
          letterSpacing: 0.6,
          color: context.zTexto2,
        ),
      ),
    );
  }
}
