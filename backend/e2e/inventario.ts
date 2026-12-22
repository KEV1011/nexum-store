// El inventario del local contra PostgreSQL real, por HTTP.
//   DATABASE_URL=... npx tsx e2e/inventario.ts
import { spawn } from 'child_process';
import { prisma } from '../src/lib/prisma';
import { placeClientOrder, cancelClientOrder } from '../src/services/client.service';
import { getClientOrdersForBusiness } from '../src/services/client.service';
import { getSalesReportForBusiness } from '../src/services/business.service';
import { descontarInventario } from '../src/services/inventario.service';
import { cajaAbierta, abrirCaja } from '../src/services/caja.service';

const PUERTO = 3988;
const B = `http://127.0.0.1:${PUERTO}/business`;
let bien = 0; let mal = 0;
const ok = (n: string, c: boolean, x: unknown = '') => {
  if (c) { bien++; console.log(`  ✓ ${n}`); } else { mal++; console.log(`  ✗ ${n}`, x); }
};
async function pide(m: string, ruta: string, cuerpo?: unknown) {
  const r = await fetch(`${B}${ruta}`, {
    method: m, headers: { 'Content-Type': 'application/json' },
    ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {}),
  });
  const j = await r.json().catch(() => ({})) as { data?: any; error?: string };
  return { st: r.status, d: j.data, e: j.error ?? '' };
}

async function main() {
  if (await fetch(`http://127.0.0.1:${PUERTO}/`).then(() => true).catch(() => false)) throw new Error('Puerto ocupado');
  const srv = spawn('npx', ['tsx', 'src/index.ts'], {
    env: { ...process.env, PORT: String(PUERTO), NODE_ENV: 'development' }, detached: true, stdio: 'ignore',
  });
  const marca = `inv${Date.now()}`;
  const biz = await prisma.business.create({ data: {
    name: marca, ownerName: 'Rosa', phone: '+573001112233', address: 'Calle 5', category: 'LIQUOR',
    token: marca, isOpen: true, lat: 7.3754, lng: -72.6486, citySlug: 'pamplona',
  } as never });
  const otro = await prisma.business.create({ data: {
    name: `${marca}b`, ownerName: 'X', phone: '+573001112244', address: 'x', category: 'STORE', token: `${marca}b`,
  } as never });
  const user = await prisma.user.create({ data: { phone: `+5731${String(Date.now()).slice(-8)}`, name: 'Ana' } });
  try {
    for (let i = 0; i < 60; i++) {
      if (await fetch(`http://127.0.0.1:${PUERTO}/`).then(() => true).catch(() => false)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const T = `/${marca}`;
    const stock = async (id: string) => (await prisma.product.findUniqueOrThrow({ where: { id } })).stock;

    console.log('\n[1] Se crea, llega mercancía y se cuenta');
    const gas = (await pide('POST', `${T}/products`, { name: 'Gaseosa', price: 3000, stock: 10, unit: 'unidad', isAlcohol: false })).d.id as string;
    const lomo = (await pide('POST', `${T}/products`, { name: 'Lomo', price: 20000, unit: 'libra', isAlcohol: false })).d.id as string;
    await pide('PATCH', `${T}/inventario/${gas}`, { costo: 1000, minimo: 12 });
    const ent = await pide('POST', `${T}/inventario/entrada`, { proveedor: 'Postobón', factura: 'F-1', items: [
      { productId: gas, cantidad: 10, costo: 1200 }, { productId: lomo, cantidad: '12,5', costo: 14000 },
    ] });
    ok('la compra entra', ent.st === 201 && ent.d.total === 12000 + 175000, ent);
    const p = await prisma.product.findUniqueOrThrow({ where: { id: gas } });
    ok('suma existencias y promedia el costo', p.stock === 20 && p.costPrice === 1100, p);
    ok('la carne se cuenta con decimales', await stock(lomo) === 12.5);
    const mala = await pide('POST', `${T}/inventario/entrada`, { items: [{ productId: gas, cantidad: 5 }, { productId: gas, cantidad: 0 }] });
    ok('una compra con un renglón malo no entra a medias', mala.st === 400 && await stock(gas) === 20, mala);
    const ajeno = await pide('POST', `/${marca}b/inventario/entrada`, { items: [{ productId: gas, cantidad: 5 }] });
    ok('otro local no puede tocar este inventario', ajeno.st === 400 && await stock(gas) === 20, ajeno);
    await pide('POST', `${T}/inventario/merma`, { productId: gas, cantidad: 2, motivo: 'Se dañó' });
    ok('la merma sale', await stock(gas) === 18);
    ok('no se puede perder más de lo que hay', (await pide('POST', `${T}/inventario/merma`, { productId: gas, cantidad: 99 })).st === 400);
    await pide('POST', `${T}/inventario/conteo`, { items: [{ productId: gas, contado: 15 }] });
    ok('el conteo manda', await stock(gas) === 15);

    console.log('\n[2] Presentaciones: un six pack saca seis');
    await pide('PUT', `${T}/products/${gas}/options`, { groups: [{ name: 'Presentación', required: true, minSelect: 1, maxSelect: 1,
      options: [{ name: 'Unidad', priceDelta: 0 }, { name: 'Six pack', priceDelta: 14000, stockUnits: 6 }] }] });
    const prods = (await pide('GET', `${T}/products`)).d;
    const ops = (prods.products ?? prods).find((x: any) => x.id === gas).optionGroups[0].options;
    const six = ops.find((o: any) => o.name === 'Six pack'); const una = ops.find((o: any) => o.name === 'Unidad');
    ok('el catálogo devuelve cuántas saca (o el editor lo perdería)', six.stockUnits === 6, ops);
    const pedir = (items: any[]) => placeClientOrder(user.id, user.phone ?? '', {
      businessId: biz.id, items, deliveryAddress: 'Calle 6', deliveryLat: 7.376, deliveryLng: -72.648, paymentMethod: 'efectivo',
    } as never);
    const ped = await pedir([{ productId: gas, quantity: 2, optionIds: [six.id] }]) as any;
    ok('dos six pack sacan doce', await stock(gas) === 3, await stock(gas));
    const pocas = await pedir([{ productId: gas, quantity: 1, optionIds: [six.id] }]).catch((e) => e.message);
    ok('no vende un six pack con tres botellas', /Solo quedan 3/.test(String(pocas)), pocas);
    const suma = await pedir([{ productId: gas, quantity: 2, optionIds: [una.id] }, { productId: gas, quantity: 2, optionIds: [una.id] }]).catch((e) => e.message);
    ok('dos líneas del mismo producto salen de la misma estantería', /Solo quedan 3/.test(String(suma)) && await stock(gas) === 3, suma);
    const media = await pedir([{ productId: lomo, quantity: 0.5, optionIds: [] }]).catch((e) => e.message);
    ok('la app no puede pedir media unidad', /número entero/.test(String(media)), media);
    await cancelClientOrder(user.id, ped.id);
    ok('al cancelar vuelven las doce', await stock(gas) === 15, await stock(gas));

    console.log('\n[3] Cuatro clientes por la última caja');
    await pide('POST', `${T}/inventario/conteo`, { items: [{ productId: gas, contado: 6 }] });
    const carrera = await Promise.allSettled([1, 2, 3, 4].map(() => pedir([{ productId: gas, quantity: 1, optionIds: [six.id] }])));
    ok('solo uno se la lleva', carrera.filter((r) => r.status === 'fulfilled').length === 1 && await stock(gas) === 0, carrera.map((r) => r.status));

    // Directo al servicio: por el pedido completo las peticiones llegan
    // separadas y la carrera no se da ni quitando el bloqueo.
    await pide('POST', `${T}/inventario/conteo`, { items: [{ productId: gas, contado: 3 }] });
    const golpe = await Promise.allSettled(Array.from({ length: 10 }, () =>
      descontarInventario([{ productId: gas, cantidad: 1, nombre: 'Gaseosa' }], { kind: 'VENTA_APP' })));
    ok('diez a la vez por tres botellas: salen tres', golpe.filter((r) => r.status === 'fulfilled').length === 3 && await stock(gas) === 0,
      [golpe.filter((r) => r.status === 'fulfilled').length, await stock(gas)]);
    await prisma.stockMovement.updateMany({ where: { productId: gas, kind: 'VENTA_APP', orderId: null }, data: { kind: 'AJUSTE' } });

    console.log('\n[4] Vender en el local');
    await abrirCaja(biz.id, { openingFloat: 50000 });
    const clave = `venta-${marca}-000001`;
    const cuerpo = { clave, metodo: 'efectivo', items: [{ productId: lomo, quantity: 1.5 }, { productId: gas, quantity: 1, optionIds: [una.id] }] };
    const v = await pide('POST', `${T}/mostrador/venta`, cuerpo);
    ok('cobra libra y media', v.st === 201 && v.d.total === 33000, v);
    ok('descuenta con decimales', await stock(lomo) === 11);
    ok('vende lo que el sistema creía agotado, y lo deja en cero', await stock(gas) === 0);
    ok('la diferencia queda anotada como ajuste', await prisma.stockMovement.count({ where: { orderId: v.d.id, kind: 'AJUSTE' } }) === 1);
    await pide('POST', `${T}/mostrador/venta`, cuerpo);
    ok('reintentar no cobra dos veces', await prisma.order.count({ where: { businessId: biz.id, counterSale: true } }) === 1 && await stock(lomo) === 11);
    ok('entra en la caja del turno', (await cajaAbierta(biz.id))?.ventasEfectivo === 33000, await cajaAbierta(biz.id));
    const rep = await getSalesReportForBusiness(biz.id);
    ok('y en el reporte de ventas', rep.enMostrador === 1 && rep.tuyo === 33000, rep);
    ok('no sale en el tablero de pedidos', !(await getClientOrdersForBusiness(biz.id)).some((o) => o.id === v.d.id));
    ok('sin método no cobra', (await pide('POST', `${T}/mostrador/venta`, { items: cuerpo.items })).st === 400);
    const an = await Promise.all([1, 2, 3].map(() => pide('POST', `${T}/mostrador/venta/${v.d.id}/anular`)));
    ok('anular tres veces devuelve una', an.every((x) => x.st === 200) && await stock(lomo) === 12.5, await stock(lomo));
    ok('y sale de la caja', (await cajaAbierta(biz.id))?.ventasEfectivo === 0);

    console.log('\n[5] Lo que ve el dueño');
    const inv = (await pide('GET', `${T}/inventario`)).d;
    const fg = inv.productos.find((x: any) => x.id === gas);
    // La venta anulada devolvió una botella: queda una, y el mínimo es 12.
    ok('avisa lo que hay que reponer', fg.estado === 'bajo' && inv.resumen.bajos === 1, fg);
    ok('lo cancelado no cuenta como vendido', fg.vendido30 === 6, fg.vendido30);
    ok('el menú lleva el aviso', (await pide('GET', `${T}/acceso`)).d.porReponer === 1);
    const mov = (await pide('GET', `${T}/inventario/movimientos?producto=${gas}`)).d as any[];
    const suma2 = mov.reduce((s, m) => s + m.cantidad, 0);
    ok('los movimientos suman exactamente lo que hay', Math.abs(suma2 - (await stock(gas))!) < 0.001, suma2);
    ok('cada venta dice de qué pedido salió', mov.filter((m) => m.tipo === 'VENTA_APP').every((m) => m.pedido), mov);
    await pide('PATCH', `${T}/products/${gas}`, { name: 'Gaseosa 1.5' });
    ok('editar el nombre no toca las existencias', await stock(gas) === 1);
    const csv = await fetch(`${B}${T}/inventario.csv`).then((r) => r.text());
    ok('se descarga en Excel', csv.includes('Lomo;') && csv.includes('12,5'), csv);

    console.log('\n[6] El equipo');
    const caja = (await pide('POST', `${T}/equipo`, { nombre: 'Luis', rol: 'CAJA' })).d;
    const tk = caja.token ?? caja.persona?.token ?? (await prisma.businessStaff.findFirstOrThrow({ where: { businessId: biz.id } })).token;
    ok('la caja vende', (await pide('GET', `/${tk}/mostrador`)).st === 200);
    const vc = await pide('POST', `/${tk}/mostrador/venta`, { metodo: 'nequi', items: [{ productId: lomo, quantity: 1 }] });
    ok('y la venta dice quién fue', vc.d?.quien === 'Luis', vc);
    ok('pero no ve el inventario ni los costos', (await pide('GET', `/${tk}/inventario`)).st === 403
      && !JSON.stringify((await pide('GET', `/${tk}/mostrador`)).d).includes('costo'));
    ok('ni anula ventas', (await pide('POST', `/${tk}/mostrador/venta/${vc.d.id}/anular`)).st === 403);
    ok('el cliente nunca ve el costo', !JSON.stringify(await fetch(`http://127.0.0.1:${PUERTO}/client/businesses/${biz.id}`).then((r) => r.json())).includes('costPrice'));
  } finally {
    try { process.kill(-srv.pid!, 'SIGKILL'); } catch { /* ya murió */ }
    const ids = [biz.id, otro.id];
    await prisma.orderEvent.deleteMany({ where: { order: { businessId: { in: ids } } } }).catch(() => undefined);
    await prisma.orderLine.deleteMany({ where: { order: { businessId: { in: ids } } } });
    await prisma.order.deleteMany({ where: { businessId: { in: ids } } });
    await prisma.cashSession.deleteMany({ where: { businessId: { in: ids } } });
    await prisma.product.deleteMany({ where: { businessId: { in: ids } } });
    await prisma.business.deleteMany({ where: { id: { in: ids } } }).catch((e) => console.log('limpieza:', e.message.slice(0, 200)));
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
  }
  console.log(`\nComprobaciones: ${bien} en verde, ${mal} en rojo`);
  process.exit(mal ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
