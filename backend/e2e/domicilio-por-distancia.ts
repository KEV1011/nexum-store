/**
 * Domicilio por distancia (opción C, dic 2026) contra PostgreSQL real.
 *
 *  1. Cerca del local cuesta el primer tramo; lejos, más. La pantalla
 *     (cotización) y la caja (pedido) dicen lo mismo.
 *  2. Sin punto de entrega se pide marcarlo, en la pantalla y en la caja.
 *  3. El modo lluvia suma su recargo y se apaga.
 *  4. Un mandado con sus dos puntos cobra por distancia, con piso de $6.000.
 *
 * Los recargos de noche y domingo dependen de la hora a la que se corra: el
 * esperado se calcula con la misma función, así la prueba vale a cualquier hora.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/domicilio-por-distancia.ts
 */
import { prisma } from '../src/lib/prisma';
import { recargosDe, precioDelTramo, TRAMOS_POR_DEFECTO, MOTIVO_MARCAR_UBICACION, domicilioMaximo } from '../src/lib/tarifa-domicilio-distancia';

delete process.env['DOMICILIO_TARIFA'];
delete process.env['DOMICILIO_TRAMOS'];
delete process.env['DOMICILIO_SECTORES'];

let fallos = 0;
function ok(cond: boolean, msg: string): void {
  console.log(`${cond ? '  ✓' : '  ✗'} ${msg}`);
  if (!cond) fallos++;
}
const tel = (p: string) => `+573${p}${String(Date.now()).slice(-7)}`;
const P = { lat: 7.3754, lng: -72.6486 };
const recargo = (lluvia = false) => recargosDe(new Date(), lluvia).reduce((s, r) => s + r.valor, 0);

async function main(): Promise<void> {
  const { cotizarEnvio, placeClientOrder } = await import('../src/services/client.service');
  const { getBusinessPublicById, createBusinessProduct, updateBusinessLocation } = await import('../src/services/business.service');
  const { requestClientErrand } = await import('../src/services/errand.service');
  const { fijarLluvia, medirKm } = await import('../src/services/domicilio-distancia.service');

  await prisma.municipality.upsert({
    where: { slug: 'pamplona' }, update: { lat: P.lat, lng: P.lng, isActive: true },
    create: { slug: 'pamplona', name: 'Pamplona', department: 'Norte de Santander', lat: P.lat, lng: P.lng, isActive: true },
  });
  const m = `e2edist-${Date.now()}`;
  const negocio = await prisma.business.create({
    data: { name: `${m} Pizzería`, ownerName: 'Dueño', category: 'RESTAURANT', address: 'Calle 5 #4-20',
      phone: tel('21'), token: `tok-${m}`, acceptingOrders: true, deliveryFee: 2500, etaMinutes: 20 },
  });
  await updateBusinessLocation(negocio.id, P.lat, P.lng);
  const prod = await createBusinessProduct(negocio.id, { name: 'Pizza', price: 30000, category: 'Pizzas' } as never) as { id: string };
  const cliente = await prisma.user.create({ data: { name: 'Cliente', phone: tel('22') } });
  const biz = await getBusinessPublicById(negocio.id);
  const cerca = { lat: P.lat + 0.005, lng: P.lng };   // ~0,55 km en recta
  const lejos = { lat: P.lat - 0.04, lng: P.lng };    // ~4,4 km en recta, aún en Pamplona

  try {
    console.log('\n[0] La lista anuncia «desde», no un fijo que luego cambie');
    ok(biz.domicilioDesde === true && biz.deliveryFee === precioDelTramo(0, TRAMOS_POR_DEFECTO),
      `la ficha pública dice «desde ${biz.deliveryFee}»`);

    console.log('\n[1] Cerca y lejos; pantalla = caja');
    const kmCerca = await medirKm(P, cerca);
    const kmLejos = await medirKm(P, lejos);
    const qCerca = await cotizarEnvio(biz, { lat: cerca.lat, lng: cerca.lng });
    const qLejos = await cotizarEnvio(biz, { lat: lejos.lat, lng: lejos.lng });
    ok(qCerca.deliveryFee === precioDelTramo(kmCerca, TRAMOS_POR_DEFECTO) + recargo(),
      `cerca (${kmCerca} km) cuesta el tramo + recargos: ${qCerca.deliveryFee}`);
    ok(qLejos.deliveryFee === Math.min(precioDelTramo(kmLejos, TRAMOS_POR_DEFECTO), domicilioMaximo() ?? Infinity) + recargo(),
      `lejos (${kmLejos} km) cuesta su tramo, con el tope de $8.000: ${qLejos.deliveryFee}`);
    ok(qLejos.deliveryFee > qCerca.deliveryFee, 'lejos cuesta más que cerca');
    ok(/^Domicilio \d+,\d km/.test(qLejos.domicilioDetalle ?? ''), `con su detalle: «${qLejos.domicilioDetalle}»`);
    const pedido = await placeClientOrder(cliente.id, cliente.phone, {
      businessId: negocio.id, deliveryAddress: 'Cra. 6 #8-12', deliveryLat: lejos.lat, deliveryLng: lejos.lng,
      paymentMethod: 'efectivo', items: [{ productId: prod.id, quantity: 1 }],
    } as never);
    const fila = await prisma.order.findUniqueOrThrow({ where: { id: pedido.id } });
    ok(fila.deliveryFee === qLejos.deliveryFee, `la caja cobra lo que dijo la pantalla (${fila.deliveryFee})`);
    ok(fila.total === fila.subtotal - (fila.promoDiscount ?? 0) + fila.deliveryFee + (fila.intercityFee ?? 0),
      'el recibo cuadra consigo mismo');

    console.log('\n[2] Sin punto de entrega');
    const sinPunto = await cotizarEnvio(biz, {});
    ok(sinPunto.rechazo === MOTIVO_MARCAR_UBICACION, 'la pantalla pide marcar la dirección');
    let error = '';
    try {
      await placeClientOrder(cliente.id, cliente.phone, {
        businessId: negocio.id, deliveryAddress: 'Una dirección que no existe 999', paymentMethod: 'efectivo',
        items: [{ productId: prod.id, quantity: 1 }],
      } as never);
    } catch (e) { error = (e as Error).message; }
    ok(error === MOTIVO_MARCAR_UBICACION, 'la caja tampoco lo deja pasar sin punto');

    console.log('\n[3] Lluvia');
    fijarLluvia(true, 2);
    const conLluvia = await cotizarEnvio(biz, { lat: cerca.lat, lng: cerca.lng });
    ok(conLluvia.deliveryFee === qCerca.deliveryFee + (recargo(true) - recargo()), `suma el recargo (${conLluvia.deliveryFee})`);
    ok(/lluvia/.test(conLluvia.domicilioDetalle ?? ''), 'y lo dice');
    fijarLluvia(false);
    ok((await cotizarEnvio(biz, { lat: cerca.lat, lng: cerca.lng })).deliveryFee === qCerca.deliveryFee, 'apagado, vuelve al precio normal');

    console.log('\n[3b] Estudiante UP: $4.000 en el centro, con carnet');
    ok(qCerca.deliveryFeeEstudiante === 4000 + recargo(), `cerca se ofrece la tarifa de estudiante (${qCerca.deliveryFeeEstudiante})`);
    ok(qLejos.deliveryFeeEstudiante === null, 'lejos no se ofrece (no aparece la casilla)');
    const qEst = await cotizarEnvio(biz, { lat: cerca.lat, lng: cerca.lng, estudiante: true });
    ok(qEst.deliveryFee === 4000 + recargo() && qEst.tarifaEstudiante === true, `marcada, la pantalla cobra ${qEst.deliveryFee}`);
    ok(/estudiante UP/.test(qEst.domicilioDetalle ?? ''), 'y lo dice en el detalle');
    const pEst = await placeClientOrder(cliente.id, cliente.phone, {
      businessId: negocio.id, deliveryAddress: 'Residencia UP', deliveryLat: cerca.lat, deliveryLng: cerca.lng,
      paymentMethod: 'efectivo', estudianteUP: true, items: [{ productId: prod.id, quantity: 1 }],
    } as never);
    const fEst = await prisma.order.findUniqueOrThrow({ where: { id: pEst.id } });
    ok(fEst.deliveryFee === qEst.deliveryFee && fEst.studentRate, `la caja cobra la de estudiante y la sella (${fEst.deliveryFee})`);
    const { getOrderOfferInfo } = await import('../src/services/order-offer.service');
    const oferta = await getOrderOfferInfo(pEst.id);
    ok(/carnet/.test(oferta?.dto.paymentNote ?? ''), `el repartidor lee que pida el carnet («${oferta?.dto.paymentNote}»)`);
    const pLejosEst = await placeClientOrder(cliente.id, cliente.phone, {
      businessId: negocio.id, deliveryAddress: 'Lejos', deliveryLat: lejos.lat, deliveryLng: lejos.lng,
      paymentMethod: 'efectivo', estudianteUP: true, items: [{ productId: prod.id, quantity: 1 }],
    } as never);
    const fLejosEst = await prisma.order.findUniqueOrThrow({ where: { id: pLejosEst.id } });
    ok(fLejosEst.deliveryFee === qLejos.deliveryFee && !fLejosEst.studentRate, 'lejos, marcarla no cambia nada');

    console.log('\n[4] Mandado');
    const corto = await requestClientErrand(cliente.id, {
      category: 'pharmacy', description: 'Acetaminofén', pickupAddress: 'Droguería', dropoffAddress: 'Casa',
      pickupLat: P.lat, pickupLng: P.lng, dropoffLat: cerca.lat, dropoffLng: cerca.lng,
    } as never);
    ok(corto.serviceFee === 6000 + recargo(), `corto: piso de $6.000 (${corto.serviceFee})`);
    const largo = await requestClientErrand(cliente.id, {
      category: 'pharmacy', description: 'Pañales', pickupAddress: 'Droguería', dropoffAddress: 'Finca',
      pickupLat: P.lat, pickupLng: P.lng, dropoffLat: lejos.lat, dropoffLng: lejos.lng,
    } as never);
    ok(largo.serviceFee === Math.max(6000, Math.min(precioDelTramo(kmLejos, TRAMOS_POR_DEFECTO), domicilioMaximo() ?? Infinity)) + recargo(),
      `largo: por distancia (${largo.serviceFee})`);

    console.log('\n[5] Compra en un local sin portal, como estudiante');
    await prisma.business.update({ where: { id: negocio.id }, data: { claimed: false } });
    const { comprarEnComercio } = await import('../src/services/comercio-no-reclamado.service');
    const compra = await comprarEnComercio(cliente.id, {
      businessId: negocio.id, items: [{ productId: prod.id, quantity: 1 }],
      dropoffAddress: 'Residencia UP', dropoffLat: cerca.lat, dropoffLng: cerca.lng,
      paymentMethod: 'efectivo', estudianteUP: true,
    } as never);
    const m = await prisma.errand.findUniqueOrThrow({ where: { id: compra.errand.id } });
    ok(m.serviceFee === qEst.deliveryFee && m.studentRate, `cobra la de estudiante (${m.serviceFee})`);
    ok(/carnet/.test(m.notes ?? ''), 'la nota le dice al repartidor que pida el carnet');
  } finally {
    const ids = (await prisma.order.findMany({ where: { businessId: negocio.id }, select: { id: true } })).map((o) => o.id);
    await prisma.orderLine.deleteMany({ where: { orderId: { in: ids } } });
    await prisma.orderEvent.deleteMany({ where: { orderId: { in: ids } } });
    await prisma.order.deleteMany({ where: { businessId: negocio.id } });
    await prisma.errand.deleteMany({ where: { userId: cliente.id } });
    await prisma.product.deleteMany({ where: { businessId: negocio.id } });
    await prisma.business.deleteMany({ where: { id: negocio.id } });
    await prisma.user.deleteMany({ where: { id: cliente.id } }).catch(() => undefined);
  }
  console.log(fallos === 0 ? '\nTodo en verde.' : `\n${fallos} comprobación(es) en rojo.`);
  await prisma.$disconnect();
  process.exit(fallos === 0 ? 0 : 1);
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
