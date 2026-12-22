/**
 * El tiquete que se imprime para la cocina (o para alistar el pedido).
 *
 * Se arma como un HTML suelto y se imprime desde un marco oculto, en vez de
 * abrir otra página: así la cocina, que no tiene permiso para ver el detalle
 * del pedido, imprime con lo que ya tiene en pantalla.
 *
 * PAPEL TÉRMICO. Una impresora de estas no tiene grises: un texto gris sale
 * punteado y un fondo claro, una mancha. Todo es negro sobre blanco y lo
 * importante se distingue por TAMAÑO. Lo que el cliente pidió («sin cebolla»)
 * va en un recuadro: es lo único que, si no se lee, obliga a repetir el plato.
 *
 * Sin React: `htmlDelTiquete` es pura y la prueba el backend.
 */
import { formatCOP } from '../moneda'

export interface DatosTiquete {
  /** «COCINA» o «ALISTAR», según cómo trabaje el local. */
  titulo: string
  /** Lo grande de arriba, cuando no es la mesa ni «domicilio». */
  encabezado?: string | undefined
  negocio: string
  ref: string
  modo?: string | undefined
  mesa?: string | null | undefined
  cliente?: string | undefined
  direccion?: string | undefined
  /** ISO de cuando entró. */
  hora?: string | null | undefined
  tomadoPor?: string | null | undefined
  lineas: ReadonlyArray<{
    cantidad: number
    nombre: string
    opciones?: string | null | undefined
    nota?: string | null | undefined
    subtotal?: number | undefined
  }>
  total?: number | undefined
  pago?: string | undefined
  descuento?: number | undefined
  llevaLicor?: boolean | undefined
  casillas?: boolean | undefined
}

export type AnchoPapel = 80 | 58

/** El texto lo escriben clientes: sin escapar, una nota con `<` rompe el papel. */
function esc(t: string): string {
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function destinoDelTiquete(d: Pick<DatosTiquete, 'modo' | 'mesa'>): string {
  if (d.modo === 'DINE_IN') return d.mesa ? `MESA ${d.mesa}` : 'EN EL LOCAL'
  return d.modo === 'TAKEAWAY' ? 'PARA LLEVAR' : 'DOMICILIO'
}

export function htmlDelTiquete(d: DatosTiquete, ancho: AnchoPapel = 80): string {
  const hora = d.hora
    ? new Intl.DateTimeFormat('es-CO', {
        timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
      }).format(new Date(d.hora))
    : ''
  // «1,5» libras: con decimales, y sin el 2,5000000000000004 de la suma.
  const num = (n: number) => String(Math.round(n * 1000) / 1000).replace('.', ',')
  const total = d.lineas.reduce((s, l) => s + l.cantidad, 0)
  const lineas = d.lineas.map((l) => `
    <tr>
      <td class="n">${num(l.cantidad)}${d.casillas ? '<span class="c"></span>' : ''}</td>
      <td><b>${esc(l.nombre)}</b>${l.opciones ? `<div>${esc(l.opciones)}</div>` : ''}${
        l.nota ? `<div class="nota">${esc(l.nota)}</div>` : ''}</td>
      ${l.subtotal === undefined ? '' : `<td class="p">${esc(formatCOP(l.subtotal))}</td>`}
    </tr>`).join('')
  const chico = ancho === 58
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(d.titulo)} ${esc(d.ref)}</title><style>
  @page{size:${ancho}mm auto;margin:0}
  *{box-sizing:border-box;margin:0;padding:0}
  body{width:${ancho}mm;padding:${chico ? '2mm' : '3mm 4mm'};font:${chico ? 12 : 13}px/1.35 Arial,Helvetica,sans-serif;color:#000;background:#fff}
  .f{display:flex;justify-content:space-between;gap:6px}
  h1{font-size:${chico ? 20 : 26}px;line-height:1.15;text-align:center;margin:4px 0}
  hr{border:0;border-top:2px dashed #000;margin:6px 0}
  table{width:100%;border-collapse:collapse}
  td{vertical-align:top;padding:4px 0;font-size:${chico ? 14 : 17}px}
  td div{font-size:${chico ? 12 : 14}px}
  .n{width:${chico ? 26 : 34}px;font-weight:bold;font-size:${chico ? 17 : 22}px;line-height:1}
  .c{display:block;width:14px;height:14px;border:2px solid #000;margin-top:4px}
  .p{text-align:right;white-space:nowrap;font-size:12px;padding-left:4px}
  .nota{border:2px solid #000;padding:2px 4px;margin-top:2px;font-weight:bold}
  .t{font-size:${chico ? 15 : 18}px;font-weight:bold}
  .av{border:3px solid #000;text-align:center;font-weight:bold;padding:4px;margin-top:6px}
  .fin{height:8mm}
  </style></head><body>
  <div class="f"><b>${esc(d.titulo)}</b><span>${esc(hora)}</span></div>
  <h1>${esc(d.encabezado ?? destinoDelTiquete(d))}</h1>
  <div class="f"><b>#${esc(d.ref)}</b><span>${num(total)} ${total === 1 ? 'unidad' : 'unidades'}</span></div>
  ${d.cliente ? `<div>Cliente: <b>${esc(d.cliente)}</b></div>` : ''}
  ${d.direccion ? `<div>${esc(d.direccion)}</div>` : ''}
  ${d.tomadoPor ? `<div>Tomó el pedido: ${esc(d.tomadoPor)}</div>` : ''}
  <hr><table>${lineas}</table><hr>
  ${d.descuento ? `<div class="f"><span>Descuento</span><span>-${esc(formatCOP(d.descuento))}</span></div>` : ''}
  ${d.total === undefined ? '' : `<div class="f t"><span>TOTAL</span><span>${esc(formatCOP(d.total))}</span></div>`}
  ${d.pago ? `<div>${esc(d.pago)}</div>` : ''}
  ${d.llevaLicor ? '<div class="av">LLEVA LICOR · PEDIR CÉDULA (+18)</div>' : ''}
  <div style="text-align:center;margin-top:6px">${esc(d.negocio)}</div>
  <div style="text-align:center;font-size:10px">Tiquete interno, no es factura</div>
  <div class="fin"></div>
  </body></html>`
}

// ─── Cómo imprime ESTE equipo ───────────────────────────────────────────────

/** Cuándo sale solo. Uno a la vez: si salieran los dos, imprimiría repetido. */
export type ImprimeSolo = 'no' | 'aceptar' | 'entrar'

export interface PreferenciasTiquete {
  ancho: AnchoPapel
  solo: ImprimeSolo
  precios: boolean
}

export const TIQUETE_POR_DEFECTO: PreferenciasTiquete = { ancho: 80, solo: 'no', precios: false }

export function leerPreferencias(crudo: string | null): PreferenciasTiquete {
  try {
    const p = JSON.parse(crudo ?? '{}') as Partial<PreferenciasTiquete>
    return {
      ancho: p.ancho === 58 ? 58 : 80,
      solo: p.solo === 'aceptar' || p.solo === 'entrar' ? p.solo : 'no',
      precios: p.precios === true,
    }
  } catch {
    return TIQUETE_POR_DEFECTO
  }
}
