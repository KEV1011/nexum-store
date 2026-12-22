// ── Las reglas del inventario del local ─────────────────────────────────────
//
// `Product.stock` era un número suelto: se escribía a mano, bajaba con los
// pedidos de la app y nada decía por qué había cambiado. A la semana no
// cuadraba con la estantería y el dueño dejaba de creerle.
//
// Aquí están las decisiones donde un inventario miente sin que se note. Sin
// dependencias: lo que escribe vive en `services/inventario.service.ts`.

/** Se dice al dueño tal cual. */
export class InventarioError extends Error {}

/** Sin mínimo propio, se avisa a partir de aquí. */
export const MINIMO_POR_DEFECTO = 5;

/** Unidades en las que se vende una fracción. Un televisor no se parte. */
const POR_PESO = ['libra', 'kg', 'g', 'litro', 'ml', 'metro'];

export function vendeFracciones(unidad: string | null | undefined): boolean {
  return POR_PESO.includes((unidad ?? '').trim().toLowerCase());
}

/** Tres decimales: sin esto, 0,1 + 0,2 deja existencias de 0,30000000000000004. */
export function redondea(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Un cero de más es el error típico, y aquí descuadra el inventario entero. */
export const CANTIDAD_MAXIMA = 1_000_000;

/**
 * La cantidad que escribió la persona, o el motivo por el que no vale.
 *
 * Acepta la coma decimal («1,5»): es como se escribe aquí.
 */
export function saneaCantidad(
  v: unknown,
  opts: { unidad?: string | null; producto: string; permiteCero?: boolean },
): number {
  const n = typeof v === 'string' ? Number(v.trim().replace(',', '.')) : Number(v);
  if (v === null || v === undefined || v === '' || !Number.isFinite(n)) {
    throw new InventarioError(`Escribe la cantidad de ${opts.producto}.`);
  }
  if (n < 0 || (n === 0 && !opts.permiteCero)) {
    throw new InventarioError(`La cantidad de ${opts.producto} debe ser mayor a cero.`);
  }
  if (n > CANTIDAD_MAXIMA) {
    throw new InventarioError(`Revisa la cantidad de ${opts.producto}: parece tener un cero de más.`);
  }
  if (!Number.isInteger(n) && !vendeFracciones(opts.unidad)) {
    throw new InventarioError(
      `${opts.producto} se cuenta por ${opts.unidad?.trim() || 'unidad'}: escribe un número entero.`,
    );
  }
  return redondea(n);
}

/** Un costo por unidad, o null si no se escribió. Cero es «regalado» y vale. */
export function saneaCosto(v: unknown, producto: string): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100_000_000) {
    throw new InventarioError(`Revisa el costo de ${producto}.`);
  }
  return Math.round(n * 100) / 100;
}

/**
 * El costo promedio después de una compra.
 *
 * Promedio ponderado: si quedan 10 a $1.000 y llegan 10 a $1.200, lo que hay
 * en la estantería vale $1.100 cada una. Quedarse con el último costo haría
 * que una compra cara encareciera de golpe lo que ya se había pagado.
 *
 * Sin costo anterior (o sin existencias) manda el nuevo: promediar con un
 * dato que no se tiene sería inventarlo.
 */
export function costoPromedio(
  hay: number, costoAnterior: number | null, llegan: number, costoNuevo: number | null,
): number | null {
  if (costoNuevo === null) return costoAnterior;
  if (costoAnterior === null || hay <= 0) return costoNuevo;
  return Math.round(((hay * costoAnterior + llegan * costoNuevo) / (hay + llegan)) * 100) / 100;
}

export type EstadoExistencias = 'sin_control' | 'agotado' | 'bajo' | 'bien';

export function estadoDeExistencias(
  stock: number | null, minimo: number | null,
): EstadoExistencias {
  if (stock === null) return 'sin_control';
  if (stock <= 0) return 'agotado';
  return stock <= (minimo ?? MINIMO_POR_DEFECTO) ? 'bajo' : 'bien';
}

/** Cuántas unidades salen por cada una pedida, según las opciones elegidas. */
export function unidadesPorOpciones(
  opciones: ReadonlyArray<{ id: string; stockUnits?: number | null }>,
  elegidas: readonly string[],
): number {
  let f = 1;
  for (const o of opciones) {
    if (elegidas.includes(o.id) && o.stockUnits != null && o.stockUnits > 0) f *= o.stockUnits;
  }
  return redondea(f);
}

/** Días de venta que se miran para decir cuánto alcanza lo que hay. */
export const DIAS_DE_RITMO = 30;
/** Con menos de una semana de datos no se predice: un sábado no es el mes. */
export const DIAS_MINIMOS = 7;

/**
 * Para cuántos días alcanza, al ritmo de venta del último mes. Null sin ventas
 * o con menos de una semana de datos: sin saberlo no se afirma nada.
 *
 * [diasContando] son los días que el producto lleva con inventario: uno que se
 * empezó a contar hace diez y vendió 50 no vende 50 al mes.
 */
export function diasQueAlcanza(
  stock: number | null, vendido: number, diasContando: number,
): number | null {
  if (stock === null || stock <= 0 || vendido <= 0 || diasContando < DIAS_MINIMOS) return null;
  const porDia = vendido / Math.min(DIAS_DE_RITMO, diasContando);
  return Math.floor(stock / porDia);
}

export interface FilaInventario {
  nombre: string;
  seccion: string;
  codigo: string | null;
  unidad: string | null;
  precio: number;
  stock: number | null;
  minimo: number | null;
  costo: number | null;
}

export interface ResumenInventario {
  contados: number;
  sinControl: number;
  agotados: number;
  bajos: number;
  /** Lo que costó lo que hay en la estantería. */
  valorCosto: number;
  /** Lo que se cobraría si se vendiera todo. */
  valorVenta: number;
  /** Productos con existencias y sin costo: el valor de arriba no los cuenta. */
  sinCosto: number;
}

export function resumenDeInventario(filas: readonly FilaInventario[]): ResumenInventario {
  const r: ResumenInventario = {
    contados: 0, sinControl: 0, agotados: 0, bajos: 0, valorCosto: 0, valorVenta: 0, sinCosto: 0,
  };
  for (const f of filas) {
    const e = estadoDeExistencias(f.stock, f.minimo);
    if (e === 'sin_control') { r.sinControl++; continue; }
    r.contados++;
    if (e === 'agotado') { r.agotados++; continue; }
    if (e === 'bajo') r.bajos++;
    r.valorVenta += f.stock! * f.precio;
    if (f.costo === null) r.sinCosto++;
    else r.valorCosto += f.stock! * f.costo;
  }
  r.valorCosto = Math.round(r.valorCosto);
  r.valorVenta = Math.round(r.valorVenta);
  return r;
}

/** El inventario para Excel en español: `;` y coma decimal. */
export function inventarioACsv(filas: readonly FilaInventario[]): string {
  const t = (v: string) => (/[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  // Un nombre que empieza por = o + lo ejecutaría Excel como fórmula.
  const texto = (v: string | null) => t(/^[=+\-@]/.test(v ?? '') ? `'${v}` : (v ?? ''));
  const n = (v: number | null) => (v === null ? '' : String(v).replace('.', ','));
  const ESTADO: Record<EstadoExistencias, string> = {
    sin_control: 'No se cuenta', agotado: 'Agotado', bajo: 'Por reponer', bien: 'Bien',
  };
  const out = ['Producto;Sección;Código;Unidad;Existencias;Mínimo;Estado;Costo;Precio;Valor a costo'];
  for (const f of filas) {
    out.push([
      texto(f.nombre), texto(f.seccion), texto(f.codigo), texto(f.unidad),
      n(f.stock), n(f.minimo), ESTADO[estadoDeExistencias(f.stock, f.minimo)],
      n(f.costo), n(f.precio),
      f.stock !== null && f.costo !== null ? n(Math.round(f.stock * f.costo)) : '',
    ].join(';'));
  }
  return out.join('\n');
}

// ─── La venta del mostrador ──────────────────────────────────────────────────

/**
 * Con qué le pagan a la caja. Mismo valor que el catálogo de pagos cuando
 * existe allí; `datafono` solo existe en el mostrador, porque a un repartidor
 * no se le puede pagar con tarjeta.
 */
export const METODOS_MOSTRADOR: ReadonlyArray<{ valor: string; etiqueta: string }> = [
  { valor: 'efectivo', etiqueta: 'Efectivo' },
  { valor: 'nequi', etiqueta: 'Nequi' },
  { valor: 'daviplata', etiqueta: 'Daviplata' },
  { valor: 'bancolombia', etiqueta: 'Bancolombia' },
  { valor: 'bre_b', etiqueta: 'Llave Bre-B' },
  { valor: 'datafono', etiqueta: 'Tarjeta (datáfono)' },
];

export function etiquetaMetodoMostrador(v: string | null | undefined): string | null {
  return METODOS_MOSTRADOR.find((m) => m.valor === v)?.etiqueta ?? null;
}
