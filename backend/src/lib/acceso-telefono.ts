// ── ¿La app del pasajero ofrece entrar con el número de celular? ─────────────
//
// POR QUÉ EXISTE. Decisión del dueño: «vamos a apagar en la app cliente la
// opción de ingresar con número mientras aplicamos a Twilio». Sin Twilio no
// sale ningún SMS: quien escribe su número espera un código que nunca llega
// (el único que funciona es la llave maestra que conoce el equipo). Para el
// pasajero eso es una puerta rota en la primera pantalla.
//
// Lo decide el SERVIDOR (lo anuncia `GET /client/auth/providers`) y no la
// app, para poder encenderlo otra vez sin publicar otra versión:
//   · `CLIENT_PHONE_LOGIN=on`   → se ofrece siempre.
//   · `CLIENT_PHONE_LOGIN=off`  → no se ofrece.
//   · sin definir (o `auto`)    → solo cuando Twilio está configurado. Así,
//     el día que se pongan las llaves de Twilio vuelve solo.
//
// Lo que NO hace: cerrar las rutas del código. Las apps ya instaladas siguen
// mostrando el número, y la cuenta de prueba del revisor de la tienda sigue
// entrando. Apagarlo es esconder la puerta rota, no tapiarla.

export type ModoTelefonoCliente = 'sms' | 'encendido' | 'apagado';

export function modoTelefonoCliente(
  valor: string | undefined,
  hayTwilio: boolean,
): ModoTelefonoCliente {
  const v = (valor ?? '').trim().toLowerCase();
  if (v === 'on' || v === 'true' || v === '1') return 'encendido';
  if (v === 'off' || v === 'false' || v === '0') return 'apagado';
  return hayTwilio ? 'sms' : 'apagado';
}

export function telefonoClienteActivo(valor: string | undefined, hayTwilio: boolean): boolean {
  return modoTelefonoCliente(valor, hayTwilio) !== 'apagado';
}
