/**
 * E2E por HTTP: cupones en domicilios, estrellas de una compra y cancelar tarde.
 *
 *  1. El cupón baja el domicilio DE VERDAD: en el pedido directo, en la compra y
 *     en el mandado. La comida no se toca y un código malo no deja pedir.
 *  2. Al repartidor se le abona: gana lo mismo que sin cupón.
 *  3. Cancelado gratis, el cupón vuelve. Dos a la vez por el último uso: uno.
 *  4. Las apps de antes (crean y después canjean) también lo ven cobrado.
 *  5. La nota de una compra le llega al local.
 *  6. Cancelar fuera de tiempo: dice cuánto, exige aceptarlo, avisa al
 *     repartidor y deja el caso para que ZIPA lo revise.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/cupon-y-cancelar-tarde.ts
 */
import { spawn, type ChildProcess } from 'child_process';
import { prisma } from '../src/lib/prisma';

const PUERTO = Number(process.env['E2E_PORT'] ?? 3172);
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
  const persona = (n: string, p: string) => prisma.user.create({ data: { name: `${n} ${m}`, phone: tel(p) } });
  const ana = await persona('Ana', '41');
  const luis = await persona('Luis', '42');
  const eva = await persona('Eva', '43');
  const rep = await prisma.driver.create({
    data: {
      name: `Steve ${m}`, phone: tel('44'), documentType: 'CC', documentNumber: `44${m}`,
      isVerified: true, status: 'ON_TRIP', lastSeenAt: new Date(), lastLat: 7.3756, lastLng: -72.6486,
    },
  });
  const local = (n: string, claimed: boolean, p: string) => prisma.business.create({
    data: {
      name: `${n} ${m}`, ownerName: 'D', category: 'RESTAURANT', address: 'Calle 1', phone: tel(p), token: `tok-${n}-${m}`,
      isOpen: true, acceptingOrders: true, claimed, lat: 7.3754, lng: -72.6486,
    },
  });
  const directo = await local('DIRECTO', true, '45');
  const compra = await local('BETO', false, '46');
  const plato = (businessId: string, stock?: number) => prisma.product.create({
    data: { businessId, name: 'Hamburguesa', price: 20000, category: 'Comidas', ...(stock ? { stock } : {}) } as never,
  });
  const p1 = await plato(directo.id, 10);
  const p2 = await plato(compra.id);
  const cupon = (code: string, x: Record<string, unknown> = {}) => prisma.promoCode.create({
    data: { code: `${code}${m}`, type: 'FIXED', value: 4000, perUserLimit: 1, ...x } as never,
  });
  const servidor = await levantar();
  try {
    const [ta, tl, te, tr, tadm] = [
      await entrar('/client', ana.phone!), await entrar('/client', luis.phone!), await entrar('/client', eva.phone!),
      await entrar('', rep.phone), await entrar('/admin', ADMIN),
    ];
    check('entran todos', !!(ta && tl && te && tr && tadm));
    const casa = { deliveryAddress: 'Carrera 6 # 5-20', deliveryLat: 7.3754, deliveryLng: -72.6486 };
    const pedido = (t: string, extra: Record<string, unknown> = {}) => pedir(t, 'POST', '/client/orders', {
      businessId: directo.id, ...casa, items: [{ productId: p1.id, quantity: 1, unitPrice: 20000 }], ...extra,
    });
    const comprar = (t: string, extra: Record<string, unknown> = {}) => pedir(t, 'POST', `/client/comercios/${compra.id}/comprar`, {
      items: [{ productId: p2.id, quantity: 1 }], dropoffAddress: 'Carrera 6 # 5-20', dropoffLat: 7.3754, dropoffLng: -72.6486,
      paymentMethod: 'efectivo', ...extra,
    });
    const usos = (codigo: string) => prisma.promoRedemption.count({ where: { promoCode: { code: `${codigo}${m}` } } });

    console.log('\n[1] El cupón baja el domicilio');
    await cupon('UNO'); await cupon('GRANDE', { value: 20000 }); await cupon('MITAD', { type: 'PERCENT', value: 50, perUserLimit: 9 });
    const o1 = await pedido(ta, { promoCode: `uno${m}` });
    check('pedido directo: 20.000 + 5.000 − 4.000', o1.body.data?.total === 21000 && o1.body.data?.couponDiscount === 4000 && o1.body.data?.deliveryFee === 5000, o1.body);
    const c1 = await comprar(ta, { promoCode: `GRANDE${m}` });
    check('compra: un cupón de 20.000 solo baja el domicilio, no la comida', c1.body.data?.couponDiscount === c1.body.data?.serviceFee && c1.body.data?.serviceFee > 0, c1.body);
    const v = await pedir(ta, 'POST', '/client/promos/validate', { code: `MITAD${m}`, amount: 25000, context: 'order', domicilio: 5000 });
    check('la vista previa dice lo mismo que la caja: 50 % del domicilio', v.body.data?.discount === 2500, v.body);
    const md = await pedir(ta, 'POST', '/client/errands/request', {
      category: 'documents', description: 'Llevar un sobre', pickupAddress: 'Calle 5', dropoffAddress: 'Carrera 6', promoCode: `MITAD${m}`,
    });
    check('mandado: 50 % del servicio', md.body.data?.couponDiscount === md.body.data?.serviceFee / 2, md.body);
    const antes = await prisma.order.count({ where: { userId: ana.id } });
    const malo = await pedido(ta, { promoCode: `UNO${m}` });
    check('un código ya usado no deja pedir y dice por qué', malo.status === 400 && /Ya usaste/.test(malo.body.error ?? ''), malo.body);
    check('y no quedó un pedido sin descuento', await prisma.order.count({ where: { userId: ana.id } }) === antes);
    const oferta = await import('../src/services/order-offer.service').then((x) => x.getOrderOfferInfo(o1.body.data.id));
    check('el repartidor lee cuánto cobrar', /cóbrale \$1\.000 de domicilio; ZIPA te abona \$4\.000/.test(oferta?.dto.paymentNote ?? ''), oferta?.dto.paymentNote);

    console.log('\n[2] El repartidor gana lo mismo');
    const debe = async () => (await prisma.driverEarning.aggregate({ where: { driverId: rep.id }, _sum: { driverOwes: true, netEarning: true } }))._sum;
    const { updateOrderStatusByDriver } = await import('../src/services/client.service');
    await prisma.order.update({ where: { id: o1.body.data.id }, data: { status: 'IN_TRANSIT', driverId: rep.id } });
    const pin = (await prisma.order.findUniqueOrThrow({ where: { id: o1.body.data.id } })).deliveryPin!;
    await updateOrderStatusByDriver(o1.body.data.id, rep.id, 'delivered', pin);
    await new Promise((r) => setTimeout(r, 400));
    const s = await debe();
    // Recibió 1.000 de domicilio en la mano; lo que falta se le abona.
    check('mano + abono = su ganancia de siempre', 1000 - (s.driverOwes ?? 0) === s.netEarning && (s.netEarning ?? 0) > 3000, s);

    console.log('\n[3] Cancelar gratis devuelve el cupón; el último uso es de uno');
    await cupon('VUELVE');
    const o2 = await pedido(tl, { promoCode: `VUELVE${m}` });
    check('se usó', await usos('VUELVE') === 1);
    check('cancela gratis', (await pedir(tl, 'POST', `/client/orders/${o2.body.data.id}/cancel`, { esperaRespuesta: true })).status === 200);
    check('y lo puede volver a usar', await usos('VUELVE') === 0 && (await pedido(tl, { promoCode: `VUELVE${m}` })).status === 201);
    await cupon('ULTIMO', { maxRedemptions: 1 });
    const { canjearEnDomicilio } = await import('../src/services/promo.service');
    const carrera = await Promise.allSettled([ana, luis, eva].map((u) => canjearEnDomicilio(u.id, `ULTIMO${m}`, { total: 25000, domicilio: 5000 })));
    check('tres a la vez por el último uso: solo uno', carrera.filter((r) => r.status === 'fulfilled').length === 1 && await usos('ULTIMO') === 1);

    console.log('\n[4] Las apps de antes');
    await cupon('VIEJA'); await cupon('VIEJOPCT', { type: 'PERCENT', value: 20 });
    const vv = await pedir(te, 'POST', '/client/promos/validate', { code: `VIEJA${m}`, amount: 25000, context: 'order' });
    check('ven 4.000 de descuento', vv.body.data?.discount === 4000, vv.body);
    const vp = await pedir(te, 'POST', '/client/promos/validate', { code: `VIEJOPCT${m}`, amount: 25000, context: 'order' });
    check('un porcentaje no se les promete', vp.status === 400 && /Actualiza ZIPA/.test(vp.body.error ?? ''), vp.body);
    const o3 = await pedido(te);
    await pedir(te, 'POST', '/client/promos/redeem', { code: `VIEJA${m}`, amount: 25000, context: 'order' });
    check('y el pedido que crearon se cobra con descuento', (await prisma.order.findUniqueOrThrow({ where: { id: o3.body.data.id } })).total === 21000);

    console.log('\n[5] La nota le llega al local');
    const idCompra = c1.body.data.id as string;
    check('antes de entregar no se califica', (await pedir(ta, 'POST', `/client/errands/${idCompra}/rate`, { stars: 5 })).status === 400);
    await prisma.errand.update({ where: { id: idCompra }, data: { status: 'DELIVERED' } });
    check('otro cliente no la puede calificar', (await pedir(tl, 'POST', `/client/errands/${idCompra}/rate`, { stars: 1 })).status === 400);
    check('la califica', (await pedir(ta, 'POST', `/client/errands/${idCompra}/rate`, { stars: 4, comment: 'Rica' })).status === 200);
    const pub = (await pedir('', 'GET', `/client/businesses/${compra.id}`)).body.data;
    check('el local ya tiene estrellas en la app', pub?.rating === 4 && pub?.ratingCount === 1, { r: pub?.rating, n: pub?.ratingCount });
    const rev = (await pedir('', 'GET', `/business/${compra.token}/reviews`)).body.data;
    check('y el dueño lee el comentario', rev?.comentarios?.[0]?.comentario === 'Rica', rev);

    console.log('\n[6] Cancelar fuera de tiempo');
    const hace6 = new Date(Date.now() - 6 * 60_000);
    const o4 = (await pedido(ta)).body.data;
    check('recién pedido: gratis y sin reloj', o4.cancelacion?.modo === 'gratis' && !o4.cancelacion.gratisHasta, o4.cancelacion);
    await prisma.order.update({ where: { id: o4.id }, data: { status: 'PREPARING', acceptedAt: new Date() } });
    const d4 = (await pedir(ta, 'GET', `/client/orders/${o4.id}`)).body.data;
    check('aceptado: el reloj dice hasta cuándo', d4?.cancelacion?.modo === 'gratis' && !!d4.cancelacion.gratisHasta, d4?.cancelacion);
    await prisma.order.update({ where: { id: o4.id }, data: { acceptedAt: hace6, status: 'DRIVER_TO_PICKUP', driverId: rep.id } });
    const d5 = (await pedir(ta, 'GET', `/client/orders/${o4.id}`)).body.data;
    check('pasado el tiempo: con cobro de 25.000', d5?.cancelacion?.modo === 'con_cobro' && d5.cancelacion.cobro === 25000, d5?.cancelacion);
    check('sin aceptar el cobro no se cancela', (await pedir(ta, 'POST', `/client/orders/${o4.id}/cancel`, { esperaRespuesta: true })).status === 400);
    const corto = await pedir(ta, 'POST', `/client/orders/${o4.id}/cancel`, { aceptaCobro: 20000, esperaRespuesta: true });
    check('si aceptó menos, se le vuelve a preguntar', corto.status === 409 && corto.body.cobro === 25000, corto.body);
    const stock = async () => Number((await prisma.product.findUniqueOrThrow({ where: { id: p1.id } })).stock);
    const s0 = await stock();
    const si = await pedir(ta, 'POST', `/client/orders/${o4.id}/cancel`, { aceptaCobro: 25000, esperaRespuesta: true });
    check('aceptándolo, se cancela', si.status === 200 && si.body.data?.cobro === 25000, si.body);
    check('la mercancía que no salió vuelve al inventario', await stock() === s0 + 1);
    check('el repartidor queda libre', (await prisma.driver.findUniqueOrThrow({ where: { id: rep.id } })).status === 'ONLINE');
    const caso = (await pedir(tadm, 'GET', '/admin/no-recibidos')).body.data.casos.find((x: any) => x.ref === o4.orderRef);
    check('ZIPA ve el caso y sugiere 25.000', caso?.canceloTarde === true && caso.cobroSugerido === 25000 && caso.compraDeclarada === 0, caso);
    check('todavía no debe nada', (await pedir(ta, 'GET', '/client/saldo-pendiente')).body.data.total === 0);
    check('más de lo que aceptó no se le cobra', (await pedir(tadm, 'POST', `/admin/no-recibidos/${caso.id}/cobrar`, { monto: 26000 })).status === 400);
    await pedir(tadm, 'POST', `/admin/no-recibidos/${caso.id}/cobrar`, { monto: 25000 });
    check('confirmado: debe y no puede pedir', (await pedido(ta)).status === 403);

    await prisma.driver.update({ where: { id: rep.id }, data: { status: 'ON_TRIP' } });
    const c2 = (await comprar(tl)).body.data;
    await prisma.errand.update({ where: { id: c2.id }, data: { status: 'SHOPPING', driverId: rep.id, acceptedAt: new Date() } });
    const dc = (await pedir(tl, 'GET', `/client/errands/${c2.id}`)).body.data;
    check('comprando: con cobro aunque no hayan pasado 5 min', dc?.cancelacion?.modo === 'con_cobro', dc?.cancelacion);
    check('cancela la compra pagando', (await pedir(tl, 'POST', `/client/errands/${c2.id}/cancel`, { aceptaCobro: dc.cancelacion.cobro })).status === 200);
    const caso2 = async () => (await pedir(tadm, 'GET', '/admin/no-recibidos')).body.data.casos.find((x: any) => x.ref === c2.requestRef);
    check('falta que el repartidor diga cuánto puso', (await caso2())?.faltaCompra === true);
    const f = new FormData(); f.set('compra', '18000');
    check('lo dice', (await pedir(tr, 'POST', `/driver/servicios/errand/${c2.id}/no-recibido`, f)).status < 300);
    const f2 = new FormData(); f2.set('compra', '90000');
    await pedir(tr, 'POST', `/driver/servicios/errand/${c2.id}/no-recibido`, f2);
    const fin = await caso2();
    check('queda escrito una sola vez', fin?.faltaCompra === false && fin.compraDeclarada === 18000, fin);

    const o5 = (await pedido(te)).body.data;
    await prisma.order.update({ where: { id: o5.id }, data: { status: 'PREPARING', acceptedAt: hace6 } });
    check('sin repartidor todavía: solo la comida', (await pedir(te, 'POST', `/client/orders/${o5.id}/cancel`, { aceptaCobro: 99999 })).body.data?.cobro === 20000);
    check('el panel abre aunque no haya repartidor', (await pedir(tadm, 'GET', '/admin/no-recibidos')).body.data.casos.some((x: any) => x.ref === o5.orderRef && x.repartidor === null));
  } finally {
    if (servidor.pid) { try { process.kill(-servidor.pid); } catch { /* ya murió */ } }
    await prisma.$disconnect();
  }
  console.log(`\n${ok} bien, ${mal} mal`);
  process.exit(mal ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
