/**
 * Panel de administración → «En curso»: ver los servicios con conductor y sus
 * códigos, liberar uno (se busca otro) y cancelar uno. Contra PostgreSQL real,
 * por HTTP, con el servidor levantado y el admin entrando por OTP.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/servicios-en-curso-admin.ts
 */
import { spawn, type ChildProcess } from 'child_process';
import { prisma } from '../src/lib/prisma';

const PUERTO = Number(process.env['E2E_PORT'] ?? 3137);
const BASE = `http://localhost:${PUERTO}`;
const OTP = '123456';
const ADMIN = '+573009998812';

let ok = 0;
let mal = 0;
function check(nombre: string, cond: boolean, extra?: unknown): void {
  if (cond) { ok++; console.log('  ✓', nombre); }
  else { mal++; console.log('  ✗', nombre, extra === undefined ? '' : JSON.stringify(extra)); }
}

async function levantar(): Promise<ChildProcess> {
  try {
    await fetch(`${BASE}/health`);
    throw new Error(`El puerto ${PUERTO} ya está ocupado: la corrida mediría otro servidor.`);
  } catch (e) {
    if (e instanceof Error && e.message.includes('ocupado')) throw e;
  }
  const hijo = spawn('npx', ['tsx', 'src/index.ts'], {
    detached: true,
    env: {
      ...process.env,
      PORT: String(PUERTO),
      NODE_ENV: 'development',
      OTP_DEV_CODE: OTP,
      OTP_FALLBACK_CODE: OTP,
      ADMIN_PHONES: ADMIN,
      RATE_LIMIT_AUTH: '5000',
      JWT_SECRET: process.env['JWT_SECRET'] ?? 'e2e-secreto-largo-para-firmar-0123456789',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const registros: string[] = [];
  hijo.stdout?.on('data', (b: Buffer) => registros.push(b.toString()));
  hijo.stderr?.on('data', (b: Buffer) => registros.push(b.toString()));
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try { if ((await fetch(`${BASE}/health`)).ok) return hijo; } catch { /* aún no */ }
  }
  console.error(registros.join(''));
  throw new Error('El servidor no arrancó');
}

async function main(): Promise<void> {
  const m = Date.now().toString(36);
  const tel = (p: string) => `+5730${p}${String(Date.now()).slice(-6)}`;
  const coords = { originLat: 7.37, originLng: -72.64, destLat: 7.38, destLng: -72.65 };

  const cliente = await prisma.user.create({ data: { name: `Ana ${m}`, phone: tel('21') } });
  const conductor = await prisma.driver.create({
    data: {
      name: `Steve ${m}`, phone: tel('22'), documentType: 'CC', documentNumber: `22${m}`,
      // Con latido reciente: sin él, el barrido de arranque lo da por
      // desaparecido y lo pasa a OFFLINE (y la prueba mediría eso).
      isVerified: true, status: 'ON_TRIP', lastSeenAt: new Date(),
    },
  });
  const negocio = await prisma.business.create({
    data: { name: `Local ${m}`, ownerName: 'D', category: 'RESTAURANT', address: 'Calle 1', phone: tel('23'), token: `tok-ec-${m}` },
  });
  const pedido = (ref: string, status: 'DRIVER_TO_PICKUP' | 'IN_TRANSIT') => prisma.order.create({
    data: {
      orderRef: ref, businessId: negocio.id, userId: cliente.id, driverId: conductor.id,
      driverName: conductor.name, deliveryAddress: 'Casa de Ana', subtotal: 10000, deliveryFee: 4000,
      total: 14000, status, pickupPin: '1111', deliveryPin: '2222', acceptedAt: new Date(),
    },
  });

  const servidor = await levantar();
  // Se siembran DESPUÉS de arrancar: así ningún barrido de arranque los toca.
  const porRecoger = await pedido(`NX-R${m}`, 'DRIVER_TO_PICKUP');
  const enCamino = await pedido(`NX-C${m}`, 'IN_TRANSIT');
  const mandado = await prisma.errand.create({
    data: {
      requestRef: `MD-E${m}`, userId: cliente.id, driverId: conductor.id, category: 'PHARMACY',
      status: 'ON_THE_WAY', description: 'Acetaminofén', pickupAddress: 'Droguería',
      dropoffAddress: 'Casa de Ana', deliveryPin: '6666', acceptedAt: new Date(),
    },
  });
  const envio = await prisma.trip.create({
    data: {
      requestRef: `NXT-E${m}`, passengerId: cliente.id, driverId: conductor.id, serviceType: 'ENVIOS',
      status: 'IN_PROGRESS', originAddress: 'Oficina', destAddress: 'Bodega', estimatedFare: 6000,
      deliveryPin: '3333', recipientName: 'Luis', acceptedAt: new Date(), ...coords,
    },
  });
  const taxi = await prisma.trip.create({
    data: {
      requestRef: `NXT-T${m}`, passengerId: cliente.id, driverId: conductor.id, serviceType: 'TAXI',
      status: 'ARRIVED', originAddress: 'Parque', destAddress: 'Universidad', estimatedFare: 6000,
      boardingPin: '4444', acceptedAt: new Date(), ...coords,
    },
  });

  try {
    await fetch(`${BASE}/admin/auth/send-otp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: ADMIN }) });
    const login = await (await fetch(`${BASE}/admin/auth/verify-otp`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: ADMIN, otp: OTP }),
    })).json() as { data?: { token?: string } };
    const token = login.data?.token ?? '';
    check('el admin entra', !!token);
    const pedir = async (metodo: string, ruta: string, conToken = true) => {
      const r = await fetch(`${BASE}${ruta}`, {
        method: metodo,
        headers: { 'Content-Type': 'application/json', ...(conToken ? { Authorization: `Bearer ${token}` } : {}) },
      });
      return { status: r.status, body: await r.json().catch(() => ({})) as { success?: boolean; data?: unknown; error?: string } };
    };
    type Fila = {
      tipo: string; id: string; nombre: string; codigos: Array<{ valor: string; quienLoDa: string }>;
      motivoNoLiberar: string | null; motivoNoCancelar: string | null;
    };
    const lista = async (q = `${m}`): Promise<Fila[]> =>
      (await pedir('GET', `/admin/servicios-en-curso?q=${encodeURIComponent(q)}`)).body.data as Fila[];

    console.log('\n[1] Sin sesión no se ve ni se toca nada');
    check('listar sin token → 401', (await pedir('GET', '/admin/servicios-en-curso', false)).status === 401);
    check('cancelar sin token → 401', (await pedir('POST', `/admin/servicios-en-curso/order/${enCamino.id}/cancelar`, false)).status === 401);
    check('y el pedido sigue en camino', (await prisma.order.findUnique({ where: { id: enCamino.id } }))?.status === 'IN_TRANSIT');

    console.log('\n[2] La lista con los códigos que hacen falta AHORA');
    const todas = await lista(conductor.name);
    const de = (id: string) => todas.find((f) => f.id === id);
    check('salen los cinco servicios del conductor', [porRecoger, enCamino, mandado, envio, taxi].every((s) => de(s.id)), todas.map((f) => f.id));
    check('pedido por recoger: código de recogida y de entrega', JSON.stringify(de(porRecoger.id)?.codigos.map((c) => c.valor)) === '["1111","2222"]');
    check('pedido en camino: solo el de entrega', JSON.stringify(de(enCamino.id)?.codigos.map((c) => c.valor)) === '["2222"]');
    check('mandado: el de entrega', JSON.stringify(de(mandado.id)?.codigos.map((c) => c.valor)) === '["6666"]');
    check('envío: el de entrega, que da quien recibe', de(envio.id)?.codigos[0]?.valor === '3333' && /recibe/.test(de(envio.id)?.codigos[0]?.quienLoDa ?? ''));
    check('el envío se llama «Envío»', de(envio.id)?.nombre === 'Envío');
    check('taxi esperando: el código de abordaje', de(taxi.id)?.codigos[0]?.valor === '4444');
    check('buscar por referencia filtra', (await lista(`NX-R${m}`)).map((f) => f.id).join() === porRecoger.id);

    console.log('\n[3] Liberar: solo antes de recoger');
    const noLibera = await pedir('POST', `/admin/servicios-en-curso/order/${enCamino.id}/liberar`);
    check('pedido ya recogido → 409 diciendo qué hacer', noLibera.status === 409 && /código/.test(noLibera.body.error ?? ''), noLibera.body);
    check('y sigue con su repartidor', (await prisma.order.findUnique({ where: { id: enCamino.id } }))?.driverId === conductor.id);
    const libera = await pedir('POST', `/admin/servicios-en-curso/order/${porRecoger.id}/liberar`);
    check('pedido por recoger → se libera', libera.status === 200, libera.body);
    const liberado = await prisma.order.findUnique({ where: { id: porRecoger.id } });
    check('queda sin repartidor y esperando otro', liberado?.driverId === null && liberado?.status === 'PREPARING', liberado);
    check('liberarlo otra vez → 409', (await pedir('POST', `/admin/servicios-en-curso/order/${porRecoger.id}/liberar`)).status === 409);

    console.log('\n[4] Cancelar');
    const noCancela = await pedir('POST', `/admin/servicios-en-curso/trip/${envio.id}/cancelar`);
    check('envío con la carga a bordo → 409', noCancela.status === 409, noCancela.body);
    check('y sigue en curso', (await prisma.trip.findUnique({ where: { id: envio.id } }))?.status === 'IN_PROGRESS');
    const c1 = await pedir('POST', `/admin/servicios-en-curso/errand/${mandado.id}/cancelar`);
    check('mandado en camino → cancelado', c1.status === 200 && (await prisma.errand.findUnique({ where: { id: mandado.id } }))?.status === 'CANCELLED', c1.body);
    const c2 = await pedir('POST', `/admin/servicios-en-curso/order/${enCamino.id}/cancelar`);
    check('pedido en camino → cancelado', c2.status === 200 && (await prisma.order.findUnique({ where: { id: enCamino.id } }))?.status === 'CANCELLED', c2.body);
    const c3 = await pedir('POST', `/admin/servicios-en-curso/trip/${taxi.id}/cancelar`);
    const t = await prisma.trip.findUnique({ where: { id: taxi.id } });
    check('taxi esperando → cancelado, con el motivo del admin', c3.status === 200 && t?.status === 'CANCELLED' && t?.cancelReason === 'CANCELLED_BY_ADMIN', { c3: c3.body, t: t?.cancelReason });
    check('cancelar uno ya cancelado → 409', (await pedir('POST', `/admin/servicios-en-curso/order/${enCamino.id}/cancelar`)).status === 409);

    console.log('\n[5] El conductor');
    const estado = (await prisma.driver.findUnique({ where: { id: conductor.id } }))?.status;
    check('sigue «en viaje»: aún lleva el envío', estado === 'ON_TRIP', estado);
    check('en la lista solo queda el envío', (await lista(conductor.name)).map((f) => f.id).join() === envio.id);

    console.log('\n[6] Entradas raras');
    check('tipo desconocido → 400', (await pedir('POST', `/admin/servicios-en-curso/flete/${envio.id}/cancelar`)).status === 400);
    check('acción desconocida → 404', (await pedir('POST', `/admin/servicios-en-curso/trip/${envio.id}/borrar`)).status === 404);
    check('servicio inexistente → 404', (await pedir('POST', `/admin/servicios-en-curso/order/no-existe/cancelar`)).status === 404);

    console.log('\n[7] El panel se sirve con la pestaña');
    const html = await (await fetch(`${BASE}/admin`)).text();
    check('trae la pestaña «En curso»', html.includes(`data-tab="encurso"`) && html.includes('function loadEnCurso'));
  } finally {
    if (servidor.pid) { try { process.kill(-servidor.pid); } catch { /* ya salió */ } }
    await prisma.trip.deleteMany({ where: { requestRef: { in: [`NXT-E${m}`, `NXT-T${m}`] } } });
    await prisma.errand.deleteMany({ where: { requestRef: `MD-E${m}` } });
    await prisma.orderEvent.deleteMany({ where: { orderId: { in: [porRecoger.id, enCamino.id] } } }).catch(() => undefined);
    await prisma.order.deleteMany({ where: { orderRef: { in: [`NX-R${m}`, `NX-C${m}`] } } });
    await prisma.business.deleteMany({ where: { id: negocio.id } });
    await prisma.$disconnect();
  }
  console.log(`\n${ok} bien · ${mal} mal`);
  if (mal > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
