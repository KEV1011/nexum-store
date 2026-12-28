/**
 * E2E por HTTP: cancelar un viaje cuando el conductor ya va en camino.
 *
 *  1. Gratis mientras se busca y 2 minutos después de aceptado.
 *  2. Después, o si ya llegó, se paga la carrera mínima: exige aceptarlo, deja
 *     el caso con la distancia del conductor y lo libera. Cuatro toques a la vez
 *     hacen UN caso.
 *  3. Las apps que no enseñan el valor cancelan gratis, como antes.
 *  4. Debiendo no se puede pedir NADA; al pagar, vuelve, y ZIPA se lo da al conductor.
 *  5. Un mandado aceptado hace rato: la compra más el servicio, y al final se
 *     cobra lo que el repartidor puso.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/cancelar-viaje-tarde.ts
 */
import { spawn, type ChildProcess } from 'child_process';
import { prisma } from '../src/lib/prisma';

const PUERTO = Number(process.env['E2E_PORT'] ?? 3181);
const BASE = `http://localhost:${PUERTO}`;
const OTP = '123456';
const ADMIN = '+573009998814';
let ok = 0;
let mal = 0;
function check(nombre: string, cond: boolean, extra?: unknown): void {
  if (cond) { ok++; console.log('  ✓', nombre); }
  else { mal++; console.log('  ✗', nombre, extra === undefined ? '' : JSON.stringify(extra)?.slice(0, 400)); }
}
async function levantar(): Promise<ChildProcess> {
  try { await fetch(`${BASE}/health`); throw new Error('puerto ocupado'); } catch (e) {
    if (e instanceof Error && e.message === 'puerto ocupado') throw e;
  }
  const hijo = spawn('npx', ['tsx', 'src/index.ts'], {
    detached: true,
    env: {
      ...process.env, PORT: String(PUERTO), NODE_ENV: 'development', OTP_DEV_CODE: OTP, OTP_FALLBACK_CODE: OTP,
      ADMIN_PHONES: ADMIN, RATE_LIMIT_AUTH: '5000', DOMICILIO_TARIFA: 'fijo', DOMICILIO_FIJO_COP: '5000',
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
type Resp = { status: number; body: { success?: boolean; data?: any; error?: string; cobro?: number } };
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
  const m = Date.now().toString(36).toUpperCase();
  const tel = (p: string) => `+5730${p}${String(Date.now()).slice(-6)}`;
  const ana = await prisma.user.create({ data: { name: `Ana ${m}`, phone: tel('51') } });
  const luis = await prisma.user.create({ data: { name: `Luis ${m}`, phone: tel('52') } });
  const rep = await prisma.driver.create({
    data: {
      name: `Raúl ${m}`, phone: tel('54'), documentType: 'CC', documentNumber: `54${m}`, isVerified: true,
      status: 'ON_TRIP', lastSeenAt: new Date(), lastLat: 7.3800, lastLng: -72.6486,
    },
  });
  const servidor = await levantar();
  try {
    const [ta, tl, tr, tadm] = [
      await entrar('/client', ana.phone!), await entrar('/client', luis.phone!), await entrar('', rep.phone), await entrar('/admin', ADMIN),
    ];
    check('entran todos', !!(ta && tl && tr && tadm));
    const pedirViaje = (t: string, serviceType = 'particular') => pedir(t, 'POST', '/client/trips/request', {
      serviceType, originAddress: 'Calle 5 # 3-40', destinationAddress: 'Terminal', estimatedFare: 1, distanceKm: 1, etaMinutes: 1,
      originLat: 7.3754, originLng: -72.6486, destLat: 7.3850, destLng: -72.6540, paymentMethod: 'efectivo',
    });
    const ver = async (t: string, id: string) => (await pedir(t, 'GET', `/client/trips/${id}`)).body.data;
    const hace = (min: number) => new Date(Date.now() - min * 60_000);
    const poner = (id: string, status: string, min: number) => prisma.trip.update({
      where: { id }, data: { status: status as never, driverId: rep.id, acceptedAt: hace(min) },
    });
    const cancelar = (t: string, id: string, cuerpo?: unknown) => pedir(t, 'POST', `/client/trips/${id}/cancel`, cuerpo);
    const casoDe = async (ref: string) => (await pedir(tadm, 'GET', '/admin/no-recibidos')).body.data.casos.find((x: any) => x.ref === ref);

    console.log('\n[1] El reloj');
    const v1 = (await pedirViaje(ta)).body.data;
    check('buscando: gratis y sin reloj', v1?.cancelacion?.modo === 'gratis' && !v1.cancelacion.gratisHasta, v1);
    await poner(v1.id, 'ARRIVING', 0);
    const a1 = await ver(ta, v1.id);
    check('recién aceptado: 2 minutos con reloj', a1?.cancelacion?.minutosGratis === 2 && !!a1.cancelacion.gratisHasta, a1?.cancelacion);
    const g = await cancelar(ta, v1.id, { aceptaCobro: 0 });
    check('a tiempo cancela sin pagar', g.status === 200 && g.body.data?.cobro === 0, g.body);
    check('y no queda ningún caso', await casoDe(v1.requestRef) === undefined);

    console.log('\n[2] Fuera de tiempo');
    const v2 = (await pedirViaje(ta)).body.data;
    await poner(v2.id, 'ARRIVING', 4);
    await prisma.driver.update({ where: { id: rep.id }, data: { status: 'ON_TRIP' } });
    const a2 = await ver(ta, v2.id);
    check('dice que cuesta la mínima: 5.000', a2?.cancelacion?.modo === 'con_cobro' && a2.cancelacion.cobro === 5000, a2?.cancelacion);
    const no = await cancelar(ta, v2.id, { aceptaCobro: 0 });
    check('sin aceptarlo no se cancela y dice cuánto', no.status === 409 && no.body.cobro === 5000, no.body);
    check('el viaje sigue vivo', (await prisma.trip.findUniqueOrThrow({ where: { id: v2.id } })).status === 'ARRIVING');
    check('otro cliente no puede cancelarlo', (await cancelar(tl, v2.id, { aceptaCobro: 9999 })).status === 404);
    const rs = await Promise.all([1, 2, 3, 4].map(() => cancelar(ta, v2.id, { aceptaCobro: 5000 })));
    check('cuatro toques a la vez: uno cancela', rs.filter((r) => r.status === 200).length === 1, rs.map((r) => r.status));
    check('y hay UN caso', await prisma.servicioNoRecibido.count({ where: { serviceId: v2.id } }) === 1);
    check('el conductor queda libre', (await prisma.driver.findUniqueOrThrow({ where: { id: rep.id } })).status === 'ONLINE');
    const c2 = await casoDe(v2.requestRef);
    check('ZIPA ve el valor, la distancia y los minutos', c2?.tipo === 'trip' && c2.cobroSugerido === 5000 && c2.distanciaM > 300 && c2.distanciaM < 700 && /4 min/.test(c2.nota), c2);
    const v3 = (await pedirViaje(tl, 'moto')).body.data;
    await poner(v3.id, 'ARRIVED', 0);
    const a3 = await ver(tl, v3.id);
    check('si ya llegó, se cobra antes de los 2 minutos (moto 3.500)', a3?.cancelacion?.modo === 'con_cobro' && a3.cancelacion.cobro === 3500, a3?.cancelacion);

    console.log('\n[3] Las apps de antes y lo que no se cancela');
    check('sin decir cuánto acepta: gratis, como siempre', (await cancelar(tl, v3.id)).status === 200);
    check('y sin caso', await casoDe(v3.requestRef) === undefined);
    const v4 = (await pedirViaje(tl)).body.data;
    await poner(v4.id, 'IN_PROGRESS', 5);
    const n4 = await cancelar(tl, v4.id, { aceptaCobro: 99999 });
    check('empezado ya no se cancela', n4.status === 409 && /ya empezó/.test(n4.body.error ?? ''), n4.body);
    await prisma.trip.update({ where: { id: v4.id }, data: { status: 'CANCELLED' } });

    console.log('\n[4] Debe, paga y vuelve');
    check('antes de que ZIPA confirme puede pedir', (await pedir(ta, 'GET', '/client/saldo-pendiente')).body.data.total === 0);
    check('ZIPA lo cobra', (await pedir(tadm, 'POST', `/admin/no-recibidos/${c2.id}/cobrar`, { monto: 5000 })).status === 200);
    const b = await pedirViaje(ta);
    check('debiendo no puede pedir otro viaje', b.status === 403 && (b.body as any).code === 'saldo_pendiente', b.body);
    check('ni un mandado', (await pedir(ta, 'POST', '/client/errands/request', {})).status === 403);
    check('ni armar un viaje por puestos', (await pedir(ta, 'POST', '/client/pool/urbano/publish', {})).status === 403);
    await pedir(tadm, 'POST', `/admin/no-recibidos/${c2.id}/pagado`, {});
    const v5 = await pedirViaje(ta);
    check('al pagar, vuelve a pedir', v5.status === 201 || v5.status === 200, v5.body);
    check('el caso sigue abierto hasta darle lo suyo al conductor', !!(await casoDe(v2.requestRef)));
    check('se le reconoce', (await pedir(tadm, 'POST', `/admin/no-recibidos/${c2.id}/reconocer`, { monto: 5000 })).status === 200);
    const pago = await prisma.commissionPayment.findFirst({ where: { driverId: rep.id } });
    check('le baja 5.000 de la comisión', pago?.amount === 5000 && pago.status === 'APPROVED', pago);
    check('y el caso se cierra', await casoDe(v2.requestRef) === undefined);

    console.log('\n[5] El mandado aceptado hace rato');
    const md = (await pedir(tl, 'POST', '/client/errands/request', {
      category: 'food', description: 'Dos hamburguesas de BETO', pickupAddress: 'Calle 5 # 3-40', dropoffAddress: 'Carrera 6 # 5-20',
      pickupLat: 7.3754, pickupLng: -72.6486, dropoffLat: 7.3760, dropoffLng: -72.6480, purchaseBudget: 40000, paymentMethod: 'efectivo',
    })).body.data;
    await prisma.errand.update({ where: { id: md.id }, data: { status: 'ACCEPTED', driverId: rep.id, acceptedAt: hace(6) } });
    const dm = (await pedir(tl, 'GET', `/client/errands/${md.id}`)).body.data;
    check('debe la compra MÁS el servicio aunque no haya llegado', dm?.cancelacion?.cobro === 40000 + md.serviceFee, dm?.cancelacion);
    check('cancela aceptándolo', (await pedir(tl, 'POST', `/client/errands/${md.id}/cancel`, { aceptaCobro: dm.cancelacion.cobro })).status === 200);
    const cm = await casoDe(md.requestRef);
    check('al repartidor se le pregunta cuánto puso', cm?.faltaCompra === true, cm);
    const f = new FormData(); f.set('compra', '31000');
    await pedir(tr, 'POST', `/driver/servicios/errand/${md.id}/no-recibido`, f);
    check('y se sugiere cobrar eso más el servicio', (await casoDe(md.requestRef))?.cobroSugerido === 31000 + md.serviceFee, await casoDe(md.requestRef));
  } finally {
    if (servidor.pid) { try { process.kill(-servidor.pid); } catch { /* ya murió */ } }
    await prisma.$disconnect();
  }
  console.log(`\n${ok} bien, ${mal} mal`);
  process.exit(mal ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
