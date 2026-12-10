/**
 * Un vehículo de flota que pasa de un conductor a otro, contra PostgreSQL real.
 *
 *  1. El carro que un conductor registró en su app aparece en el portal de la
 *     flota que lo afilia (antes no se veía).
 *  2. El que se afilia antes y se registra después también.
 *  3. Entregar el carro: quien lo recibe lo maneja, hereda SOAT, tarjeta y
 *     foto aprobados (no su licencia ni su cédula) y queda verificado sin subir
 *     nada; su otro carro se guarda; queda el historial.
 *  4. Con un servicio en curso no se entrega.
 *  5. Un segundo carro para alguien que ya maneja uno queda guardado, y se
 *     puede entregar.
 *  6. El vencimiento del SOAT aprobado llega a la ficha del carro.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/vehiculo-compartido.ts
 */
import { DocumentType } from '@prisma/client';
import { prisma } from '../src/lib/prisma';
import { adminReviewDocument, uploadDriverDocument } from '../src/services/driver-profile.service';
import {
  affiliateDriver,
  createOperatorVehicle,
  entregarVehiculo,
  listOperatorVehicles,
} from '../src/services/operator.service';
import { registerDriver } from '../src/services/auth.service';

let fallos = 0;
function ok(cond: boolean, msg: string): void {
  console.log(`${cond ? '  ✓' : '  ✗'} ${msg}`);
  if (!cond) fallos++;
}

const n = String(Date.now() % 1_000_000).padStart(6, '0');
const tel = (p: string) => `+57310${p}${n}`.slice(0, 13);
const placa = (p: string) => `${p}${n.slice(-3)}`;

async function main(): Promise<void> {
  const flota = await prisma.operator.create({
    data: {
      legalName: `Raúl Prueba ${n}`, nit: `10${n}`, kind: 'PERSONA', type: 'TAXI',
      status: 'ACTIVE', isVerified: true,
    },
  });
  const ids: string[] = [];
  try {
    console.log('\n[1] El carro registrado en la app aparece al afiliar');
    const gerson = await prisma.driver.create({
      data: {
        name: 'Gerson', phone: tel('1'),
        vehicles: { create: { brand: 'Kia', model: 'Picanto', year: 2020, color: 'Amarillo', type: 'TAXI', plate: placa('TAN') } },
      },
    });
    ids.push(gerson.id);
    ok((await listOperatorVehicles(flota.id)).length === 0, 'antes de afiliarlo, la flota no lo ve');
    await affiliateDriver(flota.id, gerson.phone);
    const lista = await listOperatorVehicles(flota.id);
    ok(lista.some((v) => v.plate === placa('TAN')), 'al afiliarlo, su carro aparece en la flota');
    ok(typeof lista[0]?.driverSince === 'string', 'la ficha dice desde cuándo lo maneja');

    console.log('\n[2] Afiliado primero, registrado después');
    await affiliateDriver(flota.id, tel('2'), 'Ramiro');
    const reg = await registerDriver({
      phone: tel('2'), fullName: 'Ramiro Pérez', documentType: 'CC', documentNumber: `9${n}`,
      vehicleBrand: 'Hyundai', vehicleModel: 'Atos', vehicleYear: 2015, vehiclePlate: placa('RAM'),
      vehicleColor: 'Amarillo', vehicleType: 'taxi', bankName: 'Nequi', bankAccountType: 'Ahorros',
      bankAccountNumber: '3100000000',
    });
    ids.push(reg.driver.id);
    const carroRamiro = await prisma.vehicle.findUnique({ where: { plate: placa('RAM') } });
    ok(carroRamiro?.operatorId === flota.id, 'el carro que registró queda en la flota que lo afilió');

    console.log('\n[3] El dueño entrega su carro a otro conductor');
    const raul = await affiliateDriver(flota.id, tel('3'), 'Raúl');
    ids.push(raul.id);
    const carroRaul = await createOperatorVehicle(flota.id, {
      driverId: raul.id, type: 'TAXI', brand: 'Chevrolet', model: 'Spark', year: 2021,
      plate: placa('RAU'), color: 'Amarillo',
    });
    ok(carroRaul.isActive, 'el primer carro del dueño queda andando');
    // Raúl sube los papeles (los del carro quedan atados al carro) y el admin los aprueba.
    const tipos: DocumentType[] = ['CEDULA', 'LICENSE', 'SOAT', 'PROPERTY_CARD', 'BACKGROUND_CHECK', 'VEHICLE_PHOTO'];
    for (const t of tipos) {
      await uploadDriverDocument(raul.id, t, `/uploads/raul-${t}.png`, t === 'SOAT' ? '2027-08-01' : undefined);
    }
    const docsRaul = await prisma.driverDocument.findMany({ where: { driverId: raul.id } });
    ok(
      docsRaul.filter((d) => d.vehicleId === carroRaul.id).map((d) => d.type).sort().join(',') ===
        'PROPERTY_CARD,SOAT,VEHICLE_PHOTO',
      'SOAT, tarjeta y foto quedan atados al carro; cédula y licencia no',
    );
    for (const d of docsRaul) await adminReviewDocument(d.id, true, 'admin-e2e');
    const fichaRaul = await prisma.vehicle.findUnique({ where: { id: carroRaul.id } });
    ok(fichaRaul?.soatExpiry?.toISOString().slice(0, 10) === '2027-08-01', 'el vencimiento del SOAT aprobado llega a la ficha');
    ok(fichaRaul?.photoUrl === '/uploads/raul-VEHICLE_PHOTO.png', 'la foto aprobada llega a la ficha');

    // Gerson tiene su licencia, cédula y antecedentes aprobados, pero no papeles de este carro.
    for (const t of ['CEDULA', 'LICENSE', 'BACKGROUND_CHECK'] as DocumentType[]) {
      await prisma.driverDocument.create({ data: { driverId: gerson.id, type: t, fileUrl: `/g-${t}.png`, status: 'APPROVED' } });
    }
    const r = await entregarVehiculo(flota.id, carroRaul.id, gerson.id);
    ok(r.documentosHeredados === 3, `heredó los 3 papeles del carro (${r.documentosHeredados})`);
    const carro = await prisma.vehicle.findUnique({ where: { id: carroRaul.id } });
    ok(carro?.driverId === gerson.id && carro.isActive, 'el carro lo maneja Gerson');
    const viejo = await prisma.vehicle.findUnique({ where: { plate: placa('TAN') } });
    ok(viejo?.isActive === false, 'su otro carro queda guardado (uno a la vez)');
    const docsGerson = await prisma.driverDocument.findMany({ where: { driverId: gerson.id } });
    ok(docsGerson.find((d) => d.type === 'SOAT')?.status === 'APPROVED', 'el SOAT le llega aprobado');
    ok(docsGerson.find((d) => d.type === 'LICENSE')?.fileUrl === '/g-LICENSE.png', 'conserva SU licencia, no la de Raúl');
    const gersonDb = await prisma.driver.findUnique({ where: { id: gerson.id } });
    ok(gersonDb?.isVerified === true, 'queda verificado sin subir nada');
    const historial = await prisma.fleetAssignment.findMany({ where: { vehicleId: carroRaul.id } });
    ok(historial.length === 1 && historial[0]!.driverId === gerson.id, 'queda el historial de la entrega');

    console.log('\n[4] Con un servicio en curso no se entrega');
    const cliente = await prisma.user.create({ data: { phone: tel('9'), name: 'Pasajero' } });
    const viaje = await prisma.trip.create({
      data: {
        requestRef: `NXM-${n}`, passengerId: cliente.id, driverId: gerson.id, vehicleId: carroRaul.id,
        serviceType: 'TAXI', status: 'IN_PROGRESS',
        originAddress: 'Parque', originLat: 7.3754, originLng: -72.6486,
        destAddress: 'Terminal', destLat: 7.3921, destLng: -72.6602,
        estimatedFare: 9000, distanceKm: 3.2, etaMinutes: 11,
      },
    });
    let motivo = '';
    try { await entregarVehiculo(flota.id, carroRaul.id, raul.id); } catch (e) { motivo = (e as Error).message; }
    ok(motivo.includes('está en un servicio'), `rechaza diciendo por qué («${motivo}»)`);
    await prisma.trip.update({ where: { id: viaje.id }, data: { status: 'COMPLETED' } });
    const devuelta = await entregarVehiculo(flota.id, carroRaul.id, raul.id);
    ok(devuelta.driverId === raul.id, 'terminado el servicio, Raúl lo recibe de vuelta');
    const h2 = await prisma.fleetAssignment.findMany({ where: { vehicleId: carroRaul.id }, orderBy: { startedAt: 'asc' } });
    ok(h2.length === 2 && h2[0]!.active === false && h2[1]!.active, 'el historial cierra la entrega anterior');

    console.log('\n[5] Un segundo carro para quien ya maneja uno');
    const segundo = await createOperatorVehicle(flota.id, {
      driverId: raul.id, type: 'TAXI', brand: 'Renault', model: 'Logan', year: 2019,
      plate: placa('SEG'), color: 'Amarillo',
    });
    ok(segundo.isActive === false, 'queda guardado: Raúl sigue con el primero');
    await entregarVehiculo(flota.id, segundo.id, reg.driver.id);
    const seg = await prisma.vehicle.findUnique({ where: { id: segundo.id } });
    ok(seg?.driverId === reg.driver.id && seg.isActive, 'entregarlo lo pone a andar con Ramiro');
    const atos = await prisma.vehicle.findUnique({ where: { plate: placa('RAM') } });
    ok(atos?.isActive === false, 'el Atos de Ramiro se guarda');

    console.log('\n[6] Un conductor de otra flota no recibe el carro');
    const ajeno = await prisma.driver.create({ data: { name: 'Ajeno', phone: tel('7') } });
    ids.push(ajeno.id);
    let m2 = '';
    try { await entregarVehiculo(flota.id, carroRaul.id, ajeno.id); } catch (e) { m2 = (e as Error).message; }
    ok(m2.includes('no está afiliado'), 'rechaza al que no es de la flota');

    console.log('\n[7] El carro que el DUEÑO registró con su propia cuenta de conductor');
    // Raúl (dueño) se registró como conductor en la app con su carro, sin
    // afiliarse a su propia empresa. Su celular es el del acceso al portal.
    const telDueno = tel('8');
    await prisma.operatorMember.create({ data: { operatorId: flota.id, phone: telDueno, role: 'OWNER' } });
    const duenoConductor = await prisma.driver.create({
      data: {
        name: 'Raúl dueño', phone: telDueno,
        vehicles: { create: { brand: 'Hyundai', model: 'Grand i10', year: 2020, color: 'Amarillo', type: 'TAXI', plate: placa('DUE') } },
      },
    });
    ids.push(duenoConductor.id);
    const delDueno = await prisma.vehicle.findUniqueOrThrow({ where: { plate: placa('DUE') } });
    await prisma.driverDocument.create({
      data: { driverId: duenoConductor.id, type: 'SOAT', fileUrl: '/soat-dueno.png', status: 'APPROVED', vehicleId: delDueno.id },
    });
    const registrado = await createOperatorVehicle(flota.id, {
      driverId: gerson.id, type: 'TAXI', brand: 'HYUNDAI', model: 'GRAN i10', year: 2020,
      plate: placa('DUE').toLowerCase(), color: 'Amarillo',
    });
    ok(registrado.id === delDueno.id && registrado.operatorId === flota.id, 'el carro del dueño pasa a la flota (no se duplica)');
    ok(registrado.driverId === gerson.id && registrado.isActive, 'y lo maneja el conductor elegido');
    const soatG = await prisma.driverDocument.findUnique({ where: { driverId_type: { driverId: gerson.id, type: 'SOAT' } } });
    ok(soatG?.vehicleId === delDueno.id && soatG.status === 'APPROVED', 'el conductor hereda el SOAT del carro');

    console.log('\n[8] El carro de una cuenta BORRADA');
    const borrado = await prisma.driver.create({
      data: {
        name: 'Conductor eliminado', phone: `borrado:${n}`, deletedAt: new Date(),
        vehicles: { create: { brand: 'Kia', model: 'Rio', year: 2019, color: 'Amarillo', type: 'TAXI', plate: placa('BOR') } },
      },
    });
    ids.push(borrado.id);
    const deBorrado = await createOperatorVehicle(flota.id, {
      driverId: reg.driver.id, type: 'TAXI', brand: 'Kia', model: 'Rio', year: 2019, plate: placa('BOR'), color: 'Amarillo',
    });
    ok(deBorrado.operatorId === flota.id && deBorrado.driverId === reg.driver.id, 'se recupera para la flota');

    console.log('\n[9] El carro de un conductor independiente que no es de esta casa');
    const indep = await prisma.driver.create({
      data: {
        name: 'Independiente', phone: tel('9'),
        vehicles: { create: { brand: 'Chevrolet', model: 'Aveo', year: 2018, color: 'Amarillo', type: 'TAXI', plate: placa('IND') } },
      },
    });
    ids.push(indep.id);
    let m3 = '';
    try {
      await createOperatorVehicle(flota.id, {
        driverId: gerson.id, type: 'TAXI', brand: 'Chevrolet', model: 'Aveo', year: 2018, plate: placa('IND'), color: 'Amarillo',
      });
    } catch (e) { m3 = (e as Error).message; }
    ok(m3.includes('ya está registrada'), 'se sigue rechazando: no es de esta empresa');
    await prisma.operatorMember.deleteMany({ where: { operatorId: flota.id } });

    await prisma.trip.delete({ where: { id: viaje.id } });
    await prisma.user.delete({ where: { id: cliente.id } });
  } finally {
    await prisma.fleetAssignment.deleteMany({ where: { operatorId: flota.id } });
    await prisma.driverDocument.deleteMany({ where: { driverId: { in: ids } } });
    await prisma.vehicle.deleteMany({ where: { driverId: { in: ids } } });
    await prisma.driver.deleteMany({ where: { id: { in: ids } } });
    await prisma.operatorMember.deleteMany({ where: { operatorId: flota.id } });
    await prisma.operator.delete({ where: { id: flota.id } });
    await prisma.$disconnect();
  }
  console.log(fallos === 0 ? '\nTodo en verde.' : `\n${fallos} comprobación(es) fallaron.`);
  process.exit(fallos === 0 ? 0 : 1);
}

void main();
