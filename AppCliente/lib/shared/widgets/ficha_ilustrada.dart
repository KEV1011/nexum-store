import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:nexum_client/app/theme/zipa_tokens.dart';

/// La ficha con ilustración de las filas del inicio: antojos, mandados y tipos
/// de local.
///
/// Es UNA para las tres a propósito. Cada fila tenía la suya, con su medida,
/// su letra y su redondeo, y juntas en pantalla competían entre sí: el dueño
/// lo resumió en «quedaron demasiado grandes, no hay armonía». Si una fila
/// necesita verse distinta, que cambie el [fondo], no la medida.
class FichaIlustrada extends StatefulWidget {
  const FichaIlustrada({
    required this.ilustracion,
    required this.nombre,
    required this.etiqueta,
    required this.onTap,
    this.elegida = false,
    this.fondo,
    this.respaldo,
    super.key,
  });

  static const double ancho = 92;
  static const double alto = 100;
  static const double separacion = 10;

  final String ilustracion;
  final String nombre;

  /// Lo que lee TalkBack.
  final String etiqueta;
  final bool elegida;
  final Color? fondo;

  /// Lo que se pinta si el archivo no carga.
  final Widget? respaldo;
  final VoidCallback onTap;

  @override
  State<FichaIlustrada> createState() => _FichaIlustradaState();
}

class _FichaIlustradaState extends State<FichaIlustrada> {
  bool _pulsada = false;

  @override
  Widget build(BuildContext context) {
    final elegida = widget.elegida;
    return Semantics(
      button: true,
      selected: elegida,
      label: widget.etiqueta,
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
          scale: _pulsada ? 0.95 : 1,
          duration: const Duration(milliseconds: 110),
          curve: Curves.easeOut,
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 160),
            width: FichaIlustrada.ancho,
            height: FichaIlustrada.alto,
            decoration: BoxDecoration(
              color: widget.fondo ?? context.zHundida,
              borderRadius: BorderRadius.circular(20),
              // La elegida se marca con el borde y no con el fondo: la
              // ilustración tiene que seguir leyéndose igual.
              border: Border.all(
                color: elegida ? ZipaTokens.marca : Colors.transparent,
                width: 2,
              ),
            ),
            padding: const EdgeInsets.fromLTRB(2, 9, 2, 8),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(
                  child: Image.asset(
                    widget.ilustracion,
                    width: 52,
                    fit: BoxFit.contain,
                    errorBuilder: (_, __, ___) =>
                        widget.respaldo ?? const SizedBox.shrink(),
                  ),
                ),
                const SizedBox(height: 6),
                // Se encoge para caber: un nombre cortado obliga a adivinar.
                // La letra está puesta para que casi ninguno lo necesite; si
                // no, unos salían más chicos que el vecino.
                FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    widget.nombre,
                    maxLines: 1,
                    style: TextStyle(
                      fontSize: 11.5,
                      fontWeight: elegida ? FontWeight.w800 : FontWeight.w600,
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

/// Fila de [FichaIlustrada] que se desplaza a lo ancho.
class FilaFichas extends StatelessWidget {
  const FilaFichas({required this.fichas, super.key});

  final List<Widget> fichas;

  @override
  Widget build(BuildContext context) => SizedBox(
        height: FichaIlustrada.alto,
        child: ListView.separated(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.symmetric(horizontal: 16),
          itemCount: fichas.length,
          separatorBuilder: (_, __) =>
              const SizedBox(width: FichaIlustrada.separacion),
          itemBuilder: (_, i) => fichas[i],
        ),
      );
}
