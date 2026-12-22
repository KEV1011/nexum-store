/// Entregar licor: solo a un mayor de 18 años y viéndole la cédula.
///
/// El cliente ya lo declaró en la app, pero una casilla la marca cualquiera.
/// Quien de verdad puede impedir que un menor reciba licor es quien está en la
/// puerta, y el servidor guarda a qué hora dijo que la revisó.
library;

import 'package:flutter/material.dart';
import 'package:nexum_driver/app/theme/app_colors.dart';

/// El aviso en la oferta: se sabe ANTES de aceptar.
///
/// Fondo claro fijo con letra oscura fija, en los dos temas: va sobre
/// tarjetas que no siempre siguen el tema.
class AvisoCedula extends StatelessWidget {
  const AvisoCedula({super.key});

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: AppColors.warningContainer,
        borderRadius: BorderRadius.circular(12),
      ),
      child: const Row(
        children: [
          Icon(Icons.badge_outlined, size: 20, color: AppColors.textPrimary),
          SizedBox(width: 8),
          Expanded(
            child: Text(
              'Lleva licor: pide la cédula al entregar (+18)',
              style: TextStyle(
                fontFamily: 'Inter',
                fontSize: 13,
                fontWeight: FontWeight.w700,
                color: AppColors.textPrimary,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Pregunta si se revisó la cédula. `true` = es mayor y se puede entregar.
Future<bool> confirmarCedula(BuildContext context) async {
  final mayor = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (ctx) => AlertDialog(
      title: const Text('Pide la cédula'),
      content: const Text(
        'Este pedido lleva licor. Entrégalo solo si quien recibe es mayor de '
        '18 años y te muestra su cédula.',
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(ctx).pop(false),
          child: const Text('No es mayor'),
        ),
        // El tema da a los botones ancho infinito: aquí van uno al lado del
        // otro, así que se fija el mínimo.
        ElevatedButton(
          style: ElevatedButton.styleFrom(minimumSize: const Size(0, 44)),
          onPressed: () => Navigator.of(ctx).pop(true),
          child: const Text('Ya la revisé'),
        ),
      ],
    ),
  );
  if (mayor == null) return false;
  if (!mayor && context.mounted) {
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('No lo entregues'),
        content: const Text(
          'Pregunta si hay un adulto que pueda recibirlo. Si no, escríbele a '
          'soporte de ZIPA para que te digan qué hacer con el pedido.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Entendido'),
          ),
        ],
      ),
    );
  }
  return mayor;
}
