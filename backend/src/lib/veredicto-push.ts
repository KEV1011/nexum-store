/**
 * Qué decir sobre el estado de las notificaciones push.
 *
 * Vive suelto y probado porque un diagnóstico que se equivoca es peor que no
 * tenerlo: da tranquilidad falsa. Y aquí el caso que importa es justo el que
 * `/health` NO puede ver — **Firebase perfectamente configurado con cero
 * tokens registrados da el mismo resultado que no tener push** (nadie recibe
 * nada) y no deja una sola pista.
 */

export interface EntradaVeredictoPush {
  /** Firebase inicializó de verdad. */
  activo: boolean;
  /**
   * Con `activo` en false: por qué falló la inicialización, o `null` si la
   * variable de entorno no está puesta.
   *
   * La distinción importa porque los dos casos se arreglan distinto y el
   * segundo es el que deja al operador sin salida: puso la variable, lee «sin
   * FIREBASE_SERVICE_ACCOUNT» y da por sentado que Render no la guardó.
   */
  motivoInactivo?: string | null;
  conductoresTotal: number;
  conductoresConToken: number;
  enviados: number;
  fallidos: number;
  ultimoError: string | null;
  /**
   * Los pasajeros. Opcionales: sin ellos el veredicto habla solo de los
   * conductores, como antes. Con ellos, «operativo» exige que también a los
   * pasajeros les pueda llegar algo — antes el panel decía «todo bien» con
   * cero clientes con token.
   */
  clientesTotal?: number;
  clientesConToken?: number;
  /** Último error de un envío a un PASAJERO (los de conductor van en `ultimoError`). */
  ultimoErrorCliente?: string | null;
}

/**
 * ¿El error es de Apple? Firebase entrega a iPhone por APNs, y sin la llave
 * de APNs subida en Firebase TODOS los avisos a iPhone fallan con este error,
 * mientras Android funciona: «llega en Android y no en iPhone».
 */
export function esErrorDeApns(error: string | null | undefined): boolean {
  return /apns|third[- ]party[- ]auth|thirdpartyauth/i.test(error ?? '');
}

const SIN_APNS = 'Apple está rechazando los avisos a iPhone: falta subir la llave de APNs '
  + '(.p8) en Firebase → Configuración del proyecto → Cloud Messaging, en las DOS apps de iOS '
  + '(conductor y cliente). Android no se ve afectado.';

function _sobreClientes(e: EntradaVeredictoPush): string {
  if (e.clientesTotal === undefined || e.clientesConToken === undefined) return '';
  if (e.clientesTotal === 0) return '';
  if (e.clientesConToken === 0) {
    return ' Y NINGÚN pasajero tiene token registrado: a la app cliente no le llega un solo aviso. '
      + 'El token se registra al iniciar sesión; revisa que el APK lleve google-services.json '
      + 'y que el permiso de notificaciones esté concedido.';
  }
  const faltan = e.clientesTotal - e.clientesConToken;
  return faltan > 0 ? ` Pasajeros con token: ${e.clientesConToken} de ${e.clientesTotal}.` : '';
}

export function veredictoPush(e: EntradaVeredictoPush): string {
  if (!e.activo) {
    const consecuencia = 'Los avisos se escriben en el log y no sale ninguno: '
      + 'el conductor solo se entera con la app abierta.';
    if (e.motivoInactivo) {
      return `FIREBASE_SERVICE_ACCOUNT está puesta pero Firebase NO inicializó: ${e.motivoInactivo}. `
        + 'El valor tiene que ser el contenido del archivo JSON de la cuenta de servicio '
        + '(empieza por «{» y trae "private_key"), no el fragmento de código de ejemplo. '
        + consecuencia;
    }
    return `Sin FIREBASE_SERVICE_ACCOUNT. ${consecuencia}`;
  }

  // Todos los envíos fallando: son credenciales o proyecto equivocado, y se ve
  // antes que la cobertura porque afecta también a los que sí tienen token.
  if (esErrorDeApns(e.ultimoError) || esErrorDeApns(e.ultimoErrorCliente)) {
    return SIN_APNS + _sobreClientes(e);
  }
  if (e.fallidos > 0 && e.enviados === 0) {
    return `Todos los envíos están fallando: ${e.ultimoError ?? e.ultimoErrorCliente ?? 'sin detalle'}.`;
  }

  // Sin conductores en la plataforma no hay nada que acusar: es una base
  // vacía, no una configuración rota.
  if (e.conductoresTotal === 0) {
    return 'Push configurado. Todavía no hay conductores registrados.' + _sobreClientes(e);
  }

  if (e.conductoresConToken === 0) {
    return 'Firebase está bien, pero NINGÚN conductor tiene token registrado: no le llega un solo aviso. '
      + 'El token se registra al abrir el home con sesión iniciada; si no aparece, revisa que el APK '
      + 'lleve google-services.json y que el permiso de notificaciones esté concedido.'
      + _sobreClientes(e);
  }

  const sinToken = e.conductoresTotal - e.conductoresConToken;
  if (sinToken > 0) {
    return `${sinToken} conductor(es) sin token: a esos no les llega ningún aviso. `
      + 'Suele ser permiso de notificaciones denegado o que no han vuelto a abrir la app.'
      + _sobreClientes(e);
  }

  const clientes = _sobreClientes(e);
  return clientes
    ? `Push operativo para los conductores.${clientes}`
    : 'Push operativo: todos los conductores tienen token registrado.';
}
