/**
 * «En la zona de notificaciones le sale, pero al entrar no está la solicitud»
 * (reporte del 28 de diciembre). Con sockets reales:
 *
 *  1. toca el aviso cuando su turno YA pasó → se busca al momento, sin esperar
 *     el siguiente intento;
 *  2. abre la app con la posición vieja → se busca con su primer latido;
 *  3. rechazarla sí la quita: no le vuelve a sonar la misma;
 *  4. lleva un encargo y está en el INICIO → la siguiente le llega sin marca
 *     de encadenada (marcada, no la enseñaba ninguna pantalla);
 *  5. esperando quieto en el local sigue en el despacho.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/solicitud-que-no-salia.ts
 */
// Turno de 2 s y un minuto entre intentos: lo que llegue antes es por volver.
process.env['OFFER_GRACE_MS'] = '-13000';
process.env['SEARCH_RETRY_MS'] = '60000';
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


  const nuevo = async (): Promise<string> => {
    const id = (await placeClientOrder(cliente.id, cliente.phone, {
      businessId: negocio.id, deliveryAddress: 'Cra. 6 #8-12', deliveryLat: P.lat + 0.004, deliveryLng: P.lng - 0.003,
      paymentMethod: 'efectivo', items: [{ productId: prod.id, quantity: 1 }],
    } as never)).id;
    await acceptOrderByBusiness(negocio.id, id, 15);
    return id;
  };
  const cerca = { type: 'location_update', lat: P.lat + 0.001, lng: P.lng + 0.001 };
  try {
    const c1 = await conectar(puerto, repartidor.id, repartidor.phone);
    const de = (c: Conexion, id: string) => c.de('order_request').filter((o) => (o['order'] as { id: string }).id === id);
    c1.enviar(cerca);
    await esperar(500);

    console.log('\n── 1. Toca el aviso cuando su turno ya pasó ──');
    const a = await nuevo();
    await esperar(3200);
    comprobar('le llegó una vez y se le venció', de(c1, a).length === 1 && !matching.hayOfertaDePedidoActiva(a),
      `ofertas=${de(c1, a).length}`);
    c1.enviar({ type: 'offer_resync' });
    await esperar(700);
    comprobar('al volver le sale OTRA VEZ, sin esperar el siguiente intento', de(c1, a).length === 2,
      `ofertas=${de(c1, a).length}`);

    console.log('\n── 2. Abre la app con la posición vieja ──');
    await c1.cerrar();
    await esperar(2500);
    await prisma.driver.update({ where: { id: repartidor.id }, data: { lastSeenAt: new Date(Date.now() - 10 * 60_000) } });
    const c2 = await conectar(puerto, repartidor.id, repartidor.phone);
    await esperar(300);
    comprobar('sin posición fresca todavía no es candidato', de(c2, a).length === 0);
    c2.enviar(cerca);
    await esperar(900);
    comprobar('con su primer latido le sale', de(c2, a).length === 1, `ofertas=${de(c2, a).length}`);

    console.log('\n── 3. Rechazarla sí la quita ──');
    c2.enviar({ type: 'reject_order', orderId: a });
    await esperar(5200);
    c2.enviar({ type: 'offer_resync' });
    await esperar(700);
    comprobar('la que rechazó no le vuelve a sonar', de(c2, a).length === 1, `ofertas=${de(c2, a).length}`);
    comprobar('y se sigue buscando a otro', matching.busquedaEnCurso('order', a));

    console.log('\n── 4. Con un encargo en curso ──');
    const b = await nuevo();
    await esperar(700);
    c2.enviar({ type: 'accept_order', orderId: b });
    await esperar(700);
    comprobar('lleva un encargo', (await prisma.order.findUniqueOrThrow({ where: { id: b } })).driverId === repartidor.id);
    c2.enviar(cerca); // desde el inicio: sin id de servicio
    await esperar(400);
    const c = await nuevo();
    await esperar(800);
    comprobar('en el inicio la siguiente le llega como una solicitud normal', de(c2, c)[0]?.['chained'] === false,
      JSON.stringify(de(c2, c).map((o) => o['chained'])));
    await esperar(1800);
    c2.enviar({ ...cerca, tripId: b }); // con la pantalla del servicio abierta
    const tQuieto = Date.now();
    await esperar(400);
    const d = await nuevo();
    await esperar(800);
    comprobar('con el servicio en pantalla sigue llegando encadenada', de(c2, d)[0]?.['chained'] === true,
      JSON.stringify(de(c2, d).map((o) => o['chained'])));

    console.log('\n── 5. Quieto en el local ──');
    await prisma.driver.update({ where: { id: repartidor.id }, data: { lastSeenAt: new Date(Date.now() - 5 * 60_000) } });
    await esperar(Math.max(0, 15_500 - (Date.now() - tQuieto)));
    c2.enviar({ type: 'ping' });
    await esperar(400);
    const visto = (await prisma.driver.findUniqueOrThrow({ where: { id: repartidor.id } })).lastSeenAt!;
    comprobar('su latido lo mantiene en el despacho aunque no se mueva', Date.now() - visto.getTime() < 5000);

    await c2.cerrar();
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
