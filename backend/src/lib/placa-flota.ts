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
 * - Sin empresa, y el carro es de alguien de ESTA casa — el mismo conductor
 *   que lo registró en la app, un conductor que esta flota ya afilió, o el
 *   propio dueño de la empresa (su cuenta de conductor) — o su cuenta fue
 *   BORRADA: se ADOPTA y pasa a la flota. Si lo manejaba otra persona, se le
 *   entrega al conductor elegido (con sus papeles).
 * - De OTRA empresa, o de un conductor independiente que no es de esta casa:
 *   se rechaza sin decir de quién es (no se le cuenta a una empresa con quién
 *   está otro conductor).
 */
export interface PlacaExistente {
  id: string;
  driverId: string;
  operatorId: string | null;
  /** La cuenta del conductor que lo tiene fue borrada. */
  conductorBorrado?: boolean;
  /** Empresa a la que está afiliado el conductor que lo tiene. */
  conductorOperatorId?: string | null;
  /** El conductor que lo tiene es miembro (dueño o equipo) de la empresa que lo registra. */
  conductorEsDeLaEmpresa?: boolean;
}

export function decidirPlacaExistente(
  placa: string,
  existente: PlacaExistente | null,
  pedido: { driverId: string; operatorId: string },
): DecisionPlaca {
  if (!existente) return { accion: 'crear' };
  if (existente.operatorId === pedido.operatorId) {
    return {
      accion: 'rechazar',
      motivo: `La placa ${placa} ya está en tu flota. Búscala en la lista de vehículos para editarla o entregarla.`,
    };
  }
  if (existente.operatorId == null && (
    existente.driverId === pedido.driverId ||
    existente.conductorBorrado === true ||
    existente.conductorOperatorId === pedido.operatorId ||
    existente.conductorEsDeLaEmpresa === true
  )) {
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
