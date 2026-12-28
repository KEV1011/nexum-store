// Hasta cuándo puede el cliente cancelar gratis un domicilio o un mandado.
//
// Decisión del dueño (dic 2026): un minuto desde que pide; después, solo si
// todavía no lo aceptó ni el local ni un repartidor. Antes un pedido se podía
// cancelar hasta que el repartidor lo recogía, con la comida hecha y pagada.
//
// Un solo sitio para los dos servicios: lo usan `cancelClientOrder` y
// `cancelClientErrand`. El administrador no pasa por aquí.

export const SEGUNDOS_GRATIS = 60;

export interface ServicioACancelar {
  tipo: 'order' | 'errand';
  status: string;
  tieneRepartidor: boolean;
  createdAt: Date;
}

/** Estados en los que el cliente todavía puede arrepentirse DENTRO del minuto. */
export const CANCELABLES_ORDER = ['PENDING', 'CONFIRMED', 'PREPARING', 'DRIVER_TO_PICKUP', 'AT_PICKUP'] as const;
export const CANCELABLES_ERRAND = ['SEARCHING', 'ACCEPTED'] as const;

/** Nadie lo ha aceptado: ni el local ni un repartidor. */
function sinAceptar(s: ServicioACancelar): boolean {
  if (s.tieneRepartidor) return false;
  return s.tipo === 'order' ? s.status === 'PENDING' || s.status === 'CONFIRMED' : s.status === 'SEARCHING';
}

/** null = se puede cancelar. Si no, el motivo que lee el cliente. */
export function motivoParaNoCancelarCliente(s: ServicioACancelar, ahora = new Date()): string | null {
  const cosa = s.tipo === 'order' ? 'pedido' : 'mandado';
  if (s.status === 'CANCELLED') return `Este ${cosa} ya estaba cancelado.`;
  if (s.status === 'DELIVERED') return `Este ${cosa} ya se entregó.`;
  const abiertos: readonly string[] = s.tipo === 'order' ? CANCELABLES_ORDER : CANCELABLES_ERRAND;
  const ayuda = 'Si tienes un problema, escríbenos por Ayuda y soporte.';
  if (!abiertos.includes(s.status)) {
    return `Tu ${cosa} ya está en camino y no se puede cancelar. ${ayuda}`;
  }
  if (sinAceptar(s)) return null;
  if (ahora.getTime() - s.createdAt.getTime() <= SEGUNDOS_GRATIS * 1000) return null;
  const quien = s.tieneRepartidor ? 'un repartidor ya lo está atendiendo' : 'el local ya lo está preparando';
  return `Ya pasó el minuto para cancelar y ${quien}. ${ayuda}`;
}
