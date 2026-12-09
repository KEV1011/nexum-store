// Qué hacer cuando una empresa registra un vehículo cuya placa YA existe.
//
// `Vehicle.plate` es única en toda la plataforma. El caso de todos los días
// es el de un taxista que se registró él mismo en la app (con su carro) y
// después su empresa lo afilia y registra ese mismo carro en el portal. Antes
// eso reventaba con el error crudo de Prisma, en inglés («Unique constraint
// failed on the fields: (`plate`)»), y la empresa no tenía forma de seguir.

/** La placa como la guarda el registro del conductor: mayúsculas, sin espacios ni guiones. */
export function normalizarPlaca(placa: string): string {
  return placa.toUpperCase().replace(/[\s-]/g, '');
}

export type DecisionPlaca =
  | { accion: 'crear' }
  | { accion: 'adoptar'; vehiculoId: string }
  | { accion: 'rechazar'; motivo: string };

/**
 * - Sin vehículo con esa placa: se crea.
 * - Ya está en ESTA flota: se rechaza (se edita desde la lista, no se duplica).
 * - Es del MISMO conductor y no tiene empresa: se ADOPTA — es su carro, que él
 *   registró en la app; la empresa lo pasa a su flota con los datos del
 *   formulario.
 * - Es del mismo conductor pero de OTRA empresa, o de otro conductor: se
 *   rechaza sin decir de quién es (no se le cuenta a una empresa con quién
 *   está otro conductor).
 */
export function decidirPlacaExistente(
  placa: string,
  existente: { id: string; driverId: string; operatorId: string | null } | null,
  pedido: { driverId: string; operatorId: string },
): DecisionPlaca {
  if (!existente) return { accion: 'crear' };
  if (existente.operatorId === pedido.operatorId) {
    return {
      accion: 'rechazar',
      motivo: `La placa ${placa} ya está en tu flota. Búscala en la lista de vehículos para editarla.`,
    };
  }
  if (existente.driverId === pedido.driverId && existente.operatorId == null) {
    return { accion: 'adoptar', vehiculoId: existente.id };
  }
  return {
    accion: 'rechazar',
    motivo:
      `La placa ${placa} ya está registrada en ZIPA a nombre de otro conductor o de otra empresa. ` +
      'Revisa que esté bien escrita; si el vehículo cambió de dueño o de empresa, escríbenos a soporte para pasarlo.',
  };
}

/** El choque de placa que se cuela por una carrera entre dos registros a la vez. */
export function esChoqueDePlaca(err: unknown): boolean {
  const e = err as { code?: string; meta?: { target?: unknown } } | null;
  if (!e || e.code !== 'P2002') return false;
  const t = e.meta?.target;
  return Array.isArray(t) ? t.includes('plate') : String(t ?? '').includes('plate');
}
