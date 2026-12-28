// Un cupón de ZIPA en un pedido, una compra o un mandado.
//
// Decisión del dueño (28 dic 2026): baja SOLO el domicilio, hasta dejarlo
// gratis, nunca la comida. El repartidor cobra en efectivo y con esa plata
// responde en el local: un descuento sobre la comida lo dejaría poniendo de su
// bolsillo.
//
// Lo paga ZIPA. Al repartidor se le abona completo contra su comisión
// (`movimientoDeLiquidacion`), así que gana lo mismo con cupón o sin él.
//
// Antes el descuento solo se veía en la pantalla: el pedido se guardaba sin él
// y en efectivo el repartidor cobraba completo.

export interface CuponDomicilio {
  type: 'PERCENT' | 'FIXED';
  value: number;
  maxDiscount: number | null;
}

/** Cuánto baja el domicilio. Nunca más que el domicilio mismo. */
export function descuentoDeDomicilio(cupon: CuponDomicilio, domicilio: number): number {
  const base = Math.max(0, Math.round(domicilio));
  const bruto = cupon.type === 'PERCENT'
    ? base * (Math.min(Math.max(cupon.value, 0), 100) / 100)
    : Math.max(0, cupon.value);
  const conTope = cupon.maxDiscount != null ? Math.min(bruto, cupon.maxDiscount) : bruto;
  return Math.round(Math.min(conTope, base));
}

export const SIN_DOMICILIO = 'Este código descuenta el domicilio y este pedido no lo cobra.';

/**
 * Las apps de antes piden validar el cupón sin decir cuánto vale el domicilio.
 * Solo se les acepta el que cabe seguro en el domicilio más barato: prometerles
 * más sería enseñar un descuento que la caja no va a aplicar.
 */
export const DOMICILIO_MAS_BARATO = 4000;
export function cabeSinSaberElDomicilio(cupon: CuponDomicilio): boolean {
  return cupon.type === 'FIXED' && cupon.value <= DOMICILIO_MAS_BARATO;
}

/** Lo que lee el repartidor: cuánto cobrar y que no pierde nada. */
export function notaDeCupon(domicilio: number, descuento: number): string | null {
  if (descuento <= 0) return null;
  const p = (n: number) => `$${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
  const queda = Math.max(0, domicilio - descuento);
  return `Cupón: ${queda === 0 ? 'no le cobres el domicilio' : `cóbrale ${p(queda)} de domicilio`}; ` +
    `ZIPA te abona ${p(descuento)}`;
}
