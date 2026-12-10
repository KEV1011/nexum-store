/**
 * Las zonas de loma (DOMICILIO_SECTORES) cuentan en domicilios, mandados y
 * envíos, en la recogida y en la entrega, contra PostgreSQL real.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/zonas-de-loma.ts
 */
const LOMA = { lat: 7.383434833140894, lng: -72.63988098395158 }; // Cristo Rey
const CENTRO = { lat: 7.3754, lng: -72.6486 };
process.env['DOMICILIO_SECTORES'] = JSON.stringify([{ nombre: 'Cristo Rey', ...LOMA, radioM: 350, minimo: 11000 }]);
process.env['EXIGIR_REMITENTE'] = 'false';

import { prisma } from '../src/lib/prisma';

let fallos = 0;
function ok(cond: boolean, msg: string): void {
  console.log(`${cond ? '  ✓' : '  ✗'} ${msg}`);
  if (!cond) fallos++;
}

async function main(): Promise<void> {
  const { requestClientErrand } = await import('../src/services/errand.service');
  const { requestClientTrip, updateClientTripStatus } = await import('../src/services/client.service');
  const n = String(Date.now() % 1_000_000).padStart(6, '0');
  const cliente = await prisma.user.create({ data: { name: 'Cliente loma', phone: `+57322${n}1`.slice(0, 13) } });
  const conductor = await prisma.driver.create({ data: { name: 'Repartidor', phone: `+57323${n}2`.slice(0, 13) } });
  try {
    console.log('\n[1] Mandado que RECOGE en la loma');
    const sube = await requestClientErrand(cliente.id, {
      category: 'other', description: 'Recoger llaves', pickupAddress: 'Cristo Rey', dropoffAddress: 'Parque',
      pickupLat: LOMA.lat, pickupLng: LOMA.lng, dropoffLat: CENTRO.lat, dropoffLng: CENTRO.lng,
    } as never);
    ok(sube.serviceFee === 8000, `cobra la loma con el tope de $8.000 (${sube.serviceFee})`);
    const plano = await requestClientErrand(cliente.id, {
      category: 'other', description: 'Recoger llaves', pickupAddress: 'Parque', dropoffAddress: 'Calle 5',
      pickupLat: CENTRO.lat, pickupLng: CENTRO.lng, dropoffLat: CENTRO.lat + 0.004, dropoffLng: CENTRO.lng,
    } as never);
    ok(plano.serviceFee < 8000, `en el centro no (${plano.serviceFee})`);

    console.log('\n[2] Envío que entrega en la loma');
    const envio = await requestClientTrip(cliente.id, {
      serviceType: 'envios', originAddress: 'Parque', destinationAddress: 'Cristo Rey',
      originLat: CENTRO.lat, originLng: CENTRO.lng, destLat: LOMA.lat, destLng: LOMA.lng,
    } as never);
    const fila = await prisma.trip.findUniqueOrThrow({ where: { id: envio.id } });
    ok(fila.estimatedFare === 8000, `el envío cotiza la loma con el tope (${fila.estimatedFare})`);
    await prisma.trip.update({ where: { id: envio.id }, data: { status: 'IN_PROGRESS', driverId: conductor.id } });
    await updateClientTripStatus(envio.id, 'completed', fila.deliveryPin ?? undefined);
    const cerrado = await prisma.trip.findUniqueOrThrow({ where: { id: envio.id } });
    ok(cerrado.finalFare === fila.estimatedFare, `se cobra lo cotizado (${cerrado.finalFare})`);
  } finally {
    await prisma.driverEarning.deleteMany({ where: { driverId: conductor.id } });
    await prisma.trip.deleteMany({ where: { passengerId: cliente.id } });
    await prisma.errand.deleteMany({ where: { userId: cliente.id } });
    await prisma.driver.delete({ where: { id: conductor.id } });
    await prisma.user.delete({ where: { id: cliente.id } });
    await prisma.$disconnect();
  }
  console.log(fallos === 0 ? '\nTodo en verde.' : `\n${fallos} comprobación(es) en rojo.`);
  process.exit(fallos === 0 ? 0 : 1);
}
void main();
