/**
 * Panel de administración → «Registrados»: todas las cuentas y su ficha, por
 * HTTP contra PostgreSQL real. Y que un plato marcado «se ofrece al pagar» por
 * error no se le ofrezca al cliente, mientras el portal sí ve la marca.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/registrados-admin.ts
 *
 * Con E2E_ESPERAR=1 deja el servidor arriba (para mirar el panel).
 */
import { spawn, type ChildProcess } from 'child_process';
import { prisma } from '../src/lib/prisma';

const PUERTO = Number(process.env['E2E_PORT'] ?? 3141);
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
  const num = String(Date.now()).slice(-6);
  const coords = { originLat: 7.37, originLng: -72.64, destLat: 7.38, destLng: -72.65 };

  const ana = await prisma.user.create({
    data: {
      name: `Ana ${m}`, phone: `+573031${num}`, email: `ana-${m}@prueba.co`, googleSub: `g-secreto-${m}`,
      trustedContactName: 'Mamá', trustedContactPhone: '+573005550000',
      addresses: { create: { alias: 'Casa', fullAddress: 'Calle 5 # 3-40' } },
    },
  });
  const borrada = await prisma.user.create({ data: { name: `Borrada ${m}`, deletedAt: new Date() } });
  // Abierta con Apple: sin nombre ni teléfono. Tiene que salir igual.
  const sinDatos = await prisma.user.create({ data: { appleSub: `a-${m}` } });
  const letras = 'QWERTYUIOPLKJHGFDSAZXCVBNM';
  const placa = `${[0, 1, 2].map((i) => letras[Math.floor(Date.now() / 7 ** i) % 26]).join('')}-${num.slice(-3)}`;
  const steve = await prisma.driver.create({
    data: {
      name: `Steve ${m}`, phone: `+573032${num}`, documentType: 'CC', documentNumber: `99${num}`, isVerified: true,
      loginPinHash: 'hash-secreto', bankName: 'Nequi', bankAccountNumber: '3001234567', citySlug: 'pamplona',
      vehicles: { create: { type: 'MOTO', brand: 'Yamaha', model: 'FZ', year: 2020, color: 'Negro', plate: placa } },
      documents: { create: { type: 'SOAT', fileUrl: 'https://x/soat.png', status: 'APPROVED', expiresAt: '2027-05-01' } },
    },
  });
  const local = await prisma.business.create({
    data: {
      name: `Pizzería ${m}`, ownerName: 'D', category: 'RESTAURANT', address: 'Calle 1', phone: `+573033${num}`,
      token: `tok-reg-${m}`, isOpen: true,
      products: { create: [
        { name: 'Gourmet', category: 'Pizzas especiales', price: 24000, suggestAsAddon: true },
        { name: 'Gaseosa 350 ml', category: 'Bebidas', price: 3500, suggestAsAddon: true },
      ] },
    },
  });
  const pedido = await prisma.order.create({
    data: {
      orderRef: `NX-G${m}`, businessId: local.id, userId: ana.id, driverId: steve.id, deliveryAddress: 'Casa de Ana',
      subtotal: 24000, deliveryFee: 4000, total: 28000, status: 'DELIVERED',
    },
  });
  const viaje = await prisma.trip.create({
    data: {
      requestRef: `NXT-G${m}`, passengerId: ana.id, driverId: steve.id, serviceType: 'TAXI', status: 'COMPLETED',
      originAddress: 'Parque', destAddress: 'Universidad', estimatedFare: 6000, finalFare: 6500, ...coords,
    },
  });
  await prisma.errand.create({
    data: {
      requestRef: `MD-G${m}`, userId: ana.id, category: 'PHARMACY', status: 'CANCELLED', description: 'Acetaminofén',
      pickupAddress: 'Droguería', dropoffAddress: 'Casa de Ana',
    },
  });

  const servidor = await levantar();
  try {
    const json = { 'Content-Type': 'application/json' };
    await fetch(`${BASE}/admin/auth/send-otp`, { method: 'POST', headers: json, body: JSON.stringify({ phone: ADMIN }) });
    const login = await (await fetch(`${BASE}/admin/auth/verify-otp`, {
      method: 'POST', headers: json, body: JSON.stringify({ phone: ADMIN, otp: OTP }),
    })).json() as { data?: { token?: string } };
    const token = login.data?.token ?? '';
    check('el admin entra', !!token);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pedir = async (ruta: string, conToken = true): Promise<{ status: number; data: any; crudo: string }> => {
      const r = await fetch(`${BASE}${ruta}`, { headers: conToken ? { Authorization: `Bearer ${token}` } : {} });
      const crudo = await r.text();
      let data: unknown;
      try { data = (JSON.parse(crudo) as { data?: unknown }).data; } catch { data = undefined; }
      return { status: r.status, data, crudo };
    };
    const ids = (d: { filas: Array<{ id: string }> }) => d.filas.map((f) => f.id);
    const buscar = async (tipo: string, q: string) => (await pedir(`/admin/registrados?tipo=${tipo}&q=${encodeURIComponent(q)}`)).data;

    console.log('\n[1] Son datos personales: sin sesión, nada');
    check('la lista sin token → 401', (await pedir('/admin/registrados', false)).status === 401);
    check('la ficha sin token → 401', (await pedir(`/admin/registrados/cliente/${ana.id}`, false)).status === 401);

    console.log('\n[2] La lista');
    const todos = (await pedir('/admin/registrados')).data;
    check('salen los clientes nuevos, también el que no dio nombre', ids(todos).includes(ana.id) && ids(todos).includes(sinDatos.id));
    check('la cuenta eliminada no', !ids(todos).includes(borrada.id));
    const [clientes, conductores] = [
      await prisma.user.count({ where: { deletedAt: null } }), await prisma.driver.count({ where: { deletedAt: null } }),
    ];
    check('las cifras son las de la base', todos.clientes === clientes && todos.conductores === conductores, [todos.clientes, clientes]);
    const fila = todos.filas.find((f: { id: string }) => f.id === ana.id);
    check('dice con qué entra y cuántos servicios lleva (3)', fila.estado === 'Google y Número' && fila.servicios === 3, fila);

    console.log('\n[3] La búsqueda, como la escribe una persona');
    const local10 = `3031${num}`;
    check('por teléfono con espacios', ids(await buscar('cliente', `${local10.slice(0, 3)} ${local10.slice(3, 6)} ${local10.slice(6)}`)).includes(ana.id));
    check('por correo', ids(await buscar('cliente', `ANA-${m}@prueba`)).includes(ana.id));
    check('conductor por cédula', ids(await buscar('conductor', `99${num}`)).includes(steve.id));
    check('por placa sin el guion', ids(await buscar('conductor', placa.replace('-', '').toLowerCase())).includes(steve.id));
    check('lo que no existe da vacío, no todos', (await buscar('conductor', 'zzzz no existe')).filas.length === 0);

    console.log('\n[4] La ficha del cliente');
    const fc = await pedir(`/admin/registrados/cliente/${ana.id}`);
    const valor = (f: { datos: Array<{ etiqueta: string; valor: string }> }, e: string) => f.datos.find((d) => d.etiqueta === e)?.valor ?? '';
    check('trae correo, contacto y dirección', valor(fc.data, 'Correo').includes(m) && valor(fc.data, 'Contacto de confianza').includes('Mamá') && valor(fc.data, 'Direcciones guardadas').includes('Calle 5'));
    check('sus tres servicios, con ref y estado en palabras', fc.data.servicios.length === 3 && fc.data.servicios.some((s: { ref: string; estado: string }) => s.ref === `MD-G${m}` && s.estado === 'Cancelado'), fc.data.servicios);
    check('el pedido dice quién lo llevó', fc.data.servicios.find((s: { ref: string }) => s.ref === `NX-G${m}`)?.con?.includes(`Steve ${m}`));
    check('el valor del viaje es el COBRADO', fc.data.servicios.find((s: { ref: string }) => s.ref === `NXT-G${m}`)?.valor === 6500);
    check('no filtra el identificador de Google', !fc.crudo.includes('g-secreto'));

    console.log('\n[5] La ficha del conductor');
    const fd = await pedir(`/admin/registrados/conductor/${steve.id}`);
    check('documento, vehículo y SOAT con su vencimiento', valor(fd.data, 'Documento') === `CC 99${num}` && fd.data.vehiculos[0].placa === placa && fd.data.documentos[0].vence === '2027-05-01');
    check('sus servicios dicen con qué cliente', fd.data.servicios.length === 2 && fd.data.servicios.every((s: { con: string }) => s.con.includes(`Ana ${m}`)));
    check('ni la clave ni la cuenta completa', !fd.crudo.includes('hash-secreto') && !fd.crudo.includes('3001234567') && valor(fd.data, 'Banco').endsWith('4567'));
    check('una cuenta eliminada → 404', (await pedir(`/admin/registrados/cliente/${borrada.id}`)).status === 404);

    console.log('\n[6] «Acompaña tu pedido» ya no ofrece pizzas');
    type P = { name: string; suggestAsAddon: boolean; addonIgnorado?: boolean };
    const deLista = (await pedir('/client/businesses', false)).data.find((b: { id: string }) => b.id === local.id)?.products as P[];
    const detalle = (await pedir(`/client/businesses/${local.id}`, false)).data.products as P[];
    for (const [donde, ps] of [['la lista', deLista], ['el detalle', detalle]] as const) {
      const g = ps.find((p) => p.name === 'Gourmet');
      check(`${donde}: la pizza sigue en la carta, sin ofrecerse al pagar`, !!g && !g.suggestAsAddon && !('addonIgnorado' in g), g);
      check(`${donde}: la gaseosa sí se ofrece`, ps.find((p) => /Gaseosa/.test(p.name))?.suggestAsAddon === true);
    }
    const portal = (await pedir(`/business/tok-reg-${m}/products`, false)).data as P[] | { products: P[] };
    const pizza = (Array.isArray(portal) ? portal : portal.products).find((p) => p.name === 'Gourmet');
    check('el portal ve la marca y que se está ignorando', pizza?.suggestAsAddon === true && pizza.addonIgnorado === true, pizza);

    if (process.env['E2E_ESPERAR']) {
      console.log(`LISTO ${token}`);
      await new Promise((r) => setTimeout(r, Number(process.env['E2E_ESPERAR']) * 1000));
    }
  } finally {
    if (servidor.pid) { try { process.kill(-servidor.pid); } catch { /* ya salió */ } }
    await prisma.trip.deleteMany({ where: { id: viaje.id } });
    await prisma.errand.deleteMany({ where: { userId: ana.id } });
    await prisma.order.deleteMany({ where: { id: pedido.id } });
    await prisma.product.deleteMany({ where: { businessId: local.id } });
    await prisma.business.deleteMany({ where: { id: local.id } });
    await prisma.driverDocument.deleteMany({ where: { driverId: steve.id } });
    await prisma.vehicle.deleteMany({ where: { driverId: steve.id } });
    await prisma.driver.deleteMany({ where: { id: steve.id } });
    await prisma.address.deleteMany({ where: { userId: ana.id } });
    await prisma.user.deleteMany({ where: { id: { in: [ana.id, borrada.id, sinDatos.id] } } });
    await prisma.$disconnect();
  }
  console.log(`\n${ok} bien · ${mal} mal`);
  if (mal > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
