/**
 * Cobro de la comisión (al día siguiente, de 8 a 10, a la llave Bre-B o al
 * Nequi de ZIPA), contra PostgreSQL real.
 *
 *  1. Lo de ayer es lo que toca hoy; lo de hoy, mañana.
 *  2. Reportar no descuenta la deuda; aprobar sí (también en la billetera).
 *  3. Rechazar exige motivo; revisar dos veces el mismo pago no se puede.
 *  4. Con COMISION_BLOQUEO, la comisión vencida impide conectarse.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/cobro-comision.ts
 */
import { prisma } from '../src/lib/prisma';
import { fechaDeHoyColombia, inicioDeHoyColombia } from '../src/lib/cobro-comision';

let fallos = 0;
function ok(cond: boolean, msg: string): void {
  console.log(`${cond ? '  ✓' : '  ✗'} ${msg}`);
  if (!cond) fallos++;
}
async function error(f: () => Promise<unknown>): Promise<string> {
  try { await f(); return ''; } catch (e) { return e instanceof Error ? e.message : String(e); }
}

async function main(): Promise<void> {
  delete process.env['COMISION_BLOQUEO'];
  // Las secciones 1–4 miden el cobro AUTOMÁTICO (ventana de 8 a 10); la 5, el manual.
  process.env['COMISION_COBRO'] = 'automatico';
  const svc = await import('../src/services/cobro-comision.service');
  const { getDriverBalance } = await import('../src/services/payout.service');
  const { motivoParaNoConectar } = await import('../src/services/driver-online-guard');

  const d = await prisma.driver.create({
    data: { name: 'Repartidor Cobro', phone: `+57311${Date.now() % 10_000_000}`, isVerified: true },
  });
  const hoy = inicioDeHoyColombia();
  const fechaHoy = fechaDeHoyColombia();
  const fechaAyer = new Date(fechaHoy.getTime() - 24 * 3_600_000);
  const fechaAntier = new Date(fechaHoy.getTime() - 48 * 3_600_000);
  // Una fila por conductor y por día, como la escribe recordCompletedTrip.
  const fila = (date: Date, owes: number) => prisma.driverEarning.create({
    data: { driverId: d.id, date, grossFare: owes * 5, commission: owes, netEarning: owes * 4,
      tripCount: 1, driverOwes: owes },
  });

  try {
    await fila(fechaAntier, 4000);
    await fila(fechaAyer, 2000);
    await fila(fechaHoy, 3000);

    console.log('\n[1] Lo de ayer toca hoy');
    let c = await svc.cobroDelConductor(d.id);
    ok(c.deudaTotal === 9000, `debe 9.000 en total (${c.deudaTotal})`);
    ok(c.aPagarHoy === 6000, `toca pagar hoy lo de ayer: 6.000 (${c.aPagarHoy})`);
    ok(c.acumuladoHoy === 3000, 'lo de hoy se paga mañana');
    ok(c.pago.llaveBreb === '@PLATA3243144665' && c.pago.nequi === '3243144665', 'con la llave y el Nequi de ZIPA');
    ok((await getDriverBalance(d.id)).owed === 9000, 'la billetera dice lo mismo');

    console.log('\n[2] Reportar no descuenta; aprobar sí');
    ok(/Revisa el valor/.test(await error(() => svc.reportarPagoComision(d.id, { amount: 60000, method: 'breb' }, null))),
      'un cero de más se rechaza diciendo lo pendiente');
    const p = await svc.reportarPagoComision(d.id, { amount: 6000, method: 'breb', reference: 'Comprobante 123' }, null);
    c = await svc.cobroDelConductor(d.id);
    ok(c.deudaTotal === 9000 && c.enRevision === 6000, 'reportado: la deuda no baja, queda en revisión');
    ok(c.aPagarHoy === 0, 'y ya no le pide pagar lo que reportó');
    ok((await svc.listarPagosComision()).some((x) => x.id === p.id), 'el admin lo ve en la lista');
    ok(await svc.revisarPagoComision(p.id, true, '+573000000000'), 'el admin lo aprueba');
    c = await svc.cobroDelConductor(d.id);
    ok(c.deudaTotal === 3000 && c.enRevision === 0, `aprobado: debe 3.000 (${c.deudaTotal})`);
    ok((await getDriverBalance(d.id)).owed === 3000, 'la billetera también baja');
    ok(!(await svc.revisarPagoComision(p.id, false, 'x', 'otra vez')), 'no se puede revisar dos veces');

    console.log('\n[3] Rechazo');
    const p2 = await svc.reportarPagoComision(d.id, { amount: 3000, method: 'nequi' }, null);
    ok(/por qué/.test(await error(() => svc.revisarPagoComision(p2.id, false, 'x'))), 'rechazar sin motivo no se puede');
    ok(await svc.revisarPagoComision(p2.id, false, 'x', 'No aparece en el extracto'), 'rechazado con motivo');
    c = await svc.cobroDelConductor(d.id);
    ok(c.deudaTotal === 3000 && c.pagos.some((x) => x.status === 'REJECTED' && x.rejectionReason === 'No aparece en el extracto'),
      'sigue debiendo y ve por qué');

    console.log('\n[4] Bloqueo opcional');
    await prisma.driverEarning.updateMany({ where: { driverId: d.id, date: fechaHoy }, data: { date: new Date(fechaHoy.getTime() - 72 * 3_600_000) } }); // todo es de días anteriores
    const vencido = await svc.estadoCobroConductor(d.id, new Date(hoy.getTime() + 11 * 3_600_000));
    ok(vencido.fase === 'vencida', 'a las 11 a. m. la de ayer está vencida');
    ok((await motivoParaNoConectar(d.id)) === null, 'sin COMISION_BLOQUEO no se le corta el trabajo');

    console.log('\n[5] Cobro manual: el admin cobra, registra o perdona');
    process.env['COMISION_COBRO'] = 'manual';
    process.env['COMISION_BLOQUEO'] = 'true';
    const manual = await svc.estadoCobroConductor(d.id, new Date(hoy.getTime() + 11 * 3_600_000));
    ok(manual.fase === 'pendiente', `en manual no queda vencida (${manual.fase})`);
    ok((await motivoParaNoConectar(d.id)) === null, 'en manual no se bloquea aunque el bloqueo esté encendido');
    svc._olvidarRecordatorio();
    ok((await svc.recordarCobroDeComision(new Date(hoy.getTime() + 8 * 3_600_000 + 13 * 3_600_000))) === 0,
      'en manual no sale el recordatorio de las 8');
    const debe = manual.deudaTotal;
    ok((await svc.pedirPagoAhora(d.id)) === debe, 'el admin le pide pagar ya por el valor que debe');
    ok((await error(() => svc.registrarPagoAdmin(d.id, { amount: debe + 1, method: 'efectivo' }, 'admin'))).includes('Debe'),
      'no registra más de lo que debe');
    await svc.registrarPagoAdmin(d.id, { amount: 1000, method: 'efectivo', nota: 'en la oficina' }, 'admin');
    ok((await svc.estadoCobroConductor(d.id)).deudaTotal === debe - 1000, 'registrar 1.000 en efectivo baja la deuda');
    await svc.registrarPagoAdmin(d.id, { amount: debe - 1000, method: 'condonado', nota: 'piloto' }, 'admin');
    const perdonado = await svc.estadoCobroConductor(d.id);
    ok(perdonado.deudaTotal === 0 && perdonado.fase === 'al-dia', 'perdonar el resto lo deja al día');
    ok((await getDriverBalance(d.id)).owed === 0, 'la billetera tampoco le cobra');
    const cond = await prisma.commissionPayment.findFirst({ where: { driverId: d.id, method: 'condonado' } });
    ok(cond?.status === 'APPROVED' && cond.reference === 'piloto', 'queda en el historial como perdonado, con el motivo');
    ok((await svc.listarDeudores()).every((x) => x.driverId !== d.id), 'ya no sale en «Quién debe»');
    ok((await error(() => svc.pedirPagoAhora(d.id))).includes('no tiene'), 'no se le cobra a quien no debe');
    delete process.env['COMISION_BLOQUEO'];
  } finally {
    await prisma.commissionPayment.deleteMany({ where: { driverId: d.id } });
    await prisma.driverEarning.deleteMany({ where: { driverId: d.id } });
    await prisma.driver.delete({ where: { id: d.id } }).catch(() => undefined);
  }
  console.log(fallos === 0 ? '\nTodo en verde.' : `\n${fallos} comprobación(es) en rojo.`);
  await prisma.$disconnect();
  process.exit(fallos === 0 ? 0 : 1);
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
