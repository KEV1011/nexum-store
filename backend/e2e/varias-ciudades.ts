/**
 * Varias ciudades y llamadas, por HTTP contra PostgreSQL real:
 *   · mientras Ocaña no se abre, nada cambia; al abrirla, sus locales y sus
 *     precios se separan de los de Pamplona;
 *   · el aliado de Ocaña solo ve lo suyo;
 *   · el teléfono de la otra persona solo sale con el servicio en marcha y solo
 *     para quien es parte de él.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/varias-ciudades.ts
 */
import { spawn, type ChildProcess } from 'child_process';
import jwt from 'jsonwebtoken';

const PUERTO = Number(process.env['E2E_PORT'] ?? 3157);
const BASE = `http://localhost:${PUERTO}`;
const SECRETO = 'e2e-secreto-largo-para-firmar-0123456789';
process.env['JWT_SECRET'] = SECRETO;
const JEFE = '+573009998800';
const ALIADO = '+573009998801';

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
      ...process.env, PORT: String(PUERTO), NODE_ENV: 'development', JWT_SECRET: SECRETO,
      ADMIN_PHONES: `${JEFE},${ALIADO}:ocana:aliado`, RATE_LIMIT_AUTH: '5000',
      TAXI_CARRERA_MINIMA_COP: '6000', TAXI_CARRERA_MAXIMA_COP: '12000', TAXI_KM_CARRERA_MAXIMA: '7',
      DOMICILIO_RECARGO_NOCHE_COP: '0', DOMICILIO_RECARGO_DOMINGO_COP: '0',
      GOOGLE_MAPS_API_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const registros: string[] = [];
  hijo.stdout?.on('data', (b: Buffer) => registros.push(b.toString()));
  hijo.stderr?.on('data', (b: Buffer) => registros.push(b.toString()));
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 400));
    try { if ((await fetch(`${BASE}/health`)).ok) return hijo; } catch { /* aún no */ }
  }
  console.error(registros.join(''));
  throw new Error('El servidor no arrancó');
}

interface Resp { status: number; data: any; error?: string }
async function pedir(token: string, ruta: string, cuerpo?: unknown, metodo?: string): Promise<Resp> {
  const r = await fetch(BASE + ruta, {
    method: metodo ?? (cuerpo === undefined ? 'GET' : 'POST'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(cuerpo === undefined ? {} : { body: JSON.stringify(cuerpo) }),
  });
  const j = await r.json().catch(() => ({})) as { data?: unknown; error?: string };
  return { status: r.status, data: j.data, error: j.error };
}

const PAMPLONA = { lat: 7.3754, lng: -72.6486 };
const OCANA = { lat: 8.2377, lng: -73.356 };

async function main(): Promise<void> {
  const { prisma } = await import('../src/lib/prisma');
  const { signAdminToken } = await import('../src/middleware/admin.middleware');
  process.env['ADMIN_PHONES'] = `${JEFE},${ALIADO}:ocana:aliado`;
  const m = Date.now().toString(36);
  const num = String(Date.now()).slice(-6);
  await prisma.municipality.update({ where: { slug: 'ocana' }, data: { openedAt: null, tariffs: {} } });

  const cliente = await prisma.user.create({ data: { name: `Ana ${m}`, googleSub: `g-${m}` } });
  const otro = await prisma.user.create({ data: { name: `Otro ${m}`, phone: `+573041${num}` } });
  const conductor = await prisma.driver.create({
    data: { name: `Luis ${m}`, phone: `+573051${num}`, isVerified: true } as never,
  });
  const ajeno = await prisma.driver.create({
    data: { name: `Ajeno ${m}`, phone: `+573061${num}`, isVerified: true } as never,
  });
  const local = (name: string, citySlug: string | null, p: { lat: number; lng: number } | null) =>
    prisma.business.create({
      data: { name: `${name} ${m}`, address: 'Calle 5 # 3-40', category: 'RESTAURANT', phone: '6075681234', citySlug, lat: p?.lat, lng: p?.lng },
    });
  const lPam = await local('LocalPam', 'pamplona', PAMPLONA);
  const lOca = await local('LocalOca', 'ocana', OCANA);
  const lPerdido = await local('LocalPerdido', 'bogota', { lat: 4.6, lng: -74.08 });
  const lSin = await local('LocalSin', null, null);

  const tCliente = jwt.sign({ clientId: cliente.id, phone: null, role: 'client' }, SECRETO);
  const tOtro = jwt.sign({ clientId: otro.id, phone: otro.phone, role: 'client' }, SECRETO);
  const tLuis = jwt.sign({ driverId: conductor.id, phone: conductor.phone }, SECRETO);
  const tAjeno = jwt.sign({ driverId: ajeno.id, phone: ajeno.phone }, SECRETO);
  const tJefe = signAdminToken(JEFE);
  const tAliado = signAdminToken(ALIADO);

  const servidor = await levantar();
  const mios = (r: Resp): string[] => (r.data as Array<{ name: string }>)
    .map((b) => b.name).filter((n) => n.endsWith(m)).map((n) => n.split(' ')[0]!).sort();
  const cotizar = async (p: { lat: number; lng: number }) => (await pedir(tCliente, '/client/errands/cotizar', {
    pickupAddress: 'A', dropoffAddress: 'B', pickupLat: p.lat, pickupLng: p.lng, dropoffLat: p.lat + 0.004, dropoffLng: p.lng,
  })).data?.serviceFee as number;
  const taxi = async (p: { lat: number; lng: number }) => {
    const r = await pedir(tCliente, `/client/trips/options?originLat=${p.lat}&originLng=${p.lng}&destLat=${p.lat + 0.004}&destLng=${p.lng}`);
    return (r.data?.opciones as Array<{ categoria: string; carrera?: number; fare: number }>)?.find((o) => o.categoria === 'TAXI');
  };
  try {
    console.log('[1] Con Ocaña cerrada, todo como siempre');
    check('la lista trae los cuatro locales', mios(await pedir('', '/client/businesses')).length === 4);
    const c0 = await pedir('', `/client/ciudades?lat=${OCANA.lat}&lng=${OCANA.lng}`);
    check('solo opera Pamplona', c0.data.ciudades.length === 1 && c0.data.ciudades[0].slug === 'pamplona' && c0.data.aqui === null, c0.data);
    check('Arauca y Medellín están en la lista de municipios', await (async () => {
      const r = await pedir('', '/geo/municipios');
      const s = new Set((r.data as Array<{ slug: string }>).map((x) => x.slug));
      return ['arauca', 'medellin', 'barrancabermeja', 'ocana'].every((x) => s.has(x));
    })());
    const mandadoAntes = await cotizar(OCANA);

    console.log('[2] Abrir Ocaña con sus precios');
    const mala = await pedir(tJefe, '/admin/municipalities/ocana/config', { tariffs: { DOMICILIO_TRAMOS: 'cualquier cosa' } });
    check('una tabla ilegible se rechaza diciéndolo', mala.status === 400 && /kilómetros|domicilio/i.test(mala.error ?? ''), mala);
    check('la ciudad principal no se configura aquí', (await pedir(tJefe, '/admin/municipalities/pamplona/config', { open: false })).status === 400);
    const abre = await pedir(tJefe, '/admin/municipalities/ocana/config', {
      open: true,
      tariffs: { TAXI_CARRERA_MINIMA_COP: '7.000', TAXI_CARRERA_MAXIMA_COP: '15000', TAXI_KM_CARRERA_MAXIMA: '9', DOMICILIO_TRAMOS: '3:9000,*:9900', DOMICILIO_MAXIMO_COP: '9900', DOMICILIO_RECARGO_NOCHE_COP: '0', DOMICILIO_RECARGO_DOMINGO_COP: '0' },
    });
    check('queda abierta', abre.status === 200 && abre.data.open === true && abre.data.tariffs.TAXI_CARRERA_MINIMA_COP === '7000', abre);
    const pam = mios(await pedir('', '/client/businesses?ciudad=pamplona'));
    const oca = mios(await pedir('', '/client/businesses?ciudad=ocana'));
    check('Ocaña ve solo lo suyo', oca.join() === 'LocalOca', oca);
    check('Pamplona no pierde el local mal ubicado ni el que no tiene ciudad', pam.join() === 'LocalPam,LocalPerdido,LocalSin', pam);
    check('una app vieja sigue viendo Pamplona', mios(await pedir('', '/client/businesses')).join() === pam.join());
    const aqui = await pedir('', '/client/ciudades?lat=8.0797&lng=-73.2222');
    check('desde Ábrego se pide a Ocaña', aqui.data.aqui === 'ocana', aqui.data.aqui);
    check('desde Bogotá no opera ninguna', (await pedir('', '/client/ciudades?lat=4.6&lng=-74.08')).data.aqui === null);
    const [tO, tP] = [await taxi(OCANA), await taxi(PAMPLONA)];
    check('el taxi cobra la mínima de cada ciudad', tO?.carrera === 7000 && tP?.carrera === 6000, { tO, tP });
    const [mO, mP] = [await cotizar(OCANA), await cotizar(PAMPLONA)];
    check('el mandado usa la tabla de Ocaña allá', mO === 9000 && mandadoAntes !== 9000, { mO, mandadoAntes });
    check('y la de siempre en Pamplona', mP > 0 && mP === mandadoAntes, { mP, mandadoAntes });

    console.log('[3] El aliado de Ocaña');
    const yo = await pedir(tAliado, '/admin/me');
    check('entra como aliado de su ciudad', yo.data.aliado === true && yo.data.city === 'ocana', yo.data);
    const suyos = await pedir(tAliado, `/admin/businesses?q=${m}&ciudad=pamplona`);
    check('ve sus locales aunque pida los de otra', mios(suyos).join() === 'LocalOca', suyos.data);
    const ficha = await pedir(tAliado, '/admin/businesses/listado', { name: `Ficha ${m}`, address: 'Calle 10 # 5-20', category: 'restaurant', city: 'pamplona' });
    const fila = await prisma.business.findUnique({ where: { id: ficha.data?.id ?? '' } });
    check('la ficha que abre nace en Ocaña, diga lo que diga', fila?.citySlug === 'ocana', { ficha, c: fila?.citySlug });
    for (const [ruta, cuerpo] of [
      ['/admin/registrados', undefined], ['/admin/payouts', undefined], ['/admin/servicios-en-curso', undefined],
      ['/admin/municipalities/ocana/commission', { rate: 1 }], [`/admin/businesses/${lOca.id}/deactivate`, {}],
      [`/admin/drivers/${conductor.id}/kyc`, { status: 'VERIFIED' }],
    ] as const) check(`no abre ${ruta.split('/').slice(2, 4).join('/')}`, (await pedir(tAliado, ruta, cuerpo)).status === 403);
    check('el jefe sí', (await pedir(tJefe, '/admin/registrados')).status === 200);

    console.log('[4] El teléfono de quien entró con Google');
    check('la app sabe que falta', (await pedir(tCliente, '/client/profile')).data.needsPhone === true);
    check('un número que no es celular se rechaza', (await pedir(tCliente, '/client/profile', { contactPhone: '123' }, 'PUT')).status === 400);
    const puesto = await pedir(tCliente, '/client/profile', { contactPhone: `304 1${num}`.replace(/(\d{6})$/, '$1') }, 'PUT');
    check('se guarda y deja de pedirse', puesto.data?.contactPhone === `+573041${num}` && !puesto.data?.needsPhone, puesto);
    check('no se vuelve el número de entrada de la cuenta', (await prisma.user.findUnique({ where: { id: cliente.id } }))?.phone === null);

    console.log('[5] Llamar durante el servicio');
    const mandado = await prisma.errand.create({
      data: { requestRef: `NXE-${m}`, userId: cliente.id, category: 'PHARMACY', description: 'Acetaminofén', pickupAddress: 'A', dropoffAddress: 'B', serviceFee: 6000, status: 'SEARCHING' },
    });
    const dConductor = `/driver/servicios/errand/${mandado.id}/contacto`;
    const dCliente = `/client/servicios/errand/${mandado.id}/contacto`;
    check('sin aceptarlo no hay teléfono', (await pedir(tLuis, dConductor)).status === 404);
    await prisma.errand.update({ where: { id: mandado.id }, data: { status: 'SHOPPING', driverId: conductor.id } });
    const c1 = await pedir(tLuis, dConductor);
    check('el repartidor recibe el del cliente', c1.data?.[0]?.telefono === `+573041${num}`, c1);
    const c2 = await pedir(tCliente, dCliente);
    check('el cliente recibe el del repartidor', c2.data?.[0]?.telefono === conductor.phone, c2);
    check('otro repartidor no', (await pedir(tAjeno, dConductor)).status === 404);
    check('otro cliente no', (await pedir(tOtro, dCliente)).status === 404);
    check('sin sesión no', (await pedir('', dCliente)).status === 401);
    await prisma.errand.update({ where: { id: mandado.id }, data: { status: 'DELIVERED' } });
    check('entregado, el teléfono deja de darse', (await pedir(tLuis, dConductor)).status === 409 && (await pedir(tCliente, dCliente)).status === 409);

    const envio = await prisma.trip.create({
      data: {
        requestRef: `NX-${m}`, passengerId: cliente.id, driverId: conductor.id, serviceType: 'ENVIOS', status: 'ACCEPTED',
        originAddress: 'A', destAddress: 'B', originLat: PAMPLONA.lat, originLng: PAMPLONA.lng, destLat: 7.38, destLng: -72.65,
        estimatedFare: 6000, recipientName: 'Pedro', recipientPhone: '3151112233',
      } as never,
    });
    const e1 = await pedir(tLuis, `/driver/servicios/trip/${envio.id}/contacto`);
    check('en un envío, al recoger va primero quien envía', e1.data?.[0]?.rotulo === 'Quien envía' && e1.data?.length === 2, e1);
    await prisma.trip.update({ where: { id: envio.id }, data: { status: 'IN_PROGRESS' } });
    const e2 = await pedir(tLuis, `/driver/servicios/trip/${envio.id}/contacto`);
    check('y al llevarlo, quien recibe', e2.data?.[0]?.telefono === '+573151112233', e2);

    const pedido = await prisma.order.create({
      data: { orderRef: `NXP-${m}`, businessId: lPam.id, userId: cliente.id, driverId: conductor.id, status: 'DRIVER_TO_PICKUP', deliveryAddress: 'B', subtotal: 1, deliveryFee: 1, total: 2 } as never,
    });
    const p1 = await pedir(tLuis, `/driver/servicios/order/${pedido.id}/contacto`);
    check('en un pedido, el cliente y el local', p1.data?.map((x: { rotulo: string }) => x.rotulo).join() === 'Cliente,El local', p1);
    const oferta = JSON.stringify((await pedir(tLuis, '/driver/servicios-abiertos')).data);
    check('el teléfono no viaja en los listados', !oferta.includes(`3041${num}`) && !oferta.includes('3151112233'));
  } finally {
    try { process.kill(-servidor.pid!, 'SIGKILL'); } catch { /* ya murió */ }
    await prisma.municipality.update({ where: { slug: 'ocana' }, data: { openedAt: null, tariffs: {} } });
    await prisma.order.deleteMany({ where: { userId: cliente.id } });
    await prisma.trip.deleteMany({ where: { passengerId: cliente.id } });
    await prisma.errand.deleteMany({ where: { userId: cliente.id } });
    await prisma.business.deleteMany({ where: { OR: [{ id: { in: [lPam.id, lOca.id, lPerdido.id, lSin.id] } }, { name: `Ficha ${m}` }] } });
    await prisma.driver.deleteMany({ where: { id: { in: [conductor.id, ajeno.id] } } });
    await prisma.user.deleteMany({ where: { id: { in: [cliente.id, otro.id] } } });
    await prisma.$disconnect();
  }
  console.log(`\n${ok} bien, ${mal} mal`);
  process.exit(mal ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
