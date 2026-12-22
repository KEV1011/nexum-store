// «Soy mayor de 18»: solo aparece cuando lo pedido lleva licor.
//
// Es una declaración, no el control: quien de verdad lo comprueba es el
// repartidor, que pide la cédula al entregar. Por eso el texto lo dice — quien
// no la tenga a mano se entera antes de pagar y no en la puerta.

import 'package:flutter/material.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/app/theme/app_colors.dart';

/// Lo que se le dice a quien intenta pedir licor sin marcar la casilla.
const kFaltaMayorDeEdad =
    'Tu pedido lleva licor: confirma que eres mayor de 18 años.';

class CasillaMayorEdad extends StatelessWidget {
  const CasillaMayorEdad({
    required this.marcada,
    required this.onCambio,
    super.key,
  });

  final bool marcada;
  final ValueChanged<bool> onCambio;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: marcada
          ? AppColors.primary.withValues(alpha: 0.08)
          : context.surfaceColor,
      borderRadius: BorderRadius.circular(12),
      child: CheckboxListTile(
        value: marcada,
        onChanged: (v) => onCambio(v ?? false),
        controlAffinity: ListTileControlAffinity.leading,
        contentPadding: const EdgeInsets.symmetric(horizontal: 8),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(12),
          side: BorderSide(
            color: marcada ? AppColors.primary : context.outlineColor,
          ),
        ),
        title: Text(
          'Soy mayor de 18 años',
          style: TextStyle(
            fontWeight: FontWeight.w700,
            color: context.textPrimaryColor,
          ),
        ),
        subtitle: Text(
          'Llevas licor. Ten tu cédula a mano: sin ella no se entrega.',
          style: TextStyle(color: context.textSecondaryColor),
        ),
      ),
    );
  }
}
