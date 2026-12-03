/**
 * «No llegan notificaciones cuando se solicita un servicio; solo cuando se
 * entra a la app conductor suena y está la solicitud.»
 *
 * LA CAUSA. La posición del conductor viaja por el socket. Al cerrar la app el
 * socket se cae, el servidor lo marca fuera de línea y el despacho deja de
 * contarlo: no le manda la oferta, y con ella tampoco el push. El aviso solo
 * le llegaba a quien ya tenía la app abierta.
 *
 * LA CURA. Cuando un servicio no encuentra a nadie en línea, se le avisa por
 * push a quien cerró la app hace poco y estaba cerca. Quien tocó
 * «Desconectarse» (cierre con trama) NO se despierta.
 *
 * Con el servidor de sockets REAL: cómo se cerró el socket solo se ve ahí.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/despertar-conductor-dormido.ts
 */
import http from 'http';
import jwt from 'jsonwebtoken';
import WebSocket, { WebSocketServer } from 'ws';
import { prisma } from '../src/lib/prisma';
import { JWT_SECRET } from '../src/config/constants';
import { exigirBaseLocal } from './_base-de-pruebas';

let fallos = 0;
let bien = 0;
function comprobar(nombre: string, ok: boolean, detalle = ''): void {
  if (ok) { bien++; console.log(`  ✓ ${nombre}`); }
  else { fallos++; console.log(`  ✗ ${nombre}${detalle ? ` — ${detalle}` : ''}`); }
}
const tel = (p: string) => `+573${p}${String(Date.now()).slice(-7)}`;
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const P = { lat: 7.3754, lng: -72.6486 };

// Los push salen en modo de pruebas (sin Firebase): se leen del registro.
const pushes: string[] = [];
const logOriginal = console.log.bind(console);
console.log = (...a: unknown[]) => {
  const linea = a.map(String).join(' ');
  if (linea.startsWith('[Push:mock]')) pushes.push(linea);
  logOriginal(...a);
};
const avisadoA = (driverId: string) =>
  pushes.some((l) => l.includes(`driver=${driverId}`) && l.includes('cerca de ti'));

async function conectar(puerto: number, driverId: string, phone: string): Promise<WebSocket> {
  const ws = new WebSocket(`ws://127.0.0.1:${puerto}`);
  const recibidos: Array<Record<string, unknown>> = [];
  ws.on('message', (d) => { recibidos.push(JSON.parse(d.toString())); });
  await new Promise<void>((ok, mal) => { ws.once('open', () => ok()); ws.once('error', mal); });
  const token = jwt.sign({ driverId, phone }, JWT_SECRET, { expiresIn: '1h' });
  ws.send(JSON.stringify({ type: 'auth', token, workMode: 'pasajero' }));
  for (let i = 0; i < 40 && !recibidos.some((m) => m['type'] === 'auth_ok'); i++) await esperar(50);
  ws.send(JSON.stringify({ type: 'location_update', lat: P.lat + 0.002, lng: P.lng + 0.001 }));
  await esperar(400);
  return ws;
}

async function main(): Promise<void> {
  exigirBaseLocal('el estado en línea de todos los conductores');
  const { setupWebSocket } = await import('../src/websocket/ws.handler');
  const { placeClientOrder, acceptOrderByBusiness } = await import('../src/services/client.service');
  const { createBusinessProduct, updateBusinessLocation } =
    await import('../src/services/business.service');
  const matching = await import('../src/services/matching.service');
  const dormidos = await import('../src/services/conductores-dormidos.service');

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

  const m = `e2edormido-${Date.now()}`;
  const negocio = await prisma.business.create({
    data: {
      name: `${m} Pizzería`, ownerName: 'Dueño', category: 'RESTAURANT', address: 'Calle 5 #4-20',
      phone: tel('51'), token: `tok-${m}`, acceptingOrders: true, deliveryFee: 2500, etaMinutes: 20,
    },
  });
  await updateBusinessLocation(negocio.id, P.lat, P.lng);
  const prod = await createBusinessProduct(
    negocio.id, { name: 'Focaccina', price: 22000, category: 'Entradas' } as never,
  ) as { id: string };
  const cliente = await prisma.user.create({ data: { name: 'Cliente', phone: tel('52') } });
  const nuevoConductor = (n: string, p: string, extra: Record<string, unknown> = {}) => prisma.driver.create({
    data: {
      name: n, phone: tel(p), documentType: 'CC', documentNumber: `9${p}${Date.now() % 1e7}`,
      isVerified: true, status: 'OFFLINE', acceptsOrders: true, acceptsErrands: true, acceptsTrips: true,
      fcmToken: `tok-fcm-${n}-${m}`, ...extra,
    },
  });
  // Cierra la app a la fuerza: el socket muere sin trama de cierre (1006).
  const dormida = await nuevoConductor('Dormida', '53');
  // Toca «Desconectarse»: la app cierra el socket con trama (1005).
  const desconectado = await nuevoConductor('Desconectado', '54');
  // Cerró la app pero no recibe pedidos.
  const sinPedidos = await nuevoConductor('SinPedidos', '55', { acceptsOrders: false });
  // Cerró la app en Cúcuta.
  const lejos = await nuevoConductor('Lejos', '56');

  const estado = async (id: string) =>
    (await prisma.driver.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
  const nuevoPedido = async () => (await placeClientOrder(cliente.id, cliente.phone, {
    businessId: negocio.id, deliveryAddress: 'Cra. 9 #7-88',
    deliveryLat: P.lat + 0.004, deliveryLng: P.lng - 0.003, paymentMethod: 'efectivo',
    items: [{ productId: prod.id, quantity: 1 }],
  } as never)).id;

  const limpiar = async () => {
    const pedidos = await prisma.order.findMany({ where: { businessId: negocio.id }, select: { id: true } });
    const ids = pedidos.map((o) => o.id);
    for (const id of ids) matching.cancelSearchRetry(`order:${id}`);
    await prisma.orderLine.deleteMany({ where: { orderId: { in: ids } } });
    await prisma.orderEvent.deleteMany({ where: { orderId: { in: ids } } });
    await prisma.order.deleteMany({ where: { businessId: negocio.id } });
    await prisma.product.deleteMany({ where: { businessId: negocio.id } });
    await prisma.business.deleteMany({ where: { id: negocio.id } });
    const conductores = [dormida.id, desconectado.id, sinPedidos.id, lejos.id];
    await prisma.driver.deleteMany({ where: { id: { in: conductores } } });
    await prisma.user.deleteMany({ where: { id: cliente.id } });
  };

  try {
    console.log('\n── 1. Cómo se va cada uno ──');
    const a = await conectar(puerto, dormida.id, dormida.phone);
    const b = await conectar(puerto, desconectado.id, desconectado.phone);
    const c = await conectar(puerto, sinPedidos.id, sinPedidos.phone);
    const d = await conectar(puerto, lejos.id, lejos.phone);
    comprobar('los cuatro quedan EN LÍNEA', (await Promise.all(
      [dormida, desconectado, sinPedidos, lejos].map((x) => estado(x.id)),
    )).every((s) => s === 'ONLINE'));
    // El de Cúcuta reportó su posición allá.
    await prisma.driver.update({ where: { id: lejos.id }, data: { lastLat: 7.8939, lastLng: -72.5078 } });

    a.terminate(); c.terminate(); d.terminate();
    await new Promise<void>((ok) => { b.once('close', () => ok()); b.close(); });
    await esperar(500);
    comprobar('los cuatro quedan FUERA DE LÍNEA (no son candidatos del despacho)', (await Promise.all(
      [dormida, desconectado, sinPedidos, lejos].map((x) => estado(x.id)),
    )).every((s) => s === 'OFFLINE'));
    const registro = dormidos._dormidosParaPruebas();
    comprobar('quien cerró la app queda dormido', registro.has(dormida.id));
    comprobar('quien tocó Desconectarse NO', !registro.has(desconectado.id));

    console.log('\n── 2. Llega un pedido y no hay nadie en línea ──');
    const p1 = await nuevoPedido();
    await acceptOrderByBusiness(negocio.id, p1, 15);
    await esperar(800);
    comprobar('LA CURA: a quien cerró la app cerca se le avisa por push', avisadoA(dormida.id),
      pushes.join(' | '));
    comprobar('a quien se desconectó a mano, no', !avisadoA(desconectado.id));
    comprobar('a quien no recibe pedidos, no', !avisadoA(sinPedidos.id));
    comprobar('a quien está en otra ciudad, no', !avisadoA(lejos.id));
    comprobar('el pedido sigue buscando (le da tiempo a abrir la app)', matching.busquedaEnCurso('order', p1));

    console.log('\n── 3. Una ráfaga suena una vez ──');
    const antes = pushes.filter((l) => l.includes(`driver=${dormida.id}`)).length;
    const p2 = await nuevoPedido();
    await acceptOrderByBusiness(negocio.id, p2, 15);
    await esperar(800);
    comprobar('el segundo pedido seguido no le vuelve a sonar',
      pushes.filter((l) => l.includes(`driver=${dormida.id}`)).length === antes);

    console.log('\n── 4. Abre la app ──');
    const a2 = await conectar(puerto, dormida.id, dormida.phone);
    comprobar('vuelve EN LÍNEA', (await estado(dormida.id)) === 'ONLINE');
    comprobar('y deja de estar dormido', !registro.has(dormida.id));
    a2.close();
    await esperar(300);
    comprobar('cerrar con trama tras volver no lo deja dormido', !registro.has(dormida.id));
  } finally {
    await limpiar();
    wss.close();
    server.close();
    await prisma.$disconnect();
  }
  console.log(`\n${bien} bien, ${fallos} mal`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
