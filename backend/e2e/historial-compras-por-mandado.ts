/**
 * E2E: las compras por mandado salen en «Mis pedidos».
 *
 * La compra a un local sin portal o sin pago se hace como MANDADO, y «Mis
 * pedidos» solo leía la tabla de pedidos: el cliente compraba y no la
 * encontraba en ningún historial. `GET /client/errands` la lista.
 *
 * Se comprueba por HTTP:
 *  1. lista las compras del cliente, de la más nueva a la más vieja;
 *  2. NO lista las de otro cliente;
 *  3. no trae el PIN de entrega (solo lo da el detalle del abierto);
 *  4. sin sesión, 401.
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/historial-compras-por-mandado.ts
 */
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'net';
import { prisma } from '../src/lib/prisma';
import { JWT_SECRET } from '../src/config/constants';
import { exigirBaseLocal } from './_base-de-pruebas';

let fallos = 0;
let ok = 0;
function comprobar(nombre: string, cond: boolean, detalle?: unknown): void {
  if (cond) { ok++; console.log(`  ✓ ${nombre}`); }
  else {
    fallos++;
    console.log(`  ✗ ${nombre}`, detalle !== undefined ? JSON.stringify(detalle) : '');
  }
}

const tel = (p: string): string =>
  `+57${p}${Math.floor(1000000 + Math.random() * 8999999)}`;

async function main(): Promise<void> {
  exigirBaseLocal();
  const clientRoutes = (await import('../src/routes/client.routes')).default;
  const app = express();
  app.use(express.json());
  app.use('/client', clientRoutes);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  console.log('\n═══ Compras por mandado en «Mis pedidos» ═══\n');

  const yo = await prisma.user.create({ data: { phone: tel('30'), name: 'Yo' } });
  const otro = await prisma.user.create({ data: { phone: tel('31'), name: 'Otro' } });
  const mandado = (userId: string, ref: string, desc: string, hace: number) =>
    prisma.errand.create({
      data: {
        requestRef: ref, userId, category: 'FOOD', description: desc,
        pickupAddress: 'Calle 5', dropoffAddress: 'Carrera 7',
        status: 'DELIVERED', deliveryPin: '4321', actualCost: 20000,
        createdAt: new Date(Date.now() - hace * 60_000),
      },
    });
  const s = Date.now() % 1_000_000;
  const vieja = await mandado(yo.id, `E2E-H1-${s}`, 'Compra en BETO:\n• 1 × Arepa', 120);
  const nueva = await mandado(yo.id, `E2E-H2-${s}`, 'Compra en Pieros:\n• 2 × Pizza', 5);
  const ajena = await mandado(otro.id, `E2E-H3-${s}`, 'Compra en BETO:\n• 1 × Jugo', 1);

  try {
    const token = jwt.sign({ clientId: yo.id, role: 'client' }, JWT_SECRET);
    const r = await fetch(`${base}/client/errands`, { headers: { Authorization: `Bearer ${token}` } });
    const j = await r.json() as { success: boolean; data: Array<Record<string, unknown>> };
    comprobar('responde 200', r.status === 200, r.status);
    const ids = (j.data ?? []).map((e) => e['id']);
    comprobar('trae las dos compras del cliente', ids.includes(vieja.id) && ids.includes(nueva.id), ids);
    comprobar('la más nueva primero', ids.indexOf(nueva.id) < ids.indexOf(vieja.id), ids);
    comprobar('NO trae la compra de otro cliente', !ids.includes(ajena.id), ids);
    comprobar('no trae el PIN de entrega', (j.data ?? []).every((e) => e['deliveryPin'] === undefined));
    comprobar('trae lo que se pagó en la caja',
      (j.data ?? []).find((e) => e['id'] === nueva.id)?.['actualPurchaseCost'] === 20000);

    const sin = await fetch(`${base}/client/errands`);
    comprobar('sin sesión, 401', sin.status === 401, sin.status);
  } finally {
    await prisma.errand.deleteMany({ where: { id: { in: [vieja.id, nueva.id, ajena.id] } } });
    await prisma.user.deleteMany({ where: { id: { in: [yo.id, otro.id] } } });
    server.close();
  }
  console.log(`\n${ok} bien, ${fallos} mal\n`);
  await prisma.$disconnect();
  process.exit(fallos ? 1 : 0);
}

void main();
