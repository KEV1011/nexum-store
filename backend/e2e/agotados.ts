/**
 * E2E de «se acabó», contra PostgreSQL real y por HTTP.
 *
 *  1. La cocina marca un plato agotado con SU enlace y el cliente deja de verlo
 *     en la app, en la lista de locales y en el QR; al devolverlo, vuelve.
 *  2. Un producto en CERO en el inventario tampoco se ofrece, y vuelve solo.
 *  3. Una adición agotada sigue en la carta marcada, y la compra la rechaza.
 *  4. Editar el grupo con un formulario viejo NO la repone.
 *  5. El enlace de otro local no toca nada, y la cocina no edita productos.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/agotados.ts
 */
import { spawn, type ChildProcess } from 'child_process';
import { prisma } from '../src/lib/prisma';
import { placeClientOrder } from '../src/services/client.service';
import { comprarEnComercio } from '../src/services/comercio-no-reclamado.service';

const PUERTO = Number(process.env['E2E_PORT'] ?? 3191);
const BASE = `http://localhost:${PUERTO}`;

let fallos = 0;
function check(ok: boolean, nombre: string, detalle: unknown = ''): void {
  console.log(`${ok ? '  ✓' : '  ✗'} ${nombre}${ok ? '' : ` — ${JSON.stringify(detalle)}`}`);
  if (!ok) fallos++;
}

interface Res { status: number; json: { success?: boolean; data?: unknown; error?: string; code?: string } }

async function pedir(metodo: string, path: string, body?: unknown): Promise<Res> {
  const r = await fetch(`${BASE}${path}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json: Res['json'] = {};
  try { json = (await r.json()) as Res['json']; } catch { /* sin JSON */ }
  return { status: r.status, json };
}

const tel = () => `+5730${Math.floor(10000000 + Math.random() * 89999999)}`;

async function arrancarServidor(): Promise<ChildProcess> {
  try {
    const ocupado = await fetch(`${BASE}/health`);
    if (ocupado.ok) throw new Error(`el puerto ${PUERTO} ya está ocupado (fuser -k ${PUERTO}/tcp)`);
  } catch (e) {
    if (e instanceof Error && e.message.includes('ya está ocupado')) throw e;
  }
  const hijo = spawn('npx', ['tsx', 'src/index.ts'], {
    detached: true,
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(PUERTO),
      NODE_ENV: 'development',
      JWT_SECRET: process.env['JWT_SECRET'] ?? 'e2e-secreto-largo-para-firmar-0123456789',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const registros: string[] = [];
  hijo.stdout?.on('data', (b: Buffer) => registros.push(b.toString()));
  hijo.stderr?.on('data', (b: Buffer) => registros.push(b.toString()));
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try {
      if ((await fetch(`${BASE}/health`)).ok) return hijo;
    } catch { /* todavía no */ }
  }
  console.error(registros.join(''));
  throw new Error('el servidor no arrancó');
}

function matar(s: ChildProcess): void {
  try {
    if (s.pid) process.kill(-s.pid, 'SIGKILL');
  } catch { s.kill('SIGKILL'); }
}


type Prod = { id: string; name: string; optionGroups?: Array<{ id: string; name: string; options: Array<{ id: string; name: string; isAvailable: boolean }> }> };
type Lista = { productos: Array<{ id: string; disponible: boolean; enCero: boolean }>; grupos: Array<{ id: string; opciones: Array<{ id: string; nombre: string; disponible: boolean }> }> };

async function rechazo(f: () => Promise<unknown>): Promise<string> {
  try { await f(); return ''; } catch (e) { return e instanceof Error ? e.message : String(e); }
}

async function main(): Promise<void> {
  const m = `e2eagot-${Date.now()}`;
  const local = (n: string) => prisma.business.create({
    data: {
      name: `${m} ${n}`, ownerName: 'Dueña', phone: tel(), address: 'Calle 5 # 3-40', category: 'RESTAURANT',
      token: `tok-${n}-${m}`, lat: 7.3754, lng: -72.6486, citySlug: 'pamplona', isOpen: true, acceptingOrders: true,
      claimed: true, menuCode: `MC${n}${Date.now()}`.toUpperCase(),
    } as never,
  });
  const negocio = await local('a');
  const vecino = await local('b');
  const crear = (name: string, extra: object = {}) => prisma.product.create({
    data: { businessId: negocio.id, name, price: 12000, category: 'Platos', isAvailable: true, ...extra },
  });
  const arepa = await crear('Arepa rellena');
  const gaseosa = await crear('Gaseosa', { stock: 0 });
  const jugo = await crear('Jugo');
  const cliente = await prisma.user.create({ data: { name: 'Marta', phone: tel() } });
  const servidor = await arrancarServidor();
  try {
    const url = (t: string) => `/business/${encodeURIComponent(t)}`;
    const persona = async (rol: string) => ((await pedir('POST', `${url(negocio.token)}/equipo`, { nombre: rol, rol })).json.data as { persona: { token: string } }).persona.token;
    const cocina = await persona('COCINA');
    const mesero = await persona('MESERO');
    const marcar = (t: string, tipo: string, id: string, disponible: boolean) => pedir('POST', `${url(t)}/agotados`, { tipo, id, disponible });
    const enLaApp = async (id: string) => {
      const [ficha, lista, qr] = await Promise.all([
        pedir('GET', `/client/businesses/${negocio.id}`), pedir('GET', '/client/businesses'), pedir('GET', `/carta/${negocio.menuCode}`),
      ]);
      const ve = (ps?: Prod[]) => (ps ?? []).some((p) => p.id === id);
      return [
        ve((ficha.json.data as { products: Prod[] }).products),
        ve((lista.json.data as Array<{ id: string; products: Prod[] }>).find((b) => b.id === negocio.id)?.products),
        ve((qr.json.data as { business: { products: Prod[] } }).business.products),
      ].join();
    };
    const pide = (productId: string, optionIds?: string[]) => rechazo(() => placeClientOrder(cliente.id, cliente.phone!, {
      businessId: negocio.id, deliveryAddress: 'Carrera 6 # 4-20', deliveryLat: 7.376, deliveryLng: -72.648,
      items: [{ productId, quantity: 1, ...(optionIds ? { optionIds } : {}) }],
    } as never));

    console.log('\n[1] La cocina marca un plato agotado');
    check(await enLaApp(arepa.id) === 'true,true,true', 'antes sale en la ficha, la lista y el QR');
    const r1 = await marcar(cocina, 'producto', arepa.id, false);
    check(r1.status === 200, 'la cocina puede marcarlo', r1);
    check(await enLaApp(arepa.id) === 'false,false,false', 'desaparece de los tres sitios', await enLaApp(arepa.id));
    check(/no está disponible/.test(await pide(arepa.id)), 'y si estaba en el carrito, la compra lo rechaza');
    await marcar(cocina, 'producto', arepa.id, true);
    check(await enLaApp(arepa.id) === 'true,true,true', '«Ya hay» lo devuelve a la carta');

    console.log('\n[2] En cero en el inventario');
    check(await enLaApp(gaseosa.id) === 'false,false,false', 'no se le ofrece a nadie', await enLaApp(gaseosa.id));
    const l = (await pedir('GET', `${url(cocina)}/agotados`)).json.data as Lista;
    check(l.productos.find((p) => p.id === gaseosa.id)?.enCero === true, 'la cocina lo ve como «en cero»');
    check(l.productos.length === 3 && !JSON.stringify(l).includes('12000'), 've los tres productos, sin precios');
    const portal = (await pedir('GET', `${url(negocio.token)}/products`)).json.data as Prod[];
    check(portal.some((p) => p.id === gaseosa.id), 'el dueño lo sigue viendo en su catálogo');
    await prisma.business.update({ where: { id: negocio.id }, data: { claimed: false } });
    const compra = await rechazo(() => comprarEnComercio(cliente.id, { businessId: negocio.id, items: [{ productId: gaseosa.id, quantity: 1 }], dropoffAddress: 'Carrera 6 # 4-20' }));
    check(/se agotó/.test(compra), 'la compra por mandado también lo rechaza', compra);
    await prisma.business.update({ where: { id: negocio.id }, data: { claimed: true } });
    await prisma.product.update({ where: { id: gaseosa.id }, data: { stock: 10 } });
    check(await enLaApp(gaseosa.id) === 'true,true,true', 'al reponer vuelve solo');

    console.log('\n[3] Una adición agotada');
    const grupos = (await pedir('POST', `${url(negocio.token)}/option-groups`, {
      name: 'Adicionales', required: false, minSelect: 0, maxSelect: 2,
      options: [{ name: 'Aguacate', priceDelta: 4000 }, { name: 'Queso', priceDelta: 3000 }],
    })).json.data as Array<{ id: string; options: Array<{ id: string; name: string; isAvailable: boolean }> }>;
    const g = grupos[0]!;
    await pedir('POST', `${url(negocio.token)}/option-groups/${g.id}/aplicar`, { categoria: 'Platos' });
    const viejo = JSON.parse(JSON.stringify(g)) as typeof g; // el editor abierto desde antes
    const aguacate = g.options.find((o) => o.name === 'Aguacate')!;
    const queso = g.options.find((o) => o.name === 'Queso')!;
    check((await marcar(cocina, 'opcion', aguacate.id, false)).status === 200, 'la cocina marca solo el aguacate');
    const opciones = async (p: string) => (((await pedir('GET', `/client/businesses/${negocio.id}`)).json.data as { products: Prod[] })
      .products.find((x) => x.id === p)?.optionGroups?.[0]?.options ?? []).map((o) => `${o.name}:${o.isAvailable}`).join();
    check(await opciones(arepa.id) === 'Aguacate:false,Queso:true' && await opciones(jugo.id) === 'Aguacate:false,Queso:true', 'sale agotado en todos los platos que lo usan, y el queso no', await opciones(arepa.id));
    check(/Se acabó Aguacate/.test(await pide(arepa.id, [aguacate.id])), 'pedirlo se rechaza diciendo cuál');
    check(await pide(arepa.id, [queso.id]) === '', 'y el plato con queso SÍ se puede pedir', await pide(arepa.id, [queso.id]));

    console.log('\n[4] Editar el grupo con el formulario de antes');
    await pedir('POST', `${url(negocio.token)}/option-groups/${g.id}`, { ...viejo, options: viejo.options.map((o) => ({ ...o, priceDelta: 5000 })) });
    check(await opciones(arepa.id) === 'Aguacate:false,Queso:true', 'desde la biblioteca no lo repone', await opciones(arepa.id));
    await pedir('PUT', `${url(negocio.token)}/products/${arepa.id}/options`, { groups: [viejo] });
    check(await opciones(arepa.id) === 'Aguacate:false,Queso:true', 'desde la ficha del plato tampoco', await opciones(arepa.id));
    const r4 = await marcar(cocina, 'opcion', aguacate.id, true);
    check(r4.status === 400 && /Vuelve a abrir/.test(r4.json.error ?? ''), 'con la lista vieja abierta, se dice qué hacer', r4);

    console.log('\n[5] Quién no puede');
    check((await marcar(vecino.token, 'producto', arepa.id, false)).status === 400, 'otro local no toca mi plato');
    const nuevo = (await prisma.productOption.findFirst({ where: { groupId: g.id, name: 'Queso' } }))!;
    check((await marcar(vecino.token, 'opcion', nuevo.id, false)).status === 400, 'ni mi adición');
    check(await enLaApp(arepa.id) === 'true,true,true' && (await opciones(arepa.id)).includes('Queso:true'), 'y nada cambió');
    check((await marcar(mesero, 'producto', arepa.id, false)).status === 403, 'el mesero no');
    check((await pedir('PATCH', `${url(cocina)}/products/${arepa.id}`, { price: 1 })).status === 403, 'la cocina no edita productos');
    check((await marcar(cocina, 'producto', arepa.id, 'no' as never)).status === 400, 'un dato raro se rechaza');
  } finally {
    matar(servidor);
  }
  console.log(fallos ? `\n${fallos} en rojo` : '\nTodo en verde');
  await prisma.$disconnect();
  process.exit(fallos ? 1 : 0);
}

void main().catch((e) => { console.error(e); process.exit(1); });
