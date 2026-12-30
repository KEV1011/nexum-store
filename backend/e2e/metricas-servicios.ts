/**
 * El tablero de métricas cuenta TODO lo que se trabaja en las dos apps, contra
 * PostgreSQL real: siembra un poco de cada servicio y comprueba que cada fila
 * suba exactamente lo sembrado (se compara contra lo que ya había, porque la
 * base de pruebas guarda datos de otras corridas).
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/metricas-servicios.ts
 */
import { prisma } from '../src/lib/prisma';
import { getMetricasServicios } from '../src/services/metricas-servicios.service';
import { registrarOferta } from '../src/services/ofertas.service';
import { marcarDePrueba } from '../src/services/cuentas-prueba.service';
import { getAdminMetrics } from '../src/services/admin.service';
import type { FilaServicio } from '../src/lib/metricas-servicios';

let fallos = 0;
function ok(cond: boolean, msg: string): void {
  console.log(`${cond ? '  ✓' : '  ✗'} ${msg}`);
  if (!cond) fallos++;
}

const fila = (r: Awaited<ReturnType<typeof getMetricasServicios>>, k: string): FilaServicio =>
  r.filas.find((f) => f.clave === k)!;

async function main(): Promise<void> {
  const n = String(Date.now() % 1_000_000).padStart(6, '0');
  const tel = (p: string) => `+573${p}${n}`.slice(0, 13);
  const antes = await getMetricasServicios(1);
  const usuariosAntes = (await getAdminMetrics()).users.total;

  const cliente = await prisma.user.create({ data: { name: 'Cliente métricas', phone: tel('40') } });
  const conductor = await prisma.driver.create({ data: { name: 'Conductor métricas', phone: tel('41') } });
  const negocio = await prisma.business.create({
    data: { name: `Métricas ${n}`, ownerName: 'Dueño', category: 'RESTAURANT', address: 'Calle 1',
      phone: tel('42'), token: `tok-met-${n}`, deliveryFee: 5000, etaMinutes: 20 },
  });
  const ref = (p: string) => `${p}-${n}-${Math.floor(Math.random() * 1e6)}`;
  const viaje = (serviceType: 'TAXI' | 'MOTO', status: 'COMPLETED' | 'CANCELLED' | 'SEARCHING', extra = {}) =>
    prisma.trip.create({
      data: {
        requestRef: ref('NXM'), passengerId: cliente.id, serviceType, status,
        originAddress: 'A', originLat: 7.37, originLng: -72.64, destAddress: 'B', destLat: 7.38, destLng: -72.65,
        estimatedFare: 7500, distanceKm: 2, etaMinutes: 8, ...extra,
      },
    });

  try {
    // Taxi: 2 completados (7.500 y 8.500, comisión 500 c/u), 1 sin conductor, 1 buscando.
    await viaje('TAXI', 'COMPLETED', { finalFare: 7500, commission: 500, driverId: conductor.id, completedAt: new Date() });
    await viaje('TAXI', 'COMPLETED', { finalFare: 8500, commission: 500, driverId: conductor.id, completedAt: new Date() });
    await viaje('TAXI', 'CANCELLED', { cancelReason: 'NO_DRIVERS_AVAILABLE' });
    const buscando = await viaje('TAXI', 'SEARCHING');
    // Moto: 1 cancelada por el pasajero.
    await viaje('MOTO', 'CANCELLED', { cancelReason: 'CLIENT' });

    // Domicilios: 1 entregado (total 35.000, domicilio 5.000), 1 que se quedó sin repartidor.
    const pedido = (status: 'DELIVERED' | 'PREPARING', mode: 'DELIVERY' | 'DINE_IN', extra = {}) =>
      prisma.order.create({
        data: {
          orderRef: ref('NX'), userId: cliente.id, businessId: negocio.id, deliveryAddress: 'Casa', status, mode,
          subtotal: 30_000, deliveryFee: mode === 'DELIVERY' ? 5000 : 0, total: mode === 'DELIVERY' ? 35_000 : 30_000,
          ...extra,
        },
      });
    await pedido('DELIVERED', 'DELIVERY', { driverId: conductor.id, deliveredAt: new Date() });
    await pedido('PREPARING', 'DELIVERY', { noDriverNotifiedAt: new Date() });
    // Mesa: 1 servido (30.000), sin comisión.
    await pedido('DELIVERED', 'DINE_IN', { deliveredAt: new Date() });

    // Mandado: 1 entregado (servicio 6.000 + compra 20.000).
    await prisma.errand.create({
      data: {
        requestRef: ref('NXE'), userId: cliente.id, category: 'FOOD', description: 'Compra', pickupAddress: 'Local',
        dropoffAddress: 'Casa', status: 'DELIVERED', serviceFee: 6000, actualCost: 20_000, driverId: conductor.id,
        deliveredAt: new Date(),
      },
    });

    const r = await getMetricasServicios(1);
    const d = (k: string, campo: keyof FilaServicio) => (fila(r, k)[campo] as number) - (fila(antes, k)[campo] as number);

    console.log('\n[1] Viajes');
    ok(d('taxi', 'solicitados') === 4, `taxi: 4 pedidos (${d('taxi', 'solicitados')})`);
    ok(d('taxi', 'completados') === 2, 'taxi: 2 completados');
    ok(d('taxi', 'sinConductor') === 1, 'taxi: 1 sin conductor');
    ok(d('taxi', 'enCurso') === 1, 'taxi: 1 buscando ahora');
    ok(d('taxi', 'valorMovido') === 16_000, `taxi: valor movido 16.000 (${d('taxi', 'valorMovido')})`);
    ok(d('taxi', 'ingresoZipa') === 1000, 'taxi: ingreso ZIPA 1.000');
    ok(d('moto', 'cancelados') === 1 && d('moto', 'sinConductor') === 0, 'moto: cancelada por el pasajero, no «sin conductor»');

    console.log('\n[2] Domicilios y mesa');
    ok(d('domicilios', 'solicitados') === 2 && d('domicilios', 'completados') === 1, 'domicilios: 2 pedidos, 1 entregado');
    ok(d('domicilios', 'sinConductor') === 1, 'domicilios: 1 sin repartidor');
    ok(d('domicilios', 'valorMovido') === 35_000, 'domicilios: valor movido = lo que pagó el cliente');
    ok(d('domicilios', 'ingresoZipa') > 0 && d('domicilios', 'ingresoZipa') < 5000, `domicilios: comisión sobre el domicilio (${d('domicilios', 'ingresoZipa')})`);
    ok(d('mesa', 'completados') === 1 && d('mesa', 'ingresoZipa') === 0, 'mesa: servido, sin comisión de ZIPA');

    console.log('\n[3] Mandados');
    ok(d('mandados', 'completados') === 1 && d('mandados', 'valorMovido') === 26_000, 'mandado: servicio + compra = 26.000');
    ok(d('mandados', 'ingresoZipa') > 0, 'mandado: comisión sobre el servicio');

    console.log('\n[3b] Personas, a quién le salió y quién aceptó');
    ok(r.total.personas - antes.total.personas === 1, `9 pedidos de una sola persona (${r.total.personas - antes.total.personas})`);
    ok(d('taxi', 'aceptados') === 2, `taxi: 2 aceptados (${d('taxi', 'aceptados')})`);
    ok(r.ofertasDesde !== null && d('taxi', 'medibles') === 4 && d('taxi', 'ofrecidos') === 2,
      `taxi: le salió a un conductor en 2 de 4 (${d('taxi', 'ofrecidos')} de ${d('taxi', 'medibles')})`);
    registrarOferta('trip', buscando.id, conductor.id);
    registrarOferta('trip', buscando.id, conductor.id);
    await new Promise((x) => setTimeout(x, 500));
    const conOferta = await getMetricasServicios(1);
    ok((fila(conOferta, 'taxi').ofrecidos) - fila(r, 'taxi').ofrecidos === 1, 'la que se le envió a un conductor pasa a contarse');

    console.log('\n[3c] «Sin conductor» no cuenta lo que al final se entregó');
    const tarde = await pedido('DELIVERED', 'DELIVERY', { driverId: conductor.id, noDriverNotifiedAt: new Date(), couponDiscount: 1000, deliveredAt: new Date() });
    const conTarde = await getMetricasServicios(1);
    ok(fila(conTarde, 'domicilios').sinConductor === fila(r, 'domicilios').sinConductor, 'se avisó «sin repartidor», apareció uno y se entregó: no faltó');
    ok(fila(conTarde, 'domicilios').ingresoZipa < fila(r, 'domicilios').ingresoZipa + 5000 * 0.4 - 999, 'el cupón que pone ZIPA se resta de su ingreso');
    await prisma.order.delete({ where: { id: tarde.id } });

    console.log('\n[3d] La cuenta de prueba deja de contar');
    await marcarDePrueba(cliente.id, true);
    const sinEl = await getMetricasServicios(1);
    ok(sinEl.total.solicitados === antes.total.solicitados && sinEl.total.valorMovido === antes.total.valorMovido
      && sinEl.total.enCurso === antes.total.enCurso, `queda como antes de pedir (${sinEl.total.solicitados} = ${antes.total.solicitados})`);
    ok(sinEl.cuentasDePrueba === antes.cuentasDePrueba + 1, 'y dice cuántas cuentas no contó');
    const panel = await getAdminMetrics();
    ok(panel.users.total === usuariosAntes, 'ni como usuario en la cabecera');
    await marcarDePrueba(cliente.id, false);

    console.log('\n[4] Totales');
    ok(r.total.solicitados - antes.total.solicitados === 9, `total: 9 pedidos de todos los servicios (${r.total.solicitados - antes.total.solicitados})`);
    ok(r.total.valorMovido - antes.total.valorMovido === 16_000 + 35_000 + 30_000 + 26_000, 'total: valor movido de todo');
    ok(r.serie.length === 1 && r.serie[0]!.solicitados >= 9, 'la serie de hoy cuenta todo');

    console.log('\n[5] Con ciudad elegida, lo que no tiene plaza lo dice');
    const conPlaza = await getMetricasServicios(1, 'pamplona');
    ok(fila(conPlaza, 'mandados').sinPlaza === true && fila(conPlaza, 'fletes').sinPlaza === true,
      'mandados y fletes marcados «sin ciudad», no en cero');
  } finally {
    await prisma.trip.deleteMany({ where: { passengerId: cliente.id } });
    await prisma.order.deleteMany({ where: { businessId: negocio.id } });
    await prisma.errand.deleteMany({ where: { userId: cliente.id } });
    await prisma.business.delete({ where: { id: negocio.id } });
    await prisma.driver.delete({ where: { id: conductor.id } });
    await prisma.user.delete({ where: { id: cliente.id } });
    await prisma.$disconnect();
  }
  console.log(fallos === 0 ? '\nTodo en verde.' : `\n${fallos} comprobación(es) en rojo.`);
  process.exit(fallos === 0 ? 0 : 1);
}
void main();
