/**
 * E2E por HTTP: el cliente pide y no recibe.
 *
 *  1. Cancelar gratis: hasta 5 min después de aceptado; pasado ese tiempo no, y
 *     un intento rechazado deja el pedido VIVO.
 *  2. El repartidor reporta: se cierra sin pagarle el servicio, queda libre y
 *     nadie le debe nada a nadie todavía.
 *  3. ZIPA confirma: el cliente debe y no puede pedir domicilio, compra ni
 *     mandado (taxi sí), hasta que un admin confirma el pago.
 *  4. Al repartidor se le reconoce UNA vez y baja su comisión.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/no-recibido.ts
 */
import { spawn, type ChildProcess } from 'child_process';
import { prisma } from '../src/lib/prisma';

const PUERTO = Number(process.env['E2E_PORT'] ?? 3171);
const BASE = `http://localhost:${PUERTO}`;
const OTP = '123456';
const ADMIN = '+573009998813';

let ok = 0;
let mal = 0;
function check(nombre: string, cond: boolean, extra?: unknown): void {
  if (cond) { ok++; console.log('  ✓', nombre); }
  else { mal++; console.log('  ✗', nombre, extra === undefined ? '' : JSON.stringify(extra)); }
}

async function levantar(): Promise<ChildProcess> {
  try { await fetch(`${BASE}/health`); throw new Error('puerto ocupado'); } catch (e) {
    if (e instanceof Error && e.message === 'puerto ocupado') throw e;
  }
  const hijo = spawn('npx', ['tsx', 'src/index.ts'], {
    detached: true,
    env: {
      ...process.env, PORT: String(PUERTO), NODE_ENV: 'development', OTP_DEV_CODE: OTP, OTP_FALLBACK_CODE: OTP,
      ADMIN_PHONES: ADMIN, RATE_LIMIT_AUTH: '5000', DOMICILIO_TARIFA: 'fijo',
      JWT_SECRET: process.env['JWT_SECRET'] ?? 'e2e-secreto-largo-para-firmar-0123456789',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const reg: string[] = [];
  hijo.stdout?.on('data', (b: Buffer) => reg.push(b.toString()));
  hijo.stderr?.on('data', (b: Buffer) => reg.push(b.toString()));
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try { if ((await fetch(`${BASE}/health`)).ok) return hijo; } catch { /* aún no */ }
  }
  console.error(reg.join(''));
  throw new Error('El servidor no arrancó');
}

type Resp = { status: number; body: { success?: boolean; data?: any; error?: string; code?: string } };
async function pedir(token: string, metodo: string, ruta: string, cuerpo?: unknown): Promise<Resp> {
  const form = cuerpo instanceof FormData;
  const r = await fetch(`${BASE}${ruta}`, {
    method: metodo,
    headers: { ...(form ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(cuerpo === undefined ? {} : { body: form ? cuerpo : JSON.stringify(cuerpo) }),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) as Resp['body'] };
}
async function entrar(prefijo: string, phone: string): Promise<string> {
  await pedir('', 'POST', `${prefijo}/auth/send-otp`, { phone });
  const r = await pedir('', 'POST', `${prefijo}/auth/verify-otp`, { phone, otp: OTP, acceptedTerms: true });
  return r.body.data?.token ?? '';
}

async function main(): Promise<void> {
  const m = Date.now().toString(36);
  const tel = (p: string) => `+5730${p}${String(Date.now()).slice(-6)}`;
  const cliente = await prisma.user.create({ data: { name: `Ana ${m}`, phone: tel('31') } });
  const nuevoConductor = (n: string, p: string) => prisma.driver.create({
    data: {
      name: `${n} ${m}`, phone: tel(p), documentType: 'CC', documentNumber: `${p}${m}`,
      isVerified: true, status: 'ON_TRIP', lastSeenAt: new Date(), lastLat: 7.3756, lastLng: -72.6486,
    },
  });
  const rep = await nuevoConductor('Steve', '32');
  const otro = await nuevoConductor('Otro', '33');
  await prisma.driverEarning.create({
    data: { driverId: rep.id, date: new Date('2026-12-20'), grossFare: 100000, commission: 15000, netEarning: 85000, tripCount: 9, driverOwes: 15000 },
  });
  const negocio = await prisma.business.create({
    data: {
      name: `BETO ${m}`, ownerName: 'D', category: 'RESTAURANT', address: 'Calle 1', phone: tel('34'), token: `tok-nr-${m}`,
      isOpen: true, acceptingOrders: true, claimed: true, lat: 7.3754, lng: -72.6486,
    },
  });
  const plato = await prisma.product.create({ data: { businessId: negocio.id, name: 'Hamburguesa', price: 25000, category: 'Comidas', stock: 10 } as never });
  const orden = (extra: Record<string, unknown>) => prisma.order.create({
    data: {
      orderRef: `NX-${Math.random().toString(36).slice(2, 8)}`, businessId: negocio.id, userId: cliente.id,
      deliveryAddress: 'Casa de Ana', deliveryLat: 7.3754, deliveryLng: -72.6486,
      subtotal: 25000, deliveryFee: 5000, total: 30000, deliveryPin: '2222', ...extra,
    } as never,
  });
  const estado = async (id: string) => (await prisma.order.findUnique({ where: { id } }))?.status;
  const viejo = new Date(Date.now() - 6 * 60_000);

  const servidor = await levantar();
  try {
    const tc = await entrar('/client', cliente.phone!);
    const tr = await entrar('', rep.phone);
    const to = await entrar('', otro.phone);
    const ta = await entrar('/admin', ADMIN);
    check('entran cliente, repartidores y admin', !!(tc && tr && to && ta), { tc: !!tc, tr: !!tr, to: !!to, ta: !!ta });

    console.log('\n[1] Los 5 minutos para cancelar gratis');
    const reciente = await orden({ status: 'PREPARING' });
    check('recién pedido, aunque el local ya aceptó: se cancela', (await pedir(tc, 'POST', `/client/orders/${reciente.id}/cancel`)).status === 200 && await estado(reciente.id) === 'CANCELLED');
    const sinAceptar = await orden({ status: 'PENDING', createdAt: viejo });
    check('a los 6 min sin que nadie acepte: se cancela', (await pedir(tc, 'POST', `/client/orders/${sinAceptar.id}/cancel`)).status === 200);
    const preparando = await orden({ status: 'PREPARING', createdAt: viejo });
    const no = await pedir(tc, 'POST', `/client/orders/${preparando.id}/cancel`, { esperaRespuesta: true });
    check('a los 6 min y aceptado: no, y dice por qué', no.status === 400 && /pasó el tiempo.*25\.000/.test(no.body.error ?? ''), no.body);
    check('y el pedido sigue vivo', await estado(preparando.id) === 'PREPARING');
    const mand = (extra: Record<string, unknown>) => prisma.errand.create({
      data: {
        requestRef: `MD-${Math.random().toString(36).slice(2, 8)}`, userId: cliente.id, category: 'FOOD', description: `Compra en BETO ${m}:\n1 × Hamburguesa`,
        pickupAddress: 'Calle 1', dropoffAddress: 'Casa de Ana', dropoffLat: 7.3754, dropoffLng: -72.6486, serviceFee: 5000, purchaseBudget: 28000, ...extra,
      } as never,
    });
    const m1 = await mand({ status: 'ACCEPTED', driverId: rep.id, createdAt: viejo });
    const nm = await pedir(tc, 'POST', `/client/errands/${m1.id}/cancel`);
    check('el mandado con repartidor tampoco: compra más servicio', nm.status === 400 && /repartidor ya va en camino.*33\.000/.test(nm.body.error ?? ''), nm.body);
    const { cancelClientErrand } = await import('../src/services/errand.service');
    check('el admin sí puede desatascarlo', (await cancelClientErrand(cliente.id, m1.id, { porAdmin: true })) === null);
    const ajeno = await orden({ status: 'PENDING', userId: (await prisma.user.create({ data: { phone: tel('35') } })).id });
    check('el pedido de otra persona no se cancela', (await pedir(tc, 'POST', `/client/orders/${ajeno.id}/cancel`)).status === 400 && await estado(ajeno.id) === 'PENDING');

    console.log('\n[2] El repartidor reporta');
    const camino = await orden({ status: 'IN_TRANSIT', driverId: rep.id, createdAt: viejo });
    const url = `/driver/servicios/order/${camino.id}/no-recibido`;
    const cuerpo = { motivo: 'no_contesta', compra: 25000, nota: 'Llamé tres veces' };
    check('sin sesión → 401', (await pedir('', 'POST', url, cuerpo)).status === 401);
    check('otro repartidor no puede', (await pedir(to, 'POST', url, cuerpo)).status === 404);
    check('sin decir cuánto puso no pasa', (await pedir(tr, 'POST', url, { motivo: 'no_contesta' })).status === 400);
    check('y nada de eso lo cerró', await estado(camino.id) === 'IN_TRANSIT');
    const form = new FormData();
    form.set('motivo', 'no_contesta'); form.set('compra', '25000'); form.set('nota', 'Llamé tres veces');
    form.set('file', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' }), 'recibo.png');
    const rs = await Promise.all([pedir(tr, 'POST', url, form), pedir(tr, 'POST', url, cuerpo), pedir(tr, 'POST', url, cuerpo)]);
    const casos = await prisma.servicioNoRecibido.findMany({ where: { serviceId: camino.id } });
    check('tres toques a la vez dejan UN caso', casos.length === 1, rs.map((r) => [r.status, r.body.error]));
    check('repetirlo después responde bien', (await pedir(tr, 'POST', url, cuerpo)).status === 201);
    check('el pedido queda cerrado', await estado(camino.id) === 'CANCELLED');
    check('el repartidor vuelve al despacho', (await prisma.driver.findUnique({ where: { id: rep.id } }))?.status === 'ONLINE');
    check('no se le liquida un servicio que no entregó', (await prisma.driverEarning.aggregate({ where: { driverId: rep.id }, _sum: { netEarning: true } }))._sum.netEarning === 85000);
    check('se guarda a cuánto estaba de la puerta', casos[0]!.distanceM !== null && casos[0]!.distanceM < 100, casos[0]!.distanceM);
    const cocinando = await orden({ status: 'AT_PICKUP', driverId: rep.id });
    check('antes de recogerlo no se puede reportar', (await pedir(tr, 'POST', `/driver/servicios/order/${cocinando.id}/no-recibido`, cuerpo)).status === 409);
    const s0 = await pedir(tc, 'GET', '/client/saldo-pendiente');
    check('un reporte todavía no le cobra a nadie', s0.body.data?.total === 0, s0.body.data);

    console.log('\n[3] ZIPA revisa');
    check('sin sesión de admin → 401', (await pedir('', 'GET', '/admin/no-recibidos')).status === 401);
    const lista = await pedir(ta, 'GET', '/admin/no-recibidos');
    const c = lista.body.data?.casos?.find((x: any) => x.ref === camino.orderRef);
    check('el panel propone compra + domicilio', c?.cobroSugerido === 30000 && c?.motivo === 'No contesta', c);
    const acc = (a: string, monto?: number) => pedir(ta, 'POST', `/admin/no-recibidos/${c.id}/${a}`, { monto });
    check('un cero de más no pasa', (await acc('cobrar', 300000)).status === 400);
    check('cobrar', (await acc('cobrar', 30000)).status === 200);
    check('cobrar dos veces no', (await acc('cobrar', 30000)).status === 409);

    console.log('\n[4] El que debe no puede pedir');
    const item = [{ productId: plato.id, quantity: 1 }];
    const p1 = await pedir(tc, 'POST', '/client/orders', { businessId: negocio.id, deliveryAddress: 'Casa', items: item });
    check('ni domicilio', p1.status === 403 && p1.body.code === 'saldo_pendiente' && /30\.000/.test(p1.body.error ?? ''), p1.body);
    check('ni compra', (await pedir(tc, 'POST', `/client/comercios/${negocio.id}/comprar`, { items: item, dropoffAddress: 'Casa' })).status === 403);
    const cm = { category: 'food', description: 'Pan', pickupAddress: 'Panadería', dropoffAddress: 'Casa', pickupLat: 7.375, pickupLng: -72.648 };
    check('ni mandado', (await pedir(tc, 'POST', '/client/errands/request', cm)).status === 403);
    const taxi = await pedir(tc, 'POST', '/client/trips/request', { originAddress: 'A', destAddress: 'B', originLat: 7.375, originLng: -72.648, destLat: 7.38, destLng: -72.65, serviceType: 'taxi' });
    check('ni un taxi (decisión del dueño, 28 dic)', taxi.body.code === 'saldo_pendiente' && taxi.status === 403, taxi.status);
    const rp = await pedir(tc, 'POST', '/client/saldo-pendiente/pago', { referencia: 'Nequi 10:15' });
    check('dice que pagó y queda en revisión', rp.body.data?.enRevision === true, rp.body);
    check('decirlo no lo desbloquea', (await pedir(tc, 'POST', '/client/errands/request', cm)).status === 403);
    check('el admin confirma el pago', (await acc('pagado')).status === 200);
    const otra = await pedir(tc, 'POST', '/client/orders', { businessId: negocio.id, deliveryAddress: 'Casa', items: item });
    check('y ya puede volver a pedir', otra.status === 201, otra.body.error);

    console.log('\n[5] El repartidor');
    const { estadoCobroConductor } = await import('../src/services/cobro-comision.service');
    check('debía 15.000 de comisión', (await estadoCobroConductor(rep.id)).deudaTotal === 15000);
    const cuatro = await Promise.all([1, 2, 3, 4].map(() => acc('reconocer', 10000)));
    check('cuatro toques a la vez lo reconocen UNA vez', cuatro.filter((r) => r.status === 200).length === 1, cuatro.map((r) => r.status));
    check('y su comisión baja a 5.000', (await estadoCobroConductor(rep.id)).deudaTotal === 5000);
    const abiertos = await pedir(ta, 'GET', '/admin/no-recibidos');
    check('resuelto, sale de «Por resolver»', !abiertos.body.data.casos.some((x: any) => x.id === c.id));

    console.log('\n[6] Un mandado, y perdonar');
    const m2 = await mand({ status: 'ON_THE_WAY', driverId: rep.id, actualCost: 26000, createdAt: viejo });
    const conFoto = new FormData();
    conFoto.set('motivo', 'no_lo_quiso'); conFoto.set('compra', '26.000');
    conFoto.set('file', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' }), 'recibo.png');
    check('se reporta igual', (await pedir(tr, 'POST', `/driver/servicios/errand/${m2.id}/no-recibido`, conFoto)).status === 201);
    const c2 = (await pedir(ta, 'GET', '/admin/no-recibidos')).body.data.casos.find((x: any) => x.ref === m2.requestRef);
    check('la foto del recibo se ve en el panel', !!c2?.reciboUrl && (await fetch(c2.reciboUrl.startsWith('http') ? c2.reciboUrl : BASE + c2.reciboUrl)).status === 200, c2?.reciboUrl);
    check('dice el local y que ya le había pasado', c2?.origen === `BETO ${m}` && c2?.cliente.casosAnteriores === 1, c2);
    await pedir(ta, 'POST', `/admin/no-recibidos/${c2.id}/perdonar`);
    check('perdonado no debe nada', (await pedir(tc, 'GET', '/client/saldo-pendiente')).body.data?.total === 0);
  } finally {
    try { process.kill(-servidor.pid!, 'SIGKILL'); } catch { /* ya */ }
  }
  console.log(`\n${ok} bien, ${mal} mal`);
  await prisma.$disconnect();
  process.exit(mal ? 1 : 0);
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
