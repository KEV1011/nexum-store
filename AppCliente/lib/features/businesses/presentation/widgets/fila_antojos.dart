// «¿Qué se te antoja?»: el carrusel de antojos de la home.
//
// El estilo es el que eligió el dueño con su captura de referencia: tarjeta
// gris clara y redondeada, el render 3D con su sombra de contacto arriba y el
// nombre debajo, DENTRO de la tarjeta. No es una píldora: aquí se elige qué se
// quiere comer, y eso pide una cosa que se reconozca de un vistazo.
//
// Va FUERA del bloque de explorar, como las píldoras de categoría: con un
// antojo elegido es la única forma de saltar a otro sin quitarlo antes.

import 'package:flutter/material.dart';
import 'package:nexum_client/app/theme/zipa_tokens.dart';
import 'package:nexum_client/features/businesses/domain/antojos.dart';
import 'package:nexum_client/shared/widgets/ficha_ilustrada.dart';

class FilaAntojos extends StatelessWidget {
  const FilaAntojos({
    required this.antojos,
    required this.seleccionado,
    required this.onSeleccionar,
    this.titulo = '¿Qué se te antoja?',
    super.key,
  });

  /// En Licores es la misma fila con otra pregunta.
  final String titulo;

  /// Solo los que tienen locales (ver `antojosPresentes`).
  final List<Antojo> antojos;

  /// Clave del elegido, o null.
  final String? seleccionado;

  /// Tocar el elegido lo quita: así se sale sin buscar otro botón.
  final ValueChanged<String?> onSeleccionar;

  @override
  Widget build(BuildContext context) {
    // Sin antojos no se dibuja NADA, ni el título: un título sobre una fila
    // vacía promete algo que no hay.
    if (antojos.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
          child: Text(
            titulo,
            style: TextStyle(
              fontSize: 17,
              fontWeight: FontWeight.w800,
              color: context.zTexto,
            ),
          ),
        ),
        FilaFichas(
          fichas: [
            for (final a in antojos)
              TarjetaAntojo(
                antojo: a,
                elegido: a.clave == seleccionado,
                onTap: () =>
                    onSeleccionar(a.clave == seleccionado ? null : a.clave),
              ),
          ],
        ),
      ],
    );
  }
}

class TarjetaAntojo extends StatelessWidget {
  const TarjetaAntojo({
    required this.antojo,
    required this.elegido,
    required this.onTap,
    super.key,
  });

  final Antojo antojo;
  final bool elegido;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => FichaIlustrada(
        ilustracion: antojo.ilustracion,
        nombre: antojo.nombre,
        etiqueta: elegido
            ? '${antojo.nombre}, elegido. Toca para quitarlo'
            : 'Ver ${antojo.nombre}',
        elegida: elegido,
        onTap: onTap,
      );
}
