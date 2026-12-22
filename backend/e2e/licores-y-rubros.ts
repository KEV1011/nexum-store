/**
 * E2E: los rubros nuevos y la venta de licor, por HTTP contra PostgreSQL real.
 *
 *  1. Un local se registra como licorera y sale con su rubro.
 *  2. Lo que es licor va marcado en la carta; el hielo no.
 *  3. El pedido con licor queda SELLADO: con la declaración si se mandó, y la
 *     oferta del repartidor dice que pida la cédula. Uno sin licor, no.
 *  4. Con la exigencia encendida, sin casilla se rechaza con código.
 *  5. Ley seca: desaparece de la vitrina Y la caja lo rechaza — en los tres
 *     caminos (pedido, compra por mandado y mandado escrito). Se levanta sola.
 *  6. El repartidor deja constancia de que miró la cédula.
 *  7. El portal: el PIN de un pedido cancelado no viaja; el rubro se corrige.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/licores-y-rubros.ts
 */
process.env['DOMICILIO_TARIFA'] = 'fijo';
process.env['PORT'] = '3457';
process.env['ADMIN_PHONES'] = '+573005550001';
process.env['JWT_SECRET'] ??= 'secreto-de-prueba-para-el-e2e-local';

import jwt from 'jsonwebtoken';
import { prisma } from '../src/lib/prisma';

const BASE = 'http://localhost:3457';
let fallos = 0;
let ok = 0;
function comprobar(nombre: string, cond: boolean, detalle?: unknown): void {
  if (cond) { ok++; console.log(`  ✓ ${nombre}`); } else {
    fallos++;
    console.log(`  ✗ ${nombre}`, detalle !== undefined ? JSON.stringify(detalle).slice(0, 400) : '');
  }
}
async function http(metodo: string, ruta: string, token?: string, cuerpo?: unknown): Promise<{ s: number; j: any }> {
  const r = await fetch(BASE + ruta, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(cuerpo !== undefined ? { body: JSON.stringify(cuerpo) } : {}),
  });
  return { s: r.status, j: await r.json() };
}

async function main(): Promise<void> {
  await import('../src/index');
  await new Promise((r) => setTimeout(r, 1500));
  const { fijarReglaAlcohol } = await import('../src/services/alcohol.service');
  const { getOrderOfferInfo } = await import('../src/services/order-offer.service');
  const { getErrandOfferInfo } = await import('../src/services/errand.service');
  const { driverUpdateOrderStatus } = await import('../src/services/estado-por-conductor.service');
  const { JWT_SECRET } = await import('../src/config/constants');
  const firmar = (p: object) => jwt.sign(p, JWT_SECRET, { expiresIn: '1h' });
  const m = Date.now() % 1_000_000;
  const tel = `+57320${String(m).padStart(7, '0')}`;
  // Un cliente por petición: el tope antifraude corta al quinto pedido seguido.
  let n = 0;
  const token = async (): Promise<string> => {
    const phone = `${tel.slice(0, -2)}${String(10 + n++)}`;
    const u = await prisma.user.create({ data: { phone, name: 'Marta Ruiz' } });
    return firmar({ clientId: u.id, phone, role: 'client' });
  };

  console.log('\n═══ Licores y rubros ═══\n');
  await fijarReglaAlcohol('pamplona', {});

  console.log('1. El registro');
  const reg = await http('POST', '/business/register', undefined, {
    name: `Licorera E2E ${m}`, ownerName: 'Rosa', phone: `+57321${String(m).padStart(7, '0')}`,
    address: 'Calle 6 # 5-20', category: 'liquor', city: 'pamplona',
  });
  comprobar('se registra como licorera', reg.s === 201 || reg.s === 200, reg.j);
  const b = await prisma.business.update({
    where: { id: (await prisma.business.findFirstOrThrow({ where: { name: `Licorera E2E ${m}` } })).id },
    data: { lat: 7.3754, lng: -72.6486, citySlug: 'pamplona' },
  });
  comprobar('queda en su rubro', b.category === 'LIQUOR', b.category);
  const acceso = await http('GET', `/business/${b.token}/acceso`);
  comprobar('su portal sabe el rubro y que no tiene mesas', acceso.j.data?.categoria === 'liquor' && acceso.j.data?.tieneMesas === false, acceso.j);
  const alta = async (name: string, price: number, extra = {}) =>
    (await http('POST', `/business/${b.token}/products`, undefined, { name, price, category: 'General', ...extra })).j.data;
  const ron = await alta('Ron Viejo de Caldas 750 ml', 58000);
  const hielo = await alta('Hielo 2 kg', 6000);
  const raro = await alta('Néctar azul media', 20000, { isAlcohol: true });

  console.log('\n2. La carta');
  const carta = async () => (await http('GET', `/client/businesses/${b.id}`)).j.data;
  const c1 = await carta();
  const de = (c: any, id: string) => c.products.find((p: any) => p.id === id);
  comprobar('el ron va marcado +18', de(c1, ron.id)?.alcohol === true, de(c1, ron.id));
  comprobar('lo que marcó la dueña también', de(c1, raro.id)?.alcohol === true && raro.isAlcohol === true);
  comprobar('el hielo no', !de(c1, hielo.id)?.alcohol);

  console.log('\n3. El pedido');
  const pedir = async (items: string[], extra = {}) => http('POST', '/client/orders', await token(), {
    businessId: b.id, deliveryAddress: 'Carrera 6 # 4-20', deliveryLat: 7.376, deliveryLng: -72.648,
    items: items.map((productId) => ({ productId, quantity: 1, unitPrice: 0, optionIds: [] })), ...extra,
  });
  const p1 = await pedir([ron.id, hielo.id], { mayorDeEdad: true });
  const f1 = await prisma.order.findUnique({ where: { id: p1.j.data?.id ?? '' } });
  comprobar('con la casilla: licor sellado y declaración con hora', !!f1?.hasAlcohol && !!f1.ageDeclaredAt, p1.j);
  comprobar('la oferta pide la cédula', (await getOrderOfferInfo(f1!.id))?.dto.pideCedula === true);
  const p2 = await pedir([hielo.id]);
  const f2 = await prisma.order.findUnique({ where: { id: p2.j.data?.id ?? '' } });
  comprobar('solo hielo: ni sello ni cédula', f2?.hasAlcohol === false
    && (await getOrderOfferInfo(f2.id))?.dto.pideCedula === undefined, p2.j);
  const p3 = await pedir([ron.id]);
  const f3 = await prisma.order.findUnique({ where: { id: p3.j.data?.id ?? '' } });
  comprobar('una app vieja (sin casilla) pide igual, y la cédula se pide', !!f3?.hasAlcohol && f3.ageDeclaredAt === null, p3.j);

  console.log('\n4. Con la exigencia encendida');
  process.env['ALCOHOL_EXIGIR_MAYORIA'] = 'true';
  const p4 = await pedir([ron.id]);
  comprobar('sin casilla se rechaza con código', p4.s === 400 && p4.j.code === 'confirmar_mayoria_edad', p4.j);
  comprobar('el hielo no la necesita', (await pedir([hielo.id])).s === 201);
  comprobar('con casilla entra', (await pedir([ron.id], { mayorDeEdad: true })).s === 201);
  delete process.env['ALCOHOL_EXIGIR_MAYORIA'];

  console.log('\n5. Ley seca');
  const en2h = new Date(Date.now() - 5 * 3600_000 + 2 * 3600_000).toISOString().slice(0, 16);
  const sinSesion = await http('POST', '/admin/municipalities/pamplona/alcohol', undefined, { pausadoHasta: en2h });
  comprobar('sin sesión de admin no se puede fijar', sinSesion.s === 401 || sinSesion.s === 403, sinSesion.s);
  await fijarReglaAlcohol('pamplona', { pausadoHasta: en2h, motivo: 'elecciones' });
  const c2 = await carta();
  comprobar('el licor desaparece de la carta y el hielo queda', !de(c2, ron.id) && !!de(c2, hielo.id), c2.products?.length);
  comprobar('la licorera sale cerrada con el motivo', c2.isOpen === false && /elecciones/.test(c2.cerradoMotivo ?? ''), c2.cerradoMotivo);
  const lista = (await http('GET', '/client/businesses')).j.data.find((x: any) => x.id === b.id);
  comprobar('en la lista general también', lista?.isOpen === false && !lista.products.some((p: any) => p.alcohol), lista?.isOpen);
  comprobar('la caja lo rechaza', (await pedir([ron.id], { mayorDeEdad: true })).s === 400);
  // Un restaurante sigue abierto: solo pierde la cerveza.
  const rest = await prisma.business.create({
    data: { name: `Bar E2E ${m}`, address: 'Calle 7', category: 'RESTAURANT', token: `tok-bar-${m}`, lat: 7.3754, lng: -72.6486, citySlug: 'pamplona', claimed: true },
  });
  const cerveza = await prisma.product.create({ data: { businessId: rest.id, name: 'Cerveza Poker', price: 5000, category: 'Bebidas' } });
  const alitas = await prisma.product.create({ data: { businessId: rest.id, name: 'Alitas BBQ', price: 18000, category: 'Entradas' } });
  const cr = (await http('GET', `/client/businesses/${rest.id}`)).j.data;
  comprobar('el restaurante sigue abierto, sin cerveza', cr.isOpen === true && !de(cr, cerveza.id) && !!de(cr, alitas.id));
  // Con el local ABIERTO, lo único que puede frenar la cerveza es la regla de
  // la caja: en la licorera cerrada, el rechazo podría venir del cierre.
  const directo = await http('POST', '/client/orders', await token(), {
    businessId: rest.id, deliveryAddress: 'Carrera 6 # 4-20', deliveryLat: 7.376, deliveryLng: -72.648,
    items: [{ productId: cerveza.id, quantity: 1, unitPrice: 0, optionIds: [] }],
  });
  comprobar('en un local abierto, la caja frena solo la cerveza', directo.s === 400 && /elecciones/.test(directo.j.error), directo.j);
  await prisma.business.update({ where: { id: rest.id }, data: { claimed: false } });
  const comprar = async (id: string) => http('POST', `/client/comercios/${rest.id}/comprar`, await token(), {
    items: [{ productId: id, quantity: 1 }], dropoffAddress: 'Carrera 6 # 4-20', dropoffLat: 7.376, dropoffLng: -72.648, mayorDeEdad: true,
  });
  const co = await comprar(cerveza.id);
  comprobar('la compra por mandado tampoco lo deja', co.s === 400 && /elecciones/.test(co.j.error), co.j);
  comprobar('las alitas sí se compran', (await comprar(alitas.id)).s === 201);
  const mandado = async (description: string) => http('POST', '/client/errands/request', await token(), {
    category: 'shopping', description, pickupAddress: 'La tienda', dropoffAddress: 'Carrera 6 # 4-20',
    dropoffLat: 7.376, dropoffLng: -72.648,
  });
  comprobar('ni el mandado escrito a mano', (await mandado('Tráeme dos cervezas')).s === 400);
  comprobar('un mandado sin licor sí', (await mandado('Recoger el sobre del señor que vino ayer')).s === 201);
  await prisma.municipality.update({ where: { slug: 'pamplona' }, data: { alcoholPausedUntil: new Date(Date.now() - 1000) } });
  await fijarReglaAlcohol('cucuta', {}).catch(() => undefined); // vacía la memoria
  comprobar('vencida, se levanta sola', !!de(await carta(), ron.id));
  await fijarReglaAlcohol('pamplona', {});

  console.log('\n6. La cédula en la puerta');
  const cc = await comprar(cerveza.id);
  comprobar('la compra con cerveza la pide', (await getErrandOfferInfo(cc.j.data.id))?.dto.pideCedula === true, cc.j);
  const cond = await prisma.driver.create({ data: { name: 'Nelson', phone: `+57322${String(m).padStart(7, '0')}`, documentNumber: `E2E${m}` } as never });
  await prisma.order.update({ where: { id: f1!.id }, data: { driverId: cond.id, status: 'IN_TRANSIT' } });
  await driverUpdateOrderStatus(cond.id, f1!.id, 'delivered', f1!.deliveryPin!, true);
  comprobar('queda constancia de que la revisó', !!(await prisma.order.findUnique({ where: { id: f1!.id } }))?.ageCheckedAt);

  console.log('\n7. El portal');
  await prisma.order.update({ where: { id: f2!.id }, data: { status: 'CANCELLED' } });
  await prisma.order.update({ where: { id: f3!.id }, data: { createdAt: new Date(Date.now() - 60 * 86_400_000) } });
  const viejo = await prisma.order.update({ where: { id: f1!.id }, data: { createdAt: new Date(Date.now() - 60 * 86_400_000) } });
  const portal = (await http('GET', `/business/${b.token}/client-orders`)).j.data as any[];
  const en = (id: string) => portal.find((o) => o.id === id);
  comprobar('el cancelado llega sin PIN', !!en(f2!.id) && en(f2!.id).pickupPin === undefined, en(f2!.id));
  comprobar('lo abierto llega siempre, con su PIN y el nombre', !!en(f3!.id)?.pickupPin && en(f3!.id)?.cliente === 'Marta', en(f3!.id));
  comprobar('lo cerrado hace dos meses ya no', !en(viejo.id));
  comprobar('el tiquete sabe que lleva licor', en(f3!.id)?.llevaLicor === true);
  const cam = await http('PUT', `/business/${b.token}/settings`, undefined, { category: 'butcher' });
  comprobar('el dueño corrige su rubro', cam.j.data?.category === 'butcher', cam.j);
  comprobar('un rubro inventado se rechaza', (await http('PUT', `/business/${b.token}/settings`, undefined, { category: 'naves' })).s === 400);
  comprobar('en una carnicería el ron sigue siendo licor', de(await carta(), ron.id)?.alcohol === true);

  console.log(`\n${fallos === 0 ? 'Todo en verde' : `${fallos} en rojo`} · ${ok} comprobaciones`);
  await prisma.$disconnect();
  process.exit(fallos === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
