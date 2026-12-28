import 'package:flutter/material.dart';
import 'package:nexum_client/features/support/presentation/screens/'
    'support_tickets_screen.dart';

/// El servidor no canceló y dice por qué. Con la salida a la mano: un aviso
/// que se va solo dejaría al cliente sin saber que su pedido sigue en camino.
Future<void> avisarQueNoSeCancelo(BuildContext context, String motivo) async {
  final soporte = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: const Text('No se canceló'),
      content: Text(motivo),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(ctx).pop(true),
          child: const Text('Hablar con soporte'),
        ),
        TextButton(
          onPressed: () => Navigator.of(ctx).pop(false),
          child: const Text('Entendido'),
        ),
      ],
    ),
  );
  if ((soporte ?? false) && context.mounted) {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(builder: (_) => const SupportTicketsScreen()),
    );
  }
}
