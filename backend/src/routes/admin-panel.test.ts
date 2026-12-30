/**
 * El panel de administración es HTML y JavaScript dentro de una cadena de
 * TypeScript (`PANEL_HTML` en admin.routes.ts). Para el compilador es texto:
 * ni tsc, ni el linter, ni ninguna prueba lo miran. Un paréntesis de más, un
 * botón que llama a una función que se renombró o una pestaña sin cargador
 * llegan a producción intactos y solo se descubren cuando un administrador
 * abre la pestaña y se encuentra la pantalla en blanco, sin mensaje.
 *
 * Estas pruebas extraen ese código de la cadena y lo revisan de verdad.
 * No comprueban estética: comprueban las tres formas en que el panel se ha
 * roto o se puede romper en silencio.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// ── Extracción ────────────────────────────────────────────────────────────────

/**
 * Deshace los escapes que introduce la plantilla de TypeScript, y SOLO esos.
 *
 * Importa el detalle: dentro del panel hay cadenas JavaScript con comillas
 * escapadas (`onclick="f(\'id\')"`), que en el fichero se escriben `\\'`. Leer
 * el fuente engaña — ahí `\\'` es lo correcto — y desescaparlo mal produce un
 * "Unexpected string" que parece un fallo del panel y no lo es.
 */
function desescapar(plantilla: string): string {
  let out = '';
  for (let i = 0; i < plantilla.length; i++) {
    const c = plantilla[i];
    if (c !== '\\') { out += c; continue; }
    const sig = plantilla[++i];
    if (sig === 'n') out += '\n';
    else if (sig === 't') out += '\t';
    else if (sig === 'r') out += '\r';
    else out += sig; // \\ → \ , \` → ` , \$ → $ , \' → '
  }
  return out;
}

function leerPanel(): { html: string; js: string } {
  const fuente = readFileSync(join(__dirname, 'admin.routes.ts'), 'utf8');
  const inicio = fuente.indexOf('const PANEL_HTML = `');
  expect(inicio, 'PANEL_HTML dejó de existir en admin.routes.ts').toBeGreaterThan(-1);
  const desde = inicio + 'const PANEL_HTML = `'.length;
  // Cierre: la primera comilla invertida no escapada.
  let fin = desde;
  while (fin < fuente.length) {
    if (fuente[fin] === '`' && fuente[fin - 1] !== '\\') break;
    fin++;
  }
  const html = desescapar(fuente.slice(desde, fin));
  const script = /<script>([\s\S]*?)<\/script>/.exec(html);
  expect(script, 'el panel ya no tiene bloque <script>').not.toBeNull();
  return { html, js: script![1]! };
}

const { html: PANEL, js: PANEL_JS } = leerPanel();

// ── Pruebas ───────────────────────────────────────────────────────────────────

describe('panel de administración (HTML embebido)', () => {
  it('su JavaScript es sintácticamente válido', () => {
    // Un error de sintaxis aquí deja el panel entero muerto: ni login. Como el
    // código vive en una cadena, hoy nadie lo detectaría antes del despliegue.
    expect(() => new Function(PANEL_JS)).not.toThrow();
  });

  it('cada botón llama a una función que existe', () => {
    const definidas = new Set(
      [...PANEL_JS.matchAll(/function\s+(\w+)\s*\(/g)].map((m) => m[1]!),
    );
    const usadas = new Set<string>();
    // Manejadores del HTML estático…
    for (const m of PANEL.matchAll(/on(?:click|submit|change|input|keydown)="([a-zA-Z_]\w*)\s*\(/g)) {
      usadas.add(m[1]!);
    }
    // …y los que el propio JavaScript escribe dentro de las filas de las tablas.
    for (const m of PANEL_JS.matchAll(/onclick=\\?["']?([a-zA-Z_]\w*)\s*\(/g)) {
      usadas.add(m[1]!);
    }
    const huerfanas = [...usadas].filter((f) => !definidas.has(f));
    expect(huerfanas, `botones que no hacen nada: ${huerfanas.join(', ')}`).toEqual([]);
    // Si esto baja de golpe, la expresión de arriba dejó de encontrar los
    // manejadores y la prueba pasaría vacía sin comprobar nada.
    expect(usadas.size).toBeGreaterThan(30);
  });

  it('cada pestaña tiene su sección y su cargador de datos', () => {
    // `show(tab)` busca la sección por id y llama al cargador del mapa. Si
    // alguien añade una pestaña y olvida cualquiera de las dos piezas, la
    // pestaña se queda en blanco o `show()` revienta y no se abre ninguna.
    const secciones = [...PANEL.matchAll(/<section id="tab-(\w+)"/g)].map((m) => m[1]!);
    const botones = [...new Set([...PANEL.matchAll(/show\('(\w+)'\)/g)].map((m) => m[1]!))];
    const mapa = /\(\{\s*([^}]+?)\s*\}\)\[tab\]/.exec(PANEL_JS);
    expect(mapa, 'el mapa de cargadores de show() cambió de forma').not.toBeNull();
    const cargadores = [...mapa![1]!.matchAll(/(\w+)\s*:/g)].map((m) => m[1]!);

    expect(secciones.length).toBeGreaterThan(5);
    expect(secciones.filter((s) => !cargadores.includes(s)),
      'secciones sin cargador').toEqual([]);
    expect(botones.filter((b) => !secciones.includes(b)),
      'botones de pestaña sin sección').toEqual([]);
    expect(cargadores.filter((c) => !secciones.includes(c)),
      'cargadores sin sección').toEqual([]);
  });

  it('escapa el HTML de los datos que pinta', () => {
    // El panel imprime nombres que escribe cualquiera. `esc()` es lo único que
    // separa un nombre de un script ejecutándose en la sesión del administrador.
    // El panel arranca leyendo la sesión y consultando /health: se le dan los
    // mínimos para poder evaluarlo y quedarse con `esc`.
    const entorno = `
      const sessionStorage = { getItem: () => '', setItem() {}, removeItem() {} };
      const fetch = () => ({ then: () => ({ then: () => ({ catch() {} }) }) });
      const document = { getElementById: () => ({ style: {}, textContent: '' }) };
      const location = { reload() {} };
      const window = {};
    `;
    const esc = new Function(`${entorno}${PANEL_JS}; return esc;`)() as (s: unknown) => string;
    expect(esc('<script>alert(1)</script>')).not.toContain('<script>');
    expect(esc(`O'Neil "x" & <b>`)).toBe('O&#39;Neil &quot;x&quot; &amp; &lt;b&gt;');
    // Un campo ausente no debe imprimir la palabra "undefined" en pantalla.
    expect(esc(undefined)).toBe('');
    expect(esc(null)).toBe('');
  });
});

/**
 * Estas dos EJECUTAN el panel, no lo leen.
 *
 * Las de arriba comprueban que el código existe y encaja; ninguna comprueba que
 * al pintar salga lo que tiene que salir. Y ahí es donde el panel falla de la
 * forma más silenciosa que hay: `esc()` convierte un campo ausente en cadena
 * vacía, así que un dato que el backend dejó de mandar no da error — deja un
 * hueco en blanco en la pantalla del administrador, que se lo cree.
 *
 * Se monta un DOM mínimo (solo lo que estas funciones tocan) y se llama a la
 * función con la forma REAL de su DTO.
 */
describe('el panel pintando de verdad', () => {
  interface ElementoFalso { style: { display: string }; innerHTML: string }

  const almacenFalso = () => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} });

  /** Ejecuta el JS del panel y devuelve las funciones pedidas, con DOM falso. */
  function montar(ids: string[]): {
    fn: Record<string, (...a: unknown[]) => void>;
    el: Record<string, ElementoFalso>;
  } {
    const el: Record<string, ElementoFalso> = {};
    for (const id of ids) el[id] = { style: { display: '' }, innerHTML: '' };
    const documentoFalso = {
      getElementById: (id: string) => el[id] ?? null,
      querySelectorAll: () => [] as unknown[],
    };
    const crear = new Function(
      'document', 'window', 'fetch', 'localStorage', 'sessionStorage', 'setTimeout',
      `${PANEL_JS}\n; return { pintarAtascados, pintarNegocio, pintarMapas };`,
    ) as (...a: unknown[]) => Record<string, (...a: unknown[]) => void>;
    const fn = crear(
      documentoFalso,
      {},
      () => Promise.resolve(),
      almacenFalso(),
      almacenFalso(),
      () => 0,
    );
    return { fn, el };
  }

  const sinNada = { stuck: { total: 0 }, orphaned: { total: 0 } };

  it('con todo en orden no enseña el aviso', () => {
    const { fn, el } = montar(['stuck-warn']);
    fn['pintarAtascados']!(sinNada);
    expect(el['stuck-warn']!.style.display).toBe('none');
  });

  it('avisa de los viajes que se quedaron sin cierre, aunque no haya nada buscando conductor', () => {
    // Es el caso del cierre perdido: nadie está esperando conductor, pero hay
    // viajes abiertos que ya no va a cerrar nadie. Antes de tener esto, el
    // aviso entero se ocultaba en cuanto `stuck.total` era cero.
    const { fn, el } = montar(['stuck-warn']);
    fn['pintarAtascados']!({ stuck: { total: 0 }, orphaned: { total: 3, desdeMin: 45 } });
    expect(el['stuck-warn']!.style.display).toBe('block');
    expect(el['stuck-warn']!.innerHTML).toContain('3 viajes en curso sin noticias');
    expect(el['stuck-warn']!.innerHTML).toContain('45');
  });

  it('avisa cuando Google rechaza los mapas, y solo entonces', () => {
    const { fn, el } = montar(['aviso-mapas']);
    fn['pintarMapas']!({ mapas: 'google' });
    expect(el['aviso-mapas']!.style.display).toBe('none');
    fn['pintarMapas']!({ mapas: 'google-rechazado' });
    expect(el['aviso-mapas']!.style.display).toBe('block');
    expect(el['aviso-mapas']!.innerHTML).toContain('facturación');
  });

  it('los dos avisos caben a la vez', () => {
    const { fn, el } = montar(['stuck-warn']);
    fn['pintarAtascados']!({
      stuck: { total: 2, viaje: 2, mandado: 0, pedido: 0, intermunicipal: 0, desdeMin: 30 },
      orphaned: { total: 1, desdeMin: 45 },
    });
    const salida = el['stuck-warn']!.innerHTML;
    expect(salida).toContain('2 servicios sin conductor');
    expect(salida).toContain('1 viaje en curso sin noticias');
  });

  it('no se rompe si el backend todavía no manda el dato nuevo', () => {
    // Un servidor viejo con un panel nuevo: `orphaned` no viene. Tiene que
    // comportarse como antes, no reventar ni pintar "undefined".
    const { fn, el } = montar(['stuck-warn']);
    expect(() => fn['pintarAtascados']!({ stuck: { total: 0 } })).not.toThrow();
    expect(el['stuck-warn']!.style.display).toBe('none');
    expect(el['stuck-warn']!.innerHTML).not.toContain('undefined');
  });
});

/**
 * Las tres cifras del piloto, pintadas de verdad.
 *
 * Son las que se van a mirar para decidir si el negocio existe, y la forma en
 * que engañarían no es dando un número equivocado —son divisiones— sino
 * afirmando cosas que los datos no sostienen: un «0 %» donde no hubo viajes,
 * un «50 % de retención» sobre dos personas.
 */
describe('el panel pintando las cifras del piloto', () => {
  const almacen = () => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} });

  function pintor(): (n: unknown) => string {
    const crear = new Function(
      'document', 'window', 'fetch', 'localStorage', 'sessionStorage', 'setTimeout',
      `${PANEL_JS}\n; return pintarNegocio;`,
    ) as (...a: unknown[]) => (n: unknown) => string;
    return crear(
      { getElementById: () => null, querySelectorAll: () => [] },
      {},
      () => Promise.resolve(),
      almacen(),
      almacen(),
      () => 0,
    );
  }

  const vacio = {
    desde: '2026-09-01', hasta: '2026-09-03',
    serie: [
      { dia: '2026-09-01', solicitados: 0, completados: 0 },
      { dia: '2026-09-02', solicitados: 0, completados: 0 },
      { dia: '2026-09-03', solicitados: 0, completados: 0 },
    ],
    emparejamiento: { solicitados: 0, conConductor: 0, sinConductor: 0, tasa: null },
    retencion: { base: 0, volvieron: 0, pct: null, fiable: false },
    pasajerosActivos: 0,
  };

  it('sin viajes NO acusa al despacho de un 0 %', () => {
    // Un «0 % encuentran conductor» en un día sin solicitudes dice que el
    // despacho falló. Lo cierto es que no hubo nada que despachar.
    const html = pintor()(vacio);
    expect(html).not.toContain('0 %');
    expect(html).toContain('No hubo solicitudes');
  });

  it('sin nadie la semana pasada dice «Sin datos», no un porcentaje', () => {
    const html = pintor()(vacio);
    expect(html).toContain('Sin datos');
  });

  it('con una base diminuta enseña la fracción, no el porcentaje', () => {
    // «50 %» sobre dos personas no es una métrica, es una anécdota — y en un
    // piloto es justo el número que va a salir.
    const html = pintor()({
      ...vacio,
      retencion: { base: 2, volvieron: 1, pct: 50, fiable: false },
    });
    expect(html).toContain('1 de 2');
    expect(html).not.toContain('50 %');
  });

  it('con datos de verdad enseña los porcentajes y las dos cifras crudas', () => {
    const html = pintor()({
      desde: '2026-09-01', hasta: '2026-09-02',
      serie: [
        { dia: '2026-09-01', solicitados: 10, completados: 8 },
        { dia: '2026-09-02', solicitados: 6, completados: 5 },
      ],
      emparejamiento: { solicitados: 16, conConductor: 13, sinConductor: 3, tasa: 81.3 },
      retencion: { base: 20, volvieron: 9, pct: 45, fiable: true },
      pasajerosActivos: 12,
    });
    expect(html).toContain('81.3 %');
    expect(html).toContain('13 de 16');
    expect(html).toContain('45 %');
    expect(html).toContain('volvieron 9');
  });

  it('dibuja TODOS los días, también los vacíos', () => {
    // Si los días de cero desaparecieran, una semana con dos días muertos se
    // vería como una semana entera de actividad.
    const html = pintor()(vacio);
    expect((html.match(/title="09-0/g) ?? []).length).toBe(3);
  });

  it('no revienta ni imprime «undefined» si el backend manda un objeto vacío', () => {
    const html = pintor()({});
    expect(html).not.toContain('undefined');
    expect(html).not.toContain('NaN');
  });
});

/**
 * La comisión, pintada de verdad.
 *
 * Es la única cifra del panel que sale del bolsillo de otra persona: si la
 * pantalla dice «15 %» donde la flota tiene pactado 10, alguien firma un
 * acuerdo mirando un número que no es el que se cobra. Y hay dos formas
 * concretas de que mienta —confundir «no tiene tasa propia» con «cero», y
 * escribir 0.1 donde se pactó 10 %— que solo se ven ejecutando.
 */
describe('el panel pintando la comisión', () => {
  interface ElementoFalso { style: { display: string }; innerHTML: string; value: string }

  const almacen = () => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} });

  /** Monta el panel con un `fetch` que responde por ruta. */
  function montar(respuestas: Record<string, unknown>, ids: string[]) {
    const el: Record<string, ElementoFalso> = {};
    for (const id of ids) el[id] = { style: { display: '' }, innerHTML: '', value: '' };
    const documentoFalso = {
      getElementById: (id: string) => el[id] ?? null,
      querySelectorAll: () => [] as unknown[],
    };
    const fetchFalso = (path: string) => {
      const clave = Object.keys(respuestas).find((k) => path.startsWith(k));
      return Promise.resolve({
        ok: clave !== undefined,
        status: clave !== undefined ? 200 : 404,
        json: () => Promise.resolve(
          clave !== undefined
            ? { success: true, data: respuestas[clave] }
            : { success: false, error: 'ruta no simulada: ' + path },
        ),
      });
    };
    const crear = new Function(
      'document', 'window', 'fetch', 'localStorage', 'sessionStorage', 'setTimeout',
      `${PANEL_JS}\n; return { pct: pctComision, loadOperators, loadCityCommissions, loadDrivers, loadDiagnostics, loadReports, loadLegal, loadBusinesses };`,
    ) as (...a: unknown[]) => Record<string, (...a: unknown[]) => unknown>;
    const fn = crear(documentoFalso, {}, fetchFalso, almacen(), almacen(), () => 0);
    return { fn, el };
  }

  /** Deja correr las promesas que arranca el cargador. */
  const esperar = () => new Promise((r) => setImmediate(r));

  const empresa = {
    id: 'op1', legalName: 'Trans Norte', nit: '900123', type: 'INTERCITY',
    city: 'Pamplona', vehicles: 3, drivers: 5, status: 'ACTIVE',
    habilitacionOk: true, pendingDocs: 0, createdAt: '2026-01-01T00:00:00.000Z',
    commissionRate: null as number | null,
  };

  it('pinta la fracción como el porcentaje que se pactó', () => {
    const { fn } = montar({}, []);
    const pct = fn['pct'] as (v: number) => string;
    expect(pct(0.15)).toBe('15 %');
    expect(pct(0.125)).toBe('12,5 %');
    expect(pct(0)).toBe('0 %');
  });

  it('una flota SIN tasa propia dice «heredada», no «0 %»', async () => {
    // Es la confusión que importa: cero por ciento es un acuerdo (esa flota no
    // paga nada) y no tener tasa es lo contrario (paga la de su ciudad).
    const { fn, el } = montar({ '/admin/operators': [empresa] }, ['operator-filter', 'operators-body']);
    fn['loadOperators']!();
    await esperar();
    expect(el['operators-body']!.innerHTML).toContain('heredada');
    expect(el['operators-body']!.innerHTML).not.toContain('0 %');
  });

  it('una flota con comisión CERO enseña «0 %», no «heredada»', async () => {
    const { fn, el } = montar(
      { '/admin/operators': [{ ...empresa, commissionRate: 0 }] },
      ['operator-filter', 'operators-body'],
    );
    fn['loadOperators']!();
    await esperar();
    expect(el['operators-body']!.innerHTML).toContain('0 %');
    expect(el['operators-body']!.innerHTML).not.toContain('heredada');
  });

  it('el botón lleva la tasa real, no la palabra undefined', async () => {
    const { fn, el } = montar(
      { '/admin/operators': [{ ...empresa, commissionRate: 0.1 }] },
      ['operator-filter', 'operators-body'],
    );
    fn['loadOperators']!();
    await esperar();
    const html = el['operators-body']!.innerHTML;
    expect(html).toContain('10 %');
    expect(html).toContain('askOperatorCommission(');
    expect(html).not.toContain('undefined');
  });

  it('ninguna ciudad con tasa propia se explica, no se deja en blanco', async () => {
    const ciudades = [
      { slug: 'pamplona', name: 'Pamplona', department: 'Norte de Santander', lat: 7.3, lng: -72.6, zone: null, commissionRate: null },
    ];
    const { fn, el } = montar({ '/admin/municipalities': ciudades }, ['city-com-slug', 'city-com-body']);
    fn['loadCityCommissions']!();
    await esperar();
    expect(el['city-com-body']!.innerHTML).toContain('todas cobran la global');
    // El selector sí trae todas: quitar una tasa y ponerla son la misma pantalla.
    expect(el['city-com-slug']!.innerHTML).toContain('Pamplona');
  });

  it('lista solo las plazas con tasa propia, con su porcentaje', async () => {
    const ciudades = [
      { slug: 'pamplona', name: 'Pamplona', department: 'N. de Santander', lat: 7.3, lng: -72.6, zone: null, commissionRate: null },
      { slug: 'cucuta', name: 'Cúcuta', department: 'N. de Santander', lat: 7.9, lng: -72.5, zone: null, commissionRate: 0.08 },
    ];
    const { fn, el } = montar({ '/admin/municipalities': ciudades }, ['city-com-slug', 'city-com-body']);
    fn['loadCityCommissions']!();
    await esperar();
    const html = el['city-com-body']!.innerHTML;
    expect(html).toContain('Cúcuta');
    expect(html).toContain('8 %');
    expect(html).not.toContain('Pamplona');
    expect(html).not.toContain('undefined');
  });

  // La nota del conductor pasó a poder ser NULL (antes era `@default(5.0)` y
  // nadie la escribía). El panel hacía `d.rating.toFixed(2)` a pelo: con la
  // nota nula reventaba la tabla ENTERA de conductores delante del admin, y
  // como el panel es JavaScript dentro de una cadena, ni tsc ni el linter lo
  // ven — solo se descubre ejecutándolo.
  // ── Cola de moderación ─────────────────────────────────────────────────────
  //
  // Es la pieza que Apple 1.2 exige además del botón de reportar: alguien
  // tiene que MIRAR lo reportado. Y como todo el panel, solo se rompe delante
  // de un administrador, así que se ejecuta.

  const reporte = {
    id: 'r1', reporterKind: 'client', reporterId: 'u1', reporterNombre: 'Ana',
    targetKind: 'chat_message', targetId: 'm9', reason: 'acoso',
    reasonEtiqueta: 'Acoso o amenazas', detail: 'Me escribió después del viaje',
    status: 'PENDING', resolution: null, reviewedBy: null,
    createdAt: '2026-09-12T10:00:00.000Z',
  };

  it('pinta un reporte pendiente con sus dos acciones', async () => {
    const { fn, el } = montar(
      { '/admin/reports': [reporte] },
      ['reports-body', 'rep-status'],
    );
    fn['loadReports']!();
    await esperar();
    const html = el['reports-body']!.innerHTML;
    expect(html).toContain('Ana');
    expect(html).toContain('Acoso o amenazas');
    expect(html).toContain('Actué');
    expect(html).toContain('Desestimar');
    expect(html).not.toContain('undefined');
  });

  it('un reporte sin detalle no deja un hueco en blanco', async () => {
    // `detail` es opcional en todos los motivos menos «otro». Sin la guarda
    // saldría la palabra «null» en la columna que el admin lee para decidir.
    const { fn, el } = montar(
      { '/admin/reports': [{ ...reporte, detail: null, reporterNombre: null }] },
      ['reports-body', 'rep-status'],
    );
    fn['loadReports']!();
    await esperar();
    const html = el['reports-body']!.innerHTML;
    expect(html).toContain('—');
    expect(html).not.toContain('null');
    expect(html).not.toContain('undefined');
    // Sin nombre cae al id, que al menos permite buscarlo.
    expect(html).toContain('u1');
  });

  it('uno ya resuelto enseña quién lo revisó, no los botones', async () => {
    const { fn, el } = montar(
      {
        '/admin/reports': [{
          ...reporte, status: 'ACTIONED', reviewedBy: '+573001112233',
          resolution: 'Conductor suspendido',
        }],
      },
      ['reports-body', 'rep-status'],
    );
    fn['loadReports']!();
    await esperar();
    const html = el['reports-body']!.innerHTML;
    expect(html).toContain('ACTIONED');
    expect(html).toContain('+573001112233');
    expect(html).not.toContain('Desestimar');
  });

  // El bloque de documentos legales avisa de algo que no se ve en ninguna otra
  // pantalla: que la política publicada remite al soporte DENTRO de la app, o
  // sea que quien la desinstaló no puede pedir que borren sus datos. Si ese
  // aviso no sale, nadie se entera hasta que llegue un requerimiento.
  const legalBase = {
    terms: { version: '2026-07-19', publishedAt: '2026-07-19T00:00:00.000Z' },
    privacy: { version: '2026-07-19', publishedAt: '2026-07-19T00:00:00.000Z' },
    versionDelDia: '2026-09-18',
    contactoConfigurado: true,
    contactos: { soporte: 'soporte@zipa.co', privacidad: 'privacidad@zipa.co', legal: 'legal@zipa.co' },
  };

  it('con canal publicado muestra la dirección y los botones de publicar', async () => {
    const { fn, el } = montar({ '/admin/legal': legalBase }, ['legal-box']);
    fn['loadLegal']!();
    await esperar();
    const html = el['legal-box']!.innerHTML;
    expect(html).toContain('privacidad@zipa.co');
    expect(html).toContain('2026-07-19');
    // Dos botones: términos y privacidad.
    expect(html.match(/publicarLegal\(/g)?.length).toBe(2);
  });

  it('SIN canal publicado avisa, en vez de callarse', async () => {
    const { fn, el } = montar(
      {
        '/admin/legal': {
          ...legalBase,
          contactoConfigurado: false,
          contactos: { soporte: null, privacidad: null, legal: null },
        },
      },
      ['legal-box'],
    );
    fn['loadLegal']!();
    await esperar();
    const html = el['legal-box']!.innerHTML;
    expect(html).toMatch(/SIN canal de contacto/i);
    expect(html).toContain('SUPPORT_EMAIL');
    // Y no imprime «null» donde debería ir una dirección.
    expect(html).not.toContain('null');
  });

  it('un conductor SIN calificaciones no revienta la tabla', async () => {
    const base = {
      id: 'd1', name: 'Nelson', phone: '+573001112233', status: 'ONLINE',
      isVerified: true, intercityEnabled: true, totalTrips: 0, vehicle: 'Mazda 2',
      lastSeenAt: new Date().toISOString(), kycStatus: 'PENDING', hasSelfie: false,
      selfieUrl: null, backgroundStatus: 'UNCHECKED', fraudFlags: 0,
      complianceStatus: 'CLEAR', blockedReason: null, citySlug: 'pamplona',
      noShows: 0, noShowsSinSenal: 0,
    };
    const { fn, el } = montar(
      { '/admin/drivers': [{ ...base, rating: null }] },
      ['drivers-body'],
    );
    fn['loadDrivers']!();
    await esperar();
    const html = el['drivers-body']!.innerHTML;
    expect(html).toContain('Nelson');
    // Y dice «Nuevo», no un número inventado ni un hueco en blanco.
    expect(html).toContain('Nuevo');
    expect(html).not.toContain('undefined');
  });

  const negocio = {
    id: 'b1', name: 'Pieros Pizza', ownerName: 'Piero', category: 'RESTAURANT',
    address: 'Calle 5 # 3-40', phone: '+573001112233', isOpen: true,
    acceptingOrders: true, products: 12, orders: 30, portalPath: '/negocio/tok',
    claimed: true, unpaidSince: null as string | null,
    createdAt: '2026-01-01T00:00:00.000Z',
  };

  it('un local al día ofrece «Marcar sin pago» y no pinta el aviso', async () => {
    const { fn, el } = montar({ '/admin/businesses': [negocio] }, ['businesses-body', 'biz-q']);
    fn['loadBusinesses']!();
    await esperar();
    const html = el['businesses-body']!.innerHTML;
    expect(html).toContain("setBusiness('b1', 'unpaid')");
    expect(html).not.toContain('Pago pendiente');
    expect(html).not.toContain('undefined');
  });

  it('un local sin pago dice desde cuándo y ofrece «Marcar al día», sin dejar de estar activo', async () => {
    const { fn, el } = montar(
      { '/admin/businesses': [{ ...negocio, unpaidSince: '2026-10-03T15:00:00.000Z' }] },
      ['businesses-body', 'biz-q'],
    );
    fn['loadBusinesses']!();
    await esperar();
    const html = el['businesses-body']!.innerHTML;
    expect(html).toContain('Pago pendiente desde');
    expect(html).toContain("setBusiness('b1', 'paid')");
    // Sin pago NO es desactivado: sigue saliendo «Activo» y el botón de desactivar.
    expect(html).toContain('Activo');
    expect(html).toContain("setBusiness('b1', 'deactivate')");
  });

  it('la ubicación dudosa dice qué pasa y enlaza a fijar el punto', async () => {
    const { fn, el } = montar(
      {
        '/admin/businesses/ubicacion-dudosa': [{
          id: 'b2', name: 'Asadero Lejano', address: 'Calle 5 # 3-40', citySlug: 'pamplona',
          lat: 4.6, lng: -74.08, claimed: false, token: 'tok2', motivo: 'lejos-de-su-ciudad',
        }],
        '/admin/municipalities': [{ slug: 'pamplona', name: 'Pamplona' }],
        '/admin/businesses': [negocio],
      },
      ['businesses-body', 'biz-q', 'ubicacion-body'],
    );
    fn['loadBusinesses']!();
    await esperar();
    const html = el['ubicacion-body']!.innerHTML;
    expect(html).toContain('Asadero Lejano');
    expect(html).toContain('El punto está lejos de su ciudad');
    expect(html).toContain('/negocio/tok2/ajustes');
    expect(html).not.toContain('undefined');
  });

  it('la venta de licor dice lo que rige ahora, y el rubro del local se corrige ahí mismo', async () => {
    const { fn, el } = montar(
      {
        '/admin/alcohol': [
          { slug: 'pamplona', name: 'Pamplona', pausadoHasta: '2026-12-24T11:00:00Z', motivo: 'elecciones', desde: null, hasta: null, ahora: 'Venta de licor suspendida (elecciones)' },
          { slug: 'cucuta', name: 'Cúcuta', pausadoHasta: null, motivo: null, desde: '10:00', hasta: '23:00', ahora: null },
        ],
        '/admin/municipalities': [{ slug: 'pamplona', name: 'Pamplona' }, { slug: 'cucuta', name: 'Cúcuta' }],
        '/admin/businesses/ubicacion-dudosa': [],
        '/admin/businesses': [{ ...negocio, category: 'LIQUOR' }],
      },
      ['businesses-body', 'biz-q', 'licor-body', 'licor-ciudad'],
    );
    fn['loadBusinesses']!();
    await esperar();
    const licor = el['licor-body']!.innerHTML;
    expect(licor).toContain('Venta de licor suspendida (elecciones)');
    expect(licor).toContain('10:00 a 23:00');
    expect(licor).toContain('Se vende normal');
    expect(licor).toContain('onclick="guardarAlcohol(this.dataset.slug)"');
    const locales = el['businesses-body']!.innerHTML;
    expect(locales).toContain("onchange=\"setBusinessCategory('b1', this)\"");
    expect(locales).toContain('<option value="LIQUOR" selected>Licores</option>');
    expect(licor + locales).not.toContain('undefined');
  });

  it('las cartas mal leídas se listan con su foto y su prueba descargable', async () => {
    const { fn, el } = montar(
      {
        '/admin/carta-reportes': [
          {
            id: 'cr1', businessId: 'b1', negocio: 'Bar La Esquina', photoUrl: '/uploads/carta.jpg',
            tieneOcr: true, filas: 12, comentario: 'Los shots salieron sin precio', createdAt: new Date().toISOString(),
          },
          {
            id: 'cr2', businessId: 'b1', negocio: 'Bar La Esquina', photoUrl: null,
            tieneOcr: false, filas: 0, comentario: null, createdAt: new Date().toISOString(),
          },
        ],
        '/admin/businesses/ubicacion-dudosa': [],
        '/admin/municipalities': [],
        '/admin/businesses': [negocio],
      },
      ['businesses-body', 'biz-q', 'ubicacion-body', 'carta-reportes-body'],
    );
    fn['loadBusinesses']!();
    await esperar();
    const html = el['carta-reportes-body']!.innerHTML;
    expect(html).toContain('Bar La Esquina');
    expect(html).toContain('Los shots salieron sin precio');
    expect(html).toContain('href="/uploads/carta.jpg"');
    expect(html).toContain('sin respuesta del lector');
    expect(html).toContain('onclick="descargarPruebaCarta(this.dataset.id)"');
    expect(html).toContain('data-id="cr1"');
    expect(html).not.toContain('undefined');
  });

  it('los incumplimientos separan «no apareció» de «papeles vencidos»', () => {
    // La columna existe para que un humano decida, no para bloquear: seis por
    // papeles vencidos es un trámite, seis por no aparecer es dejar tirada a
    // seis personas. Sin separarlas, el admin trataría igual al que se le
    // venció el SOAT que al que nunca pensó ir.
    const base = {
      id: 'd1', name: 'Nelson', phone: '+573001112233', status: 'ONLINE',
      isVerified: true, intercityEnabled: true, totalTrips: 12, vehicle: 'Mazda 2',
      lastSeenAt: new Date().toISOString(), kycStatus: 'VERIFIED', hasSelfie: false,
      selfieUrl: null, backgroundStatus: 'CLEAR', fraudFlags: 0, rating: 4.8,
      complianceStatus: 'CLEAR', blockedReason: null, citySlug: 'pamplona',
    };
    const { fn, el } = montar(
      {
        '/admin/drivers': [
          { ...base, id: 'd1', name: 'Falta', noShows: 3, noShowsSinSenal: 2 },
          { ...base, id: 'd2', name: 'Limpio', noShows: 0, noShowsSinSenal: 0 },
        ],
      },
      ['drivers-body'],
    );
    fn['loadDrivers']!();
    return esperar().then(() => {
      const html = el['drivers-body']!.innerHTML;
      expect(html).toContain('Falta');
      expect(html).toContain('Limpio');
      // El desglose va en el title, que es donde lo lee el admin al pasar por
      // encima del número.
      expect(html).toContain('2 sin aparecer');
      expect(html).toContain('1 por documentos');
      expect(html).not.toContain('undefined');
    });
  });

  it('el diagnóstico pinta el push con su cobertura de tokens', async () => {
    // El bloque del push es nuevo: si el panel leyera una clave que el DTO no
    // trae, `esc()` la convierte en un hueco en BLANCO —no en «undefined»— y
    // el recuento de texto no lo ve. Por eso se comprueba el contenido.
    const diag = {
      uploads: { mode: 's3-r2', write: 'ok', publicRead: 'ok', veredicto: 'Todo bien', config: 'bucket=zipa' },
      sms: { mode: 'twilio', check: 'ok', veredicto: 'SMS reales' },
      push: {
        mode: 'firebase', conductores: '6/10', clientes: '25/40',
        envios: '50 enviados · 4 sin token · 0 fallidos',
        ultimoError: null,
        veredicto: '4 conductor(es) sin token: a esos no les llega ningún aviso.',
      },
      huerfanos: { total: 12, detalle: '12 documento(s) de conductor. Hay que volver a pedirlos.' },
    };
    const { fn, el } = montar({ '/admin/diagnostics': diag }, ['diagnostics']);
    fn['loadDiagnostics']!();
    await esperar();
    const html = el['diagnostics']!.innerHTML;
    expect(html).toContain('6/10');
    expect(html).toContain('sin token');
    expect(html).toContain('12 documento(s)');
    expect(html).not.toContain('undefined');
  });

  it('sin archivos perdidos no se pinta esa fila', async () => {
    const diag = {
      uploads: { mode: 's3-r2', write: 'ok', publicRead: 'ok', veredicto: 'ok', config: '' },
      sms: { mode: 'twilio', check: 'ok', veredicto: 'ok' },
      push: { mode: 'firebase', conductores: '10/10', clientes: '5/5', envios: '0', ultimoError: null, veredicto: 'Push operativo' },
      huerfanos: { total: 0, detalle: 'Ningún archivo apunta al disco efímero.' },
    };
    const { fn, el } = montar({ '/admin/diagnostics': diag }, ['diagnostics']);
    fn['loadDiagnostics']!();
    await esperar();
    expect(el['diagnostics']!.innerHTML).not.toContain('Archivos perdidos');
  });

  it('la columna «¿Puede trabajar?» dice NO y ofrece Habilitar', async () => {
    // Es la respuesta directa a «¿por qué este conductor no recibe viajes?».
    // El botón se genera con comillas escapadas dentro de una cadena de
    // TypeScript: si el escape está mal, el panel revienta al pulsarlo y eso
    // solo se ve ejecutándolo.
    const base = {
      id: 'd9', name: 'Bloqueado', phone: '+573007778899', status: 'OFFLINE',
      isVerified: false, intercityEnabled: false, rating: null, totalTrips: 0,
      vehicle: 'Spark', lastSeenAt: null, kycStatus: 'IN_REVIEW', hasSelfie: true,
      selfieUrl: null, backgroundStatus: 'UNCHECKED', fraudFlags: 0,
      complianceStatus: 'CLEAR', blockedReason: null, citySlug: 'pamplona',
      noShows: 0, noShowsSinSenal: 0,
      motivoBloqueo: 'Estamos revisando tu identidad.',
    };
    const { fn, el } = montar({ '/admin/drivers': [base] }, ['drivers-body']);
    fn['loadDrivers']!();
    await esperar();
    const html = el['drivers-body']!.innerHTML;
    expect(html).toContain('⛔ No');
    expect(html).toContain('Estamos revisando tu identidad.');
    // El onclick tiene que salir con comillas REALES, no con la barra.
    expect(html).toContain("habilitar('d9')");
    expect(html).not.toContain('undefined');
  });

  it('a quien puede trabajar NO se le ofrece habilitar', async () => {
    const base = {
      id: 'd10', name: 'Al dia', phone: '+573001112233', status: 'ONLINE',
      isVerified: true, intercityEnabled: true, rating: 4.9, totalTrips: 30,
      vehicle: 'Mazda', lastSeenAt: new Date().toISOString(), kycStatus: 'VERIFIED',
      hasSelfie: true, selfieUrl: null, backgroundStatus: 'CLEAR', fraudFlags: 0,
      complianceStatus: 'CLEAR', blockedReason: null, citySlug: 'pamplona',
      noShows: 0, noShowsSinSenal: 0,
      motivoBloqueo: null,
    };
    const { fn, el } = montar({ '/admin/drivers': [base] }, ['drivers-body']);
    fn['loadDrivers']!();
    await esperar();
    const html = el['drivers-body']!.innerHTML;
    expect(html).toContain('✅ Sí');
    expect(html).not.toContain('habilitar(');
  });

  it('y con nota la sigue mostrando', async () => {
    const base = {
      id: 'd2', name: 'Marta', phone: '+573004445566', status: 'ONLINE',
      isVerified: true, intercityEnabled: false, totalTrips: 12, vehicle: 'Spark',
      lastSeenAt: new Date().toISOString(), kycStatus: 'VERIFIED', hasSelfie: false,
      selfieUrl: null, backgroundStatus: 'CLEAR', fraudFlags: 0,
      complianceStatus: 'CLEAR', blockedReason: null, citySlug: 'pamplona',
      noShows: 0, noShowsSinSenal: 0,
    };
    const { fn, el } = montar(
      { '/admin/drivers': [{ ...base, rating: 4.6 }] },
      ['drivers-body'],
    );
    fn['loadDrivers']!();
    await esperar();
    expect(el['drivers-body']!.innerHTML).toContain('4.60');
  });
});

/**
 * El panel filtrado por plaza.
 *
 * Filtrar por ciudad tiene una forma concreta de mentir: los números que NO
 * saben de plazas (los pagos, el SOS) llegan en `null`, y si el panel los
 * imprimiera con su formateador de siempre saldría «$0» y «0» — o sea, una
 * ciudad que parece muerta cuando lo único cierto es que ese dato no está
 * repartido por ciudades. Eso solo se ve ejecutando.
 */
describe('el panel por plaza', () => {
  interface ElementoFalso { style: Record<string, string>; innerHTML: string; value: string; disabled: boolean }

  const almacen = () => {
    const datos: Record<string, string> = {};
    return {
      getItem: (k: string) => datos[k] ?? null,
      setItem: (k: string, v: string) => { datos[k] = v; },
      removeItem: (k: string) => { delete datos[k]; },
    };
  };

  function montar(respuestas: Record<string, unknown>, ids: string[]) {
    const el: Record<string, ElementoFalso> = {};
    for (const id of ids) el[id] = { style: {}, innerHTML: '', value: '', disabled: false };
    const pedidas: string[] = [];
    const documentoFalso = {
      getElementById: (id: string) => el[id] ?? null,
      querySelector: () => null,
      querySelectorAll: () => [] as unknown[],
    };
    const fetchFalso = (path: string) => {
      pedidas.push(path);
      const clave = Object.keys(respuestas).find((k) => path.startsWith(k));
      return Promise.resolve({
        ok: clave !== undefined,
        status: clave !== undefined ? 200 : 404,
        json: () => Promise.resolve(
          clave !== undefined
            ? { success: true, data: respuestas[clave] }
            : { success: false, error: 'ruta no simulada: ' + path },
        ),
      });
    };
    const crear = new Function(
      'document', 'window', 'fetch', 'localStorage', 'sessionStorage', 'setTimeout',
      `${PANEL_JS}\n; return { loadMetrics, cargarPlazas, cambiarPlaza, oGuion, qPlaza,
         plaza: () => PLAZA, ponerCiudadAdmin: (c) => { ADMIN_CITY = c; } };`,
    ) as (...a: unknown[]) => Record<string, (...a: unknown[]) => unknown>;
    const fn = crear(documentoFalso, {}, fetchFalso, almacen(), almacen(), () => 0);
    return { fn, el, pedidas };
  }

  const esperar = () => new Promise((r) => setImmediate(r));

  const metricasDePlaza = {
    ciudad: 'pamplona',
    trips: { todayRequested: 4, todayCompleted: 3, todayCancelled: 1, last7dCompleted: 9, activeNow: 1 },
    // Los dos que no saben de plazas.
    money: { todayGmv: 42000, todayCommission: 6300, paymentsApprovedToday: null },
    drivers: { total: 5, verified: 4, onlineNow: 2, pendingDocuments: 0, unverifiedOperatingNow: 0 },
    stuck: { total: 0, viaje: 0, mandado: null, pedido: null, intermunicipal: null, desdeMin: 6 },
    orphaned: { total: 0, desdeMin: 45 },
    pilot: { active: false, expired: false, until: null, daysLeft: null },
    users: { total: 7, newToday: 1, porViajes: true },
    safety: { sosLast24h: null },
  };

  const domMetricas = [
    'metrics-grid', 'stuck-warn', 'pilot-warn', 'neg-dias', 'negocio', 'plaza',
    // El bloque de reservas se pinta en la misma pasada que las cifras del
    // piloto: sin su contenedor, `loadNegocio` reventaría al terminar.
    'reservas-metricas',
  ];

  it('«no se sabe» se escribe «—», y el cero sigue siendo cero', () => {
    const { fn } = montar({}, []);
    const oGuion = fn['oGuion'] as (v: unknown, f?: (x: unknown) => string) => string;
    expect(oGuion(null)).toBe('—');
    expect(oGuion(undefined)).toBe('—');
    expect(oGuion(0)).toBe('0');
    expect(oGuion(null, () => '$0')).toBe('—');
  });

  it('las cifras de reservas: la tasa va con su muestra y se calla si es diminuta', async () => {
    // Antes no había UNA sola cifra sobre reservas en el panel. Y el riesgo al
    // añadirlas es el de siempre: un porcentaje redondo sobre tres casos se lee
    // como una conclusión.
    const { fn, el } = montar(
      {
        // OJO: el stub casa por `startsWith` en orden de inserción, así que las
        // rutas MÁS ESPECÍFICAS van primero o `/admin/metrics` se las come.
        '/admin/metrics/reservas': {
          creadas: 40, apartadas: 30, cumplidas: 25, canceladas: 4,
          incumplidas: 5, incumplidasSinSenal: 4, incumplidasDocumentos: 1,
          tasaApartado: { parte: 30, total: 40, pct: 75, fiable: true },
          tasaCumplimiento: { parte: 25, total: 30, pct: 83.3, fiable: true },
          tasaIncumplimiento: { parte: 3, total: 3, pct: null, fiable: false },
          medianaMinutosHastaApartar: 12,
        },
        '/admin/metrics/negocio': {},
        '/admin/metrics': metricasDePlaza,
      },
      domMetricas,
    );
    fn['loadMetrics']!();
    await esperar();
    const html = el['reservas-metricas']!.innerHTML;
    expect(html).toContain('75 %');
    expect(html).toContain('30 de 40');
    // La muestra diminuta enseña la fracción y avisa, no un porcentaje.
    expect(html).toContain('3 de 3');
    expect(html).toContain('muy pocas');
    expect(html).toContain('12 min');
    expect(html).toContain('4'); // los que no aparecieron
    expect(html).not.toContain('undefined');
    expect(html).not.toContain('null');
  });

  it('sin reservas en el período se dice, no se pinta una tabla de ceros', async () => {
    const { fn, el } = montar(
      {
        '/admin/metrics/reservas': { creadas: 0 },
        '/admin/metrics/negocio': {},
        '/admin/metrics': metricasDePlaza,
      },
      domMetricas,
    );
    fn['loadMetrics']!();
    await esperar();
    expect(el['reservas-metricas']!.innerHTML).toContain('Nadie ha reservado');
  });

  it('los datos que no saben de plazas NO se pintan como cero', async () => {
    const { fn, el } = montar({ '/admin/metrics': metricasDePlaza, '/admin/metrics/negocio': {} }, domMetricas);
    fn['loadMetrics']!();
    await esperar();
    const html = el['metrics-grid']!.innerHTML;
    expect(html).toContain('Pagos Wompi hoy');
    expect(html).not.toContain('$0');
    // El GMV de la plaza sí es un número y se pinta.
    expect(html).toContain('42.000');
    // Y «usuarios» cambia de nombre: con plaza no son los registrados.
    expect(html).toContain('Pasajeros con viajes aquí');
    expect(html).not.toContain('undefined');
  });

  it('la plaza elegida viaja en TODAS las consultas', async () => {
    const ciudades = [
      { slug: 'pamplona', name: 'Pamplona', department: 'N. de Santander', lat: 7.3, lng: -72.6, zone: null, commissionRate: null },
      { slug: 'cucuta', name: 'Cúcuta', department: 'N. de Santander', lat: 7.9, lng: -72.5, zone: null, commissionRate: null },
    ];
    const { fn, el, pedidas } = montar(
      { '/admin/municipalities': ciudades, '/admin/metrics': metricasDePlaza, '/admin/metrics/negocio': {} },
      domMetricas,
    );
    await fn['cargarPlazas']!();
    el['plaza']!.value = 'cucuta';
    // `cambiarPlaza` repinta la pestaña activa; sin pestaña activa no hay nada
    // que recargar, así que se llama a la carga directamente después.
    fn['cambiarPlaza']!();
    fn['loadMetrics']!();
    await esperar();
    expect(fn['plaza']!()).toBe('cucuta');
    expect(pedidas.some((p) => p === '/admin/metrics?ciudad=cucuta')).toBe(true);
    // La de negocio ya lleva `?dias=`: el separador tiene que ser «&» o la
    // petición saldría malformada y el filtro se perdería en silencio.
    expect(pedidas.some((p) => p.includes('/admin/metrics/negocio?dias=') && p.includes('&ciudad=cucuta'))).toBe(true);
  });

  it('un admin atado a su ciudad no puede elegir otra', async () => {
    const ciudades = [
      { slug: 'pamplona', name: 'Pamplona', department: 'N. de Santander', lat: 7.3, lng: -72.6, zone: null, commissionRate: null },
      { slug: 'cucuta', name: 'Cúcuta', department: 'N. de Santander', lat: 7.9, lng: -72.5, zone: null, commissionRate: null },
    ];
    const { fn, el } = montar({ '/admin/municipalities': ciudades }, ['plaza']);
    fn['ponerCiudadAdmin']!('cucuta');
    await fn['cargarPlazas']!();
    expect(el['plaza']!.disabled).toBe(true);
    expect(el['plaza']!.innerHTML).toContain('Cúcuta');
    expect(el['plaza']!.innerHTML).not.toContain('Pamplona');
    expect(el['plaza']!.innerHTML).not.toContain('Toda la plataforma');
    expect(fn['plaza']!()).toBe('cucuta');
  });
});


// ─────────────────────────────────────────────────────────────────────────────
// La tabla de alertas de ruta, con el botón de pánico dentro.
//
// El SOS escribía solo en `emergency_events` —que se mira a mano— y la tabla
// que la flota y el admin sí refrescan no lo veía nunca. Ahora entra como una
// alerta más, y eso significa que el panel tiene que saber pintarla: un `kind`
// sin etiqueta sale como su slug crudo, y una emergencia pintada igual que un
// «llegando a destino» se pierde entre las demás.
describe('el panel pintando el botón de pánico', () => {
  interface ElementoFalso { style: { display: string }; innerHTML: string; value: string }
  const almacen = () => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} });

  function montar(alertas: unknown[]) {
    const el: Record<string, ElementoFalso> = {
      'alerts-body': { style: { display: '' }, innerHTML: '', value: '' },
    };
    const documentoFalso = {
      getElementById: (id: string) => el[id] ?? null,
      querySelectorAll: () => [] as unknown[],
    };
    const fetchFalso = () => Promise.resolve({
      ok: true, status: 200,
      json: () => Promise.resolve({ success: true, data: alertas }),
    });
    const crear = new Function(
      'document', 'window', 'fetch', 'localStorage', 'sessionStorage', 'setTimeout',
      `${PANEL_JS}\n; return { loadAlerts };`,
    ) as (...a: unknown[]) => Record<string, (...a: unknown[]) => unknown>;
    const fn = crear(documentoFalso, {}, fetchFalso, almacen(), almacen(), () => 0);
    return { fn, el };
  }

  const esperar = () => new Promise((r) => setImmediate(r));

  const sos = {
    id: 'al1', at: '2026-10-26T01:00:00.000Z', kind: 'sos',
    driverId: 'd1', driverName: 'Nelson Prada', operatorId: null,
    serviceKind: 'trip', serviceId: 'trip-abcdef12',
    detail: 'El PASAJERO apretó el botón de pánico · https://maps.google.com/?q=7.37,-72.64',
    passengerResponse: null,
  };

  it('la nombra en palabras, no con el slug', async () => {
    const { fn, el } = montar([sos]);
    fn['loadAlerts']!();
    await esperar();
    expect(el['alerts-body']!.innerHTML).toContain('BOTÓN DE PÁNICO');
    expect(el['alerts-body']!.innerHTML).not.toContain('>sos<');
  });

  it('la pinta en rojo aunque nadie haya contestado el «¿Todo bien?»', async () => {
    // El resaltado colgaba solo de `passengerResponse === 'ayuda'`, y un SOS no
    // tiene respuesta: la fila más grave de la tabla salía en blanco.
    const { fn, el } = montar([sos]);
    fn['loadAlerts']!();
    await esperar();
    expect(el['alerts-body']!.innerHTML).toContain('#fef2f2');
  });

  it('una detención normal sigue sin resaltarse', async () => {
    const { fn, el } = montar([{ ...sos, kind: 'stall', detail: 'Quieto 12 min' }]);
    fn['loadAlerts']!();
    await esperar();
    expect(el['alerts-body']!.innerHTML).toContain('Detención');
    expect(el['alerts-body']!.innerHTML).not.toContain('#fef2f2');
  });
});

/**
 * Lo que se añadió al panel para poder ACTUAR: la lista de servicios colgados,
 * borrar cuentas, vehículos y negocios, y las tablas que caben en un celular.
 * Se ejecuta el JS del panel: leer el fuente no basta, ahí `\\'` es correcto.
 */
describe('el panel actuando sobre lo que muestra', () => {
  interface ElementoFalso { style: { display: string }; innerHTML: string; value: string; textContent: string }
  const almacen = () => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const esperar = () => new Promise((r) => setImmediate(r));

  function montar(respuestas: Record<string, unknown>, ids: string[]) {
    const el: Record<string, ElementoFalso> = {};
    for (const id of ids) el[id] = { style: { display: '' }, innerHTML: '', value: '', textContent: '' };
    const documentoFalso = {
      getElementById: (id: string) => el[id] ?? null,
      querySelectorAll: () => [] as unknown[],
      createElement: () => ({ className: '', appendChild: () => {} }),
    };
    const fetchFalso = (path: string) => {
      const clave = Object.keys(respuestas).find((k) => path.startsWith(k));
      return Promise.resolve({
        ok: clave !== undefined,
        status: clave !== undefined ? 200 : 404,
        json: () => Promise.resolve(
          clave !== undefined
            ? { success: true, data: respuestas[clave] }
            : { success: false, error: 'ruta no simulada: ' + path },
        ),
      });
    };
    const crear = new Function(
      'document', 'window', 'fetch', 'localStorage', 'sessionStorage', 'setTimeout',
      `${PANEL_JS}\n; return { verAtascados, loadDrivers, loadBusinesses, buscarClientes, verVehiculos, etiquetarTablas, minutosLegibles, loadCampanas, loadEnCurso, loadNoRecibidos, loadComisiones, loadTarifaDomicilio, filaPasaFiltro, columnasFiltrables, normalizarFiltro, loadServicios, loadRegistrados, verFicha, cargarAvisos, loadCancelados, loadAvisoAlcance, plantillaGrupo, pintarAvisoAlcance };`,
    ) as (...a: unknown[]) => Record<string, (...a: unknown[]) => unknown>;
    const fn = crear(documentoFalso, {}, fetchFalso, almacen(), almacen(), () => 0);
    return { fn, el, documentoFalso };
  }

  it('la lista de atascados pinta lo que el servidor manda (no «Ya no queda ninguno»)', async () => {
    // EL DEFECTO: api() ya devuelve el arreglo y la lista leía r.data, así que
    // el aviso decía «12 servicios sin conductor» y la lista, que ninguno.
    const { fn, el } = montar({
      '/admin/stuck': [{
        tipo: 'mandado', id: 'e1', ref: 'MD-1', cliente: 'Ana', telefono: '+573001112233',
        minutos: 1500, detalle: 'Acetaminofén',
      }],
    }, ['atascados-lista']);
    fn['verAtascados']!();
    await esperar();
    const html = el['atascados-lista']!.innerHTML;
    expect(html).not.toContain('Ya no queda ninguno');
    expect(html).toContain('Ana');
    expect(html).toContain("cancelarAtascado('mandado','e1')");
    expect(html).toContain('1 día 1 h');
  });

  it('«En curso» enseña el código y apaga «Liberar» cuando ya recogió', async () => {
    const base = {
      conductor: { id: 'd1', nombre: 'Steve', telefono: '+573001112233' },
      cliente: { nombre: 'Ana', telefono: '+573009998877' }, minutos: 30, motivoNoCancelar: null,
    };
    const { fn, el } = montar({
      '/admin/servicios-en-curso': [
        {
          ...base, tipo: 'order', nombre: 'Pedido', id: 'o1', ref: 'NX-7754', estado: 'IN_TRANSIT',
          estadoLegible: 'Llevando el pedido', detalle: "D'Luis → Calle 5",
          codigos: [{ etiqueta: 'Código de entrega', valor: '4821', quienLoDa: 'el cliente' }],
          motivoNoLiberar: 'El repartidor ya recogió el pedido: no se puede pasar a otro.',
        },
        {
          ...base, tipo: 'errand', nombre: 'Mandado', id: 'e1', ref: 'MD-1', estado: 'ACCEPTED',
          estadoLegible: 'Va a comprar', detalle: 'Acetaminofén', codigos: [], motivoNoLiberar: null,
        },
      ],
    }, ['encurso-body', 'encurso-q']);
    fn['loadEnCurso']!();
    await esperar();
    const html = el['encurso-body']!.innerHTML;
    expect(html).toContain('4821');
    expect(html).toContain('lo da el cliente');
    // El pedido ya recogido: «Liberar» apagado y con el porqué a la vista.
    expect(html).toMatch(/<button class="btn-sm" disabled title="El repartidor ya recogió[^"]*"[^>]*>Liberar/);
    // El mandado sin recoger: se puede liberar, por data-* (sin texto en el onclick).
    expect(html).toContain('data-tipo="errand" data-id="e1" data-ref="MD-1" onclick="liberarEnCurso(this)"');
    expect(html).toContain('No necesita código');
    expect(html).not.toMatch(/onclick="[^"]*D&#39;Luis/);
  });

  it('dice el tiempo de espera en palabras', () => {
    const { fn } = montar({}, []);
    const t = fn['minutosLegibles'] as (m: number) => string;
    expect(t(45)).toBe('45 min');
    expect(t(125)).toBe('2 h 5 min');
    expect(t(1500)).toBe('1 día 1 h');
  });

  it('cada conductor tiene «Vehículos» y «Eliminar», y un apóstrofo no rompe el botón', async () => {
    const conductor = {
      id: 'd1', name: "Asadero D'Luis", phone: '+573001112233', status: 'ONLINE',
      isVerified: true, intercityEnabled: true, totalTrips: 0, vehicle: null, rating: null,
      lastSeenAt: null, kycStatus: 'PENDING', hasSelfie: false, selfieUrl: null,
      backgroundStatus: 'UNCHECKED', fraudFlags: 0, complianceStatus: 'CLEAR',
      blockedReason: null, citySlug: null, noShows: 0, noShowsSinSenal: 0, motivoBloqueo: null,
    };
    const { fn, el } = montar({ '/admin/drivers': [conductor] }, ['drivers-body']);
    fn['loadDrivers']!();
    await esperar();
    const html = el['drivers-body']!.innerHTML;
    expect(html).toContain("eliminarConductor('d1', this.dataset.nombre)");
    expect(html).toContain("verVehiculos('d1', this.dataset.nombre)");
    // El nombre va escapado en el atributo y NUNCA dentro del JS del onclick:
    // ahí `&#39;` se vuelve comilla antes de ejecutarse y cierra la cadena.
    expect(html).toContain('data-nombre="Asadero D&#39;Luis"');
    expect(html).not.toMatch(/onclick="[^"]*D&#39;Luis/);
  });

  it('un negocio sin pedidos se puede eliminar; uno con pedidos no ofrece el botón', async () => {
    const base = {
      ownerName: 'D', category: 'RESTAURANT', address: 'Calle 5', phone: '+57300', isOpen: true,
      acceptingOrders: true, products: 1, portalPath: '/negocio/t', claimed: true,
      unpaidSince: null, createdAt: '2026-01-01T00:00:00.000Z',
    };
    const { fn, el } = montar({
      '/admin/businesses': [
        { ...base, id: 'b1', name: 'Vacío', orders: 0 },
        { ...base, id: 'b2', name: 'Con ventas', orders: 30 },
      ],
    }, ['businesses-body', 'biz-q']);
    fn['loadBusinesses']!();
    await esperar();
    const html = el['businesses-body']!.innerHTML;
    expect(html).toContain("eliminarNegocio('b1', this.dataset.nombre)");
    expect(html).not.toContain("eliminarNegocio('b2'");
  });

  it('buscar clientes encuentra a cualquiera y ofrece eliminar', async () => {
    const { fn, el } = montar({
      '/admin/clients/buscar': [{ id: 'u1', name: 'Ana', phone: '+57300', email: null, createdAt: '2026-01-01T00:00:00.000Z', viajes: 3 }],
    }, ['cli-q', 'clientes-buscados', 'clientes-buscados-body']);
    fn['buscarClientes']!();
    await esperar();
    const html = el['clientes-buscados-body']!.innerHTML;
    expect(el['clientes-buscados']!.style.display).toBe('block');
    expect(html).toContain('Ana');
    expect(html).toContain("eliminarCliente('u1', this.dataset.nombre)");
  });

  it('«Registrados» lista a todos con sus cifras y su botón de ficha', async () => {
    const { fn, el } = montar({
      '/admin/registrados': {
        clientes: 120, conductores: 34, clientesNuevos: 9, conductoresNuevos: 2, total: 120, pagina: 1, porPagina: 50,
        filas: [{
          tipo: 'cliente', id: 'u1', name: "Ana D'Luis", phone: null, email: 'ana@x.co', vehiculo: null,
          createdAt: '2026-01-01T00:00:00.000Z', estado: 'Google', servicios: 0, ciudad: null,
        }],
      },
    }, ['reg-tipo', 'reg-q', 'reg-cifras', 'reg-head', 'reg-body', 'reg-paginas', 'reg-ficha']);
    fn['loadRegistrados']!();
    await esperar();
    expect(el['reg-cifras']!.innerHTML).toContain('120');
    expect(el['reg-cifras']!.innerHTML).toContain('34');
    expect(el['reg-head']!.innerHTML).toContain('Entra con');
    const html = el['reg-body']!.innerHTML;
    expect(html).toContain('data-tipo="cliente" data-id="u1" onclick="verFicha(this)"');
    expect(html).not.toMatch(/undefined|null|onclick="[^"]*D&#39;Luis/);
    expect(el['reg-paginas']!.innerHTML).toContain('Página 1 de 3');
    expect(el['reg-paginas']!.innerHTML).toContain('paginaRegistrados(2)');
  });

  it('cancelados: motivo, espera y cómo llamar, sin romper con lo que falta', async () => {
    const base = { tipo: 'errand', servicio: 'Compra', pedido: '2026-12-29T18:00:00.000Z', detalle: 'BETO', minutos: 6, motivo: 'no_espero', motivoLegible: 'Se cansó de esperar conductor', conductor: 'No le salió a ningún conductor' };
    const { fn, el } = montar({
      '/admin/cancelados': {
        dias: 7, total: 36, personas: 21, faltoConductor: 30, sinMandados: false,
        porMotivo: [{ motivo: 'no_espero', nombre: 'Se cansó de esperar conductor', total: 28 }],
        filas: [
          { ...base, ref: 'MD-1', cliente: { id: 'u1', nombre: "Ana D'Luis", telefono: '+573001112233', ciudad: 'Pamplona' } },
          { ...base, ref: 'MD-2', cliente: { id: 'u2', nombre: null, telefono: null, ciudad: null } },
          { ...base, ref: 'MD-3', cliente: null },
        ],
      },
    }, ['cancelados-dias', 'cancelados-cifras', 'cancelados-body']);
    fn['loadCancelados']!();
    await esperar();
    expect(el['cancelados-cifras']!.innerHTML).toMatch(/36.*21 personas.*30.*Por falta de conductor/);
    const html = el['cancelados-body']!.innerHTML;
    expect(html).toContain('href="tel:+573001112233"');
    expect(html).toContain('https://wa.me/573001112233');
    expect(html.match(/Llamar/g)).toHaveLength(1); // solo quien dejó teléfono
    expect(html).toContain('No dejó teléfono');
    expect(html).toContain('6 min');
    expect(html).toContain('No le salió a ningún conductor');
    expect(html).toContain('data-tipo="cliente" data-id="u1" onclick="verFichaDesde(this)"');
    expect(html).not.toMatch(/undefined|null|NaN/);
  });

  it('el uso de los clientes: lo que no se ha medido no sale como cero', async () => {
    const uso = {
      total: 1144, midiendoDesde: null, abrieron7: 0, pidieron: 229, completaron: 40, conNotificaciones: 749, conCorreo: 900, conCiudad: 229,
      ciudades: [{ nombre: 'Pamplona', pidieron: 225, completaron: 39, abrieron: 0 }],
      masPiden: [{ id: 'u1', nombre: "Kevin D'Luis", telefono: null, pedidos: 40, recibidos: 5 }],
      cuentasDePrueba: [{ id: 'u9', nombre: null, telefono: '+573000000000' }],
    };
    const { fn, el } = montar({
      '/admin/registrados': { clientes: 1144, conductores: 36, clientesNuevos: 0, conductoresNuevos: 0, total: 0, pagina: 1, porPagina: 50, filas: [] },
      '/admin/uso-clientes': uso,
    }, ['reg-tipo', 'reg-q', 'reg-cifras', 'reg-head', 'reg-body', 'reg-paginas', 'reg-ficha', 'reg-uso']);
    fn['loadRegistrados']!();
    await esperar();
    const html = el['reg-uso']!.innerHTML;
    expect(html).toContain('229 de 1144');
    expect(html).toContain('<div class="v">—</div><div class="l">Abrieron la app desde hoy');
    expect(html).toContain('<td>Pamplona</td><td>225</td><td>39</td><td>—</td>');
    expect(html).toContain('data-id="u1" data-prueba="1" onclick="marcarPrueba(this)"');
    expect(html).toContain('data-id="u9" data-prueba="" onclick="marcarPrueba(this)"');
    expect(html).not.toMatch(/undefined|null|NaN/);
  });

  it('la ficha pinta datos, vehículos, documentos y servicios sin «undefined»', async () => {
    const { fn, el } = montar({
      '/admin/registrados/conductor/d1': {
        tipo: 'conductor', id: 'd1', name: 'Steve', phone: '+573001112233', fotoUrl: null, createdAt: '2026-01-01T00:00:00.000Z',
        datos: [{ etiqueta: 'Documento', valor: 'CC 1090' }],
        conteos: [{ servicio: 'Pedidos', total: 7 }],
        servicios: [{
          servicio: 'Pedido', ref: 'NX-1', fecha: '2026-01-02T00:00:00.000Z', estado: 'Entregado',
          detalle: '<script>x', valor: null, con: null,
        }],
        vehiculos: [{ nombre: 'Yamaha FZ 2020 · Negro', placa: 'ABC12D', tipo: 'MOTO', activo: false }],
        documentos: [{ nombre: 'SOAT vigente', estado: 'Aprobado', vence: '2027-01-01', url: 'https://x/y.png' }],
      },
    }, ['reg-ficha']);
    fn['verFicha']!({ dataset: { tipo: 'conductor', id: 'd1' } });
    await esperar();
    const html = el['reg-ficha']!.innerHTML;
    for (const t of ['Steve', 'CC 1090', 'ABC12D', '(desactivado)', 'SOAT vigente', 'Pedidos: 7', 'NX-1', '<th>Cliente</th>']) {
      expect(html).toContain(t);
    }
    expect(html).toContain('&lt;script&gt;x');
    expect(html).not.toMatch(/undefined|null/);
  });

  it('un vehículo con viajes se DESACTIVA (el botón lo dice); uno sin viajes se elimina', async () => {
    const v = { type: 'TAXI', brand: 'Kia', model: 'Rio', color: 'Blanco', year: 2021, isActive: true };
    const { fn, el } = montar({
      '/admin/drivers/d1/vehicles': [
        { ...v, id: 'v1', plate: 'AAA111', viajes: 0 },
        { ...v, id: 'v2', plate: 'BBB222', viajes: 7 },
      ],
    }, ['vehiculos-panel', 'vehiculos-titulo', 'vehiculos-body']);
    fn['verVehiculos']!('d1', 'Nelson');
    await esperar();
    const html = el['vehiculos-body']!.innerHTML;
    expect(html).toMatch(/eliminarVehiculo\('v1', this\.dataset\.nombre\)">Eliminar/);
    expect(html).toMatch(/eliminarVehiculo\('v2', this\.dataset\.nombre\)">Desactivar/);
  });

  it('los avisos que se ven en la app se listan y se pueden quitar', async () => {
    const { fn, el } = montar({
      '/admin/avisos': [{
        id: 'av1', titulo: "Domicilio a $5.000 <b>", cuerpo: 'En toda Pamplona', publico: 'sin_recibir',
        fecha: '2026-12-29T23:00:00Z', hasta: '2027-01-05T23:00:00Z',
      }],
    }, ['avisos-body']);
    fn['cargarAvisos']!();
    await esperar();
    const html = el['avisos-body']!.innerHTML;
    expect(html).toContain('Domicilio a $5.000 &lt;b&gt;');
    expect(html).toContain('data-id="av1" onclick="quitarAvisoApp(this.dataset.id)"');
    expect(html).toContain('<td>Pidieron y no recibieron</td>');
    expect(html).not.toContain('undefined');
  });

  it('el aviso a un grupo dice a cuántos les llega y sugiere su texto', async () => {
    const alcance = {
      pasajeros: 700, conductores: 20, plantilla: { titulo: 'Nueva versión', cuerpo: 'Actualiza' },
      grupos: { nunca_pidio: { total: 900, conAvisos: 550 }, sin_recibir: { total: 190, conAvisos: 120 }, ya_clientes: { total: 40, conAvisos: 30 } },
      plantillas: { nunca_pidio: { titulo: 'Tu primer domicilio', cuerpo: 'Pide' } },
    };
    const { fn, el } = montar({ '/admin/aviso-masivo/alcance': alcance },
      ['aviso-publico', 'aviso-alcance', 'aviso-sugerido', 'aviso-actualizar', 'aviso-titulo', 'aviso-cuerpo']);
    el['aviso-publico']!.value = 'nunca_pidio';
    fn['loadAvisoAlcance']!();
    await esperar();
    expect(el['aviso-alcance']!.textContent).toContain('Son 900 clientes; 550');
    fn['plantillaGrupo']!();
    expect(el['aviso-titulo']!.value).toBe('Tu primer domicilio');
    el['aviso-publico']!.value = 'todos';
    fn['pintarAvisoAlcance']!();
    expect(el['aviso-alcance']!.textContent).toContain('720 teléfonos');
    expect(el['aviso-sugerido']!.style.display).toBe('none');
  });

  it('las campañas se listan con sus fechas, sus inscritos y botones que funcionan', async () => {
    const { fn, el } = montar({
      '/admin/campanas': [
        {
          id: 'camp1', title: 'Burger Show', subtitle: 'Especiales del 27 al 3', citySlug: 'pamplona',
          desde: '2026-11-27', hasta: '2026-12-03', icon: 'hamburguesas', color: '#E53935',
          active: true, estado: 'vigente', productos: 12, locales: 5,
        },
        {
          id: 'camp2', title: 'Pizza Fest', subtitle: null, citySlug: null,
          desde: '2027-01-10', hasta: '2027-01-12', icon: 'pizza', color: null,
          active: false, estado: 'apagada', productos: 0, locales: 0,
        },
      ],
    }, ['campanas-body']);
    fn['loadCampanas']!();
    await esperar();
    const html = el['campanas-body']!.innerHTML;
    expect(html).toContain('Burger Show');
    expect(html).toContain('2026-11-27 → 2026-12-03');
    expect(html).toContain('12 productos · 5 locales');
    expect(html).toContain('En curso');
    expect(html).toContain('Todas');
    // Comillas reales en el onclick: con \' mal escapado el botón no hace nada.
    expect(html).toContain("editarCampana('camp1')");
    expect(html).toContain("encenderCampanaAdmin('camp1', false)");
    expect(html).toContain("encenderCampanaAdmin('camp2', true)");
    expect(html).not.toContain('undefined');
    expect(html).not.toContain('null');
  });

  it('los no recibidos: cobrar, pagado, perdonar y responderle al repartidor, según el estado', async () => {
    const base = {
      tipo: 'order', origen: "Asadero D'Luis", motivo: 'No contesta', nota: null, fecha: '2026-12-28T13:30:00Z',
      compraDeclarada: 25000, compraEsperada: 25000, domicilio: 5000, pagadoEnLinea: false, reciboUrl: '/uploads/r.png',
      distanciaM: 40, lat: 7.37, lng: -72.64, cobroSugerido: 30000, tope: 30000, debe: 0, pagoReferencia: null,
      creditoRepartidor: null, cliente: { nombre: 'Ana', telefono: '+57300', casosAnteriores: 1 },
      repartidor: { nombre: 'Steve', telefono: '+57301' },
    };
    const { fn, el } = montar({
      '/admin/no-recibidos': { porRevisar: 1, casos: [
        { ...base, id: 'r1', ref: 'NX-1', estado: 'REPORTED' },
        { ...base, id: 'r2', ref: 'NX-2', estado: 'OWED', debe: 30000, pagoReferencia: 'Nequi 10:15', creditoRepartidor: 25000 },
        { ...base, id: 'r3', ref: 'NX-3', estado: 'REPORTED', pagadoEnLinea: true, distanciaM: null, lat: null, lng: null, reciboUrl: null },
      ] },
    }, ['norecibidos-body', 'norecibidos-ver']);
    fn['loadNoRecibidos']!();
    await esperar();
    const filas = el['norecibidos-body']!.innerHTML.split('<tr>').slice(1);
    expect(filas).toHaveLength(3);
    expect(filas[0]).toContain('data-accion="cobrar"');
    expect(filas[0]).toContain('data-monto="30000"');
    expect(filas[0]).toContain('data-accion="reconocer"');
    expect(filas[0]).toContain('Ya le pasó 1 vez');
    expect(filas[0]).toContain('Reportó a <strong>40 m</strong>');
    expect(filas[1]).toContain('data-accion="pagado"');
    expect(filas[1]).toContain('Dice que pagó: Nequi 10:15');
    expect(filas[1]).not.toContain('data-accion="reconocer"');
    // Ya había pagado en línea: no se ofrece cobrarle otra vez.
    expect(filas[2]).not.toContain('data-accion="cobrar"');
    expect(filas[2]).toContain('Sin foto del recibo');
    expect(filas.join('')).not.toMatch(/undefined|NaN/);
  });

  it('las comisiones reportadas se pueden aprobar y rechazar; los deudores dicen cuánto toca hoy', async () => {
    const { fn, el } = montar({
      '/admin/comision/pagos': [{
        id: 'c1', driverId: 'd1', driverName: "Jhon O'Neil", driverPhone: '+573001112233', amount: 4500,
        method: 'breb', reference: 'Comprobante 123', proofUrl: null, status: 'REPORTED',
        rejectionReason: null, createdAt: '2026-12-10T13:30:00Z', deudaTotal: 9000,
      }],
      '/admin/comision/deudores': [{
        driverId: 'd2', name: 'Steve', phone: '+573005556677', aPagarHoy: 3000, deudaTotal: 5000, enRevision: 0, fase: 'vencida',
      }],
    }, ['comision-pagos-body', 'comision-deudores-body']);
    fn['loadComisiones']!();
    await esperar();
    const pagos = el['comision-pagos-body']!.innerHTML;
    expect(pagos).toContain('Bre-B');
    expect(pagos).toContain('data-id="c1"');
    expect(pagos).toContain('revisarComision(this, true)');
    expect(pagos).toContain('revisarComision(this, false)');
    const deudores = el['comision-deudores-body']!.innerHTML;
    expect(deudores).toContain('Steve');
    expect(deudores).toContain('VENCIDA');
    // Cobro manual: cobrar, registrar pago y perdonar, con el id en data-* (no dentro del onclick).
    expect(deudores).toContain('data-id="d2"');
    expect(deudores).toContain('data-monto="5000"');
    expect(deudores).toContain('cobrarComision(this)');
    expect(deudores).toContain('pagoComisionAdmin(this, false)');
    expect(deudores).toContain('pagoComisionAdmin(this, true)');
  });

  it('la tarifa de domicilios se pinta con sus tramos y el estado de la lluvia', async () => {
    const { fn, el } = montar({
      '/admin/domicilio/tarifa': {
        porDistancia: true,
        tramos: [{ hastaKm: 2, precio: 4000 }, { hastaKm: null, precio: 10000 }],
        sectores: [{ nombre: 'Cristo Rey', minimo: 11000 }],
        recargos: { noche: 1000, domingo: 1000, lluvia: 1500 },
        lluviaHasta: null,
      },
    }, ['tarifa-dom']);
    fn['loadTarifaDomicilio']!();
    await esperar();
    const html = el['tarifa-dom']!.innerHTML;
    expect(html).toContain('hasta 2 km');
    expect(html).toContain('Cristo Rey');
    expect(html).toContain('apagada');
  });

  it('las tablas se envuelven y cada celda lleva su encabezado (modo tarjeta en el celular)', () => {
    const { fn } = montar({}, []);
    const clases = () => {
      const set = new Set<string>();
      return { add: (c: string) => set.add(c), contains: (c: string) => set.has(c), set };
    };
    const celda = (tag: string, texto: string, colSpan = 1) => {
      const attrs: Record<string, string> = {};
      return {
        tagName: tag, textContent: texto, colSpan, classList: clases(),
        getAttribute: (k: string) => attrs[k] ?? null,
        setAttribute: (k: string, v: string) => { attrs[k] = v; },
        attrs,
      };
    };
    const cab = { children: [celda('TH', 'Nombre'), celda('TH', 'Teléfono'), celda('TH', 'Acciones')], classList: clases() };
    const fila = { children: [celda('TD', 'Ana'), celda('TD', '+57300'), celda('TD', 'botones')], classList: clases() };
    const vacia = { children: [celda('TD', 'Sin datos', 3)], classList: clases() };
    const insertados: unknown[] = [];
    const padre = { classList: clases(), insertBefore: (n: unknown) => insertados.push(n) };
    const tabla = { parentNode: padre, querySelectorAll: () => [cab, fila, vacia] };
    const raiz = { querySelectorAll: () => [tabla] };
    fn['etiquetarTablas']!(raiz);
    expect(insertados.length).toBe(1); // envuelta en .tabla
    expect(cab.classList.set.has('cabecera')).toBe(true);
    expect(fila.children[0]!.attrs['data-label']).toBe('Nombre');
    expect(fila.children[1]!.attrs['data-label']).toBe('Teléfono');
    // Las acciones van a lo ancho y sin rótulo; la fila vacía no se toca.
    expect(fila.children[2]!.classList.set.has('acciones')).toBe(true);
    expect(fila.children[2]!.attrs['data-label']).toBeUndefined();
    expect(vacia.children[0]!.attrs['data-label']).toBeUndefined();
  });

  it('las métricas por servicio pintan cada servicio, el total y «—» sin pedidos', async () => {
    const filaBase = { solicitados: 0, personas: 0, medibles: 0, ofrecidos: 0, aceptados: 0, completados: 0, cancelados: 0, sinConductor: 0, enCurso: 0, valorMovido: 0, ingresoZipa: 0, exito: null, ticket: null };
    const { fn, el } = montar({
      '/admin/metrics/servicios': {
        desde: '2026-12-10T05:00:00Z', hasta: '2026-12-10T20:00:00Z', dias: 1, ciudad: null,
        filas: [
          { ...filaBase, clave: 'taxi', etiqueta: 'Taxi', solicitados: 4, personas: 3, medibles: 4, ofrecidos: 2, aceptados: 2, completados: 2, sinConductor: 1, valorMovido: 16000, ingresoZipa: 1000, exito: 50, ticket: 8000 },
          { ...filaBase, clave: 'domicilios', etiqueta: 'Domicilios de comercios' },
          { ...filaBase, clave: 'mandados', etiqueta: 'Mandados y compras', sinPlaza: true },
        ],
        total: { ...filaBase, clave: 'total', etiqueta: 'Toda la operación', solicitados: 4, completados: 2, exito: 50, valorMovido: 16000, ingresoZipa: 1000, ticket: 8000 },
        serie: [{ dia: '2026-12-10', solicitados: 4, completados: 2 }],
        ofertasDesde: '2026-12-31T15:00:00Z', cuentasDePrueba: 2,
      },
    }, ['srv-body', 'srv-total', 'srv-serie', 'srv-dias', 'srv-nota']);
    await fn['loadServicios']!();
    await esperar();
    const body = el['srv-body']!.innerHTML;
    expect(body).toContain('Taxi');
    expect(body).toContain('50 %');
    expect(body).toContain('Sin solicitudes en este período: Domicilios de comercios.');
    expect(body).toContain('—'); // sin pedidos no hay porcentaje
    expect(body).toContain('No se puede filtrar por ciudad');
    expect(body).toContain('Toda la operación');
    expect(body).toContain('2 de 4');
    expect(body).not.toContain('0 de 0'); // sin medir no es «a nadie»
    expect(el['srv-nota']!.textContent).toContain('2 cuentas de prueba');
    expect(el['srv-total']!.innerHTML).toContain('Ingreso ZIPA');
  });

  it('los filtros de tabla buscan sin tildes y por columna', () => {
    const { fn } = montar({}, []);
    const pasa = fn['filaPasaFiltro']! as (c: string[], e: unknown) => boolean;
    const fila = ['Jesús Antonio Rincón', '+573152606304', 'OFFLINE', 'Sí'];
    expect(pasa(fila, { q: 'jesus rincon', cols: {} })).toBe(true);
    expect(pasa(fila, { q: 'gerson', cols: {} })).toBe(false);
    expect(pasa(fila, { q: '', cols: { 2: 'OFFLINE' } })).toBe(true);
    expect(pasa(fila, { q: '', cols: { 2: 'ONLINE' } })).toBe(false);
    expect(pasa(fila, { q: '', cols: { 3: '' } })).toBe(true); // «todos»
  });

  it('solo se ofrecen para elegir las columnas con pocos valores cortos', () => {
    const { fn } = montar({}, []);
    const cols = fn['columnasFiltrables']! as (t: string[], f: string[][]) => Array<{ titulo: string; valores: string[] }>;
    const titulos = ['Nombre', 'Estado', 'Verificado', 'Acciones'];
    const filas = Array.from({ length: 12 }, (_, i) => [`Conductor ${i}`, i % 2 ? 'ONLINE' : 'OFFLINE', i % 3 ? 'Sí' : 'No', 'Liberar']);
    const r = cols(titulos, filas);
    expect(r.map((c) => c.titulo)).toEqual(['Estado', 'Verificado']); // el nombre tiene 12 valores; acciones no
    expect(r[0]!.valores).toEqual(['OFFLINE', 'ONLINE']);
  });
});
