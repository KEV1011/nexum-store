/**
 * Panel → «Cancelados» y «Qué hacen los clientes», por HTTP contra PostgreSQL:
 * por qué se cayó cada servicio, quién lo canceló, y en qué ciudad y cuándo usa
 * la app cada cliente (con las mismas peticiones que hace la app instalada).
 *
 *   DATABASE_URL=postgresql://... npx tsx e2e/cancelados-y-uso.ts
 */
import { spawn, type ChildProcess } from 'child_process';
import { prisma } from '../src/lib/prisma';

const PUERTO = Number(process.env['E2E_PORT'] ?? 3157);
const BASE = `http://localhost:${PUERTO}`;
const OTP = '123456';
const ADMIN = '+573009998857';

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
  const min = (n: number) => new Date(Date.now() - n * 60_000);
  const servidor = await levantar();
  try {
    const json = { 'Content-Type': 'application/json' };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const http = async (metodo: string, ruta: string, token = '', body?: unknown): Promise<{ status: number; data: any }> => {
      const r = await fetch(`${BASE}${ruta}`, {
        method: metodo, headers: { ...json, ...(token && { Authorization: `Bearer ${token}` }) },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      const j = await r.json().catch(() => ({})) as { data?: unknown };
      return { status: r.status, data: j.data };
    };
    const entrar = async (tel: string) => {
      await http('POST', '/client/auth/send-otp', '', { phone: tel });
      const r = await http('POST', '/client/auth/verify-otp', '', { phone: tel, otp: OTP, acceptedTerms: true });
      return { token: r.data?.token as string, id: r.data?.client?.id as string };
    };
    await http('POST', '/admin/auth/send-otp', '', { phone: ADMIN });
    const admin = (await http('POST', '/admin/auth/verify-otp', '', { phone: ADMIN, otp: OTP })).data?.token as string;
    check('el admin entra', !!admin);

    console.log('\n[1] Dónde y cuándo se usa la app');
    const ana = await entrar(`+573041${num}`);
    const luis = await entrar(`+573042${num}`);
    check('los dos clientes entran', !!ana.token && !!luis.token);
    await prisma.user.create({ data: { phone: `+573044${num}` } }); // nunca ha abierto la app

    const leer = async (id: string) => {
      await new Promise((r) => setTimeout(r, 400));
      return prisma.user.findUniqueOrThrow({ where: { id }, select: { citySlug: true, lastSeenAt: true } });
    };
    await http('GET', '/client/drivers/nearby?lat=7.3754&lng=-72.6486', ana.token);
    let u = await leer(ana.id);
    check('abrir la app deja la fecha', u.lastSeenAt !== null && Date.now() - u.lastSeenAt.getTime() < 60_000);
    check('el centro que manda la app sin GPS NO se toma por una ubicación', u.citySlug === null, u.citySlug);
    await http('GET', '/client/ciudades?lat=8.2378&lng=-73.3560', ana.token);
    u = await leer(ana.id);
    check('con GPS en Ocaña queda en Ocaña', u.citySlug === 'ocana', u.citySlug);
    await http('GET', '/client/drivers/nearby?lat=7.3761&lng=-72.6480', ana.token);
    u = await leer(ana.id);
    check('si viaja a Pamplona, cambia', u.citySlug === 'pamplona', u.citySlug);
    await http('GET', '/client/ciudades?lat=40.4168&lng=-3.7038', luis.token);
    u = await leer(luis.id);
    check('muy lejos es «fuera», no una ciudad cualquiera', u.citySlug === 'fuera', u.citySlug);
    check('sin sesión la ruta responde igual', (await http('GET', '/client/ciudades?lat=7.37&lng=-72.64')).status === 200);

    console.log('\n[2] Por qué se cayó cada uno');
    const errand = (n: string, d: Record<string, unknown>) => prisma.errand.create({
      data: {
        requestRef: `MD-C${n}${m}`, userId: ana.id, category: 'SHOPPING', description: 'Compra en BETO: 1 picada',
        pickupAddress: 'BETO', dropoffAddress: 'Casa', status: 'CANCELLED', ...d,
      },
    });
    const steve = await prisma.driver.create({
      data: { name: `Steve ${m}`, phone: `+573043${num}`, documentType: 'CC', documentNumber: `88${num}` },
    });
    await errand('1', { createdAt: min(7) });
    await errand('2', { createdAt: min(1) });
    await errand('3', { createdAt: min(40), noDriverNotifiedAt: min(30) });
    await errand('4', { createdAt: min(9), driverId: steve.id, driverName: steve.name });
    // Cancelados de verdad, por sus dos puertas.
    const vivo = await errand('5', { status: 'SEARCHING', createdAt: min(4) });
    const delAdmin = await errand('6', { status: 'SEARCHING', createdAt: min(5) });
    const cancelo = await http('POST', `/client/errands/${vivo.id}/cancel`, ana.token, {});
    check('el cliente cancela el suyo desde la app', cancelo.status === 200, cancelo);
    const { cancelErrandByAdmin } = await import('../src/services/errand.service');
    await cancelErrandByAdmin(delAdmin.id);
    const quien = async (id: string) => (await prisma.errand.findUniqueOrThrow({ where: { id } })).cancelledBy;
    check('queda anotado quién canceló', (await quien(vivo.id)) === 'cliente' && (await quien(delAdmin.id)) === 'admin');

    check('sin sesión de admin → 401', (await http('GET', '/admin/cancelados')).status === 401);
    check('con la del cliente tampoco', (await http('GET', '/admin/cancelados', ana.token)).status === 401);
    const lista = (await http('GET', '/admin/cancelados?dias=7', admin)).data;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const de = (n: string): any => lista.filas.find((f: { ref: string }) => f.ref === `MD-C${n}${m}`);
    check('esperó 7 min y se fue → se cansó de esperar', de('1')?.motivo === 'no_espero' && de('1').minutos === 7, de('1'));
    check('al minuto → canceló enseguida', de('2')?.motivo === 'arrepentido', de('2'));
    check('la búsqueda se rindió → nadie lo tomó', de('3')?.motivo === 'sin_conductor', de('3'));
    check('con repartidor → dice cuál', de('4')?.motivo === 'ya_aceptado' && de('4').conductor === steve.name, de('4'));
    check('el del panel → lo canceló ZIPA', de('6')?.motivo === 'zipa', de('6'));
    check('trae el local y el teléfono para llamar', de('1').detalle === 'BETO' && de('1').cliente.telefono === `+573041${num}` && de('1').cliente.ciudad === 'Pamplona', de('1'));
    const metricas = (await http('GET', '/admin/metrics/servicios?dias=7', admin)).data;
    const enMetricas = metricas.filas.filter((f: { clave: string }) => ['taxi', 'particular', 'moto', 'envios', 'domicilios', 'mandados'].includes(f.clave))
      .reduce((a: number, f: { cancelados: number }) => a + f.cancelados, 0);
    check('la lista cuadra con los cancelados de Métricas', lista.total === enMetricas, [lista.total, enMetricas]);
    const enPamplona = (await http('GET', '/admin/cancelados?dias=7&ciudad=pamplona', admin)).data;
    check('con una ciudad elegida, avisa que faltan los mandados', enPamplona.sinMandados && !enPamplona.filas.some((f: { tipo: string }) => f.tipo === 'errand'));

    const inicio = await prisma.servicioOfrecido.findUniqueOrThrow({ where: { id: 'inicio' } });
    const medido = new Date(de('1').pedido) >= inicio.firstAt;
    check('dice si le salió a alguien, y de antes de medirlo no afirma nada',
      de('1').conductor === (medido ? 'No le salió a ningún conductor' : 'Nadie lo aceptó'), de('1').conductor);

    console.log('\n[3] El resumen de los clientes');
    const resumen = async () => (await http('GET', '/admin/uso-clientes', admin)).data;
    const uso = await resumen();
    check('cuenta a los que abrieron y a los que pidieron', uso.abrieron7 >= 2 && uso.pidieron >= 1 && uso.pidieron < uso.total);
    check('dice desde cuándo se cuentan las aperturas', typeof uso.midiendoDesde === 'string');
    check('de quien no se sabe la ciudad no se inventa una fila', uso.conCiudad < uso.total && uso.ciudades.every((c: { nombre: unknown }) => !!c.nombre), uso.ciudades);
    const pam = (u2: { ciudades: Array<{ nombre: string; pidieron: number; abrieron: number }> }) => u2.ciudades.find((c) => c.nombre === 'Pamplona')!;
    check('en Pamplona: Ana pidió y abrió', pam(uso).pidieron >= 1 && pam(uso).abrieron >= 1, pam(uso));

    console.log('\n[4] Una cuenta de prueba');
    const marcar = (t: string, v: boolean) => http('POST', `/admin/clients/${ana.id}/prueba`, t, { esPrueba: v });
    check('solo el admin la marca', (await marcar(ana.token, true)).status === 401);
    check('se marca', (await marcar(admin, true)).status === 200);
    const sinAna = await resumen();
    check('deja de contar como cliente y como quien pidió', sinAna.total === uso.total - 1 && sinAna.pidieron === uso.pidieron - 1, [uso.total, sinAna.total]);
    check('sale en la lista de pruebas', sinAna.cuentasDePrueba.some((c: { id: string }) => c.id === ana.id));
    const listaSinAna = (await http('GET', '/admin/cancelados?dias=7', admin)).data;
    check('sus cancelados tampoco cuentan', listaSinAna.total === lista.total - 6, [lista.total, listaSinAna.total]);
    const ficha = (await http('GET', `/admin/registrados/cliente/${ana.id}`, admin)).data;
    check('su ficha lo dice y ella sigue pudiendo usar la app', ficha?.esPrueba === true && (await http('GET', '/client/profile', ana.token)).status === 200);
    await marcar(admin, false);
    check('y se puede devolver', (await resumen()).total === uso.total);
    check('una cuenta inventada → 404', (await http('POST', '/admin/clients/no-existe/prueba', admin, { esPrueba: true })).status === 404);
    console.log('\n[5] Aviso por grupos');
    const alcance = async () => (await http('GET', '/admin/aviso-masivo/alcance', admin)).data.grupos;
    await prisma.user.updateMany({ where: { id: { in: [ana.id, luis.id] } }, data: { fcmToken: `tok-${m}` } });
    const g = await alcance();
    const r3 = await resumen();
    check('los grupos cuadran con Registrados', g.nunca_pidio.total <= r3.total - r3.pidieron && g.ya_clientes.total === r3.completaron, [g, r3.total, r3.pidieron, r3.completaron]);
    const mandar = (publico: string, titulo: string) => http('POST', '/admin/aviso-masivo', admin, { publico, titulo, cuerpo: 'x', dias: 1 });
    const envio = await mandar('sin_recibir', `Vuelve ${m}`);
    check('se envía solo a los de ese grupo', envio.status === 200 && envio.data.intentados === g.sin_recibir.conAvisos, [envio.data, g.sin_recibir]);
    check('otro grupo se puede enviar enseguida', (await mandar('nunca_pidio', `Primero ${m}`)).status === 200);
    check('el mismo grupo, no', (await mandar('sin_recibir', 'Otra vez')).status === 429);
    check('ni a todos los pasajeros', (await mandar('pasajeros', 'Otra vez')).status === 429);
    check('con el hueco del código sin poner no sale', (await mandar('ya_clientes', 'Usa [CÓDIGO]')).status === 400);
    const ve = async (t: string) => ((await http('GET', '/client/avisos', t)).data as Array<{ titulo: string }>).map((a) => a.titulo).filter((t2) => t2.includes(m));
    check('Ana (pidió y no recibió) ve el suyo y no el otro', (await ve(ana.token)).join() === `Vuelve ${m}`, await ve(ana.token));
    check('Luis (nunca pidió) ve el suyo', (await ve(luis.token)).join() === `Primero ${m}`, await ve(luis.token));
    check('sin sesión no se ve ninguno de los dos', (await ve('')).length === 0);
    const antesDePedir = (await alcance()).sin_recibir.total;
    const espera = await errand('7', { status: 'SEARCHING', createdAt: min(2) });
    check('esperando un pedido, Ana sale del grupo', (await alcance()).sin_recibir.total === antesDePedir - 1 && (await ve(ana.token)).length === 0);
    await prisma.errand.update({ where: { id: espera.id }, data: { createdAt: min(3 * 24 * 60) } });
    check('uno olvidado hace días no la deja por fuera', (await alcance()).sin_recibir.total === antesDePedir);
    await prisma.errand.update({ where: { id: espera.id }, data: { status: 'DELIVERED' } });
    check('cuando recibe, pasa a «ya son clientes»', (await alcance()).ya_clientes.total === g.ya_clientes.total + 1);
    await prisma.servicioNoRecibido.create({ data: { kind: 'errand', serviceId: `cn-${m}`, ref: 'x', origen: 'BETO', userId: luis.id, reason: 'no_contesta', purchaseDeclared: 0, deliveryFee: 0 } });
    check('quien no abrió la puerta no recibe el cupón', (await ve(luis.token)).length === 0);
    await prisma.avisoGeneral.deleteMany({ where: { titulo: { contains: m } } });
    const fila = (await http('GET', `/admin/registrados?q=3041${num}`, admin)).data.filas[0];
    check('la ciudad sale en la lista de registrados', fila?.ciudad === 'Pamplona', fila);
  } finally {
    if (servidor.pid) process.kill(-servidor.pid);
  }
  console.log(`\n${ok} bien, ${mal} mal`);
  await prisma.$disconnect();
  process.exit(mal ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
