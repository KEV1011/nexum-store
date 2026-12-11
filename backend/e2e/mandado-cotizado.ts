// El precio del mandado que ve el cliente antes de pedir es el que se cobra.
// Antes la app decía «Desde $6.000» y el servidor ponía otro valor al crear.
import { prisma } from '../src/lib/prisma';
import { cotizarMandado, requestClientErrand } from '../src/services/errand.service';

process.env['DOMICILIO_TARIFA'] = 'por-distancia';

let rojas = 0;
function ok(c: boolean, m: string) { console.log(`  ${c ? '✓' : '✗'} ${m}`); if (!c) rojas++; }

(async () => {
  const tag = 'mcot' + Date.now();
  const user = await prisma.user.create({ data: { phone: '+57' + String(Date.now()).slice(-10), name: tag } });
  try {
    const casos = [
      { nombre: 'cerca', pickupLat: 7.3754, pickupLng: -72.6486, dropoffLat: 7.3780, dropoffLng: -72.6470 },
      { nombre: 'lejos', pickupLat: 7.3754, pickupLng: -72.6486, dropoffLat: 7.3300, dropoffLng: -72.6600 },
      { nombre: 'a criterio', dropoffLat: 7.3780, dropoffLng: -72.6470 },
    ];
    for (const c of casos) {
      const dto = {
        category: 'pharmacy' as const, description: 'Acetaminofén',
        pickupAddress: c.pickupLat ? 'Droguería' : 'A criterio del mensajero', dropoffAddress: 'Mi casa',
        pickupLat: c.pickupLat, pickupLng: c.pickupLng, dropoffLat: c.dropoffLat, dropoffLng: c.dropoffLng,
      };
      const q = await cotizarMandado(dto);
      const e = await requestClientErrand(user.id, dto as never);
      ok(q.serviceFee === e.serviceFee, `${c.nombre}: cotizado ${q.serviceFee} = cobrado ${e.serviceFee}`);
    }
    const sinPunto = await cotizarMandado({ pickupAddress: 'Droguería', dropoffAddress: 'Mi casa' });
    ok(sinPunto.serviceFee === 6000, `sin punto de entrega, el mínimo (${sinPunto.serviceFee})`);
  } finally {
    await prisma.errand.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
    await prisma.$disconnect();
  }
  console.log(rojas ? `\n${rojas} comprobación(es) en rojo.` : '\nTodo en verde.');
  process.exit(rojas ? 1 : 0);
})();
