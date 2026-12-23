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
/// Lo que sí cambió: la puerta es su ILUSTRACIÓN, grande y centrada sobre el
/// tinte, con el nombre debajo (el estilo que pidió el equipo, referencia: la
/// home de Rappi). Encerrada en un cuadro de 54 se veía como un icono.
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
    this.ancha = false,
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

  /// Ocupa el ancho entero en vez de media fila.
  ///
  /// Existe porque las puertas son CINCO y la rejilla es de dos columnas: con
  /// cinco tarjetas iguales la última queda huérfana al lado de un hueco, que
  /// se lee como que falta algo. Una tarjeta ancha se lee como una decisión.
  /// En esa forma el icono va a la izquierda y el texto al lado —apilarlo
  /// dejaría media tarjeta vacía—.
  final bool ancha;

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
        borderRadius: BorderRadius.circular(24),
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
              padding: const EdgeInsets.fromLTRB(10, 10, 10, 14),
              child: Flex(
                // Apilada en media fila; en línea cuando ocupa el ancho
                // entero, donde una columna dejaría la mitad derecha vacía.
                direction: widget.ancha ? Axis.horizontal : Axis.vertical,
                crossAxisAlignment: widget.ancha
                    ? CrossAxisAlignment.center
                    : CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: [
                  // Apilada, «Pronto» va arriba a la derecha, al lado del
                  // cuadro: en la fila del título le robaba el sitio y
                  // «Intermunicipal» salía cortado en «Intermuni…».
                  if (pronto && !widget.ancha)
                    Stack(
                      children: [
                        _cuadro(fondoIcono, glifo),
                        const Positioned(top: 0, right: 0, child: _Pronto()),
                      ],
                    )
                  else
                    _cuadro(fondoIcono, glifo),
                  SizedBox(
                    width: widget.ancha ? 14 : 0,
                    height: widget.ancha ? 0 : 8,
                  ),
                  // Ancha: el texto se lleva el resto de la fila. Sin el
                  // Expanded, un subtítulo largo desbordaría en vez de
                  // recortarse con puntos suspensivos.
                  _envolver(
                    ancha: widget.ancha,
                    hijo: Column(
                      crossAxisAlignment: widget.ancha
                          ? CrossAxisAlignment.start
                          : CrossAxisAlignment.center,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        // El título va en `Flexible` porque dentro de un `Row`
                        // el texto deja de envolverse: recibe ancho infinito y
                        // desborda la columna en vez de recortarse. Un `Text`
                        // suelto en el `Column` sí envolvía, y al meterlo en
                        // una fila para poner la píldora se perdió — lo cazó
                        // `tarjeta_servicio_test` con un desborde de 1,8 px en
                        // la tarjeta estrecha.
                        Row(
                          mainAxisAlignment: widget.ancha
                              ? MainAxisAlignment.start
                              : MainAxisAlignment.center,
                          children: [
                            Flexible(
                              child: Text(
                                widget.titulo,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 15.5,
                                  fontWeight: FontWeight.w800,
                                  color: pronto
                                      ? context.zTexto2
                                      : context.zTexto,
                                ),
                              ),
                            ),
                            if (pronto && widget.ancha) ...[
                              const SizedBox(width: 7),
                              const _Pronto(),
                            ],
                          ],
                        ),
                        const SizedBox(height: 2),
                        Text(
                          widget.subtitulo,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 12.5,
                            color: context.zTexto2,
                          ),
                        ),
                      ],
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

  Widget _cuadro(Color fondoIcono, Color glifo) {
    // Media fila: la ilustración es lo que se ve de la puerta y va grande y
    // sin recuadro, sobre el tinte. Encerrada en un cuadro de 54 se leía como
    // un icono de ajustes. En la forma ancha sí va en su cuadro, al lado del
    // texto.
    final grande = !widget.ancha;
    final respaldo = Transform.scale(
      scale: grande ? 2 : 1.45,
      child: ZipaIcon(widget.icono, color: glifo),
    );
    final dibujo = widget.ilustracion == null
        ? respaldo
        // `errorBuilder` vuelve al glifo si el archivo falta — una puerta sin
        // icono en la primera pantalla es peor que un icono monocromo.
        : Image.asset(
            widget.ilustracion!,
            // Con alto: sin él la imagen se queda en su tamaño propio (64).
            height: grande ? 84 : null,
            fit: BoxFit.contain,
            errorBuilder: (_, __, ___) => respaldo,
          );
    if (grande) {
      return SizedBox(
        height: 84,
        width: double.infinity,
        child: Opacity(
          opacity: widget.proximamente ? 0.55 : 1,
          child: Center(child: dibujo),
        ),
      );
    }
    return Container(
      width: 54,
      height: 54,
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [fondoIcono, Color.lerp(fondoIcono, glifo, 0.16)!],
        ),
        borderRadius: BorderRadius.circular(16),
      ),
      alignment: Alignment.center,
      child: dibujo,
    );
  }

  /// `Expanded` solo tiene sentido dentro de una fila: en la forma apilada
  /// haría que la tarjeta intentara crecer a lo alto sin límite.
  static Widget _envolver({required bool ancha, required Widget hijo}) =>
      ancha ? Expanded(child: hijo) : hijo;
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
