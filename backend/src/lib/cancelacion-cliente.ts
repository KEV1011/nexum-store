// Hasta cuándo puede el cliente cancelar gratis un domicilio o un mandado, y
// qué pasa si se arrepiente después.
//
// Decisión del dueño (28 dic 2026, reemplaza el «un minuto» de antes):
//  - Gratis mientras nadie lo haya aceptado, y hasta 5 minutos después de que
//    lo acepte el local o un repartidor.
//  - Se cierra antes si la comida ya está lista o el repartidor ya está en el
//    local comprando o recogiendo.
//  - Después puede cancelar, pero queda debiendo la compra MÁS el domicilio,
//    aunque el repartidor no haya llegado: el local ya la está haciendo. Si al
//    final él puso menos, se cobra eso (lo dice al cancelar). La app enseña el
//    valor ANTES de confirmar, y ZIPA revisa el cobro en el panel.
//  - Taxi, particular, moto y envíos: gratis 2 minutos después de que un
//    conductor lo acepta, o hasta que llegue. Luego se paga la carrera mínima,
//    que es su tiempo y su gasolina de ir.
//
// Un solo sitio para todos los servicios y para lo que enseña la app: si la
// pantalla y el servidor calcularan aparte, el reloj diría «gratis» y la caja
// cobraría.

import { FARE_MINIMUM } from '../config/constants';
import { tarifaDe } from './tarifa-categoria';
import { conCiudad } from './tarifas-ciudad';

export const MINUTOS_GRATIS = 5;
export const MINUTOS_GRATIS_VIAJE = 2;

export interface ServicioACancelar {
  tipo: 'order' | 'errand';
  status: string;
  tieneRepartidor: boolean;
  createdAt: Date;
  acceptedAt?: Date | null;
  /** El local marcó el pedido listo para recoger. */
  listo?: boolean;
  /** Lo que vale la comida o la compra, en pesos. 0 = no se está comprando nada. */
  compra: number;
  /** El domicilio que iba a pagar, ya con su cupón. */
  domicilio: number;
}

export type Cancelacion =
  /** `hasta` null = todavía no lo acepta nadie, así que no corre el reloj. */
  | { modo: 'gratis'; hasta: Date | null; cobro: number }
  | { modo: 'con_cobro'; cobro: number; motivo: string }
  | { modo: 'no'; motivo: string };

/** Hasta dónde puede desatascar el admin sin que se cobre nada. */
export const CANCELABLES_POR_ADMIN: { order: readonly string[]; errand: readonly string[] } = {
  order: ['PENDING', 'CONFIRMED', 'PREPARING', 'DRIVER_TO_PICKUP', 'AT_PICKUP'],
  errand: ['SEARCHING', 'ACCEPTED'],
};

const AYUDA = 'Si tienes un problema, escríbenos por Ayuda y soporte.';

function pesos(n: number): string {
  return `$${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

export function estadoDeCancelacion(s: ServicioACancelar, ahora = new Date()): Cancelacion {
  const cosa = s.tipo === 'order' ? 'pedido' : 'mandado';
  if (s.status === 'CANCELLED') return { modo: 'no', motivo: `Este ${cosa} ya estaba cancelado.` };
  if (s.status === 'DELIVERED') return { modo: 'no', motivo: `Este ${cosa} ya se entregó.` };

  const domicilio = s.tieneRepartidor ? Math.max(0, Math.round(s.domicilio)) : 0;
  const compra = Math.max(0, Math.round(s.compra));
  let comprado: boolean;
  let cobro: number;

  if (s.tipo === 'order') {
    if (!['PENDING', 'CONFIRMED', 'PREPARING', 'DRIVER_TO_PICKUP', 'AT_PICKUP', 'IN_TRANSIT'].includes(s.status)) {
      return { modo: 'no', motivo: `Tu ${cosa} ya va en camino a tu ciudad y no se puede cancelar. ${AYUDA}` };
    }
    comprado = s.listo === true || s.status === 'AT_PICKUP' || s.status === 'IN_TRANSIT';
    cobro = compra + domicilio;
  } else {
    // Ya lleva algo del cliente (un sobre, una llave): cancelar no se lo
    // devuelve. Eso se habla con él.
    if (s.status === 'ON_THE_WAY' && compra === 0) {
      return { modo: 'no', motivo: `Tu ${cosa} ya va en camino y no se puede cancelar. ${AYUDA}` };
    }
    comprado = s.status === 'SHOPPING' || s.status === 'ON_THE_WAY';
    cobro = compra + domicilio;
  }

  const sinAceptar = !s.tieneRepartidor
    && (s.tipo === 'order' ? s.status === 'PENDING' || s.status === 'CONFIRMED' : s.status === 'SEARCHING');
  if (sinAceptar) return { modo: 'gratis', hasta: null, cobro };

  const hasta = new Date((s.acceptedAt ?? s.createdAt).getTime() + MINUTOS_GRATIS * 60_000);
  if (!comprado && ahora.getTime() <= hasta.getTime()) return { modo: 'gratis', hasta, cobro };

  const porque = s.tipo === 'errand'
    ? comprado ? 'el repartidor ya está haciendo tu compra' : 'el repartidor ya va en camino'
    : comprado ? 'tu pedido ya está preparado' : 'el local ya lo está preparando';
  return {
    modo: 'con_cobro',
    cobro,
    motivo: `Ya pasó el tiempo para cancelar gratis: ${porque}. Si cancelas ahora, debes pagar ${
      s.tipo === 'errand' && compra > 0 ? 'hasta ' : ''}${pesos(cobro)}${compra > 0 && domicilio > 0 ? ' (la compra y el domicilio)' : ''}.`,
  };
}

// ─── Viajes ───────────────────────────────────────────────────────────────────

export interface ViajeACancelar {
  status: string;
  driverId?: string | null;
  createdAt: Date;
  acceptedAt: Date | null;
  serviceType: string;
  citySlug: string | null;
  estimatedFare: number;
  promoDiscount?: number | null;
}

/** La carrera mínima de su categoría en su ciudad, sin pasar de lo que valía el viaje. */
export function cobroDeViaje(t: ViajeACancelar): number {
  const minimo = conCiudad(t.citySlug, () => tarifaDe(t.serviceType)?.minimo) ?? FARE_MINIMUM;
  return Math.max(0, Math.round(Math.min(minimo, t.estimatedFare - (t.promoDiscount ?? 0))));
}

export function estadoDeCancelacionViaje(t: ViajeACancelar, ahora = new Date()): Cancelacion {
  if (t.status === 'CANCELLED') return { modo: 'no', motivo: 'Este viaje ya estaba cancelado.' };
  if (t.status === 'COMPLETED') return { modo: 'no', motivo: 'Este viaje ya terminó.' };
  if (t.status === 'IN_PROGRESS') {
    return { modo: 'no', motivo: 'El viaje ya empezó. Pídele al conductor que lo termine donde quieras bajarte.' };
  }
  const cobro = cobroDeViaje(t);
  // Una reserva apartada para más tarde: el conductor todavía no ha salido.
  if (!t.driverId || t.status === 'SEARCHING' || t.status === 'SCHEDULED') {
    return { modo: 'gratis', hasta: null, cobro };
  }
  const hasta = new Date((t.acceptedAt ?? t.createdAt).getTime() + MINUTOS_GRATIS_VIAJE * 60_000);
  const llego = t.status === 'ARRIVED';
  if (cobro === 0 || (!llego && ahora.getTime() <= hasta.getTime())) return { modo: 'gratis', hasta, cobro };
  return {
    modo: 'con_cobro',
    cobro,
    motivo: `${llego ? 'Tu conductor ya llegó' : 'Tu conductor ya va en camino'}. Si cancelas ahora, debes pagar ${pesos(cobro)} por su viaje hasta donde estás.`,
  };
}

/** Lo que la app necesita para el reloj y el aviso. */
export interface CancelacionDTO {
  modo: 'gratis' | 'con_cobro' | 'no';
  /** ISO. Ausente = aún no lo acepta nadie. */
  gratisHasta?: string;
  /** Lo que tendría que pagar si cancela fuera de tiempo. */
  cobro?: number;
  minutosGratis: number;
}

export function cancelacionDTO(s: ServicioACancelar, ahora = new Date()): CancelacionDTO {
  return _dto(estadoDeCancelacion(s, ahora), MINUTOS_GRATIS);
}

export function cancelacionDeViajeDTO(t: ViajeACancelar, ahora = new Date()): CancelacionDTO {
  return _dto(estadoDeCancelacionViaje(t, ahora), MINUTOS_GRATIS_VIAJE);
}

function _dto(c: Cancelacion, minutosGratis: number): CancelacionDTO {
  return {
    modo: c.modo,
    minutosGratis,
    ...(c.modo === 'gratis' && c.hasta ? { gratisHasta: c.hasta.toISOString() } : {}),
    ...(c.modo !== 'no' ? { cobro: c.cobro } : {}),
  };
}

/** El pedido, leído como lo necesita la regla. */
export function pedidoACancelar(o: {
  status: string; driverId?: string | null; createdAt: Date; acceptedAt?: Date | null; readyAt?: Date | null;
  subtotal: number; promoDiscount?: number | null; deliveryFee: number; intercityFee?: number | null;
  couponDiscount?: number | null; driverName?: string | null;
}): ServicioACancelar {
  return {
    tipo: 'order',
    status: o.status,
    tieneRepartidor: o.driverId != null || o.driverName != null,
    createdAt: o.createdAt,
    acceptedAt: o.acceptedAt ?? null,
    listo: o.readyAt != null,
    compra: o.subtotal - (o.promoDiscount ?? 0),
    domicilio: o.deliveryFee - (o.couponDiscount ?? 0),
  };
}

/** El mandado, leído como lo necesita la regla. */
export function mandadoACancelar(e: {
  status: string; driverId?: string | null; createdAt: Date; acceptedAt?: Date | null;
  purchaseBudget: number | null; actualCost: number | null; serviceFee: number;
  couponDiscount?: number | null; driverName?: string | null;
}): ServicioACancelar {
  return {
    tipo: 'errand',
    status: e.status,
    tieneRepartidor: e.driverId != null || e.driverName != null,
    createdAt: e.createdAt,
    acceptedAt: e.acceptedAt ?? null,
    compra: e.actualCost ?? e.purchaseBudget ?? 0,
    domicilio: e.serviceFee - (e.couponDiscount ?? 0),
  };
}
