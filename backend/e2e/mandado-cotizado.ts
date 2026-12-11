// El precio del mandado que ve el cliente antes de pedir es el que se cobra.
// Antes la app decía «Desde $6.000» y el servidor ponía otro valor al crear.
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'net';
import { prisma } from '../src/lib/prisma';
import { JWT_SECRET } from '../src/config/constants';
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
    // Por la RUTA: la app vieja (sin `cotizado`) enseñó «Desde $6.000» y paga
    // eso; la nueva paga lo cotizado.
    const { default: app } = await import('../src/index');
    const server = app.listen(0);
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const tok = jwt.sign({ clientId: user.id, phone: user.phone, role: 'client' }, JWT_SECRET, { expiresIn: '1h' });
      const lejos = {
        category: 'pharmacy', description: 'Acetaminofén', pickupAddress: 'Droguería', dropoffAddress: 'Mi casa',
        pickupLat: 7.3754, pickupLng: -72.6486, dropoffLat: 7.3300, dropoffLng: -72.6600,
      };
      const pedir = async (body: object) => {
        const r = await fetch(`${base}/client/errands/request`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
          body: JSON.stringify(body),
        });
        return ((await r.json()) as { data: { serviceFee: number } }).data.serviceFee;
      };
      const cot = await fetch(`${base}/client/errands/cotizar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
        body: JSON.stringify(lejos),
      });
      const cotizado = ((await cot.json()) as { data: { serviceFee: number } }).data.serviceFee;
      ok(await pedir(lejos) === 6000, 'app vieja (sin cotizar): se cobra lo que vio, $6.000');
      ok(await pedir({ ...lejos, cotizado: true }) === cotizado, `app nueva: se cobra lo cotizado (${cotizado})`);
    } finally {
      server.close();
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
