/// Cómo se arma lo que el mensajero lee de un mandado.
library;

/// Un renglón de la lista de compra.
class ItemDeCompra {
  const ItemDeCompra(this.nombre, {this.cantidad = 1});

  final String nombre;
  final int cantidad;
}

/// «2 × Leche», un renglón por producto. Los vacíos no cuentan.
String describirLista(Iterable<ItemDeCompra> items) => items
    .map((i) => (n: i.nombre.trim(), c: i.cantidad))
    .where((i) => i.n.isNotEmpty)
    .map((i) => '${i.c} × ${i.n}')
    .join('\n');

/// Qué hace el mensajero si algo no hay. Se pregunta ANTES porque, cuando está
/// frente al mostrador, el cliente muchas veces no está mirando el celular.
enum SiNoHay {
  llamar('Llámame', 'Si no hay algo: llámame antes de decidir.'),
  parecido('Trae algo parecido', 'Si no hay algo: trae algo parecido.'),
  nada('No lo traigas', 'Si no hay algo: no lo traigas.');

  const SiNoHay(this.etiqueta, this.instruccion);
  final String etiqueta;
  final String instruccion;
}

/// Las notas que se mandan: la instrucción primero, que es lo que decide.
String? notasDelEncargo({SiNoHay? siNoHay, String notas = ''}) {
  final partes = [
    if (siNoHay != null) siNoHay.instruccion,
    if (notas.trim().isNotEmpty) notas.trim(),
  ];
  return partes.isEmpty ? null : partes.join('\n');
}
