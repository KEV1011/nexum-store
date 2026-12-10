/**
 * «Llega la solicitud, la toco y no me lleva a verla.»
 *
 * La oferta viaja por el socket. Si la app estaba cerrada o el socket se había
 * caído, el push llegaba pero la oferta no: al abrir la app el inicio estaba
 * vacío mientras el servidor seguía esperando a ese conductor. Ahora se le
 * reenvía al volver a identificarse, y también cuando la app vuelve al primer
 * plano con el socket vivo (`offer_resync`). Con sockets reales.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/oferta-al-volver.ts
 */
import http from 'http';
import jwt from 'jsonwebtoken';
import WebSocket, { WebSocketServer } from 'ws';
import { prisma } from '../src/lib/prisma';
import { JWT_SECRET } from '../src/config/constants';
import { exigirBaseLocal } from './_base-de-pruebas';

let fallos = 0;
function comprobar(nombre: string, ok: boolean, detalle = ''): void {
  if (ok) console.log(`  ✓ ${nombre}`);
  else { fallos++; console.log(`  ✗ ${nombre}${detalle ? ` — ${detalle}` : ''}`); }
}
const tel = (p: string) => `+573${p}${String(Date.now()).slice(-7)}`;
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const P = { lat: 7.3754, lng: -72.6486 };

interface Conexion {
  ws: WebSocket;
  de: (type: string) => Array<Record<string, unknown>>;
  enviar: (m: Record<string, unknown>) => void;
  cerrar: () => Promise<void>;
}
async function conectar(puerto: number, driverId: string, phone: string): Promise<Conexion> {
  const ws = new WebSocket(`ws://127.0.0.1:${puerto}`);
  const recibidos: Array<Record<string, unknown>> = [];
  ws.on('message', (d) => { recibidos.push(JSON.parse(d.toString())); });
  await new Promise<void>((ok, mal) => { ws.once('open', () => ok()); ws.once('error', mal); });
  ws.send(JSON.stringify({ type: 'auth', token: jwt.sign({ driverId, phone }, JWT_SECRET, { expiresIn: '1h' }), workMode: 'pasajero' }));
  for (let i = 0; i < 40 && !recibidos.some((m) => m['type'] === 'auth_ok'); i++) await esperar(50);
  await esperar(400);
  return {
    ws,
    de: (t) => recibidos.filter((m) => m['type'] === t),
    enviar: (m) => ws.send(JSON.stringify(m)),
    cerrar: () => new Promise<void>((ok) => { ws.once('close', () => ok()); ws.close(); }),
  };
}

async function main(): Promise<void> {
  exigirBaseLocal('el estado en línea de todos los conductores');
  const { setupWebSocket } = await import('../src/websocket/ws.handler');
  const { placeClientOrder, acceptOrderByBusiness } = await import('../src/services/client.service');
  const { createBusinessProduct, updateBusinessLocation } = await import('../src/services/business.service');
  const matching = await import('../src/services/matching.service');

  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  setupWebSocket(wss);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  const puerto = (server.address() as { port: number }).port;

  await prisma.municipality.upsert({
    where: { slug: 'pamplona' }, update: { lat: P.lat, lng: P.lng, isActive: true },
    create: { slug: 'pamplona', name: 'Pamplona', department: 'Norte de Santander', lat: P.lat, lng: P.lng, isActive: true },
  });
  await prisma.driver.updateMany({ where: { status: { in: ['ONLINE', 'ON_TRIP'] } }, data: { status: 'OFFLINE' } });

  const m = `e2evol-${Date.now()}`;
  const negocio = await prisma.business.create({
    data: { name: `${m} Pizzería`, ownerName: 'Dueño', category: 'RESTAURANT', address: 'Calle 5 #4-20',
      phone: tel('21'), token: `tok-${m}`, acceptingOrders: true, deliveryFee: 2500, etaMinutes: 20 },
  });
  await updateBusinessLocation(negocio.id, P.lat, P.lng);
  const prod = await createBusinessProduct(negocio.id, { name: 'Pizza', price: 30000, category: 'Pizzas' } as never) as { id: string };
  const cliente = await prisma.user.create({ data: { name: 'Cliente', phone: tel('22') } });
  const repartidor = await prisma.driver.create({
    data: { name: 'Repartidor', phone: tel('23'), documentType: 'CC', documentNumber: `95${Date.now() % 1e7}`,
      isVerified: true, status: 'OFFLINE', acceptsOrders: true, acceptsErrands: true, acceptsTrips: true },
  });
  const otro = await prisma.driver.create({
    data: { name: 'Otro', phone: tel('24'), documentType: 'CC', documentNumber: `96${Date.now() % 1e7}`,
      isVerified: true, status: 'OFFLINE', acceptsOrders: true },
  });

  try {
    const c1 = await conectar(puerto, repartidor.id, repartidor.phone);
    c1.enviar({ type: 'location_update', lat: P.lat + 0.001, lng: P.lng + 0.001 });
    await esperar(500);
    const pedido = (await placeClientOrder(cliente.id, cliente.phone, {
      businessId: negocio.id, deliveryAddress: 'Cra. 6 #8-12', deliveryLat: P.lat + 0.004, deliveryLng: P.lng - 0.003,
      paymentMethod: 'efectivo', items: [{ productId: prod.id, quantity: 1 }],
    } as never)).id;
    await acceptOrderByBusiness(negocio.id, pedido, 15);
    await esperar(900);
    comprobar('la oferta le llega', c1.de('order_request').some((o) => (o['order'] as { id: string }).id === pedido));

    console.log('\n── La app se cierra y el conductor la vuelve a abrir tocando el aviso ──');
    await c1.cerrar();
    await esperar(400);
    const c2 = await conectar(puerto, repartidor.id, repartidor.phone);
    await esperar(400);
    const reenviada = c2.de('order_request').filter((o) => (o['order'] as { id: string }).id === pedido);
    comprobar('al volver a conectarse le llega OTRA VEZ la misma oferta', reenviada.length === 1,
      `recibidas=${reenviada.length}`);

    console.log('\n── Con el socket vivo, al volver al primer plano ──');
    c2.enviar({ type: 'offer_resync' });
    await esperar(600);
    comprobar('`offer_resync` la vuelve a mandar',
      c2.de('order_request').filter((o) => (o['order'] as { id: string }).id === pedido).length === 2);

    console.log('\n── Contraprueba ──');
    const c3 = await conectar(puerto, otro.id, otro.phone);
    c3.enviar({ type: 'offer_resync' });
    await esperar(500);
    comprobar('a otro conductor NO se le manda la oferta ajena', c3.de('order_request').length === 0);

    // Y aceptarla funciona: entra al servicio.
    c2.enviar({ type: 'accept_order', orderId: pedido });
    await esperar(800);
    const fila = await prisma.order.findUniqueOrThrow({ where: { id: pedido } });
    comprobar('aceptar la oferta reenviada asigna el pedido', fila.driverId === repartidor.id, `driverId=${fila.driverId}`);

    await c2.cerrar(); await c3.cerrar();
  } finally {
    const ids = (await prisma.order.findMany({ where: { businessId: negocio.id }, select: { id: true } })).map((o) => o.id);
    await prisma.orderLine.deleteMany({ where: { orderId: { in: ids } } });
    await prisma.orderEvent.deleteMany({ where: { orderId: { in: ids } } });
    await prisma.order.deleteMany({ where: { businessId: negocio.id } });
    await prisma.product.deleteMany({ where: { businessId: negocio.id } });
    await prisma.business.deleteMany({ where: { id: negocio.id } });
    await prisma.driverEarning.deleteMany({ where: { driverId: { in: [repartidor.id, otro.id] } } });
    await prisma.driver.deleteMany({ where: { id: { in: [repartidor.id, otro.id] } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: cliente.id } }).catch(() => undefined);
    wss.close(); server.close();
  }
  console.log(fallos === 0 ? '\nTodo en verde.' : `\n${fallos} comprobación(es) en rojo.`);
  await prisma.$disconnect();
  process.exit(fallos === 0 ? 0 : 1);
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
