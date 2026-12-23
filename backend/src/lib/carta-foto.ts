// ── La carta del restaurante, leída de una foto ──────────────────────────────
//
// POR QUÉ EXISTE. Convencer a un restaurante es una conversación; hacerle
// digitar cuarenta platos es una tarde. Lo segundo es lo que de verdad frena
// el registro, y es lo único de los dos que se puede quitar con código: el
// dueño manda una foto de su carta impresa y el catálogo le queda escrito para
// que él lo revise.
//
// LO QUE ESTO **NO** HACE, y es deliberado: no publica nada. Devuelve filas
// para la MISMA vista previa obligatoria del CSV — el precio y la
// disponibilidad cambian, y un producto publicado a un precio que el dueño no
// aprobó lo descubre un cliente al pagar, no nosotros. La foto ahorra teclas,
// no sustituye al dueño.
//
// LA REGLA QUE SOSTIENE TODO: **el precio solo se rellena cuando la línea
// tiene EXACTAMENTE uno.** Sin precio o con dos, la fila sale con el precio
// vacío y su aviso. Un precio vacío lo rechaza el importador, así que el peor
// caso es un producto que falta —una llamada al restaurante— en vez de un
// producto al precio equivocado, que es plata y una queja.

/** Lo mínimo que puede costar algo en una carta. Por debajo es otra cosa. */
import { pareceDescripcion, separarDescripcion } from './nombre-y-descripcion';
import { rolDeLinea, seccionDeGuarnicion, type RolCarta } from './carta-rol';
import { esTokenDeTamano, juntarMedidas } from './palabras-tamano';
import { avisoDeErratas, corregirErratas } from './erratas-carta';
import { cerosDePrecio } from './carta-geometria';

export const PRECIO_MIN = 500;

/**
 * Tope de cordura. Nada en una carta cuesta más de un millón, y por encima
 * suele ser el OCR pegando dos números («12.000» y «8.000» → «120008000»).
 */
export const PRECIO_MAX = 1_000_000;

/** Hasta cuántos caracteres una línea sin precio se toma por encabezado. */
const LARGO_MAX_SECCION = 28;

export interface LineaCarta {
  /** Línea del texto leído, 1 = la primera. Para poder señalarla en pantalla. */
  linea: number;
  nombre: string;
  /**
   * Los ingredientes, cuando la carta los traía pegados al nombre.
   *
   * Una carta impresa escribe «Hamburguesa Camarón (Croqueta de carne,
   * cebolla, queso)» en un solo renglón. Eso NO es el nombre del plato: en
   * la lista sale con elipsis y el precio se va fuera de la vista. Ausente =
   * la línea no traía nada que separar.
   */
  descripcion?: string;
  /** Null = no se pudo determinar. NUNCA se inventa. */
  precio: number | null;
  /** La sección en la que cayó («Entradas»), o vacío si iba antes de la primera. */
  seccion: string;
  /** Por qué hay que mirar esta fila. Ausente = salió limpia. */
  aviso?: string;
  /**
   * Los precios que traía la línea cuando eran VARIOS («Jugo 5.000 / 7.000»).
   *
   * Se conservan en vez de perderse dentro del texto del aviso: es el mismo
   * plato en dos tamaños bastante a menudo, y `carta-variantes` los necesita
   * para poder proponer que se agrupen. Que el precio siga en `null` es
   * deliberado — esta fila no se puede importar hasta que alguien decida.
   */
  precios?: number[];
  /**
   * Cómo se llama cada uno de esos precios, en el MISMO orden, cuando la carta
   * lo dice: el encabezado de la tabla («Personal  Mediana  Grande
   * Familiar») o el propio nombre («Jugo en agua / en leche»). Ausente = no lo
   * dice, y el dueño los nombra en la vista previa.
   */
  tamanos?: string[];
  /**
   * Plato, adicional o acompañamiento: la PROPUESTA de `carta-rol`. El dueño
   * la cambia en la vista previa; aquí solo se dice qué parece y por qué.
   */
  rol: RolCarta;
  /** Por qué se propuso ese rol. Ausente = plato por defecto. */
  motivoRol?: string;
}

export interface CartaLeida {
  lineas: LineaCarta[];
  /** Los encabezados que se reconocieron, en orden de aparición. */
  secciones: string[];
  /**
   * Lo que la carta dice que TRAEN los platos, sin ser un plato: «Todos
   * nuestros sándwiches van acompañados de vegetales frescos y papa a la
   * francesa». Antes salía como una fila sin precio que el dueño tenía que
   * borrar, y la papa —que es lo que el cliente quiere saber— se perdía.
   * Ahora se propone como descripción de los platos de su sección.
   */
  notas: NotaCarta[];
  /**
   * Los renglones que NO son de la carta: teléfono, dirección, horario, redes.
   * Antes salían como platos sin precio —o peor, como SECCIONES, y todo lo que
   * venía debajo quedaba bajo un título «Domicilios 300 123 4567»—. Se
   * devuelven para que el dueño vea que se leyeron y por qué se dejaron fuera.
   */
  ignoradas: RenglonIgnorado[];
}

export interface RenglonIgnorado {
  linea: number;
  texto: string;
  /** «teléfono», «dirección»…, dicho al dueño. */
  motivo: string;
}

export interface NotaCarta {
  linea: number;
  /** La sección bajo la que estaba; vacía si iba antes del primer título. */
  seccion: string;
  /** Ya redactada para ir en la descripción de un plato. */
  texto: string;
}

/**
 * Un número tal como aparece en la línea, ya clasificado.
 *
 * Se trocea la línea UNA vez y de aquí salen los precios y el nombre: si los
 * dos se decidieran por separado, el nombre podría perder un número que el
 * precio no usó, o al revés.
 */
interface NumeroDeLinea {
  inicio: number;
  fin: number;
  /** El valor ya en pesos («8 mil» → 8000). Null = no es un entero. */
  valor: number | null;
  esPrecio: boolean;
  /** Es un número de teléfono: no es un precio y delata una línea de ruido. */
  telefono: boolean;
}

/**
 * Las formas en que se escribe un número en una carta, de la más específica a
 * la más general. El ORDEN es lo que hace funcionar esto:
 *
 *   1. Teléfono: celular («300 123 4567») o fijo nuevo («601 …»). Antes se
 *      leía como un solo número enorme y el rango lo tiraba, pero con los
 *      espacios bien leídos «300 123» pasaría por precio.
 *   2. «8 mil», «12k».
 *   3. Miles con punto o coma: «12.000», «12,000», «1.250.000».
 *   4. Miles con espacio: «12 000». SOLO grupos de tres exactos, y sin un
 *      dígito, punto o coma pegado detrás.
 *   5. Lo demás: un entero o un decimal suelto («28000», «1.5»).
 *
 * EL DEFECTO QUE CORRIGE, y era de plata. La versión anterior aceptaba
 * espacios DENTRO de cualquier número, así que pegaba lo que la carta pone
 * uno al lado del otro: «Alitas BBQ x6 16.000» salía a $616.000, «Empanadas
 * x3 6.000» a $36.000 —sin aviso, porque eran UN precio—, y «Hawaiana 12.000
 * 22.000 32.000 42.000» se fundía en un número de veinte cifras que el rango
 * descartaba: la pizza se quedaba sin ninguno de sus cuatro precios.
 */
const RE_NUMERO = new RegExp(
  [
    String.raw`(?<tel>(?:\+?57[\s.-]?)?(?:3\d{2}|60\d)[\s.-]?\d{3}[\s.-]?\d{4}(?!\d))`,
    String.raw`(?<mil>\d{1,3}\s*(?:mil|k)(?![\p{L}]))`,
    String.raw`(?<sep>\d{1,3}(?:[.,]\d{3})+(?![\d]))`,
    String.raw`(?<esp>\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?![\d.,]))`,
    String.raw`(?<suelto>\d+(?:[.,]\d+)?)`,
  ].join('|'),
  'giu',
);

/**
 * Lo que va DETRÁS de un número y lo convierte en una medida o una cantidad:
 * «600ml», «500 g», «12 porciones», «20 %». Un «500 g» de chorizo no son
 * quinientos pesos: con el mínimo de precio en 500, se vendía a eso.
 */
const RE_UNIDAD_DETRAS = new RegExp(
  String.raw`^\s*(?:%|(?:ml|cc|cm|mm|gr|grs|gramos?|g|kg|kgs|kilos?|lb|lbs|libras?|oz|onz|onzas?|`
    + String.raw`l|lt|lts|litros?|und|unds|unid|unidades|uds?|porci[oó]n(?:es)?|presas?|`
    + String.raw`personas?|pers|piezas?|pzs?)(?![\p{L}]))`,
  'iu',
);

/** «11:30», «8 am», «9pm»: es una hora. */
const RE_HORA_DETRAS = /^(?::\d|\s*(?:a\.?\s?m\b|p\.?\s?m\b|h\b|hrs?\b))/i;

function numerosDeLinea(linea: string): NumeroDeLinea[] {
  const salida: NumeroDeLinea[] = [];
  for (const m of linea.matchAll(RE_NUMERO)) {
    const inicio = m.index ?? 0;
    const fin = inicio + m[0].length;
    const g = m.groups ?? {};
    let valor: number | null = null;
    if (g['tel']) {
      salida.push({ inicio, fin, valor: null, esPrecio: false, telefono: true });
      continue;
    }
    if (g['mil']) valor = Number(m[0].replace(/[^\d]/g, '')) * 1000;
    else if (g['sep'] || g['esp']) valor = Number(m[0].replace(/[^\d]/g, ''));
    else if (/^\d+$/.test(m[0])) valor = Number(m[0]);
    // Un decimal suelto («1.5 L», «12,5») no es un precio en pesos.

    const detras = linea.slice(fin);
    const delante = linea.slice(0, inicio);
    const esMedida = RE_UNIDAD_DETRAS.test(detras);
    const esHora = RE_HORA_DETRAS.test(detras) || /\d:\s*$/.test(delante);
    const enRango = valor != null && Number.isFinite(valor)
      && valor >= PRECIO_MIN && valor <= PRECIO_MAX;
    salida.push({
      inicio, fin, valor,
      esPrecio: enRango && !esMedida && !esHora,
      telefono: false,
    });
  }
  return salida;
}

/**
 * Los números de una línea que PUEDEN ser un precio.
 *
 * El punto en Colombia es separador de MILES: «3.500» son tres mil quinientos,
 * no tres con cinco. El filtro por rango es lo que impide que «Empanadas (3)»
 * aporte un «3» y la línea parezca tener dos precios.
 */
export function preciosDeLinea(linea: string): number[] {
  return numerosDeLinea(linea).filter((n) => n.esPrecio).map((n) => n.valor!);
}

/** La línea trae un número de teléfono. */
export function traeTelefono(linea: string): boolean {
  return numerosDeLinea(linea).some((n) => n.telefono);
}

/**
 * Quita el precio, los puntos guía y la decoración para quedarse con el nombre.
 *
 * Se borran SOLO los números que son precio, no todos: el «(3)» de «Empanadas
 * (3)» le dice al cliente cuántas le dan, los «250 g» de una porción son el
 * tamaño, el «x6» de las alitas cuántas trae y un «2x1» es la oferta.
 * Borrarlos cambiaba el producto — y nadie lo habría notado hasta que alguien
 * pidiera una empanada.
 */
export function nombreDeLinea(linea: string): string {
  let sinPrecio = '';
  let desde = 0;
  for (const n of numerosDeLinea(linea)) {
    if (!n.esPrecio) continue;
    // El signo de pesos que lo precede se va con él.
    const antes = linea.slice(desde, n.inicio).replace(/\$\s*$/, '');
    sinPrecio += `${antes} `;
    desde = n.fin;
  }
  sinPrecio += linea.slice(desde);
  return sinPrecio
    // Puntos guía («Pechuga a la plancha ....... 19.000») y rayas de relleno.
    .replace(/[.·•\-–—_]{2,}/g, ' ')
    // Paréntesis que quedaron vacíos al llevarse el precio de dentro.
    .replace(/\(\s*\)|\[\s*\]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    // La barra y los dos puntos sobran cuando separaban precios entre sí, y el
    // «+» o el «por» que los anunciaban («Hazlo combo +6.000», «papas y
    // gaseosa por 5.000») se quedan colgando.
    .replace(/(?:\s+(?:por|a solo|solo|desde|valor))+\s*[:.]?\s*$/i, '')
    // El «+» del PRINCIPIO no se toca: «+ Tocineta» es como la carta dice
    // que eso es un adicional, y `carta-rol` lo lee de ahí.
    .replace(/^[\s.·•\-–—_:|/]+|[\s.·•\-–—_:|/+]+$/g, '')
    .trim();
}

/**
 * Las palabras con las que una carta colombiana titula sus secciones.
 *
 * NO es una lista de categorías que se le imponga al dueño: es una pista para
 * reconocer un título cuando las otras no alcanzan. «ADICIONES» tiene una sola
 * palabra y mide nueve letras, así que la longitud ya lo acepta; lo que esto
 * rescata es «Hamburguesas de la casa» o «BEBIDAS Y GASEOSAS FRÍAS», que son
 * títulos y la longitud los rechazaba.
 *
 * Están sin tildes y en minúscula porque se comparan contra el texto
 * normalizado: «DESAYUNOS» y «Desayúnos» tienen que casar igual.
 */
const PALABRAS_DE_SECCION = [
  'entrada', 'entradas', 'plato', 'platos', 'fuerte', 'fuertes', 'especial', 'especiales',
  'bebida', 'bebidas', 'gaseosa', 'gaseosas', 'jugo', 'jugos', 'cerveza', 'cervezas',
  'licor', 'licores', 'coctel', 'cocteles', 'vino', 'vinos', 'cafe', 'cafes',
  'postre', 'postres', 'adicion', 'adiciones', 'adicional', 'adicionales', 'acompanamiento', 'acompanamientos',
  'hamburguesa', 'hamburguesas', 'perro', 'perros', 'pizza', 'pizzas', 'sandwich',
  'arepa', 'arepas', 'empanada', 'empanadas', 'asado', 'asados', 'parrilla',
  'carne', 'carnes', 'pollo', 'pescado', 'pescados', 'mariscos', 'sopa', 'sopas',
  'caldo', 'caldos', 'sancocho', 'ensalada', 'ensaladas', 'pasta', 'pastas',
  'desayuno', 'desayunos', 'almuerzo', 'almuerzos', 'cena', 'cenas', 'corrientazo',
  'combo', 'combos', 'promocion', 'promociones', 'picada', 'picadas', 'salchipapa',
  'menu', 'carta', 'infantil', 'ninos', 'vegetariano', 'vegetariana', 'sin gluten',
];

/** Para comparar con el vocabulario: sin tildes, en minúscula, sin sobras. */
function normalizado(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** El texto va GRITADO, que en una carta impresa casi siempre es un título. */
function vaEnMayusculas(texto: string): boolean {
  const letras = texto.replace(/[^a-záéíóúñü]/gi, '');
  // Con menos de tres letras no se puede distinguir un grito de una sigla.
  if (letras.length < 3) return false;
  return texto === texto.toUpperCase();
}

/** Alguna de sus palabras es de las que titulan secciones. */
function suenaASeccion(texto: string): boolean {
  const n = normalizado(texto);
  if (!n) return false;
  if (PALABRAS_DE_SECCION.includes(n)) return true;
  const palabras = n.split(' ');
  // Un título lleva pocas palabras. «Hamburguesa con queso y tocineta 18.000»
  // menciona «hamburguesa» y es un plato, no la sección.
  if (palabras.length > 4) return false;
  return palabras.some((p) => PALABRAS_DE_SECCION.includes(p));
}

/**
 * Una línea SIN precio: ¿es el título de una sección o un plato al que el OCR
 * no le leyó el precio?
 *
 * No se puede saber con certeza, así que se juntan las pistas que la carta sí
 * da, de la más fuerte a la más débil:
 *
 *   1. **El TAMAÑO de la letra**, cuando se leyó la geometría de la foto. En
 *      papel un título no se reconoce por ser corto, se reconoce por ser más
 *      grande; es la única pista que acierta con «PLATOS FUERTES Y ESPECIALES
 *      DE LA CASA» (largo) y con «Pechuga» (corto, y es un plato).
 *   2. Que vaya GRITADO, o que acabe en dos puntos.
 *   3. El vocabulario con el que se titula una sección en una carta de aquí.
 *   4. Y, de último, la longitud — que es lo único que había antes.
 *
 * Lo que NO se hace es descartar la línea en silencio: si no es encabezado,
 * sale como fila con aviso y el dueño decide.
 */
function pareceSeccion(nombre: string, grande?: boolean, debil = true): boolean {
  if (!nombre) return false;
  // Una frase con punto o punto y coma es un plato descrito, nunca un título;
  // los dos puntos, al contrario, son la forma de escribir «BEBIDAS:».
  if (/[.;]/.test(nombre)) return false;
  const sinDosPuntos = nombre.replace(/\s*:\s*$/, '');
  if (/[,:]/.test(sinDosPuntos)) return false;

  if (grande === true) return sinDosPuntos.split(/\s+/).length <= 7;
  // Con geometría leída, un renglón del tamaño del cuerpo NO es un título
  // aunque sea corto: ahí el tamaño ya respondió la pregunta, y hacerle caso a
  // la longitud por encima devolvería el defecto que esto corrige.
  if (grande === false) return false;

  if (nombre.endsWith(':')) return sinDosPuntos.split(/\s+/).length <= 5;
  if (vaEnMayusculas(sinDosPuntos) && sinDosPuntos.split(/\s+/).length <= 6) return true;
  // El vocabulario y la longitud son las pistas débiles: dentro de una lista
  // de guarniciones «Ensalada» es una opción, no la sección de ensaladas.
  // Lo único que ahí sigue siendo título es un nombre de sección ENTERO y en
  // plural («Postres», «Platos fuertes»), que es como se titula; una opción
  // se escribe en singular («Ensalada», «Arroz»). Ver `parsearSinRol`.
  if (!debil) return todoSuenaASeccion(sinDosPuntos) && /s$/.test(normalizado(sinDosPuntos));
  if (suenaASeccion(sinDosPuntos)) return true;
  if (sinDosPuntos.length > LARGO_MAX_SECCION) return false;
  return sinDosPuntos.split(/\s+/).length <= 4;
}

/**
 * Los títulos de una carta van gritados y en la app se leerían gritando.
 * «PLATOS FUERTES» → «Platos fuertes». Si el dueño ya escribió con
 * mayúsculas y minúsculas, se respeta tal cual.
 *
 * Se exporta para que `carta-variantes` destape igual los nombres de los
 * tamaños («PEQUEÑA» → «Pequeña») y el del plato base: con una copia, la
 * sección y el producto de la MISMA carta acabarían escritos distinto.
 */
export function tituloDeSeccion(texto: string): string {
  const limpio = texto.replace(/\s{2,}/g, ' ').trim();
  if (limpio !== limpio.toUpperCase()) return limpio;
  const bajo = limpio.toLowerCase();
  return bajo.charAt(0).toUpperCase() + bajo.slice(1);
}

/**
 * El título de una TABLA de precios: debajo tiene el encabezado de tamaños.
 *
 *     CHOW FAN
 *     (ARROZ CHINO)
 *                      PERSONAL   COMPLETO   FAMILIAR
 *     ARROZ WOK ....    $28.400    $43.800    $57.000
 *
 * Aquí el tamaño de la letra engaña: en «La casa del Wok» los títulos miden lo
 * MISMO que los platos (los destaca una mancha de color, que el lector no ve),
 * así que «CHOW FAN» salía como un plato sin precio y las dos tablas quedaban
 * bajo una sección que no era de nadie. Lo que no engaña es lo que viene
 * debajo: solo un título va justo encima de los nombres de los tamaños.
 */
function esTituloDeTabla(filas: RenglonCrudo[], i: number): boolean {
  const cruda = filas[i]!.texto.trim();
  // «(vegetales salteados)» justo encima de la tabla siguiente es lo que trae
  // el último plato de la anterior, no el título de la nueva.
  if (/[.;,(]/.test(cruda) || cruda.split(/\s+/).length > 6) return false;
  let k = i + 1;
  if (subtituloEntreParentesis(filas[k]?.texto)) k++;
  const debajo = filas[k]?.texto?.trim();
  if (!debajo || preciosDeLinea(debajo).length > 0) return false;
  return encabezadoDeTamanos(nombreDeLinea(debajo))?.titulo === '';
}

/** «(ARROZ CHINO)» bajo el título: lo aclara. Con comas serían ingredientes. */
function subtituloEntreParentesis(texto: string | undefined): string | null {
  const m = (texto ?? '').trim().match(/^\(([^(),;]{3,40})\)$/);
  return m && m[1]!.trim().split(/\s+/).length <= 4 && preciosDeLinea(m[1]!).length === 0
    ? m[1]!.trim()
    : null;
}

/**
 * Un título que mide lo mismo que los platos: «ADICIONALES», «BEBIDAS». Solo
 * si va gritado, entero en vocabulario de sección, en plural y con un renglón
 * CON precio debajo: «Pechuga» o «Carne» siguen siendo platos sin precio.
 */
function esTituloDelMismoTamano(filas: RenglonCrudo[], i: number): boolean {
  const cruda = filas[i]!.texto.trim();
  return vaEnMayusculas(cruda) && todoSuenaASeccion(cruda) && /s$/.test(normalizado(cruda))
    && preciosDeLinea(filas[i + 1]?.texto ?? '').length > 0;
}

/** Cómo se ve un precio en el aviso, para que el dueño reconozca su carta. */
function comoPesos(n: number): string {
  return `$${n.toLocaleString('es-CO')}`;
}

/** Un renglón tal como entra al parser, antes de clasificarlo. */
interface RenglonCrudo {
  texto: string;
  /** `true` = escrito más grande que el cuerpo (solo con geometría leída). */
  grande?: boolean;
  /** Columna de la página, cuando se leyó la geometría. */
  columna?: number;
  /**
   * Las palabras que el OCR leyó con duda. Ausente = no se sabe (texto plano):
   * entonces las erratas se corrigen como siempre, con el vocabulario.
   */
  dudosas?: string[];
  /**
   * El renglón es la CABECERA de tamaños de la carta, armada con sus celdas
   * (ver `celdasDeTamano`): sus precios valen para los sabores de la página.
   */
  cabecera?: { etiquetas: string[]; precios: number[] };
}

/**
 * ¿La línea entera es UN PRECIO y nada más?
 *
 * Se exige que no quede ni una letra: «21.000» sí, «Jugo 5.000» no, «2x1» no,
 * «(3)» no. Y que el número caiga en el rango de un precio, para que un «3»
 * suelto —que suele ser cuántas unidades trae el plato— no se tome por uno.
 */
function soloPrecio(texto: string): boolean {
  const t = texto.trim();
  if (!/^\$?\s*\d[\d.,\s]*\d$|^\$?\s*\d$|^\$?\s*\d{1,3}\s*(?:mil|k)$/i.test(t)) return false;
  return preciosDeLinea(t).length === 1;
}

/** Todas sus palabras son de las que titulan una sección. */
function todoSuenaASeccion(texto: string): boolean {
  const n = normalizado(texto);
  if (!n) return false;
  return n.split(' ').every((p) => PALABRAS_DE_SECCION.includes(p));
}

/** «8 PORCIONES», «(6 - 8 porciones)»: cuánto rinde un tamaño. */
const RE_PORCIONES = /^\(?\s*\d{1,2}\s*(?:(?:-|a)\s*\d{1,2}\s*)?(?:porciones?|pedazos?|personas?|tajadas?)\s*\)?\.?$/i;

/**
 * La CABECERA de tamaños escrita en celdas, encima de la carta:
 *
 *     PEQUEÑA          MEDIANA          GRANDE
 *     8 PORCIONES      10 PORCIONES     12 PORCIONES
 *     $25.000          $31.000          $39.000
 *
 * Es como imprime sus precios la pizzería de barrio: los sabores van debajo
 * SIN precio, porque todos cuestan lo mismo en cada tamaño. Sin esto cada
 * celda salía como una sección («Pequeña», «8 porciones») con un producto
 * llamado «$25.000», y las pizzas sin precio.
 *
 * Cada celda es un tamaño, opcionalmente lo que rinde, y su precio, uno debajo
 * del otro y al PRINCIPIO de su columna (o del texto). Hacen falta dos celdas
 * o más: un solo «GRANDE $39.000» puede ser un plato. Las celdas se cambian por
 * un renglón que lleva los precios para `repartirPreciosDeSeccion`.
 */
export function celdasDeTamano<T extends RenglonCrudo>(filas: T[]): T[] {
  const porColumna = new Map<number | undefined, number[]>();
  filas.forEach((f, i) => {
    if (!(f.texto ?? '').trim()) return;
    const lista = porColumna.get(f.columna) ?? [];
    lista.push(i);
    porColumna.set(f.columna, lista);
  });
  const limpio = (i: number) => (filas[i]!.texto ?? '').replace(/\s{2,}/g, ' ').trim();
  const celdas: Array<{ filas: number[]; etiqueta: string; precio: number }> = [];
  for (const lista of porColumna.values()) {
    let k = 0;
    while (k < lista.length) {
      const tamano = limpio(lista[k]!);
      if (tamano.split(/\s+/).length !== 1 || !esTokenDeTamano(tamano)) break;
      let j = k + 1;
      let rinde = '';
      if (j < lista.length && RE_PORCIONES.test(limpio(lista[j]!))) {
        rinde = limpio(lista[j]!).replace(/^\(|\)?\.?$/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
        j++;
      }
      if (j >= lista.length || !soloPrecio(limpio(lista[j]!))) break;
      const etiqueta = tituloDeSeccion(tamano.replace(/[^\p{L}]+$/u, ''));
      celdas.push({
        filas: lista.slice(k, j + 1),
        etiqueta: rinde ? `${etiqueta} (${rinde})` : etiqueta,
        precio: preciosDeLinea(limpio(lista[j]!))[0]!,
      });
      k = j + 1;
    }
  }
  if (celdas.length < 2 || celdas.length > 6) return filas;
  const quitar = new Set(celdas.flatMap((c) => c.filas));
  const primera = Math.min(...quitar);
  const cabecera: RenglonCrudo = {
    texto: celdas.map((c) => `${c.etiqueta} ${comoPesos(c.precio)}`).join(' / '),
    cabecera: { etiquetas: celdas.map((c) => c.etiqueta), precios: celdas.map((c) => c.precio) },
    ...(filas[primera]!.columna !== undefined && { columna: filas[primera]!.columna }),
  };
  return filas.flatMap((f, i) => (i === primera ? [cabecera as T] : quitar.has(i) ? [] : [f]));
}

/**
 * El NOMBRE partido en dos renglones, con el segundo en minúscula:
 *
 *     • Croissant de        • Croissant
 *       pistachos             red velvet
 *       $ 16.000              $ 16.000
 *
 * Sin unirlos, el precio se le pegaba al segundo renglón y salía un producto
 * llamado «pistachos», con «Croissant de» suelto y sin precio. Se exige que
 * los dos sean cortos (cuatro palabras arriba, tres abajo), sin comas, del
 * mismo tamaño y en la misma columna, que el de arriba no traiga precio y que
 * el de abajo no tenga forma de lista («frijoles arroz y carne»): así los
 * ingredientes en minúscula siguen siendo la descripción.
 */
export function unirNombresPartidos<T extends RenglonCrudo>(filas: T[]): T[] {
  const salida: T[] = [];
  const corto = (t: string) => {
    const limpio = t.replace(/^[•·●▪◦∙‣\-–—*\s]+/u, '').trim();
    return limpio !== '' && !/[,;:]/.test(limpio) && limpio.split(/\s+/).length <= 4;
  };
  for (const fila of filas) {
    const texto = (fila.texto ?? '').replace(/\s{2,}/g, ' ').trim();
    const prev = salida[salida.length - 1];
    const prevTexto = (prev?.texto ?? '').replace(/\s{2,}/g, ' ').trim();
    const nombreDeAbajo = nombreDeLinea(texto);
    if (prev && texto && prevTexto
      && /^\p{Ll}/u.test(texto)
      && prev.grande !== true && fila.grande !== true
      && !prev.cabecera && !fila.cabecera
      && (prev.columna === undefined || fila.columna === undefined || prev.columna === fila.columna)
      && preciosDeLinea(prevTexto).length === 0
      && corto(prevTexto) && corto(nombreDeAbajo)
      && nombreDeAbajo.split(/\s+/).length <= 3
      && !/\s(y|con|e)\s/i.test(` ${nombreDeAbajo} `)
      && !pareceDescripcion(nombreDeAbajo)
      && !todoSuenaASeccion(prevTexto)
      && !continuaComoDescripcion(nombreDeAbajo)) {
      salida[salida.length - 1] = { ...prev, texto: `${prevTexto} ${texto}`, ...juntarDudosas(prev, fila) };
      continue;
    }
    salida.push(fila);
  }
  return salida;
}

/** «con queso», «en salsa»: empieza como lo que trae el plato, no como su nombre. */
function continuaComoDescripcion(texto: string): boolean {
  return /^(con|en|y|sin|acompa[nñ]ad[oa]s?|bañad[oa]s?|servid[oa]s?|incluye|trae)\b/i.test(texto.trim());
}

/** Un renglón con precios y ni una letra: «$43.800 $57.000». */
function esSoloPrecios(texto: string): boolean {
  return !/\p{L}/u.test(texto) && preciosDeLinea(texto).length > 0;
}

/**
 * Rearma las filas de una TABLA que el OCR partió en varios renglones:
 *
 *     PERSONAL                         PERSONAL COMPLETO FAMILIAR
 *     COMPLETO FAMILIAR         →      ARROZ WOK $28.400 $43.800 $57.000
 *     ARROZ WOK..... $28.400           (Res, pollo, cerdo…)
 *     $43.800 $57.000
 *     (Res, pollo, cerdo…)
 *
 * Es como llega el texto corrido de Google cuando entre columnas hay aire. Sin
 * esto salía un plato llamado «$43.800 $57.000», y los ingredientes, sueltos.
 *
 * Solo actúa si las cuentas cuadran: tras los N tamaños, el primer plato tiene
 * que juntar N precios exactos. Así una lista «Sencilla / Doble» sin precio no
 * se toma por encabezado, y a ningún plato se le pegan precios de más.
 */
function completarTabla(filas: RenglonCrudo[]): RenglonCrudo[] {
  const texto = (i: number) => (filas[i]?.texto ?? '').trim();
  const juntas = (a: number, b: number) =>
    filas[a]!.columna === undefined || filas[b]!.columna === undefined || filas[a]!.columna === filas[b]!.columna;
  const unir = (a: number, b: number): RenglonCrudo =>
    filas.slice(a + 1, b).reduce<RenglonCrudo>(
      (x, f) => ({ ...x, texto: `${x.texto.trim()} ${f.texto.trim()}`, ...juntarDudosas(x, f) }),
      filas[a]!,
    );
  /** Desde el plato `i`, dónde acaba su fila si junta como mucho `n` precios. */
  const finDeFila = (i: number, n: number): { fin: number; precios: number } => {
    let precios = preciosDeLinea(texto(i)).length;
    let fin = i + 1;
    while (fin < filas.length && juntas(i, fin) && esSoloPrecios(texto(fin))) {
      const mas = preciosDeLinea(texto(fin)).length;
      if (precios + mas > n) break;
      precios += mas;
      fin++;
    }
    return { fin, precios };
  };
  const soloTamanos = (i: number) => {
    const t = juntarMedidas(texto(i)).split(/[\s|/]+/).filter(Boolean);
    return t.length > 0 && t.every(esTokenDeTamano) ? t.length : 0;
  };

  const salida: RenglonCrudo[] = [];
  let n = 0;
  let i = 0;
  while (i < filas.length) {
    let fin = i;
    let tamanos = 0;
    while (fin < filas.length && soloTamanos(fin) > 0 && juntas(i, fin)) tamanos += soloTamanos(fin++);
    if (tamanos >= 2 && /\p{L}/u.test(texto(fin)) && finDeFila(fin, tamanos).precios === tamanos) {
      n = tamanos;
      salida.push(unir(i, fin));
      i = fin;
      continue;
    }
    if (n >= 2 && /\p{L}/u.test(texto(i))) {
      // Los ingredientes entre el nombre y sus precios: van debajo de los dos.
      const f = finDeFila(i, n);
      if (f.precios < n && /^\(.*\)$/.test(texto(f.fin)) && juntas(i, f.fin)) {
        let k = f.fin + 1;
        let total = f.precios;
        while (k < filas.length && juntas(i, k) && esSoloPrecios(texto(k)) && total < n) {
          total += preciosDeLinea(texto(k++)).length;
        }
        if (total === n) {
          const conNombre = unir(i, f.fin);
          salida.push(filas.slice(f.fin + 1, k).reduce<RenglonCrudo>(
            (x, fila) => ({ ...x, texto: `${x.texto.trim()} ${fila.texto.trim()}`, ...juntarDudosas(x, fila) }),
            conNombre,
          ), filas[f.fin]!);
          i = k;
          continue;
        }
      }
      if (f.fin > i + 1 && f.precios === n) {
        salida.push(unir(i, f.fin));
        i = f.fin;
        continue;
      }
    }
    salida.push(filas[i]!);
    i++;
  }
  return salida;
}

/**
 * Une el precio que quedó SOLO en su renglón con el nombre del plato de arriba.
 *
 * EL DEFECTO QUE CORRIGE, y es el más caro de todo el lector. La carta impresa
 * más común pone el nombre en un renglón y el precio en el siguiente:
 *
 *     Carne asada
 *     21.000
 *
 * Sin esta pasada, «Carne asada» no tiene precio y es corta, así que se toma
 * por SECCIÓN; y «21.000» entra en la rama de «no se pudo separar el nombre del
 * precio» y se emite como un producto LLAMADO «21.000». Resultado: el plato
 * desaparece del catálogo y su precio ocupa su lugar. Es exactamente lo que el
 * dueño encontró en su carta: secciones con nombre de plato y productos
 * llamados «$23.000».
 *
 * CUÁNDO **NO** SE UNE. Unir de más convierte un encabezado en producto —con
 * precio y publicable—, así que ante la duda se deja como está: el dueño ve una
 * fila con aviso en la vista previa y la corrige, que es el error barato.
 *
 *   1. Si el renglón de arriba YA tiene precio: son dos platos distintos.
 *   2. Si va escrito MÁS GRANDE que el cuerpo: con geometría leída, el tamaño
 *      es la mejor pista que existe y manda sobre todo lo demás.
 *   3. Si TODAS sus palabras son de las que titulan secciones («BEBIDAS»,
 *      «PLATOS FUERTES»). Se exige que lo sean todas a propósito: «CARNE ASADA»
 *      lleva «carne» del vocabulario pero «asada» no, y es un plato. El empate
 *      que queda —un plato llamado solo «POLLO»— sale como fila con aviso.
 *   4. Si están en COLUMNAS distintas de la página: el precio de la columna
 *      derecha no es el del último plato de la izquierda.
 *   5. Si entre los dos hay un renglón en blanco: en el texto del OCR eso
 *      separa bloques.
 *   6. A un mismo nombre no se le pega más de un precio.
 */
export function unirPreciosHuerfanos(filas: RenglonCrudo[]): RenglonCrudo[] {
  const salida: RenglonCrudo[] = [];
  // Índice en `salida` del último renglón que puede absorber un precio.
  // `null` cuando lo de arriba fue un blanco, un título grande o ya absorbió.
  let candidato: number | null = null;

  for (const fila of filas) {
    const texto = (fila.texto ?? '').replace(/\s{2,}/g, ' ').trim();
    if (!texto) {
      salida.push(fila);
      candidato = null;
      continue;
    }

    if (candidato !== null && soloPrecio(texto)) {
      const prev = salida[candidato]!;
      const mismaColumna = prev.columna === undefined
        || fila.columna === undefined
        || prev.columna === fila.columna;
      // NOMBRE, INGREDIENTES Y PRECIO, cada uno en su renglón:
      //
      //     Bandeja paisa
      //     Frijoles, arroz, carne molida, chicharrón, huevo y arepa
      //     28.000
      //
      // Pegar el precio al renglón de arriba creaba un plato LLAMADO como sus
      // ingredientes, y el nombre de verdad se volvía título de sección. El
      // precio va al NOMBRE; los ingredientes se quedan donde están y el
      // parser los toma como descripción del plato que ahora tiene precio.
      const nombre = candidato > 0 ? salida[candidato - 1] : undefined;
      if (mismaColumna && nombre && esNombreDeIngredientes(nombre, prev, fila)) {
        salida[candidato - 1] = { ...nombre, texto: `${nombre.texto.trim()} ${texto}`, ...juntarDudosas(nombre, fila) };
        candidato = null;
        continue;
      }
      if (mismaColumna) {
        salida[candidato] = { ...prev, texto: `${prev.texto.trim()} ${texto}`, ...juntarDudosas(prev, fila) };
        candidato = null;
        continue;
      }
    }

    salida.push({ ...fila, texto });
    const puedeAbsorber = preciosDeLinea(texto).length === 0
      && fila.grande !== true
      && !todoSuenaASeccion(texto)
      && texto.length >= 2;
    candidato = puedeAbsorber ? salida.length - 1 : null;
  }

  return salida;
}

/** Las palabras dudosas de dos renglones que se unen. */
function juntarDudosas(a: RenglonCrudo, b: RenglonCrudo): { dudosas?: string[] } {
  if (!a.dudosas && !b.dudosas) return {};
  return { dudosas: [...(a.dudosas ?? []), ...(b.dudosas ?? [])] };
}

/**
 * ¿`nombre` es el plato cuyos ingredientes son `ingredientes`, con el precio
 * suelto debajo de los dos?
 *
 * Se exige mucho a propósito, porque si se equivoca le cambia el precio de
 * sitio a un plato:
 *   - los ingredientes tienen FORMA de descripción (lista con comas, o una
 *     frase de varias palabras) y el nombre no;
 *   - el nombre es corto, sin comas ni precio, y no es un título (ni todas
 *     sus palabras de sección, ni más grande, ni gritado con vocabulario de
 *     sección);
 *   - los tres en la misma columna.
 */
function esNombreDeIngredientes(nombre: RenglonCrudo, ingredientes: RenglonCrudo, precio: RenglonCrudo): boolean {
  const n = (nombre.texto ?? '').replace(/\s{2,}/g, ' ').trim();
  const ing = (ingredientes.texto ?? '').trim();
  if (!n || !ing) return false;
  if (nombre.grande === true || ingredientes.grande === true) return false;
  const columnas = [nombre.columna, ingredientes.columna, precio.columna].filter((c) => c !== undefined);
  if (new Set(columnas).size > 1) return false;
  if (preciosDeLinea(n).length > 0 || n.includes(',') || n.split(/\s+/).length > 6) return false;
  if (todoSuenaASeccion(n) || (vaEnMayusculas(n) && suenaASeccion(n))) return false;
  if (n.endsWith(':')) return false;
  // «(6 - 8 porciones)» entre el nombre y el precio: cuánto rinde, no un plato.
  if (RE_PORCIONES.test(ing)) return true;
  if (pareceDescripcion(n) && !vaEnMayusculas(n)) return false;
  if (hablaDeLaSeccion(ing)) return false;
  return ing.includes(',') || (pareceDescripcion(ing) && ing.length > n.length);
}

/**
 * Convierte el texto que devolvió el OCR en filas de catálogo.
 *
 * Nada de lo que sale de aquí se guarda: alimenta la vista previa, donde el
 * dueño corrige antes de importar.
 */
export function parsearCarta(texto: string): CartaLeida {
  return parsearRenglones(
    unirPreciosHuerfanos(completarTabla(unirNombresPartidos(celdasDeTamano(cerosDePrecio(texto ?? '').split(/\r?\n/).map((t) => ({ texto: t })))))),
  );
}

/**
 * La carta leída de los renglones MEDIDOS de la foto.
 *
 * Es el camino bueno: los renglones vienen columna por columna —así una carta
 * a dos columnas deja de pegar el plato de la izquierda con el precio del de la
 * derecha— y cada uno trae el tamaño de su letra, que es la pista con la que de
 * verdad se reconoce un título.
 */
/**
 * Qué tan bien quedó leída una carta: cuántos platos salieron con su precio.
 *
 * Sirve para elegir entre las dos lecturas que se pueden hacer de la misma
 * foto —por posición de las palabras, o por el texto corrido de Vision—. La de
 * posición es mejor casi siempre (separa columnas y ve el tamaño de la letra),
 * pero si la foto la engaña funde renglones enteros y deja platos sin precio;
 * el texto corrido, que Vision ordena él solo, a veces aguanta mejor. Elegir
 * por esto hace que una foto rara empeore la lectura en el peor de los casos
 * hasta la de antes, nunca por debajo.
 *
 * Una fila con VARIOS precios sin nombre cuenta medio: puede ser un plato en
 * tamaños (bien leído) o dos platos pegados (mal leído), y no se sabe cuál.
 * Con el nombre de cada tamaño sí se sabe, y cuenta entera.
 */
export function calidadDeLectura(c: CartaLeida): number {
  let puntos = 0;
  for (const l of c.lineas) {
    // Tres precios con su tamaño es un plato leído ENTERO, no a medias. A 0,5,
    // la carta del Wok bien leída (7 platos × 3 precios = 3,5) perdía contra
    // la que partía cada fila en dos y dejaba un precio por plato (7).
    if (l.precio != null || l.tamanos) puntos += 1;
    else if ((l.precios?.length ?? 0) > 1) puntos += 0.5;
    // Un «plato» llamado «$43.800 $57.000» es una fila que se partió.
    if (!/\p{L}/u.test(l.nombre)) puntos -= 1;
  }
  return puntos;
}

/** La mejor de dos lecturas; en empate, la primera (la de posición). */
export function mejorLectura(primera: CartaLeida, segunda: CartaLeida): CartaLeida {
  return calidadDeLectura(segunda) > calidadDeLectura(primera) ? segunda : primera;
}

export function parsearCartaMedida(
  lineas: Array<{ texto: string; alto: number; columna?: number; dudosas?: string[] }>,
  altoCuerpo: number,
  esTitulo: (alto: number, cuerpo: number) => boolean,
): CartaLeida {
  return parsearRenglones(unirPreciosHuerfanos(completarTabla(unirNombresPartidos(celdasDeTamano(lineas.map((l) => ({
    texto: l.texto,
    // Sin alto medido se deja `undefined` para que decidan las pistas del
    // texto: un `false` diría «es del tamaño del cuerpo», que no se sabe.
    grande: altoCuerpo > 0 && l.alto > 0 ? esTitulo(l.alto, altoCuerpo) : undefined,
    // La columna viaja para que un precio de la columna derecha no se le pegue
    // al último plato de la izquierda.
    ...(l.columna !== undefined && { columna: l.columna }),
    ...(l.dudosas && { dudosas: l.dudosas }),
  })))))));
}

function parsearRenglones(filas: RenglonCrudo[]): CartaLeida {
  // Con la confianza del OCR, solo se corrige lo que se leyó con DUDA:
  // «cereza» leída con seguridad es una cereza, no una «cerveza» mal escrita.
  const conConfianza = filas.some((f) => f.dudosas !== undefined);
  const dudosas = conConfianza
    ? new Set(filas.flatMap((f) => f.dudosas ?? []).map(normalizado))
    : undefined;
  return sinErratas(conRol(parsearSinRol(filas)), dudosas);
}

/**
 * Corrige las erratas de los nombres y de los títulos (`erratas-carta`), y lo
 * DICE en el aviso de la fila: el dueño tiene que poder ver qué se cambió.
 *
 * Va después del rol a propósito: el rol se decide con lo que la carta trae
 * impreso, y una corrección nunca debe cambiar qué ES una fila.
 */
function sinErratas(carta: CartaLeida, dudosas?: Set<string>): CartaLeida {
  const opciones = dudosas ? { soloEstas: dudosas } : undefined;
  const secciones = new Map<string, string>();
  for (const sec of carta.secciones) secciones.set(sec, corregirErratas(sec, opciones).texto);
  return {
    ...carta,
    secciones: [...new Set(secciones.values())],
    notas: carta.notas.map((n) => ({ ...n, seccion: secciones.get(n.seccion) ?? n.seccion })),
    lineas: carta.lineas.map((l) => {
      const { texto, erratas } = corregirErratas(l.nombre, opciones);
      const seccion = secciones.get(l.seccion) ?? l.seccion;
      if (erratas.length === 0) return { ...l, seccion };
      const aviso = [l.aviso, avisoDeErratas(erratas)].filter(Boolean).join(' ');
      return { ...l, nombre: texto, seccion, aviso };
    }),
  };
}


// ── Lo que NO es de la carta ──────────────────────────────────────────────────

const RE_WEB = /(?:^|\s)@[\w.]{2,}|www\.|https?:\/\/|\.com\b|\.co\b/i;
const RE_CONTACTO = /\b(?:instagram|facebook|tiktok|whatsapp|wpp|telefono|tel|cel|celular|llamanos|escribenos|siguenos)\b/;
const RE_DOMICILIO = /\bdomicilios?\b/;
const DIAS = 'lunes|martes|miercoles|jueves|viernes|sabado|domingo';
const RE_HORARIO = new RegExp(
  `\\b(?:horario|abierto|abrimos|atendemos|atencion)\\b|\\b(?:${DIAS})s?\\s+(?:a|y|al)\\s+(?:${DIAS})s?\\b`,
);
const RE_HORA = /\b\d{1,2}(?::\d{2})?\s*[ap]\.?\s?m\b/i;
const RE_DIRECCION = /^(?:calle|cl|cll|carrera|cra|kra|kr|cr|avenida|av|diagonal|dg|transversal|tv|barrio|direccion|local)\s+\d/;
const RE_PLACA = /#\s*\d+\s*[a-z]?\s*-\s*\d+/i;
const RE_LEGAL = /\b(?:iva|propina|servicio voluntario|imagenes de referencia|sujeto a cambios?|precios en pesos)\b/;

/**
 * Por qué este renglón NO es un plato ni un título, o null si puede serlo.
 *
 * Lo que delata al teléfono y a las redes vale siempre: un número de celular
 * no se vende. Lo demás (horario, dirección, domicilio, IVA) solo cuando la
 * línea NO trae precio, porque «Almuerzo ejecutivo de lunes a viernes 15.000»
 * es un plato y perderlo es el error caro.
 */
export function motivoDeRuido(cruda: string, precios: number[]): string | null {
  const n = normalizado(cruda);
  if (traeTelefono(cruda)) return 'Es un teléfono.';
  if (RE_WEB.test(cruda) || RE_CONTACTO.test(n)) return 'Son redes o datos de contacto.';
  if (precios.length > 0) return null;
  if (RE_DIRECCION.test(n) || RE_PLACA.test(cruda)) return 'Es una dirección.';
  if (RE_HORARIO.test(n) || RE_HORA.test(cruda)) return 'Es el horario.';
  if (RE_DOMICILIO.test(n)) return 'Habla del domicilio, no de un plato.';
  if (RE_LEGAL.test(n)) return 'Es una nota de la carta (IVA, propina…).';
  return null;
}

// ── Cómo se llama cada precio ────────────────────────────────────────────────

/**
 * El ENCABEZADO de una tabla de precios: «Personal  Mediana  Grande  Familiar»,
 * o el título con los tamaños detrás («PIZZAS  Pers.  Med.  Gde.  Fam.»).
 *
 * Es la forma más común de imprimir una pizzería, y sin leerla cada pizza
 * llegaba con cuatro precios sin nombre —y el encabezado, como un plato sin
 * precio—. Se exigen DOS tamaños o más al final del renglón: «Salchipapa
 * mediana» sin precio es un plato al que el OCR le perdió el número.
 */
export function encabezadoDeTamanos(nombre: string): { titulo: string; tamanos: string[] } | null {
  const tokens = juntarMedidas(nombre).split(/[\s|/]+/).filter(Boolean);
  let corte = tokens.length;
  while (corte > 0 && esTokenDeTamano(tokens[corte - 1]!)) corte--;
  const tamanos = tokens.slice(corte);
  if (tamanos.length < 2) return null;
  const titulo = tokens.slice(0, corte).join(' ').replace(/[:\s]+$/, '');
  if (titulo && !(vaEnMayusculas(titulo) || suenaASeccion(titulo) || titulo.endsWith(':'))) {
    return null;
  }
  return {
    titulo,
    tamanos: tamanos.map((t) => tituloDeSeccion(t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}/]+$/gu, ''))),
  };
}

/**
 * «Jugo en agua / en leche 5.000 / 7.000»: el nombre ya dice cómo se llama
 * cada precio. Devuelve el plato y las opciones, o null si las partes no
 * cuadran con los precios.
 *
 * La segunda parte dice cuántas palabras lleva una opción («en leche» son
 * dos), y esas mismas se toman del final de la primera («Jugo en agua» →
 * «Jugo» + «en agua»). Si así no queda plato, se toma una sola palabra
 * («Limonada natural / de coco» → «Limonada» + «natural»).
 */
export function opcionesDelNombre(nombre: string, cuantas: number): { base: string; opciones: string[] } | null {
  const partes = nombre.split(/\s*\/\s*/).map((p) => p.trim()).filter(Boolean);
  if (partes.length !== cuantas || cuantas < 2) return null;
  const primera = partes[0]!.split(/\s+/);
  const largo = partes[1]!.split(/\s+/).length;
  for (const k of [largo, 1]) {
    if (primera.length <= k) continue;
    const base = primera.slice(0, primera.length - k).join(' ');
    const opciones = [primera.slice(primera.length - k).join(' '), ...partes.slice(1)];
    if (base.length >= 2 && opciones.every((o) => o.length >= 1)) return { base, opciones };
  }
  return null;
}

/** «Personal $12.000, Mediana $22.000» o «$12.000 y $22.000». */
function avisoDePrecios(precios: number[], tamanos?: string[]): string {
  if (tamanos) {
    const pares = precios.map((p, i) => `${tamanos[i]} ${comoPesos(p)}`).join(', ');
    return `Viene en ${precios.length} tamaños (${pares}). Agrúpalos o deja uno.`;
  }
  return `Tiene ${precios.length} precios (${precios.map(comoPesos).join(' y ')}). `
    + 'Deja uno, o agrúpalos como tamaños del mismo plato.';
}

interface CartaSinRol {
  lineas: FilaSinRol[];
  secciones: string[];
  notas: NotaCarta[];
  ignoradas: RenglonIgnorado[];
}

type FilaSinRol = Omit<LineaCarta, 'rol' | 'motivoRol'> & {
  /** El rol lo decidió el PROPIO renglón («Acompañamientos: papa o arroz»). */
  rolForzado?: { rol: RolCarta; motivo: string };
  /**
   * Va justo debajo de un plato CON precio, sin un blanco ni un título en
   * medio: es una opción de ese plato («PANZEROTTI $17.000 · HAWAIANO ·
   * MIXTO»), no un sabor de la cabecera de tamaños.
   */
  trasPrecio?: boolean;
};

function parsearSinRol(
  filas: Array<{ texto: string; grande?: boolean; columna?: number; cabecera?: RenglonCrudo['cabecera'] }>,
): CartaSinRol {
  const salida: CartaSinRol = { lineas: [], secciones: [], notas: [], ignoradas: [] };
  let seccion = '';
  // El encabezado de la tabla de precios vigente («Personal Mediana Grande»):
  // vale hasta el siguiente título.
  let tamanosVigentes: string[] | null = null;
  // Lo último que se escribió, para pegarle el renglón que lo continúa. Un
  // renglón en blanco o un título lo cortan: separan bloques.
  let ultimo: { tipo: 'plato' | 'nota'; i: number } | null = null;
  // Los renglones que son el PRECIO DE LA SECCIÓN («BAJOS $8.000 / ALTOS
  // $10.000»). Se leen como siempre y al final se decide si se reparten.
  const bloques: BloqueDeSeccion[] = [];
  // El plato SIN precio que se acaba de escribir: los ingredientes que trae
  // debajo son suyos («MARGARITA» · «Salsa, Queso, Orégano.»). Cualquier otro
  // renglón lo suelta.
  let sinPrecio: number | null = null;
  // Ese plato sin precio salió de un renglón GRANDE («Canelones de pollo
  // stroganoff»): su descripción puede empezar en prosa, sin comas.
  let deTitulo = false;
  // Lo de arriba fue un plato con precio y nada lo ha cortado todavía.
  let trasPrecio = false;
  let columna: number | undefined;
  // Lo de justo arriba fue un título de sección.
  let tituloRecien = false;

  for (let i = 0; i < filas.length; i++) {
    const cruda = filas[i]!.texto.replace(/\s{2,}/g, ' ').trim();
    const previoSinPrecio: number | null = sinPrecio;
    const previoDeTitulo: boolean = deTitulo;
    sinPrecio = null;
    deTitulo = false;
    const previoTitulo = tituloRecien;
    tituloRecien = false;
    if (!cruda) { ultimo = null; trasPrecio = false; continue; }
    // Una columna nueva empieza un bloque: lo de su primer renglón no cuelga
    // del último plato de la columna anterior.
    if (filas[i]!.columna !== columna) trasPrecio = false;
    columna = filas[i]!.columna;
    const grande = filas[i]!.grande;

    // LA CABECERA DE TAMAÑOS de la carta (ver `celdasDeTamano`): sus precios
    // son de los sabores de toda la página, no de una sección.
    const cabecera = filas[i]!.cabecera;
    if (cabecera) {
      bloques.push({ linea: i + 1, seccion, texto: cruda, ...cabecera, deLaPagina: true });
      ultimo = null;
      trasPrecio = false;
      continue;
    }

    const precios = preciosDeLinea(cruda);
    const nombre = nombreDeLinea(cruda);
    const linea = i + 1;

    // 0. LO QUE NO ES DE LA CARTA: teléfono, redes, dirección, horario. Antes
    // salían como platos sin precio, o como SECCIONES —y todo lo de debajo
    // quedaba bajo un título «Domicilios 300 123 4567»—.
    const ruido = motivoDeRuido(cruda, precios);
    if (ruido) {
      salida.ignoradas.push({ linea, texto: cruda, motivo: ruido });
      ultimo = null;
      continue;
    }

    if (precios.length === 0) {
      // 0b. EL ENCABEZADO DE UNA TABLA DE PRECIOS. No es un plato: dice cómo
      // se llaman los precios de las filas que vienen debajo.
      const posible = encabezadoDeTamanos(nombre);
      // Solo los tamaños, sin título delante, es un encabezado mida lo que mida.
      const encabezado = grande !== false || posible?.titulo === '' ? posible : null;
      if (encabezado) {
        if (encabezado.titulo) {
          seccion = tituloDeSeccion(encabezado.titulo);
          if (!salida.secciones.includes(seccion)) salida.secciones.push(seccion);
        }
        tamanosVigentes = encabezado.tamanos;
        ultimo = null;
        continue;
      }

      // 0b'. EL SUBTÍTULO de la sección: «CHOW FAN» · «(ARROZ CHINO)».
      const subtitulo = previoTitulo ? subtituloEntreParentesis(cruda) : null;
      if (subtitulo) {
        const k = salida.secciones.lastIndexOf(seccion);
        seccion = `${seccion} (${subtitulo === subtitulo.toUpperCase() ? subtitulo.toLowerCase() : subtitulo})`;
        if (k >= 0) salida.secciones[k] = seccion;
        else salida.secciones.push(seccion);
        tituloRecien = true;
        continue;
      }

      // 0c. UNA INDICACIÓN AL CLIENTE: «(No olvides sumar esta michelada a tu
      // soda o cerveza preferida)». No es un plato ni sus ingredientes: va a
      // las notas de la sección. Antes, por empezar con paréntesis, se pegaba
      // a los ingredientes del último plato.
      const indicacion = grande !== true ? indicacionDeLaCarta(cruda) : null;
      if (indicacion) {
        salida.notas.push({ linea, seccion, texto: indicacion });
        ultimo = { tipo: 'nota', i: salida.notas.length - 1 };
        continue;
      }

      // 0c'. LA PRESENTACIÓN DE LA SECCIÓN, justo debajo del título y en
      // prosa que sigue en el renglón de abajo: «Se elaboran desde cero
      // utilizando / ingredientes 100% naturales…». Es una nota de la
      // sección, no un plato sin precio.
      if (previoTitulo && grande !== true && pareceDescripcion(cruda) && !esListaDeIngredientes(cruda)
        && filas[i + 1] && filas[i + 1]!.grande !== true && continuaAlDeArriba(filas[i + 1]!.texto)) {
        salida.notas.push({ linea, seccion, texto: cruda });
        ultimo = { tipo: 'nota', i: salida.notas.length - 1 };
        continue;
      }

      // 0c''. A ESCOGER PARA TODA LA SECCIÓN: «Espagueti | Fettuccine» debajo
      // de «Pasta larga». No son dos platos: el cliente escoge la pasta de
      // cualquiera de ellos.
      const aEscoger = previoTitulo && grande !== true ? opcionesConBarra(cruda) : null;
      if (aEscoger) {
        for (const opcion of aEscoger) {
          salida.lineas.push({
            linea, nombre: opcion, precio: null, seccion,
            rolForzado: {
              rol: 'guarnicion',
              motivo: `La carta da a escoger entre ${aEscoger.map((o) => `«${o}»`).join(' y ')} para los platos de «${seccion}».`,
            },
          });
        }
        ultimo = null;
        continue;
      }

      // 0d. LOS INGREDIENTES DE UN PLATO SIN PRECIO. En la pizzería los
      // sabores no llevan precio (lo pone la cabecera) y debajo de cada uno
      // van sus ingredientes; sin esto cada renglón de ingredientes salía como
      // otro plato sin precio llamado «Salsa, Queso, Orégano».
      if (previoSinPrecio !== null && grande !== true) {
        const plato = salida.lineas[previoSinPrecio]!;
        // Sin coma al final, lo que sigue solo es suyo si cierra la lista: una
        // o dos palabras con punto («Tocineta.»).
        const cierra = /\.$/.test(cruda) && cruda.split(/\s+/).length <= 2
          && preciosDeLinea(cruda).length === 0 && !/\.\s*$/.test(plato.descripcion ?? '');
        const sigue = plato.descripcion
          ? /,\s*$/.test(plato.descripcion) || continuaAlDeArriba(cruda) || cierra
          : esListaDeIngredientes(cruda) || (previoDeTitulo && esProsaDePlato(cruda));
        if (sigue) {
          plato.descripcion = unirTexto(plato.descripcion ?? '', cruda.replace(/^[,;\s]+/, '').replace(/^\(|\)$/g, ''));
          sinPrecio = previoSinPrecio;
          deTitulo = previoDeTitulo;
          continue;
        }
      }

      // 1. EL RENGLÓN QUE CONTINÚA AL DE ARRIBA. La carta parte los
      // ingredientes —y las notas— en dos renglones, y el segundo empieza en
      // minúscula o con una coma: «frescos, porción de papa a la francesa».
      // Suelto, eso era una fila sin precio con un nombre que no es de nada.
      const deTabla = esTituloDeTabla(filas, i) || (grande === false && esTituloDelMismoTamano(filas, i));
      if (ultimo && grande !== true && !deTabla && (
        continuaAlDeArriba(cruda) || ingredientesDelDeArriba(cruda, ultimo, salida.lineas)
      )) {
        const resto = cruda.replace(/^[,;\s]+/, '');
        if (ultimo.tipo === 'nota') {
          const n = salida.notas[ultimo.i]!;
          n.texto = unirTexto(n.texto, resto.replace(/\)\s*$/, ''));
          continue;
        }
        const plato = salida.lineas[ultimo.i]!;
        if (tienePrecio(plato)) {
          // Una lista con rayas que sigue en el renglón de abajo se une con su
          // raya: «… - zumo» + «Tajín - chamoy» es «… - zumo - Tajín - chamoy».
          // (Si empieza en minúscula sigue la PALABRA de arriba —«zumo» + «de
          // naranja»— y no lleva raya.)
          const conRaya = plato.descripcion && listaConRayas(plato.descripcion) && !/^[-–—]/.test(resto)
            && listaConRayas(resto) && !continuaAlDeArriba(resto)
            ? `- ${resto}`
            : resto;
          plato.descripcion = unirTexto(plato.descripcion ?? '', conRaya.replace(/^\(|\)$/g, ''));
          continue;
        }
      }

      // 2. UNA LISTA PARA ESCOGER escrita en un renglón: «Acompañamientos:
      // papa a la francesa, patacón o arroz». Cada opción sale como fila de
      // guarnición, en la sección donde estaba la lista.
      const lista = listaParaElegir(cruda);
      if (lista) {
        for (const opcion of lista.opciones) {
          salida.lineas.push({
            linea, nombre: opcion, precio: null, seccion,
            rolForzado: {
              rol: 'guarnicion',
              motivo: `La carta dice «${lista.grupo}»: el cliente escoge una con su plato.`,
            },
          });
        }
        ultimo = null;
        continue;
      }

      // 3. LOS INGREDIENTES DEL PLATO DE ARRIBA, en el renglón de debajo. Es
      // la forma más común de una carta impresa y la lista con comas que ya
      // recogía el paso 1 es solo uno de sus casos: «Carne de res 150 g con
      // queso y vegetales», «Acompañada de papa a la francesa y ensalada» o
      // «Incluye papa y gaseosa» también son de ESE plato. Antes de esto los
      // dos últimos caían en la nota de la sección —se le pegaban a TODOS los
      // platos— y el primero salía como una fila sin precio.
      if (ultimo && grande !== true && !deTabla && descripcionDelDeArriba(cruda, ultimo, salida.lineas, grande)) {
        const plato = salida.lineas[ultimo.i]!;
        plato.descripcion = unirTexto('', cruda.replace(/^\(|\)$/g, ''));
        continue;
      }

      // 4. LO QUE INCLUYEN LOS PLATOS: va a su descripción, no es un plato.
      const nota = notaDeInclusion(cruda);
      if (nota) {
        salida.notas.push({ linea, seccion, texto: nota });
        ultimo = { tipo: 'nota', i: salida.notas.length - 1 };
        continue;
      }

      // La decisión de si es un encabezado se toma con el nombre COMPLETO:
      // «Al gusto: 3 huevos pochados» separado dejaría «Al gusto», que es
      // corto y sin puntuación, o sea que pasaría por título de sección y se
      // llevaría por delante todos los platos que vienen debajo.
      //
      // DENTRO de una sección de guarniciones la longitud deja de ser pista:
      // «Papa criolla» y «Yuca frita» son cortas, sin precio y sin puntuación,
      // o sea exactamente un título — y cada opción se habría convertido en
      // una sección vacía. Ahí solo cuentan las pistas fuertes.
      const debil = !seccionDeGuarnicion(seccion);
      if (deTabla || pareceSeccion(nombre, grande, debil)) {
        // UN SABOR, NO UNA SECCIÓN: un nombre corto gritado (o más grande)
        // con su lista de ingredientes justo debajo y sin precio. Es la forma
        // de la pizzería; como sección, cada pizza quedaba vacía y sus
        // ingredientes como platos sueltos.
        if (!deTabla && esSaborConIngredientes(nombre, filas[i + 1], grande, filas[i + 2])) {
          salida.lineas.push({
            linea, nombre, precio: null, seccion, trasPrecio: false,
            aviso: 'No le encontramos precio. Escríbelo o borra la fila.',
          });
          sinPrecio = salida.lineas.length - 1;
          deTitulo = true;
          trasPrecio = false;
          ultimo = null;
          continue;
        }
        tamanosVigentes = null;
        // EL TÍTULO PARTIDO EN RENGLONES: «Pan artesanal» · «& de masa
        // madre». El segundo empieza en minúscula o con «&»: sigue al de
        // arriba, que todavía no tiene nada debajo.
        const sigueAlTitulo = previoTitulo && /^(\p{Ll}|&\s)/u.test(nombre);
        const titulo = tituloDeSeccion(nombre.replace(/\s*:\s*$/, ''));
        if (sigueAlTitulo) {
          const resto = nombre.replace(/\s*:\s*$/, '').trim();
          const unido = `${seccion} ${resto === resto.toUpperCase() ? resto.toLowerCase() : resto}`;
          const k = salida.secciones.lastIndexOf(seccion);
          if (k >= 0 && !salida.lineas.some((l) => l.seccion === seccion) && !salida.notas.some((n) => n.seccion === seccion)) {
            salida.secciones.splice(k, 1);
          }
          seccion = unido;
        } else {
          seccion = titulo;
        }
        if (!salida.secciones.includes(seccion)) salida.secciones.push(seccion);
        ultimo = null;
        trasPrecio = false;
        tituloRecien = true;
        continue;
      }
      salida.lineas.push({
        linea, ...separarDescripcion(nombre), precio: null, seccion,
        ...(trasPrecio && { trasPrecio: true }),
        aviso: 'No le encontramos precio. Escríbelo o borra la fila.',
      });
      sinPrecio = salida.lineas.length - 1;
      ultimo = null;
      continue;
    }

    // EL FINAL DE LA DESCRIPCIÓN, CON EL PRECIO DEL PLATO: el precio suelto
    // de debajo se pegó al último renglón del párrafo («y topping de queso
    // parmesano. $32.000»). Ese renglón sigue la descripción del plato sin
    // precio de arriba, y el precio es de ESE plato.
    if (previoSinPrecio !== null && precios.length === 1 && grande !== true && nombre) {
      const plato = salida.lineas[previoSinPrecio]!;
      if (plato.descripcion && (/,\s*$/.test(plato.descripcion) || continuaAlDeArriba(nombre))) {
        plato.descripcion = unirTexto(plato.descripcion, nombre.replace(/^[,;\s]+/, ''));
        plato.precio = precios[0]!;
        delete plato.aviso;
        ultimo = { tipo: 'plato', i: previoSinPrecio };
        trasPrecio = true;
        continue;
      }
    }

    // Puede ser el PRECIO DE LA SECCIÓN. Se lee igual que cualquier fila (si
    // al final no hay platos a los que repartírselo, se queda así) y se apunta.
    // (Aunque vaya en letra más grande: un renglón con precio nunca es un
    // título, y el pie de la sección suele ir destacado.)
    const bloque = bloqueDePrecios(cruda);
    if (bloque) bloques.push({ linea, seccion, texto: cruda, ...bloque });

    if (!nombre || nombre.length < 2) {
      salida.lineas.push({
        linea, nombre: cruda, precio: null, seccion,
        aviso: 'No pudimos separar el nombre del precio en esta línea.',
      });
      ultimo = null;
      continue;
    }

    if (precios.length > 1) {
      // Elegir uno por nuestra cuenta es justo el error caro: con «5.000 /
      // 7.000» quedarse con el primero vende barato el familiar y con el
      // último cobra de más el personal. Se deja vacío y se dice lo que hay —
      // con el nombre de cada precio cuando la carta lo da—.
      const delNombre = opcionesDelNombre(nombre, precios.length);
      const tamanos = tamanosVigentes?.length === precios.length
        ? tamanosVigentes
        : delNombre?.opciones;
      const plato = separarDescripcion(delNombre && tamanos === delNombre.opciones ? delNombre.base : nombre);
      salida.lineas.push({
        linea, ...plato, precio: null, seccion, precios,
        ...(tamanos ? { tamanos: [...tamanos] } : {}),
        aviso: avisoDePrecios(precios, tamanos),
      });
      // Los ingredientes del renglón de abajo también son de ESTE plato.
      ultimo = { tipo: 'plato', i: salida.lineas.length - 1 };
      trasPrecio = true;
      continue;
    }

    salida.lineas.push({ linea, ...separarDescripcion(nombre), precio: precios[0]!, seccion });
    ultimo = { tipo: 'plato', i: salida.lineas.length - 1 };
    trasPrecio = true;
  }

  repartirPreciosDeSeccion(salida, bloques);
  return salida;
}

// ── El precio de toda la sección ─────────────────────────────────────────────

interface BloqueDeSeccion {
  linea: number;
  seccion: string;
  texto: string;
  /** El nombre de cada precio («Bajo», «Alto»); vacío = vale para todos. */
  etiquetas: string[];
  precios: number[];
  /** La cabecera de tamaños de la carta: vale para los sabores de TODA la página. */
  deLaPagina?: boolean;
}

/** «todos a», «precio único», «c/u»: el precio vale para cualquier plato. */
const ETIQUETA_GENERICA = /^(todos?|todas?|todos a|todas a|a|cualquiera|cualquier|precio|precio unico|valor|cada uno|c u|cu|unidad|und)$/;

/** «BAJOS» → «Bajo»: el tamaño se nombra en singular, como el de un plato. */
function nombreDeTamano(etiqueta: string): string {
  const sinS = etiqueta.replace(/s$/i, '');
  const base = (sinS !== etiqueta && esTokenDeTamano(sinS) ? sinS : etiqueta).toLowerCase();
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/**
 * ¿El renglón es SOLO el precio de la sección? «BAJOS $8.000 / ALTOS
 * $10.000», «Sencilla 12.000», «Todos a $8.000».
 *
 * Se exige que cada precio lleve delante un nombre de tamaño («bajo», «alto»,
 * «copa», «grande»…) y que no quede NADA más en el renglón; o un solo precio
 * con una etiqueta que diga que vale para todos. «Tequila 8.000» no lo es: es
 * un plato.
 */
export function bloqueDePrecios(texto: string): { etiquetas: string[]; precios: number[] } | null {
  const numeros = numerosDeLinea(texto);
  if (numeros.length === 0 || numeros.length > 6 || numeros.some((n) => !n.esPrecio)) return null;
  const etiquetas: string[] = [];
  let desde = 0;
  for (const n of numeros) {
    etiquetas.push(texto.slice(desde, n.inicio).replace(/[$:|/=\-–—.,]+/g, ' ').replace(/\s+/g, ' ').trim());
    desde = n.fin;
  }
  const cola = texto.slice(desde).replace(/[$:|/=\-–—.,\s]+/g, '');
  const precios = numeros.map((n) => n.valor!);
  if (cola) return null;
  if (precios.length === 1 && ETIQUETA_GENERICA.test(normalizado(etiquetas[0]!))) {
    return { etiquetas: [], precios };
  }
  const deTamano = (e: string) => {
    const tokens = e.split(' ').filter(Boolean);
    return tokens.length >= 1 && tokens.length <= 2 && tokens.every((t) => esTokenDeTamano(t)
      || esTokenDeTamano(t.replace(/s$/i, '')));
  };
  if (!etiquetas.every(deTamano)) return null;
  return { etiquetas: etiquetas.map(nombreDeTamano), precios };
}

/**
 * Reparte el precio de la sección entre sus platos SIN precio.
 *
 * LA CARTA DE TRAGOS. «SHOTS» con dos columnas de nombres sin precio y al pie
 * «BAJOS $8.000 / ALTOS $10.000»: antes los tragos salían todos sin precio y
 * el pie como un producto llamado «BAJOS / ALTOS». Con un precio, cada plato
 * toma ese; con dos o más, cada uno viene en esos tamaños —y `sugerirVariantes`
 * los propone agrupados («Bajo», «Alto»)—.
 *
 * CUÁNDO A QUIÉN. Si los tamaños se repiten dentro de la sección («Sencilla
 * 12.000 / Doble 15.000» debajo de cada hamburguesa), cada grupo es de los
 * platos que tiene justo encima. Si no se repiten, es UN precio para toda la
 * sección, aunque la carta lo parta en dos columnas.
 *
 * Y CUÁNDO NO. Sin platos sin precio en la sección, el renglón se queda como
 * estaba (la fila de siempre, con su aviso). Un solo tamaño suelto («Bajo
 * 8.000») solo se reparte si hay al menos dos platos que lo esperan: con uno,
 * lo más probable es que sea un plato que se llama así.
 */
function repartirPreciosDeSeccion(salida: CartaSinRol, todosLosBloques: BloqueDeSeccion[]): void {
  if (todosLosBloques.length === 0) return;
  const lineasDeBloque = new Set(todosLosBloques.map((b) => b.linea));
  const esObjetivo = (l: FilaSinRol) => l.precio == null && !(l.precios && l.precios.length > 0)
    && !l.rolForzado && !lineasDeBloque.has(l.linea);
  const usados = new Set<number>();

  // LA CABECERA DE TAMAÑOS: sus precios son de los sabores de toda la página
  // —los platos sin precio que no cuelgan de un plato con precio— y solo si
  // hay al menos dos que los esperan.
  const pagina = todosLosBloques.filter((b) => b.deLaPagina);
  const bloques = todosLosBloques.filter((b) => !b.deLaPagina);
  for (const b of pagina) {
    // (Una fila «llamada» como una lista de ingredientes no es un sabor: es un
    // renglón al que el OCR le perdió el nombre de arriba. No se le inventan
    // precios.)
    const metas = salida.lineas.filter((l) => l.linea > b.linea && esObjetivo(l) && !l.trasPrecio
      && !l.nombre.includes(','));
    if (metas.length < 2) {
      salida.ignoradas.push({
        linea: b.linea,
        texto: b.texto,
        motivo: 'Son los precios de cada tamaño, pero no encontramos los platos sin precio a los que van.',
      });
      continue;
    }
    for (const l of metas) {
      l.precios = [...b.precios];
      l.tamanos = [...b.etiquetas];
      l.aviso = avisoDePrecios(b.precios, l.tamanos);
    }
    salida.ignoradas.push({
      linea: b.linea,
      texto: b.texto,
      motivo: 'Son los precios de cada tamaño: se los pusimos a los sabores de la carta.',
    });
  }
  if (pagina.length > 0) salida.ignoradas.sort((a, b) => a.linea - b.linea);
  if (bloques.length === 0) return;

  for (const seccion of [...new Set(bloques.map((b) => b.seccion))]) {
    const suyos = bloques.filter((b) => b.seccion === seccion);
    // Grupos: bloques seguidos, sin una fila de plato entre ellos.
    const filas = salida.lineas.filter((l) => l.seccion === seccion && !lineasDeBloque.has(l.linea));
    const grupos: Array<{ bloques: BloqueDeSeccion[]; antes: FilaSinRol[] }> = [];
    let pendientes: FilaSinRol[] = [];
    let k = 0;
    for (const b of suyos) {
      const entre = filas.filter((f) => f.linea < b.linea && !pendientes.includes(f)
        && !grupos.some((g) => g.antes.includes(f)));
      if (entre.length > 0 || grupos.length === 0) {
        pendientes = entre;
        grupos.push({ bloques: [b], antes: entre });
      } else {
        grupos[grupos.length - 1]!.bloques.push(b);
      }
      k++;
    }
    void k;
    const etiquetasDe = (g: { bloques: BloqueDeSeccion[] }) => g.bloques.flatMap((b) => b.etiquetas);
    const todas = grupos.flatMap(etiquetasDe).map((e) => e.toLowerCase());
    const repetidas = new Set(todas).size !== todas.length;

    const aplicar = (bs: BloqueDeSeccion[], objetivos: FilaSinRol[]) => {
      const precios = bs.flatMap((b) => b.precios);
      const etiquetas = bs.flatMap((b) => b.etiquetas);
      const genericos = bs.filter((b) => b.etiquetas.length === 0);
      if (genericos.length > 0 && bs.length > 1) return;
      const metas = objetivos.filter(esObjetivo);
      if (metas.length === 0) return;
      if (precios.length === 1 && genericos.length === 0 && metas.length < 2) return;
      for (const l of metas) {
        if (precios.length === 1) {
          l.precio = precios[0]!;
          l.aviso = 'Tomamos el precio que la carta pone para toda la sección. Revisa que sea el suyo.';
        } else {
          l.precios = [...precios];
          if (etiquetas.length === precios.length) l.tamanos = [...etiquetas];
          l.aviso = avisoDePrecios(precios, l.tamanos);
        }
      }
      for (const b of bs) usados.add(b.linea);
    };

    if (repetidas) {
      for (const g of grupos) aplicar(g.bloques, g.antes);
    } else {
      aplicar(suyos, filas);
    }
  }

  if (usados.size === 0) return;
  for (const b of bloques) {
    if (!usados.has(b.linea)) continue;
    salida.ignoradas.push({
      linea: b.linea,
      texto: b.texto,
      motivo: 'Es el precio de toda la sección: se lo pusimos a sus platos.',
    });
  }
  salida.lineas = salida.lineas.filter((l) => !usados.has(l.linea) || !lineasDeBloque.has(l.linea));
  salida.ignoradas.sort((a, b) => a.linea - b.linea);
}

/** Lo que una carta le dice al cliente, no lo que trae el plato. */
const RE_INDICACION = /^(no olvides|no te pierdas|recuerda|preguntanos|pregunta|pidela|pidelo|pide|agregale|agrega|anadele|anade|sumale|suma|consulta|aplica|aplican|valido|valida|sujeto|te recomendamos|recomendado|recomendada|ideal para|disponible|disponibles|importante)\b/;

/**
 * Una indicación de la carta al cliente, ya redactada para la nota de la
 * sección, o null. «(No olvides sumar esta michelada a tu soda o cerveza
 * preferida)» → «No olvides sumar esta michelada a tu soda o cerveza
 * preferida».
 */
export function indicacionDeLaCarta(texto: string): string | null {
  const contenido = texto.trim().replace(/^\(\s*/, '').replace(/\s*\)\s*$/, '').trim();
  if (contenido.split(/\s+/).length < 3) return null;
  if (!RE_INDICACION.test(normalizado(contenido))) return null;
  const limpio = contenido.replace(/[.;]+\s*$/, '');
  return limpio.charAt(0).toUpperCase() + limpio.slice(1);
}

/** «Mango biche - sal - limón», o un renglón que sigue esa lista: «- tajín». */
/**
 * ¿El renglón es una lista de ingredientes? «Salsa, Queso, Orégano.»: con
 * comas, sin precio, sin dos puntos (eso es una lista para escoger) y sin
 * hablar de toda la sección.
 */
function esListaDeIngredientes(texto: string): boolean {
  const t = texto.trim();
  if (!t.includes(',') || t.includes(':')) return false;
  if (preciosDeLinea(t).length > 0) return false;
  return !hablaDeLaSeccion(t) && !indicacionDeLaCarta(t);
}

/**
 * ¿Es la primera línea, en prosa, de la descripción de un plato? «Tubos de
 * pasta fresca rellena de pechuga». Sin precio, sin dos puntos y sin hablar
 * de toda la sección.
 */
function esProsaDePlato(texto: string): boolean {
  const t = texto.trim();
  if (t.includes(':') || preciosDeLinea(t).length > 0) return false;
  return pareceDescripcion(t) && !hablaDeLaSeccion(t) && !indicacionDeLaCarta(t);
}

/**
 * «Espagueti | Fettuccine»: dos a cuatro opciones cortas separadas por una
 * barra vertical o un punto medio, sin precio. La barra «/» no cuenta: es la
 * que va dentro de un nombre («Pie limón / maracuyá»).
 */
function opcionesConBarra(texto: string): string[] | null {
  if (!/[|·]/.test(texto) || preciosDeLinea(texto).length > 0) return null;
  const partes = texto.split(/\s*[|·]\s*/).map((p) => p.trim()).filter(Boolean);
  if (partes.length < 2 || partes.length > 4) return null;
  if (!partes.every((p) => /^[\p{L}][\p{L}\s'’-]*$/u.test(p) && p.split(/\s+/).length <= 3)) return null;
  return partes.map((p) => tituloDeSeccion(p));
}

/**
 * ¿«MARGARITA» es un sabor con sus ingredientes debajo, y no una sección? Lo es
 * si el nombre es corto, no suena a sección («BEBIDAS», «PIZZAS») y el renglón
 * de justo abajo es una lista de ingredientes que no va más grande.
 */
function esSaborConIngredientes(
  nombre: string,
  siguiente: { texto: string; grande?: boolean } | undefined,
  grande?: boolean,
  despues?: { texto: string; grande?: boolean },
): boolean {
  if (!siguiente || siguiente.grande === true) return false;
  const limpio = nombre.replace(/\s*:\s*$/, '').trim();
  if (limpio !== nombre.trim() || limpio.split(/\s+/).length > 4) return false;
  // Una sección se titula en plural («BEBIDAS», «PIZZAS»); un sabor que lleva
  // una palabra del vocabulario va en singular («VEGETARIANA», «POLLO»).
  if (suenaASeccion(limpio) && /s$/.test(normalizado(limpio))) return false;
  const debajo = siguiente.texto.replace(/\s{2,}/g, ' ');
  // La lista con comas, o la prosa del plato si el nombre va más grande y la
  // prosa sigue en el renglón de abajo («Tubos de pasta fresca rellena de
  // pechuga / de pollo, bañados…»).
  return esListaDeIngredientes(debajo)
    || (grande === true && esProsaDePlato(debajo) && !!despues && continuaAlDeArriba(despues.texto));
}

function listaConRayas(texto: string): boolean {
  return /\s[-–—]\s/.test(texto) || /^[-–—]\s*\S/.test(texto.trim());
}

/**
 * El plato de arriba tiene precio: uno, o varios tamaños. Una pizza con sus
 * cuatro precios es tan plato como una con uno, y sus ingredientes del
 * renglón de abajo son suyos.
 */
function tienePrecio(plato: { precio: number | null; precios?: number[] }): boolean {
  return plato.precio != null || (plato.precios?.length ?? 0) > 1;
}

/** Largo máximo de una descripción armada con renglones de la carta. */
const DESCRIPCION_MAX = 300;

function unirTexto(base: string, mas: string): string {
  const junto = (base ? `${base.trim()} ${mas.trim()}` : mas.trim())
    .replace(/\s+([,;.])/g, '$1')
    .replace(/\s{2,}/g, ' ');
  return junto.length > DESCRIPCION_MAX ? junto.slice(0, DESCRIPCION_MAX).trim() : junto;
}

/**
 * ¿El renglón sigue al de arriba en vez de empezar algo nuevo?
 *
 * Empieza en MINÚSCULA, o con una coma o un paréntesis. En una carta un plato,
 * un título o una nota empiezan en mayúscula; lo que arranca en minúscula es
 * la segunda mitad de algo que no cupo en un renglón.
 */
export function continuaAlDeArriba(texto: string): boolean {
  const t = texto.trim();
  if (/^[,;(]/.test(t)) return true;
  // La PRIMERA letra del renglón, no la primera que aparezca: «3 huevos
  // pochados» empieza por un número y es un plato, no una continuación.
  const primera = t.charAt(0);
  return /\p{L}/u.test(primera) && primera === primera.toLowerCase() && primera !== primera.toUpperCase();
}

/**
 * Los ingredientes escritos en el renglón de DEBAJO del plato, con mayúscula:
 *
 *     Sandwich criollo        19.000
 *     Pan argentino, jamón, queso
 *
 * Se exige una lista (lleva coma) y que el plato de arriba tenga precio y aún
 * no tenga descripción: así un segundo renglón suelto no se pega en cadena.
 * Lo que se arriesga —un plato al que el OCR le perdió el precio quedando como
 * descripción del de arriba— se ve en la vista previa, en el campo de
 * ingredientes del plato, que es donde el dueño mira.
 */
function ingredientesDelDeArriba(
  texto: string,
  ultimo: { tipo: 'plato' | 'nota'; i: number },
  lineas: ReadonlyArray<{ precio: number | null; descripcion?: string }>,
): boolean {
  if (ultimo.tipo !== 'plato') return false;
  const plato = lineas[ultimo.i];
  if (!plato || !tienePrecio(plato)) return false;
  // La lista con rayas partida en dos renglones: el segundo sigue la lista.
  if (plato.descripcion) {
    return listaConRayas(plato.descripcion) && listaConRayas(texto) && !texto.includes(':');
  }
  const lista = texto.includes(',') || listaConRayas(texto);
  return lista && !texto.includes(':') && !/[.;]\s*\S/.test(texto);
}

/**
 * Lo que habla de TODA la sección y no de un plato: «Todos nuestros
 * sándwiches…», «Todas las carnes…», «Cada plato…». Eso es una nota aunque
 * caiga justo debajo de un plato.
 */
function hablaDeLaSeccion(texto: string): boolean {
  return /^(todos|todas|todo|toda|nuestros|nuestras|cada|aplica|nota)\b/.test(normalizado(texto));
}

/**
 * ¿Este renglón SIN precio es la descripción del plato de arriba?
 *
 * Solo se pregunta cuando el de arriba es un plato CON precio y aún sin
 * descripción —así un renglón no se pega en cadena— y el renglón no va
 * escrito más grande (eso lo filtra quien llama).
 *
 * Lo que lo impide es que parezca OTRA COSA, de la pista más fuerte a la débil:
 *
 *   1. Que hable de toda la sección («Todos nuestros…»): es una nota.
 *   2. Que sea un título: GRITADO y corto, acabado en dos puntos, o que
 *      empiece por el nombre en plural de una sección («Bebidas calientes»).
 *      Con la geometría leída esto ya lo dijo el tamaño de la letra, así que
 *      solo cuenta en el texto plano.
 *   3. Que sea el SIGUIENTE plato al que el OCR le perdió el precio. Se
 *      reconoce porque empieza igual que el de arriba («Hamburguesa sencilla»
 *      y debajo «Hamburguesa doble»), o porque es demasiado corto para ser una
 *      lista de ingredientes (menos de tres palabras y sin comas).
 *
 * Lo que se arriesga —un plato sin precio convertido en descripción— se ve en
 * la vista previa, en el campo de ingredientes del plato de arriba.
 */
function descripcionDelDeArriba(
  texto: string,
  ultimo: { tipo: 'plato' | 'nota'; i: number },
  lineas: ReadonlyArray<{ nombre: string; precio: number | null; descripcion?: string }>,
  grande?: boolean,
): boolean {
  if (ultimo.tipo !== 'plato') return false;
  const plato = lineas[ultimo.i];
  if (!plato || !tienePrecio(plato) || plato.descripcion) return false;
  const t = texto.trim();
  if (hablaDeLaSeccion(t)) return false;

  if (grande !== false) {
    const sinDosPuntos = t.replace(/\s*:\s*$/, '');
    if (t.endsWith(':')) return false;
    if (vaEnMayusculas(sinDosPuntos) && sinDosPuntos.split(/\s+/).length <= 6) return false;
    const primera = normalizado(sinDosPuntos).split(' ')[0] ?? '';
    if (!t.includes(',') && PALABRAS_DE_SECCION.includes(primera) && /s$/.test(primera)) return false;
  }

  const palabras = normalizado(t).split(' ').filter(Boolean);
  const delPlato = normalizado(plato.nombre).split(' ').filter(Boolean);
  const lista = t.includes(',') || listaConRayas(t);
  if (!lista && palabras[0] === delPlato[0] && pareceOtroPlato(t, plato.nombre, palabras, delPlato)) {
    return false;
  }
  if (!lista && palabras.length < 3) return false;
  return true;
}

/**
 * Los verbos con que una carta describe cómo se hace o se sirve un plato.
 * Sin tildes ni eñe: se prueban sobre el texto `normalizado`.
 */
const VERBO_PREPARACION = /\b(preparad[oa]s?|elaborad[oa]s?|hech[oa]s?|banad[oa]s?|servid[oa]s?|acompanad[oa]s?|gratinad[oa]s?|saltead[oa]s?|marinad[oa]s?|cocinad[oa]s?|asad[oa]s? (a|al|en|con)|hornead[oa]s?|apanad[oa]s?|rellen[oa]s? (de|con)|trae|incluye)\b/;

/**
 * Un renglón que EMPIEZA como el plato de arriba, ¿es el siguiente plato
 * (al que el OCR le perdió el precio) o la descripción del de arriba?
 *
 * «ARROZ CON CAMARONES 59.000» y debajo «Arroz de la casa preparado con
 * vegetales y camarones» es una descripción: es la forma en que la carta
 * explica el plato, y casi siempre repite su primera palabra. Rechazarla por
 * empezar igual la convertía en una fila sin precio y dejaba al plato sin
 * ingredientes — el reporte del 20 de octubre.
 *
 * Es otro plato solo si tiene la MISMA FORMA que el de arriba. Lo que la
 * delata como descripción, cualquiera de las tres:
 *   - va escrita distinto: la carta escribe TODOS sus nombres igual, así que
 *     un nombre gritado con un renglón en minúsculas debajo es su texto;
 *   - es bastante más larga que el nombre (tres palabras o más);
 *   - dice cómo se hace o se sirve («preparado», «bañado», «acompañado»…).
 */
function pareceOtroPlato(texto: string, nombrePlato: string, palabras: string[], delPlato: string[]): boolean {
  if (vaEnMayusculas(texto) !== vaEnMayusculas(nombrePlato)) return false;
  if (palabras.length >= delPlato.length + 3) return false;
  if (VERBO_PREPARACION.test(normalizado(texto))) return false;
  return true;
}

/** Las palabras que nombran lo que viene con el plato. */
const NOMBRE_GUARNICION = /^(acompa[nñ]amientos?|acompa[nñ]antes?|guarnici[oó]n(es)?|contornos?|principios?)$/i;

/** El verbo con el que una carta pide escoger. */
const VERBO_ELEGIR = /^(escoge|escoja|escojan|elige|elija|elijan|selecciona|seleccione)$/i;

/** Parte «papa a la francesa, patacón o arroz» en sus opciones. */
function opcionesDeLista(texto: string): string[] | null {
  const partes = texto
    .replace(/[.;]+\s*$/, '')
    .split(/\s*,\s*|\s*;\s*|\s*\/\s*|\s+o\s+|\s+u\s+/i)
    .map((p) => p.replace(/^(y|o|u)\s+/i, '').trim())
    .filter(Boolean);
  // Una opción larga es prosa, no una opción: «Papa a la francesa con salsa
  // de la casa y queso gratinado» no la escoge nadie de una lista.
  if (partes.length < 2 || partes.some((p) => p.length > 40 || preciosDeLinea(p).length > 0)) return null;
  return partes.map((p) => p.charAt(0).toUpperCase() + p.slice(1));
}

/**
 * Un renglón que es una LISTA PARA ESCOGER. Las tres formas en que se escribe
 * en una carta de aquí:
 *
 *   «Acompañamientos: papa a la francesa, patacón o arroz»
 *   «Escoge tu acompañamiento: papa, yuca o arroz» (y «Elige tu proteína: …»)
 *   «Acompañado de papa a la francesa o patacón»
 *
 * La última es la sutil: «acompañado de papa O patacón» es escoger, pero
 * «acompañado de papa Y ensalada» es lo que trae — eso es una nota, no una
 * lista. Por eso esa forma exige una «o».
 *
 * Con una sola opción no hay nada que escoger: es lo que trae, y lo recoge
 * `notaDeInclusion`.
 */
export function listaParaElegir(texto: string): { grupo: string; opciones: string[] } | null {
  const t = texto.trim();
  const conDosPuntos = t.match(/^([^:]{3,40}?)\s*:\s*(.+)$/);
  if (conDosPuntos) {
    const cabeza = conDosPuntos[1]!.trim().split(/\s+/);
    const verbo = VERBO_ELEGIR.test(cabeza[0] ?? '');
    const sustantivos = cabeza
      .slice(verbo ? 1 : 0)
      .filter((p) => !/^(tu|su|tus|sus|el|la|los|las|un|una|entre|a|para|de)$/i.test(p))
      .filter((p) => !/^(elegir|escoger|elecci[oó]n)$/i.test(p));
    const nombraGuarnicion = sustantivos.some((p) => NOMBRE_GUARNICION.test(p));
    if ((verbo && sustantivos.length > 0 && sustantivos.length <= 3) || (nombraGuarnicion && sustantivos.length <= 3)) {
      const opciones = opcionesDeLista(conDosPuntos[2]!);
      if (!opciones) return null;
      const grupo = nombraGuarnicion
        ? 'Acompañamiento'
        : sustantivos.join(' ').charAt(0).toUpperCase() + sustantivos.join(' ').slice(1).toLowerCase();
      return { grupo, opciones };
    }
    return null;
  }

  // «Escoge entre papa, yuca o arroz», sin dos puntos.
  const verboSuelto = t.match(/^(?:escoge|escoja|elige|elija)\s+(?:entre\s+)?(.+)$/i);
  if (verboSuelto) {
    const opciones = opcionesDeLista(verboSuelto[1]!);
    return opciones ? { grupo: 'Acompañamiento', opciones } : null;
  }

  // «… acompañado de papa a la francesa o patacón».
  const acompanado = t.match(/\b(?:acompa[nñ]ad[oa]s?|servid[oa]s?)\s+(?:con|de)\s+(.+)$/i);
  if (acompanado && /\s(o|u)\s/i.test(acompanado[1]!)) {
    const opciones = opcionesDeLista(acompanado[1]!);
    return opciones ? { grupo: 'Acompañamiento', opciones } : null;
  }
  return null;
}

/**
 * Un renglón que dice lo que TRAEN los platos, ya redactado para su
 * descripción. `null` si no lo es.
 *
 * «Todos nuestros sándwiches van acompañados de vegetales frescos, porción de
 * papa a la francesa» → «Acompañado de vegetales frescos, porción de papa a la
 * francesa». Se le quita el «todos nuestros sándwiches van», que en la ficha
 * de UN sándwich sobra.
 */
export function notaDeInclusion(texto: string): string | null {
  const t = texto.trim().replace(/\s{2,}/g, ' ');
  if (t.length < 8 || t.split(' ').length < 2) return null;
  const n = normalizado(t);
  const empieza = /^(todos|todas|nuestros|nuestras|incluye|incluyen|viene|vienen|acompanad|servid|con )/.test(n);
  const primeras = n.split(' ').slice(0, 8).join(' ');
  const menciona = /\b(acompanad[oa]s?|incluyen?|vienen? con|van con|servid[oa]s? con)\b/.test(primeras);
  if (!empieza && !menciona) return null;

  // Desde el verbo que dice qué trae: lo de antes («Todos nuestros
  // sándwiches van») es de toda la sección y en la ficha de UN plato sobra.
  const desde = t.search(/\b(acompa[nñ]ad[oa]s?|incluyen?|vienen?\s+con|servid[oa]s?\s+con)\b/i);
  let nota = desde > 0 ? t.slice(desde) : t;
  nota = nota
    .replace(/^acompa([nñ])ad([oa])s\b/i, 'acompa$1ad$2')
    .replace(/^servid([oa])s\b/i, 'servid$1')
    .replace(/^incluyen\b/i, 'incluye')
    .replace(/^vienen\b/i, 'viene')
    .replace(/[.;]+\s*$/, '')
    .trim();
  if (!nota) return null;
  return nota.charAt(0).toUpperCase() + nota.slice(1);
}

/** Cada fila con el rol que se le propone. Va aparte para no tocar los cinco `push`. */
function conRol(carta: CartaSinRol): CartaLeida {
  return {
    secciones: carta.secciones,
    notas: carta.notas,
    ignoradas: carta.ignoradas,
    lineas: carta.lineas.map(({ rolForzado, trasPrecio: _tras, ...l }) => {
      void _tras;
      let { rol, motivo } = rolForzado
        ?? rolDeLinea({ nombre: l.nombre, seccion: l.seccion, precio: l.precio });
      // Un nombre que suena a bebida («COLOMBIANA», que es una gaseosa) con su
      // lista de INGREDIENTES debajo es un plato: la pizza Colombiana.
      if (!rolForzado && rol === 'acompanamiento' && motivo?.startsWith('Suena')
        && l.descripcion && esListaDeIngredientes(l.descripcion)) {
        rol = 'plato';
        motivo = undefined;
      }
      // Una guarnición SIN precio no es una fila incompleta: viene incluida.
      // El aviso de «no le encontramos precio» la habría pintado en ámbar y
      // dejado fuera de la creación.
      const aviso = rol === 'guarnicion' && l.precio == null && !l.precios ? undefined : l.aviso;
      const { aviso: _quitado, ...resto } = l;
      void _quitado;
      return {
        ...resto,
        ...(aviso ? { aviso } : {}),
        rol,
        ...(motivo ? { motivoRol: motivo } : {}),
      };
    }),
  };
}

/**
 * Arma el CSV que come el importador de siempre.
 *
 * Existe aquí y no en el portal para que el ESCAPE viva junto al que lo lee
 * (`splitCsvLine`): un plato que se llame «Arroz, pollo y "especial"» tiene
 * que volver entero del otro lado, y dos implementaciones del mismo escape
 * acaban discrepando en el caso raro — que es el que rompe un catálogo.
 */
export function filasACsv(
  filas: Array<{ nombre: string; precio: number | null; seccion?: string; descripcion?: string }>,
): string {
  const celda = (v: string): string => {
    const s = (v ?? '').trim();
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lineas = ['nombre,precio,seccion,descripcion'];
  for (const f of filas) {
    // Una fila sin precio no se escribe: el importador la rechazaría igual, y
    // colarla solo llenaría la vista previa de errores que ya se avisaron.
    if (f.precio == null || !(f.precio > 0)) continue;
    lineas.push([
      celda(f.nombre),
      String(Math.round(f.precio)),
      celda(f.seccion ?? ''),
      celda(f.descripcion ?? ''),
    ].join(','));
  }
  return lineas.join('\n');
}
