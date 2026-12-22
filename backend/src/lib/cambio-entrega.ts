// Cuándo puede el cliente corregir a dónde le llevan el pedido, y cuánto vale.
// Reglas puras: la ejecución vive en `services/cambio-entrega.service`.

export type TipoEntrega = 'order' | 'errand';

const EDITABLE: Record<TipoEntrega, readonly string[]> = {
  order: ['PENDING', 'CONFIRMED', 'PREPARING', 'DRIVER_TO_PICKUP', 'AT_PICKUP'],
  errand: ['SEARCHING', 'ACCEPTED', 'SHOPPING'],
};

export function estadosEditables(tipo: TipoEntrega): string[] {
  return [...EDITABLE[tipo]];
}

/** Por qué no se puede cambiar la entrega, en palabras. Null = sí se puede. */
export function motivoParaNoCambiarEntrega(tipo: TipoEntrega, status: string): string | null {
  if (EDITABLE[tipo].includes(status)) return null;
  if (status === 'DELIVERED' || status === 'CANCELLED') return 'Este pedido ya está cerrado.';
  return 'El repartidor ya va en camino con tu pedido. Escríbele por el chat para acordar la entrega.';
}

/**
 * El domicilio después del cambio. Con repartidor asignado nunca baja: él
 * aceptó por ese valor. Sin nadie todavía, es el de la dirección nueva.
 */
export function domicilioTrasCambio(actual: number, nuevo: number, hayRepartidor: boolean): number {
  return hayRepartidor ? Math.max(actual, nuevo) : nuevo;
}
