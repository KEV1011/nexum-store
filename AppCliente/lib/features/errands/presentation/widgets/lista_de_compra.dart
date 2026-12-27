import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/features/errands/domain/encargo.dart';

/// La lista de compra: un renglón por producto, con su cantidad.
///
/// Antes era un cuadro de texto corrido. El mensajero tenía que separar los
/// productos leyendo un párrafo en el mostrador, y a la persona se le olvidaba
/// decir cuántos.
class ListaDeCompra extends StatefulWidget {
  const ListaDeCompra({required this.ejemplo, required this.onCambio, super.key});

  final String ejemplo;
  final ValueChanged<List<ItemDeCompra>> onCambio;

  @override
  State<ListaDeCompra> createState() => _ListaDeCompraState();
}

class _Renglon {
  final texto = TextEditingController();
  final foco = FocusNode();
  int cantidad = 1;

  void soltar() {
    texto.dispose();
    foco.dispose();
  }
}

class _ListaDeCompraState extends State<ListaDeCompra> {
  static const _maximo = 30;
  final _renglones = <_Renglon>[_Renglon()];

  @override
  void dispose() {
    for (final r in _renglones) {
      r.soltar();
    }
    super.dispose();
  }

  void _avisar() => widget.onCambio([
        for (final r in _renglones) ItemDeCompra(r.texto.text, cantidad: r.cantidad),
      ]);

  void _agregar() {
    // Un renglón en blanco basta: se vuelve a él en vez de apilar vacíos.
    for (final r in _renglones) {
      if (r.texto.text.trim().isEmpty) {
        r.foco.requestFocus();
        return;
      }
    }
    if (_renglones.length >= _maximo) return;
    final nuevo = _Renglon();
    setState(() => _renglones.add(nuevo));
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) nuevo.foco.requestFocus();
    });
  }

  void _cantidad(_Renglon r, int paso) {
    HapticFeedback.selectionClick();
    // Bajar de uno quita el producto, salvo el único renglón que queda.
    if (r.cantidad + paso < 1) {
      if (_renglones.length == 1) return;
      setState(() => _renglones.remove(r));
      WidgetsBinding.instance.addPostFrameCallback((_) => r.soltar());
    } else {
      setState(() => r.cantidad = (r.cantidad + paso).clamp(1, 99));
    }
    _avisar();
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (var i = 0; i < _renglones.length; i++)
          Padding(
            key: ObjectKey(_renglones[i]),
            padding: const EdgeInsets.only(bottom: 8),
            child: _fila(_renglones[i], i),
          ),
        TextButton.icon(
          style: TextButton.styleFrom(
            foregroundColor: context.primaryTextColor,
          ),
          onPressed: _agregar,
          icon: const Icon(Icons.add_rounded),
          label: const Text('Agregar otro producto'),
        ),
      ],
    );
  }

  Widget _fila(_Renglon r, int i) {
    final unico = _renglones.length == 1;
    return Row(
      children: [
        Expanded(
          child: TextField(
            controller: r.texto,
            focusNode: r.foco,
            textCapitalization: TextCapitalization.sentences,
            textInputAction: TextInputAction.next,
            inputFormatters: [LengthLimitingTextInputFormatter(90)],
            onChanged: (_) => _avisar(),
            onSubmitted: (_) => _agregar(),
            decoration: InputDecoration(
              hintText: i == 0 ? widget.ejemplo : 'Otro producto',
            ),
          ),
        ),
        const SizedBox(width: 4),
        IconButton(
          tooltip: r.cantidad == 1 ? 'Quitar producto' : 'Uno menos',
          onPressed: unico && r.cantidad == 1 ? null : () => _cantidad(r, -1),
          icon: Icon(
            r.cantidad == 1 && !unico
                ? Icons.delete_outline_rounded
                : Icons.remove_circle_outline_rounded,
          ),
        ),
        SizedBox(
          width: 24,
          child: Text(
            '${r.cantidad}',
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w800,
              color: context.textPrimaryColor,
            ),
          ),
        ),
        IconButton(
          tooltip: 'Uno más',
          onPressed: () => _cantidad(r, 1),
          icon: const Icon(Icons.add_circle_outline_rounded),
        ),
      ],
    );
  }
}
