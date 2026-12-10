/**
 * Al cerrar el viaje se cobra lo que el pasajero vio al pedir, nunca más,
 * contra PostgreSQL real.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/precio-cotizado-manda.ts
 */
import { prisma } from '../src/lib/prisma';
import { updateClientTripStatus } from '../src/services/client.service';

let fallos = 0;
function ok(cond: boolean, msg: string): void {
  console.log(`${cond ? '  ✓' : '  ✗'} ${msg}`);
  if (!cond) fallos++;
}

async function main(): Promise<void> {
  const n = String(Date.now() % 1_000_000).padStart(6, '0');
  const cliente = await prisma.user.create({ data: { name: 'Pasajero', phone: `+57320${n}1`.slice(0, 13) } });
  const conductor = await prisma.driver.create({
    data: { name: 'Taxista', phone: `+57321${n}2`.slice(0, 13), status: 'ON_TRIP', lastSeenAt: new Date() },
  });
  const viaje = (cotizado: number) => prisma.trip.create({
    data: {
      requestRef: `NXM-${Math.floor(100000 + Math.random() * 899999)}`,
      passengerId: cliente.id, driverId: conductor.id, serviceType: 'TAXI', status: 'IN_PROGRESS',
      originAddress: 'Palacio de Justicia', originLat: 7.3754, originLng: -72.6486,
      destAddress: 'Calle 4', destLat: 7.3820, destLng: -72.6440,
      // Distancia larga a propósito: el cálculo de cierre daría más que lo cotizado.
      estimatedFare: cotizado, distanceKm: 6, etaMinutes: 20,
    },
  });
  try {
    console.log('\n[1] El cierre no sube el precio');
    const t1 = await viaje(7500);
    await updateClientTripStatus(t1.id, 'completed');
    const f1 = await prisma.trip.findUniqueOrThrow({ where: { id: t1.id } });
    ok(f1.finalFare === 7500, `se cobra lo cotizado (${f1.finalFare}), no el recálculo`);
    ok((f1.netEarning ?? 0) + (f1.commission ?? 0) === 7500, 'el reparto suma lo cobrado');

    console.log('\n[2] Sin cotización (viaje viejo) se liquida como antes');
    await prisma.driver.update({ where: { id: conductor.id }, data: { status: 'ON_TRIP' } });
    const t2 = await viaje(0);
    await updateClientTripStatus(t2.id, 'completed');
    const f2 = await prisma.trip.findUniqueOrThrow({ where: { id: t2.id } });
    ok((f2.finalFare ?? 0) > 7500, `sin tope, el cálculo normal (${f2.finalFare})`);
  } finally {
    await prisma.driverEarning.deleteMany({ where: { driverId: conductor.id } });
    await prisma.trip.deleteMany({ where: { driverId: conductor.id } });
    await prisma.driver.delete({ where: { id: conductor.id } });
    await prisma.user.delete({ where: { id: cliente.id } });
    await prisma.$disconnect();
  }
  console.log(fallos === 0 ? '\nTodo en verde.' : `\n${fallos} comprobación(es) en rojo.`);
  process.exit(fallos === 0 ? 0 : 1);
}
void main();
