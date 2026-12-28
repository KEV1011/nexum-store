// Cobro de la comisión: estado del conductor, reporte de pago y revisión del
// admin. Las reglas viven puras en `lib/cobro-comision.ts`.

import { prisma } from '../lib/prisma';
import {
  CobroError, datosDePago, estadoDeCobro, fechaDeHoyColombia, modoCobro, validarPagoAdmin, validarReporte,
  type DatosDePago, type EstadoCobro, type ModoCobro,
} from '../lib/cobro-comision';
import { enHoraColombia } from '../lib/tarifa-decreto';
import { sendPushToDriver } from './push.service';

export { CobroError };

export interface PagoComisionDTO {
  id: string;
  amount: number;
  method: string;
  reference: string | null;
  proofUrl: string | null;
  status: 'REPORTED' | 'APPROVED' | 'REJECTED';
  rejectionReason: string | null;
  createdAt: string;
}

export interface CobroConductorDTO extends EstadoCobro {
  pago: DatosDePago;
  ventana: string;
  pagos: PagoComisionDTO[];
}

function _dto(p: {
  id: string; amount: number; method: string; reference: string | null; proofUrl: string | null;
  status: 'REPORTED' | 'APPROVED' | 'REJECTED'; rejectionReason: string | null; createdAt: Date;
}): PagoComisionDTO {
  return { ...p, createdAt: p.createdAt.toISOString() };
}

export async function estadoCobroConductor(driverId: string, ahora = new Date()): Promise<EstadoCobro> {
  const hoy = fechaDeHoyColombia(ahora);
  const [total, antes, porEstado] = await Promise.all([
    prisma.driverEarning.aggregate({ where: { driverId }, _sum: { driverOwes: true } }),
    prisma.driverEarning.aggregate({ where: { driverId, date: { lt: hoy } }, _sum: { driverOwes: true } }),
    prisma.commissionPayment.groupBy({
      by: ['status'], where: { driverId, status: { in: ['APPROVED', 'REPORTED'] } }, _sum: { amount: true },
    }),
  ]);
  const suma = (s: string) => porEstado.find((g) => g.status === s)?._sum.amount ?? 0;
  return estadoDeCobro({
    debidoTotal: total._sum.driverOwes ?? 0,
    debidoAntesDeHoy: antes._sum.driverOwes ?? 0,
    aprobado: suma('APPROVED'),
    reportado: suma('REPORTED'),
    ahora,
    modo: modoCobro(),
  });
}

export async function cobroDelConductor(driverId: string): Promise<CobroConductorDTO> {
  const [estado, pagos] = await Promise.all([
    estadoCobroConductor(driverId),
    prisma.commissionPayment.findMany({
      where: { driverId }, orderBy: { createdAt: 'desc' }, take: 20,
    }),
  ]);
  return {
    ...estado,
    pago: datosDePago(),
    ventana: modoCobro() === 'manual'
      ? 'ZIPA te avisará cuándo pagarla.'
      : 'Al día siguiente, de 8:00 a 10:00 a. m.',
    pagos: pagos.map(_dto),
  };
}

export async function reportarPagoComision(
  driverId: string,
  body: { amount?: unknown; method?: unknown; reference?: unknown },
  proofUrl: string | null,
): Promise<PagoComisionDTO> {
  const estado = await estadoCobroConductor(driverId);
  const { monto, metodo } = validarReporte({
    amount: body.amount, method: body.method,
    deudaTotal: estado.deudaTotal, enRevision: estado.enRevision,
  });
  const ref = typeof body.reference === 'string' ? body.reference.trim().slice(0, 120) : '';
  const p = await prisma.commissionPayment.create({
    data: { driverId, amount: monto, method: metodo, reference: ref || null, proofUrl },
  });
  return _dto(p);
}

// ─── Admin ────────────────────────────────────────────────────────────────────

export interface PagoComisionAdminDTO extends PagoComisionDTO {
  driverId: string;
  driverName: string;
  driverPhone: string;
  deudaTotal: number;
}

export async function listarPagosComision(estado: 'REPORTED' | 'APPROVED' | 'REJECTED' = 'REPORTED'): Promise<PagoComisionAdminDTO[]> {
  const filas = await prisma.commissionPayment.findMany({
    where: { status: estado },
    orderBy: { createdAt: estado === 'REPORTED' ? 'asc' : 'desc' },
    take: 200,
    include: { driver: { select: { name: true, phone: true } } },
  });
  const deudas = new Map<string, number>();
  for (const f of filas) {
    if (!deudas.has(f.driverId)) deudas.set(f.driverId, (await estadoCobroConductor(f.driverId)).deudaTotal);
  }
  return filas.map((f) => ({
    ..._dto(f),
    driverId: f.driverId,
    driverName: f.driver.name,
    driverPhone: f.driver.phone,
    deudaTotal: deudas.get(f.driverId) ?? 0,
  }));
}

/** Aprueba o rechaza un reporte. Atómico: solo uno REPORTED cambia, una vez. */
export async function revisarPagoComision(
  id: string,
  aprobar: boolean,
  admin: string,
  motivo?: string,
): Promise<boolean> {
  if (!aprobar && !motivo?.trim()) throw new CobroError('Escribe por qué se rechaza: el conductor lo verá.');
  const r = await prisma.commissionPayment.updateMany({
    where: { id, status: 'REPORTED' },
    data: aprobar
      ? { status: 'APPROVED', reviewedBy: admin, reviewedAt: new Date() }
      : { status: 'REJECTED', reviewedBy: admin, reviewedAt: new Date(), rejectionReason: motivo!.trim().slice(0, 200) },
  });
  if (r.count === 0) return false;
  const p = await prisma.commissionPayment.findUnique({ where: { id } });
  if (p) {
    void sendPushToDriver(p.driverId, aprobar
      ? { title: 'Pago de comisión confirmado', body: `Recibimos tus $${p.amount.toLocaleString('es-CO')}. ¡Gracias!`, data: { type: 'comision' } }
      : { title: 'Pago de comisión rechazado', body: motivo!.trim(), data: { type: 'comision' } });
  }
  return true;
}

export interface DeudorDTO {
  driverId: string;
  name: string;
  phone: string;
  aPagarHoy: number;
  deudaTotal: number;
  enRevision: number;
  fase: string;
}

/**
 * El admin da por pagada una comisión: la recibió en efectivo o por
 * transferencia sin que el conductor la reportara, o la PERDONA para motivarlo
 * («condonado»: no entró plata, y así queda en el historial).
 */
export async function registrarPagoAdmin(
  driverId: string,
  body: { amount?: unknown; method?: unknown; nota?: unknown },
  admin: string,
): Promise<PagoComisionDTO> {
  const conductor = await prisma.driver.findUnique({ where: { id: driverId }, select: { id: true } });
  if (!conductor) throw new CobroError('Conductor no encontrado.');
  const estado = await estadoCobroConductor(driverId);
  const { monto, metodo } = validarPagoAdmin({ amount: body.amount, method: body.method, deudaTotal: estado.deudaTotal });
  const nota = typeof body.nota === 'string' ? body.nota.trim().slice(0, 120) : '';
  const ahora = new Date();
  const p = await prisma.commissionPayment.create({
    data: {
      driverId, amount: monto, method: metodo, reference: nota || null,
      status: 'APPROVED', reviewedBy: admin, reviewedAt: ahora,
    },
  });
  void sendPushToDriver(driverId, metodo === 'condonado'
    ? { title: 'ZIPA te perdonó la comisión', body: `No tienes que pagar $${monto.toLocaleString('es-CO')}. ¡Gracias por tu trabajo!`, data: { type: 'comision' } }
    : { title: 'Pago de comisión registrado', body: `Registramos tu pago de $${monto.toLocaleString('es-CO')}. ¡Gracias!`, data: { type: 'comision' } },
  ).catch(() => undefined);
  return _dto(p);
}

/** Cobro manual: el admin le pide a UN conductor que pague ahora. */
export async function pedirPagoAhora(driverId: string): Promise<number> {
  const estado = await estadoCobroConductor(driverId);
  const monto = Math.max(0, estado.deudaTotal - estado.enRevision);
  if (monto <= 0) throw new CobroError('Ese conductor no tiene comisión por pagar.');
  const { llaveBreb, nequi } = datosDePago();
  await sendPushToDriver(driverId, {
    title: 'ZIPA te pide pagar la comisión',
    body: `$${monto.toLocaleString('es-CO')} · Bre-B ${llaveBreb} o Nequi ${nequi}. Repórtalo en tu billetera.`,
    data: { type: 'comision' },
  });
  return monto;
}

export function modoDeCobro(): ModoCobro { return modoCobro(); }

/** Conductores con comisión por pagar (de días anteriores), de mayor a menor. */
export async function listarDeudores(): Promise<DeudorDTO[]> {
  const conDeuda = await prisma.driverEarning.groupBy({
    by: ['driverId'], where: { driverOwes: { not: 0 } }, _sum: { driverOwes: true },
  });
  const salida: DeudorDTO[] = [];
  for (const g of conDeuda) {
    const e = await estadoCobroConductor(g.driverId);
    if (e.deudaTotal <= 0) continue;
    const d = await prisma.driver.findUnique({ where: { id: g.driverId }, select: { name: true, phone: true } });
    salida.push({
      driverId: g.driverId, name: d?.name ?? '—', phone: d?.phone ?? '',
      aPagarHoy: e.aPagarHoy, deudaTotal: e.deudaTotal, enRevision: e.enRevision, fase: e.fase,
    });
  }
  return salida.sort((a, b) => b.aPagarHoy - a.aPagarHoy || b.deudaTotal - a.deudaTotal);
}

// ─── Recordatorio de las 8 a. m. ──────────────────────────────────────────────
//
// Un barrido que corre cada pocos minutos y, al entrar la ventana, avisa una
// sola vez por día a quien tenga comisión de días anteriores sin cubrir.

let ultimoDiaAvisado: string | null = null;

export async function recordarCobroDeComision(ahora = new Date()): Promise<number> {
  const { anio, mes, dia, hora } = enHoraColombia(ahora);
  const hoy = `${anio}-${mes}-${dia}`;
  // En cobro manual nadie recibe el recordatorio: lo pide el admin a quien quiera.
  if (modoCobro() === 'manual') return 0;
  if (hora !== 8 || ultimoDiaAvisado === hoy) return 0;
  ultimoDiaAvisado = hoy;
  const { llaveBreb, nequi } = datosDePago();
  let n = 0;
  for (const d of await listarDeudores()) {
    if (d.aPagarHoy <= 0) continue;
    void sendPushToDriver(d.driverId, {
      title: 'Hoy toca pagar la comisión de ZIPA',
      body: `$${d.aPagarHoy.toLocaleString('es-CO')} de 8 a 10 a. m. · Bre-B ${llaveBreb} o Nequi ${nequi}. Repórtalo en tu billetera.`,
      data: { type: 'comision' },
    });
    n++;
  }
  if (n > 0) console.log(`[Comisión] Recordatorio de las 8 a. m. a ${n} conductor(es)`);
  return n;
}

/** Solo para pruebas. */
export function _olvidarRecordatorio(): void { ultimoDiaAvisado = null; }
