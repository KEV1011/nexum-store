/**
 * La empresa registra en el portal un vehículo cuya placa YA existe, contra
 * PostgreSQL real. Reporte del 9 de diciembre: TAN300 de Gerson reventaba con
 * «Invalid prisma.vehicle.create() … Unique constraint failed (plate)».
 *
 *  1. El carro que el conductor registró en la app se ADOPTA: pasa a la flota
 *     con lo que escribió la empresa, sin duplicarse.
 *  2. Registrarlo otra vez dice que ya está en la flota (en español).
 *  3. La placa de otro conductor se rechaza en español y no se toca.
 *  4. «tan-300» con guion es la misma placa.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/placa-ya-registrada.ts
 */
import { prisma } from '../src/lib/prisma';
import { createOperatorVehicle } from '../src/services/operator.service';

let fallos = 0;
function ok(cond: boolean, msg: string): void {
  console.log(`${cond ? '  ✓' : '  ✗'} ${msg}`);
  if (!cond) fallos++;
}
const tel = (p: string) => `+57${p}${Math.floor(10000000 + Math.random() * 89999999)}`;
async function error(f: () => Promise<unknown>): Promise<string> {
  try { await f(); return ''; } catch (e) { return e instanceof Error ? e.message : String(e); }
}

async function main(): Promise<void> {
  const sufijo = String(Date.now()).slice(-3);
  const placa = `TAN${sufijo}`;
  const flota = await prisma.operator.create({
    data: { legalName: 'Taxis Prueba', nit: `900${sufijo}111`, type: 'TAXI', status: 'ACTIVE',
      isVerified: true, contactName: 'Dueño', contactPhone: tel('31') },
  });
  const gerson = await prisma.driver.create({
    data: { name: 'Gerson', phone: tel('30'), isVerified: true, operatorId: flota.id },
  });
  const otro = await prisma.driver.create({ data: { name: 'Otro', phone: tel('30'), isVerified: true } });
  const afiliado2 = await prisma.driver.create({
    data: { name: 'Afiliado 2', phone: tel('30'), isVerified: true, operatorId: flota.id },
  });

  // El carro que Gerson registró él mismo en la app: sin empresa.
  const suyo = await prisma.vehicle.create({
    data: { driverId: gerson.id, type: 'TAXI', brand: 'Hyunday', model: 'i10', year: 2019,
      plate: placa, color: 'amarillo' },
  });
  const form = {
    driverId: gerson.id, type: 'TAXI' as const, brand: 'Hyundai', model: 'Gran i10', year: 2020,
    plate: placa, color: 'Amarillo', soatExpiry: '2027-08-13', rtmExpiry: '2027-02-20',
    operationCardExpiry: '2028-07-30',
  };

  console.log('\n[1] El carro del conductor se adopta');
  const v = await createOperatorVehicle(flota.id, form);
  ok(v.id === suyo.id, 'es el MISMO vehículo, no uno nuevo');
  ok(v.operatorId === flota.id, 'queda en la flota');
  ok(v.brand === 'Hyundai' && v.model === 'Gran i10' && v.year === 2020, 'con los datos del formulario');
  ok(v.soatExpiry?.toISOString().startsWith('2027-08-13') === true, 'y sus vencimientos');
  ok((await prisma.vehicle.count({ where: { plate: placa } })) === 1, 'sin duplicar la placa');

  console.log('\n[2] Registrarlo otra vez');
  const e2 = await error(() => createOperatorVehicle(flota.id, form));
  ok(/ya está en tu flota/.test(e2), `dice que ya está en la flota (${e2})`);

  console.log('\n[3] La placa de otro conductor');
  const ajena = `TAO${sufijo}`;
  await prisma.vehicle.create({
    data: { driverId: otro.id, type: 'TAXI', brand: 'Kia', model: 'Picanto', year: 2018, plate: ajena, color: 'amarillo' },
  });
  const e3 = await error(() => createOperatorVehicle(flota.id, { ...form, driverId: afiliado2.id, plate: ajena }));
  ok(/ya está registrada en ZIPA/.test(e3), 'se rechaza en español');
  ok(!/prisma|Unique constraint|Invalid/i.test(e3), 'sin el error técnico');
  const intacta = await prisma.vehicle.findUnique({ where: { plate: ajena } });
  ok(intacta?.driverId === otro.id && intacta.operatorId === null, 'el vehículo ajeno no se toca');

  console.log('\n[4] Con guion es la misma placa');
  const e4 = await error(() => createOperatorVehicle(flota.id, { ...form, plate: `tan-${sufijo}` }));
  ok(/ya está en tu flota/.test(e4), '«tan-…» casa con «TAN…»');

  console.log(fallos === 0 ? '\nTodo en verde.' : `\n${fallos} comprobación(es) en rojo.`);
  await prisma.$disconnect();
  process.exit(fallos === 0 ? 0 : 1);
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
