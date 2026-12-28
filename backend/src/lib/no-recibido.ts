// El cliente pidió y no recibió: no contesta, no lo quiso, dio mal la
// dirección. El repartidor ya puso la plata en el local.
//
// Decisión del dueño (dic 2026):
//  - El repartidor lo REPORTA; un reporte no le cobra nada a nadie.
//  - ZIPA lo revisa. Si confirma, el cliente queda debiendo la compra más el
//    domicilio y no puede pedir domicilios ni mandados hasta pagar.
//  - ZIPA decide caso por caso si le reconoce al repartidor lo que puso; ese
//    valor se descuenta de lo que él debe de comisión.
//
// El que cancela fuera de tiempo entra por el mismo camino (`cancelo_tarde`):
// ya aceptó pagar en la app, y ZIPA confirma antes de cobrarle.

import { datosDePago } from './cobro-comision';

export const MOTIVOS_NO_RECIBIDO = {
  no_contesta: 'No contesta',
  no_lo_quiso: 'No lo quiso recibir',
  direccion: 'La dirección está mal y no aparece',
} as const;
export const CANCELO_TARDE = 'cancelo_tarde';
/** El motivo de un caso, con el que no elige el repartidor. */
export function textoDelMotivo(reason: string): string {
  if (reason === CANCELO_TARDE) return 'El cliente canceló fuera de tiempo';
  return MOTIVOS_NO_RECIBIDO[reason as MotivoNoRecibido] ?? reason;
}
export type MotivoNoRecibido = keyof typeof MOTIVOS_NO_RECIBIDO;

export function esMotivo(v: unknown): v is MotivoNoRecibido {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(MOTIVOS_NO_RECIBIDO, v);
}

/** Desde qué estados se puede reportar: con la compra ya hecha o en la mano. */
export const REPORTABLES = {
  order: ['IN_TRANSIT'],
  errand: ['SHOPPING', 'ON_THE_WAY'],
} as const;

export class NoRecibidoError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = 'NoRecibidoError';
  }
}

export const TOPE_COMPRA = 2_000_000;

export function pesos(n: number): string {
  return `$${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

/** Un valor en pesos escrito por una persona («$25.000») o mandado por la app. */
export function valorEnPesos(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[$.\s]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

/** Lo que puso el repartidor en el local, saneado. */
export function compraDeclarada(v: unknown): number {
  const n = valorEnPesos(v);
  if (n === null) throw new NoRecibidoError('Escribe cuánto pusiste en el local (0 si no pusiste nada).');
  if (n > TOPE_COMPRA) throw new NoRecibidoError(`Revisa el valor: ${pesos(n)} es demasiado para una compra.`);
  return n;
}

export interface ValoresDelCaso {
  purchaseDeclared: number;
  purchaseExpected: number;
  deliveryFee: number;
  paidOnline: boolean;
  reason?: string;
  kind?: string;
  /** Falta que el repartidor diga cuánto puso. */
  purchasePending?: boolean;
}

/** Lo que propone el panel cobrarle al cliente: la compra más el domicilio. */
export function cobroSugerido(c: ValoresDelCaso): number {
  if (c.paidOnline) return 0;
  if (c.reason !== CANCELO_TARDE) return c.purchaseDeclared + c.deliveryFee;
  // Canceló un mandado y el repartidor ya dijo cuánto puso o le cobró el local:
  // eso, sin pasar del «hasta» que el cliente aceptó. Si falta su respuesta, o
  // es un pedido con precio cerrado, el valor que se le enseñó.
  const compra = c.kind === 'errand' && c.purchasePending === false
    ? Math.min(c.purchaseDeclared, c.purchaseExpected) : c.purchaseExpected;
  return compra + c.deliveryFee;
}

/** Tope de lo que se cobra o se reconoce: frena el cero de más. */
export function topeDelCaso(c: ValoresDelCaso): number {
  // Ni un peso más de lo que aceptó en la pantalla al cancelar.
  if (c.reason === CANCELO_TARDE) return c.purchaseExpected + c.deliveryFee;
  return Math.max(c.purchaseDeclared, c.purchaseExpected) + c.deliveryFee;
}

export function montoValido(v: unknown, c: ValoresDelCaso): number {
  const n = valorEnPesos(v);
  if (n === null || n <= 0) throw new NoRecibidoError('Escribe un valor mayor que cero.');
  const tope = topeDelCaso(c);
  if (n > tope) throw new NoRecibidoError(`No puede pasar de ${pesos(tope)}: la compra más el domicilio de este caso.`);
  return n;
}

/** Lo que lee quien intenta pedir debiendo. Lo enseñan también las apps viejas. */
export function mensajeDeSaldo(total: number, refs: readonly string[], env: NodeJS.ProcessEnv = process.env): string {
  const { llaveBreb, nequi } = datosDePago(env);
  const de = refs.length === 1
    ? `del servicio ${refs[0]}, que no se recibió o se canceló tarde`
    : `de ${refs.length} servicios que no se recibieron o se cancelaron tarde`;
  return `Tienes un saldo pendiente de ${pesos(total)} ${de}. ` +
    `Págalo a la llave Bre-B ${llaveBreb} o al Nequi ${nequi} para volver a pedir.`;
}
