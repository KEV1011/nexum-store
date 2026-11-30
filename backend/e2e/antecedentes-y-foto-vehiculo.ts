/**
 * Antecedentes y foto del vehículo como documentos obligatorios, contra
 * PostgreSQL real.
 *
 *  1. El perfil pide los seis documentos y los dos nuevos dicen qué subir.
 *  2. Subirlos no saca de servicio a quien ya estaba verificado (la subida no
 *     recalcula; lo hace la revisión del admin).
 *  3. Aprobar la foto la pone en el vehículo: es la que ve el pasajero.
 *  4. Aprobar el certificado marca los antecedentes como consultados.
 *  5. Con los seis aprobados queda verificado; con un viejo de cuatro, la
 *     siguiente revisión del admin le exige los dos nuevos.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/antecedentes-y-foto-vehiculo.ts
 */
import { DocumentType } from '@prisma/client';
import { prisma } from '../src/lib/prisma';
import {
  adminReviewDocument,
  getDriverProfile,
  getEstadoHabilitacion,
  uploadDriverDocument,
} from '../src/services/driver-profile.service';

let fallos = 0;
function ok(cond: boolean, msg: string): void {
  console.log(`${cond ? '  ✓' : '  ✗'} ${msg}`);
  if (!cond) fallos++;
}

const VIEJOS: DocumentType[] = ['CEDULA', 'LICENSE', 'SOAT', 'PROPERTY_CARD'];

async function conductor(sufijo: string) {
  const n = Date.now() % 1_000_000;
  return prisma.driver.create({
    data: {
      name: `Doc ${sufijo}`,
      phone: `+5730${sufijo}${String(n).padStart(6, '0')}`.slice(0, 13),
      isVerified: true,
      vehicles: {
        create: {
          brand: 'Nissan', model: 'Versa', year: 2022, color: 'Negro', type: 'TAXI',
          plate: `Q${sufijo}${String(n).slice(-3)}`.slice(0, 6), isActive: true,
        },
      },
      documents: {
        create: VIEJOS.map((type) => ({
          type, fileUrl: `/uploads/${type}.png`, status: 'APPROVED' as const,
          expiresAt: '2030-01-01',
        })),
      },
    },
    include: { documents: true },
  });
}

async function main(): Promise<void> {
  const a = await conductor('11');
  const b = await conductor('22');
  try {
    console.log('\n[1] El perfil pide seis documentos');
    const p0 = await getDriverProfile(a.id);
    ok(p0.requiredDocsCount === 6, `requiere 6 (dice ${p0.requiredDocsCount})`);
    const bg = p0.documents.find((d) => d.type === 'BACKGROUND_CHECK');
    const vp = p0.documents.find((d) => d.type === 'VEHICLE_PHOTO');
    ok(bg?.status === 'missing' && !!bg.hint?.includes('policia'), 'antecedentes falta y dice dónde sacarlo');
    ok(vp?.status === 'missing' && !!vp.hint?.includes('placa'), 'foto del vehículo falta y pide la placa');
    const hab = await getEstadoHabilitacion(a.id);
    ok(
      !!hab?.documentosFaltantes.includes('Certificado de antecedentes') &&
        !!hab.documentosFaltantes.includes('Foto del vehículo'),
      'el motivo para no conectar nombra los dos',
    );

    console.log('\n[2] Subir no saca de servicio');
    await uploadDriverDocument(a.id, 'BACKGROUND_CHECK', '/uploads/antecedentes.png');
    await uploadDriverDocument(a.id, 'VEHICLE_PHOTO', '/uploads/carro.jpg');
    const trasSubir = await prisma.driver.findUnique({ where: { id: a.id } });
    ok(trasSubir?.isVerified === true, 'sigue verificado mientras el admin revisa');

    console.log('\n[3] Aprobar la foto la pone en el vehículo');
    const docs = await prisma.driverDocument.findMany({ where: { driverId: a.id } });
    const foto = docs.find((d) => d.type === 'VEHICLE_PHOTO')!;
    const cert = docs.find((d) => d.type === 'BACKGROUND_CHECK')!;
    const vehAntes = await prisma.vehicle.findFirst({ where: { driverId: a.id } });
    ok(vehAntes?.photoUrl == null, 'antes de aprobar el pasajero no ve foto sin revisar');
    await adminReviewDocument(foto.id, true, 'admin-e2e');
    const veh = await prisma.vehicle.findFirst({ where: { driverId: a.id } });
    ok(veh?.photoUrl === '/uploads/carro.jpg', 'la foto aprobada queda en el vehículo');
    const pFoto = await getDriverProfile(a.id);
    ok(pFoto.vehiclePhotoUrl === '/uploads/carro.jpg', 'el perfil la expone');

    console.log('\n[4] Aprobar el certificado marca antecedentes consultados');
    await adminReviewDocument(cert.id, true, 'admin-e2e');
    const d = await prisma.driver.findUnique({ where: { id: a.id } });
    ok(d?.backgroundStatus === 'CLEAR', 'antecedentes CLEAR');
    ok(d?.backgroundProvider === 'certificado', 'origen: el certificado');

    console.log('\n[5] Seis aprobados = verificado; cuatro viejos dejan de bastar');
    ok(d?.isVerified === true, 'con los seis queda verificado');
    // b tiene solo los cuatro de antes: la próxima revisión le exige los nuevos.
    const docB = b.documents[0]!;
    await adminReviewDocument(docB.id, true, 'admin-e2e');
    const db = await prisma.driver.findUnique({ where: { id: b.id } });
    ok(db?.isVerified === false, 'sin antecedentes ni foto deja de estar verificado');
    // Rechazar la foto no toca la del vehículo.
    await uploadDriverDocument(b.id, 'VEHICLE_PHOTO', '/uploads/borrosa.jpg');
    const fb = await prisma.driverDocument.findFirst({ where: { driverId: b.id, type: 'VEHICLE_PHOTO' } });
    await adminReviewDocument(fb!.id, false, 'admin-e2e', 'No se ve la placa');
    const vb = await prisma.vehicle.findFirst({ where: { driverId: b.id } });
    ok(vb?.photoUrl == null, 'una foto rechazada no llega al pasajero');
  } finally {
    for (const id of [a.id, b.id]) {
      await prisma.driverDocument.deleteMany({ where: { driverId: id } });
      await prisma.vehicle.deleteMany({ where: { driverId: id } });
      await prisma.driver.delete({ where: { id } }).catch(() => undefined);
    }
    await prisma.$disconnect();
  }
  console.log(fallos ? `\n✗ ${fallos} fallo(s)` : '\n✓ todo en verde');
  process.exit(fallos ? 1 : 0);
}

void main();
