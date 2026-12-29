// El aviso del panel se queda en las dos apps, y se va cuando debe.
import { exigirBaseLocal } from './_base-de-pruebas';
import { prisma } from '../src/lib/prisma';
import { avisosPara, listarAvisosAdmin, publicarAviso, quitarAviso } from '../src/services/avisos-generales.service';
import { getDriverNotifications } from '../src/services/driver-notification.service';

let mal = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) mal++; };
const DIA = 86_400_000;

async function main() {
  exigirBaseLocal('avisos-en-la-app');
  await prisma.avisoGeneral.deleteMany();
  const t = new Date();
  const promo = { publico: 'pasajeros' as const, titulo: 'Domicilio a $5.000', cuerpo: 'En toda Pamplona' };
  const r = await publicarAviso(promo, { dias: 3, notificar: true }, t);
  ok('enviados' in r, 'se envía y se guarda');
  const p = await avisosPara('pasajeros');
  ok(p.length === 1 && p[0]!.titulo === promo.titulo, 'el pasajero lo puede volver a leer');
  ok((await avisosPara('conductores')).length === 0, 'al conductor no le sale el de pasajeros');
  const rep = await publicarAviso(promo, { dias: 3, notificar: true }, new Date(t.getTime() + 60_000));
  ok('esperarMin' in rep && (await avisosPara('pasajeros')).length === 1, 'el envío repetido no deja un duplicado');
  ok((await avisosPara('pasajeros', new Date(t.getTime() + 3 * DIA + 1))).length === 0, 'vencida la promoción, desaparece');

  const solo = await publicarAviso(
    { publico: 'todos', titulo: 'Solo en la app', cuerpo: 'x' }, { dias: 1, notificar: false });
  ok('intentados' in solo && solo.intentados === 0, 'se puede dejar en la app sin notificar');
  ok((await avisosPara('pasajeros')).length === 2 && (await avisosPara('conductores')).length === 1, '«todos» llega a los dos');

  const tel = `+5730000${Math.floor(Math.random() * 90000 + 10000)}`;
  const d = await prisma.driver.create({ data: { phone: tel, name: 'E2E Avisos', documentNumber: tel } });
  const feed = await getDriverNotifications(d.id);
  ok(feed.some((x) => x.type === 'promo' && x.title === 'Solo en la app'), 'sale en las notificaciones del conductor');
  await prisma.driver.delete({ where: { id: d.id } });

  const lista = await listarAvisosAdmin();
  ok(lista.length === 2, 'el panel los lista');
  ok(await quitarAviso(lista[0]!.id) && (await listarAvisosAdmin()).length === 1, 'se puede quitar');
  ok(!(await quitarAviso(lista[0]!.id)), 'quitarlo dos veces lo dice');
  await prisma.avisoGeneral.deleteMany();
}
main().catch((e) => { console.error(e); mal++; }).finally(async () => { await prisma.$disconnect(); console.log(mal ? `FALLÓ ${mal}` : 'TODO OK'); process.exit(mal ? 1 : 0); });
