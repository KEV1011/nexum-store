// El cliente corrige a dónde le llevan su pedido o su compra, por HTTP.
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'net';
import { prisma } from '../src/lib/prisma';
import { JWT_SECRET } from '../src/config/constants';

let rojas = 0;
const ok = (c: boolean, m: string): void => { console.log(`  ${c ? '✓' : '✗'} ${m}`); if (!c) rojas++; };
const LOCAL = { lat: 7.3754, lng: -72.6486 };
const CERCA = { lat: 7.3772, lng: -72.6471 };
const LEJOS = { lat: 7.3350, lng: -72.6600 };

(async () => {
  const m = `cambio-${Date.now()}`;
  const tel = (n: number): string => `+573${String(Date.now()).slice(-7)}${String(n).padStart(2, '0')}`;
  const { registerCambioEntregaSendToDriver } = await import('../src/services/cambio-entrega.service');
  const avisos: Array<Record<string, unknown>> = [];
  registerCambioEntregaSendToDriver((driverId, msg) => avisos.push({ driverId, ...msg }));
  const app = express();
  app.use(express.json());
  app.use('/client', (await import('../src/routes/client.routes')).default);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/client`;

  const [duena, otra] = await Promise.all([1, 2].map((n) => prisma.user.create({ data: { phone: tel(n), name: m } })));
  const d = await prisma.driver.create({
    data: { phone: tel(3), name: m, documentNumber: m, status: 'ON_TRIP', isVerified: true } as never,
  });
  const biz = await prisma.business.create({
    data: {
      name: m, ownerName: m, phone: tel(4), address: 'Calle 6', category: 'RESTAURANT', token: m,
      lat: LOCAL.lat, lng: LOCAL.lng, citySlug: 'pamplona', deliveryFee: 4000,
    } as never,
  });
  const llamar = async (u: { id: string; phone: string | null }, ruta: string, body: object) => {
    const r = await fetch(`${base}${ruta}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt.sign({ clientId: u.id, phone: u.phone, role: 'client' }, JWT_SECRET, { expiresIn: '1h' })}`,
      },
      body: JSON.stringify(body),
    });
    return { status: r.status, ...(await r.json() as { data?: { actual: number; nuevo: number }; error?: string }) };
  };
  try {
    console.log('[1] Pedido a un local');
    const o = await prisma.order.create({
      data: {
        orderRef: m, userId: duena!.id, businessId: biz.id, status: 'PREPARING', deliveryAddress: 'Vieja',
        deliveryLat: CERCA.lat, deliveryLng: CERCA.lng, subtotal: 20000, deliveryFee: 5000, total: 25000,
      },
    });
    const nueva = { address: 'Vereda Cariongo', ...LEJOS };
    const q = await llamar(duena!, `/orders/${o.id}/entrega/cotizar`, nueva);
    ok(q.data!.nuevo > 5000, `cotiza más lejos: ${q.data!.actual} → ${q.data!.nuevo}`);
    ok((await prisma.order.findUniqueOrThrow({ where: { id: o.id } })).deliveryAddress === 'Vieja', 'cotizar no cambia nada');
    ok((await llamar(duena!, `/orders/${o.id}/entrega`, nueva)).status === 409, 'sin aceptar el valor, no se aplica');
    ok((await llamar(otra!, `/orders/${o.id}/entrega`, { ...nueva, aceptado: q.data!.nuevo })).status === 404, 'otro cliente no puede');
    ok((await llamar(duena!, `/orders/${o.id}/entrega`, { address: 'x', aceptado: 5000 })).status === 400, 'sin punto, no');
    ok((await llamar(duena!, `/orders/${o.id}/entrega/cotizar`, { address: 'Cúcuta', lat: 7.8939, lng: -72.5078 })).status === 400, 'a otra ciudad, no');
    const r = await llamar(duena!, `/orders/${o.id}/entrega`, { ...nueva, aceptado: q.data!.nuevo });
    const o2 = await prisma.order.findUniqueOrThrow({ where: { id: o.id } });
    ok(r.status === 200 && o2.deliveryAddress === 'Vereda Cariongo' && o2.deliveryLat === LEJOS.lat, 'queda la dirección nueva');
    ok(o2.deliveryFee === q.data!.nuevo && o2.total === 20000 + q.data!.nuevo, `el total cuadra (${o2.total})`);
    ok(avisos.length === 0, 'sin repartidor no se avisa a nadie');

    console.log('[2] Con repartidor');
    await prisma.order.update({ where: { id: o.id }, data: { driverId: d.id, status: 'DRIVER_TO_PICKUP' } });
    const q2 = await llamar(duena!, `/orders/${o.id}/entrega/cotizar`, { address: 'Cerca', ...CERCA });
    ok(q2.data!.nuevo === o2.deliveryFee, 'el domicilio no baja: él aceptó por ese valor');
    await llamar(duena!, `/orders/${o.id}/entrega`, { address: 'Cerca', ...CERCA, aceptado: q2.data!.nuevo });
    const a = avisos[0];
    ok(a?.['driverId'] === d.id && a['type'] === 'entrega_cambiada' && a['address'] === 'Cerca' && a['lat'] === CERCA.lat,
      'el repartidor recibe la dirección nueva');
    await prisma.order.update({ where: { id: o.id }, data: { status: 'IN_TRANSIT' } });
    const tarde = await llamar(duena!, `/orders/${o.id}/entrega/cotizar`, nueva);
    ok(tarde.status === 409 && /chat/.test(tarde.error ?? ''), `en camino ya no: «${tarde.error}»`);

    console.log('[3] Compra y mandado');
    const mandado = (description: string, serviceFee: number) => prisma.errand.create({
      data: {
        requestRef: `${m}-${serviceFee}`, userId: duena!.id, category: 'FOOD', description, pickupAddress: 'Local', dropoffAddress: 'Vieja',
        pickupLat: LOCAL.lat, pickupLng: LOCAL.lng, dropoffLat: LEJOS.lat, dropoffLng: LEJOS.lng, serviceFee, status: 'SEARCHING',
      },
    });
    const compra = await mandado('Compra en Pieros:\n• 1 × Panzerottis · Hawaiano', 8000);
    const suelto = await mandado('Comprar pañales', 8001);
    const qc = await llamar(duena!, `/errands/${compra.id}/entrega/cotizar`, { address: 'Cerca', ...CERCA });
    const qs = await llamar(duena!, `/errands/${suelto.id}/entrega/cotizar`, { address: 'Cerca', ...CERCA });
    ok(qc.data!.nuevo < qs.data!.nuevo, `cerca, la compra vale un domicilio (${qc.data!.nuevo}) y el mandado su mínimo (${qs.data!.nuevo})`);
    await llamar(duena!, `/errands/${compra.id}/entrega`, { address: 'Cerca', ...CERCA, aceptado: qc.data!.nuevo });
    const c2 = await prisma.errand.findUniqueOrThrow({ where: { id: compra.id } });
    ok(c2.dropoffAddress === 'Cerca' && c2.serviceFee === qc.data!.nuevo, 'la compra queda con la dirección nueva');
  } finally {
    server.close();
    await prisma.orderEvent.deleteMany({ where: { order: { businessId: biz.id } } });
    await prisma.order.deleteMany({ where: { businessId: biz.id } });
    await prisma.errand.deleteMany({ where: { userId: duena!.id } });
    await prisma.business.delete({ where: { id: biz.id } });
    await prisma.driver.delete({ where: { id: d.id } });
    await prisma.user.deleteMany({ where: { name: m } });
  }
  console.log(rojas ? `\n${rojas} en rojo.` : '\nTodo en verde.');
  process.exit(rojas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
