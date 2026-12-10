// Cobro de la comisión que el conductor cobró de su mano.
//
// Decisión del dueño (dic 2026): lo que un conductor debe de comisiones de
// servicios cobrados en efectivo (o a su Nequi) se paga AL DÍA SIGUIENTE,
// entre las 8 y las 10 de la mañana, a la llave Bre-B o al Nequi de ZIPA. El
// conductor REPORTA el pago desde la app y un administrador lo confirma contra
// el extracto: solo lo APROBADO descuenta la deuda — un reporte no es plata.
//
// Lo que se debe «de ayer» es lo vencible hoy; lo de hoy se paga mañana. Los
// pagos aprobados se aplican primero a lo más viejo.

import { HORAS_UTC_COLOMBIA } from './horario-tienda';
import { enHoraColombia } from './tarifa-decreto';

export const VENTANA_DESDE_H = 8;
export const VENTANA_HASTA_H = 10;

export interface DatosDePago {
  llaveBreb: string;
  nequi: string;
}

/** A dónde se paga. Por variable de entorno, con los datos de ZIPA por defecto. */
export function datosDePago(env: NodeJS.ProcessEnv = process.env): DatosDePago {
  return {
    llaveBreb: (env['COMISION_LLAVE_BREB'] ?? '').trim() || '@PLATA3243144665',
    nequi: (env['COMISION_NEQUI'] ?? '').trim() || '3243144665',
  };
}

/**
 * La fecha de HOY en Colombia, como la guarda `DriverEarning.date` (una fila
 * por conductor y por día, `@db.Date`). Ese día se corta en hora del servidor
 * (UTC, las 7 p. m. de Colombia): lo cobrado de noche cae en la fila del día
 * siguiente y por eso se cobra un día más tarde — nunca antes de tiempo, que
 * es el lado que no le reclama a nadie una deuda que aún no vence.
 */
export function fechaDeHoyColombia(ahora = new Date()): Date {
  const { anio, mes, dia } = enHoraColombia(ahora);
  return new Date(Date.UTC(anio, mes - 1, dia));
}

/** Medianoche de HOY en Colombia, como instante. */
export function inicioDeHoyColombia(ahora = new Date()): Date {
  const { anio, mes, dia } = enHoraColombia(ahora);
  return new Date(Date.UTC(anio, mes - 1, dia) - HORAS_UTC_COLOMBIA * 3_600_000);
}

/**
 * Cómo se cobra. Mientras arranca el piloto el cobro es MANUAL (decisión del
 * dueño): nadie recibe el recordatorio de las 8, nadie queda «vencido» ni
 * bloqueado, y el admin decide con quién cobra, a quién le registra el pago en
 * efectivo y a quién le perdona la comisión para motivarlo. `COMISION_COBRO=
 * automatico` enciende la ventana de 8 a 10 con su recordatorio.
 */
export type ModoCobro = 'manual' | 'automatico';
export function modoCobro(env: NodeJS.ProcessEnv = process.env): ModoCobro {
  return (env['COMISION_COBRO'] ?? '').trim().toLowerCase() === 'automatico' ? 'automatico' : 'manual';
}

/** Cómo llegó a ZIPA una comisión que se da por pagada. */
export const METODOS_ADMIN = ['efectivo', 'breb', 'nequi', 'condonado'] as const;
export type MetodoAdmin = (typeof METODOS_ADMIN)[number];

export type FaseCobro =
  /** No debe nada (o lo que debe ya está reportado y en revisión). */
  | 'al-dia'
  /** Cobro manual: debe, pero ZIPA le avisará cuándo pagar. */
  | 'pendiente'
  /** Debe de días anteriores; la ventana de hoy aún no abre. */
  | 'antes-de-la-ventana'
  /** Son entre las 8 y las 10: hora de pagar. */
  | 'ventana-abierta'
  /** Pasaron las 10 y sigue debiendo lo de días anteriores. */
  | 'vencida';

export interface EstadoCobro {
  /** Todo lo que debe hoy (incluye lo de hoy, que se paga mañana). */
  deudaTotal: number;
  /** De días anteriores, sin pagar: lo que toca pagar HOY de 8 a 10. */
  aPagarHoy: number;
  /** Lo de hoy: se paga mañana. */
  acumuladoHoy: number;
  /** Reportado por el conductor y aún sin revisar. */
  enRevision: number;
  fase: FaseCobro;
  mensaje: string;
}

function pesos(n: number): string {
  return `$${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

export function estadoDeCobro(p: {
  /** Suma de `driverOwes` de todos sus servicios. */
  debidoTotal: number;
  /** Lo mismo, solo de servicios de antes de hoy (hora Colombia). */
  debidoAntesDeHoy: number;
  aprobado: number;
  reportado: number;
  ahora?: Date;
  modo?: ModoCobro;
}): EstadoCobro {
  const ahora = p.ahora ?? new Date();
  const aprobado = Math.max(0, p.aprobado);
  const deudaTotal = Math.max(0, Math.round(p.debidoTotal - aprobado));
  // Lo aprobado paga primero lo más viejo.
  const vencible = Math.max(0, Math.round(p.debidoAntesDeHoy - aprobado));
  const acumuladoHoy = Math.max(0, deudaTotal - vencible);
  const enRevision = Math.max(0, Math.round(p.reportado));
  const sinCubrir = Math.max(0, vencible - enRevision);

  const { hora } = enHoraColombia(ahora);
  let fase: FaseCobro;
  if (sinCubrir <= 0 && (p.modo !== 'manual' || deudaTotal - enRevision <= 0)) fase = 'al-dia';
  else if (p.modo === 'manual') fase = 'pendiente';
  else if (hora < VENTANA_DESDE_H) fase = 'antes-de-la-ventana';
  else if (hora < VENTANA_HASTA_H) fase = 'ventana-abierta';
  else fase = 'vencida';

  let mensaje: string;
  switch (fase) {
    case 'al-dia':
      mensaje = enRevision > 0
        ? `Reportaste ${pesos(enRevision)}; lo estamos revisando.`
        : acumuladoHoy > 0
          ? `Hoy llevas ${pesos(acumuladoHoy)} de comisión: se paga mañana de 8 a 10 a. m.`
          : 'Estás al día con ZIPA.';
      break;
    case 'pendiente':
      mensaje = `Llevas ${pesos(Math.max(0, deudaTotal - enRevision))} de comisión. ZIPA te avisará cuándo pagarla.`;
      break;
    case 'antes-de-la-ventana':
      mensaje = `Hoy de 8 a 10 a. m. paga ${pesos(sinCubrir)} de comisión.`;
      break;
    case 'ventana-abierta':
      mensaje = `Paga ahora ${pesos(sinCubrir)} de comisión (hasta las 10 a. m.).`;
      break;
    case 'vencida':
      mensaje = `Tienes ${pesos(sinCubrir)} de comisión vencida. Págala y repórtala hoy.`;
      break;
  }
  return { deudaTotal, aPagarHoy: sinCubrir, acumuladoHoy, enRevision, fase, mensaje };
}

export class CobroError extends Error {}

/** Valida un reporte de pago. Devuelve el monto redondeado. */
export function validarReporte(p: {
  amount: unknown;
  method: unknown;
  deudaTotal: number;
  enRevision: number;
}): { monto: number; metodo: 'breb' | 'nequi' } {
  const monto = Math.round(Number(p.amount));
  if (!Number.isFinite(monto) || monto <= 0) throw new CobroError('Escribe cuánto pagaste.');
  const metodo = p.method === 'breb' || p.method === 'nequi' ? p.method : null;
  if (!metodo) throw new CobroError('Indica si pagaste por Bre-B o por Nequi.');
  const pendiente = Math.max(0, p.deudaTotal - p.enRevision);
  if (pendiente <= 0) throw new CobroError('No tienes comisiones pendientes por reportar.');
  // Un cero de más es el error típico, y aprobarlo dejaría al conductor con
  // saldo a favor inventado.
  if (monto > pendiente) {
    throw new CobroError(`Lo pendiente por reportar es ${pesos(pendiente)}. Revisa el valor.`);
  }
  return { monto, metodo };
}

/** Valida un pago que registra o perdona el admin. */
export function validarPagoAdmin(p: { amount: unknown; method: unknown; deudaTotal: number }): {
  monto: number;
  metodo: MetodoAdmin;
} {
  const monto = Math.round(Number(p.amount));
  if (!Number.isFinite(monto) || monto <= 0) throw new CobroError('Escribe el valor.');
  const metodo = (METODOS_ADMIN as readonly unknown[]).includes(p.method) ? (p.method as MetodoAdmin) : null;
  if (!metodo) throw new CobroError('Indica cómo se pagó (efectivo, Bre-B, Nequi) o si se perdona.');
  if (p.deudaTotal <= 0) throw new CobroError('Ese conductor no debe comisión.');
  if (monto > p.deudaTotal) throw new CobroError(`Debe ${pesos(p.deudaTotal)}. Revisa el valor.`);
  return { monto, metodo };
}

/** ¿Se bloquea el conectarse con comisión vencida? Apagado por defecto. */
export function bloqueoPorComision(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env['COMISION_BLOQUEO'] ?? '').trim().toLowerCase() === 'true';
}
