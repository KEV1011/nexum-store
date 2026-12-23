// ── «¿Qué se te antoja?» y buscar por plato ──────────────────────────────────
//
// EL HUECO. La home agrupaba por TIPO DE NEGOCIO (restaurante, supermercado,
// droguería) y el buscador solo comparaba el NOMBRE del local. Quien tiene
// ganas de una hamburguesa no busca «BETOS»: busca hamburguesa. Si BETOS vende
// seis y su nombre no lo dice, para la app no existían.
//
// Los productos ya llegan al teléfono con la lista de comercios, así que todo
// esto se decide aquí, sin pedirle nada nuevo al servidor.
//
// LAS REGLAS QUE IMPIDEN QUE ESTO MIENTA:
//
// 1. Un plato tiene UN antojo, el primero que case en el orden del catálogo.
//    «Hamburguesa de pollo» es hamburguesa, no pollo; por eso los tipos de
//    plato van antes que los ingredientes sueltos.
// 2. Primero manda el NOMBRE del plato; si no dice nada, la SECCIÓN de la
//    carta. «La Bestia» en la sección HAMBURGUESAS es una hamburguesa.
// 3. Lo que el local ofrece al pagar Y suena a acompañamiento
//    ([esParaAcompanar]: la gaseosa, las papas) no clasifica al
//    local: una malteada de acompañamiento no convierte una hamburguesería en
//    heladería. Una PIZZA marcada «al pagar» sigue siendo una pizza.
// 4. Un antojo se enseña en cuanto UN local lo tenga (ver
//    [kMinLocalesPorAntojo]). Uno sin ninguno nunca sale: llevaría a una lista
//    vacía, que se lee como app rota.
// 5. Un nombre que solo dice el SABOR («Mexicana», «Pollo BBQ») no le gana a
//    una sección que dice el PLATO («PIZZAS»): en una pizzería, «Mexicana» es
//    una pizza. Y si ni la sección lo dice («ESPECIALES»), lo dice el LOCAL:
//    en «Pieros Pizza», la «Hawaiana» es una pizza (ver [antojoDelLocal]).
//    Pero solo en una sección GENÉRICA («Especiales», «Tradicionales»): una
//    sección con nombre propio que no reconocemos («Panne Cook», «Lasagna»,
//    «Panzerotti») es OTRO plato, no la especialidad del local.

import 'package:nexum_client/features/businesses/domain/entities/'
    'business_entity.dart';
import 'package:nexum_client/features/businesses/domain/licores.dart';

/// Un antojo del catálogo cerrado.
class Antojo {
  const Antojo({
    required this.clave,
    required this.nombre,
    required this.palabras,
    this.soloComoPlato = false,
    this.ingrediente = false,
    this.estilos = const [],
  });

  /// Identificador estable: también es el nombre de su ilustración.
  final String clave;

  /// Cómo se ve en la tarjeta («Hamburguesas»).
  final String nombre;

  /// Palabras normalizadas (sin tildes, minúscula) que lo delatan. Casan como
  /// palabra entera, con o sin plural («taco» casa «tacos»).
  final List<String> palabras;

  /// Sus palabras solo cuentan cuando nombran EL PLATO, no un ingrediente:
  /// «Pollo asado» y «1/2 pollo broaster» son pollo; «Arroz con pollo»,
  /// «Ajiaco con pollo» o «Sopa de pollo» no lo son — ahí el pollo va dentro
  /// de otra cosa, y quien tiene antojo de pollo asado no los busca.
  final bool soloComoPlato;

  /// Es más un INGREDIENTE que una forma de plato (el pollo, la carne, el
  /// camarón): en el nombre de un plato de la sección PIZZAS o HAMBURGUESAS,
  /// dice de qué es, no qué es (regla 5).
  final bool ingrediente;

  /// De sus [palabras], las que solo describen un SABOR o un estilo
  /// («mexicana», «china»). Un taco es mexicano siempre; una pizza
  /// «Mexicana» no es comida mexicana.
  final List<String> estilos;

  /// La ilustración 3D (Fluent Emoji, MIT). Ver
  /// `tools/procesar-ilustraciones-3d.py --antojo`.
  String get ilustracion => 'assets/antojos/$clave.png';
}

/// El catálogo, EN ORDEN DE PRIORIDAD (regla 1). Cerrado a propósito: con
/// texto libre «Hamburguesas», «Burgers» y «Hamburguesería» serían tres
/// antojos distintos del mismo plato.
const List<Antojo> kAntojos = [
  Antojo(clave: 'salchipapas', nombre: 'Salchipapas', palabras: [
    'salchipapa', 'choripapa', 'salchipollo',
  ]),
  Antojo(clave: 'hamburguesas', nombre: 'Hamburguesas', palabras: [
    'hamburguesa', 'burger', 'hamburger',
  ]),
  Antojo(clave: 'perros', nombre: 'Perros', palabras: [
    'perro caliente', 'perro', 'perrito', 'hot dog', 'hotdog',
  ]),
  Antojo(clave: 'pizza', nombre: 'Pizza', palabras: [
    'pizza', 'pizzeta', 'calzone', 'pizze',
  ]),
  Antojo(clave: 'sushi', nombre: 'Sushi', palabras: [
    'sushi', 'maki', 'nigiri', 'sashimi', 'temaki', 'roll',
  ]),
  Antojo(clave: 'mexicana', nombre: 'Mexicana', palabras: [
    'taco', 'burrito', 'quesadilla', 'nacho', 'fajita', 'mexicana',
    'mexicano', 'enchilada',
  ], estilos: ['mexicana', 'mexicano']),
  Antojo(clave: 'arepas', nombre: 'Arepas', palabras: ['arepa']),
  Antojo(clave: 'empanadas', nombre: 'Empanadas', palabras: ['empanada']),
  Antojo(clave: 'sandwiches', nombre: 'Sándwiches', palabras: [
    'sandwich', 'sanduche', 'sanduchito', 'wrap', 'panini', 'sandwiche',
  ]),
  Antojo(clave: 'ensaladas', nombre: 'Ensaladas', palabras: [
    'ensalada', 'bowl', 'insalata', 'insalate',
  ]),
  Antojo(clave: 'pastas', nombre: 'Pastas', palabras: [
    'pasta', 'espagueti', 'spaghetti', 'lasana', 'lasagna', 'fettuccine',
    'fetuccini', 'raviol', 'ravioli', 'macarron', 'canelon',
  ]),
  Antojo(clave: 'oriental', nombre: 'Oriental', palabras: [
    'arroz chino', 'arroz oriental', 'chop suey', 'wok', 'ramen', 'lumpia',
    'chaufa', 'yakimeshi', 'oriental', 'china', 'chino', 'thai', 'teriyaki',
  ], estilos: ['oriental', 'china', 'chino', 'thai', 'teriyaki']),
  Antojo(clave: 'mariscos', nombre: 'Mariscos', palabras: [
    'marisco', 'camaron', 'ceviche', 'pescado', 'mojarra', 'trucha',
    'langostino', 'salmon', 'tilapia', 'robalo', 'bagre', 'cazuela',
  ], ingrediente: true),
  Antojo(clave: 'desayunos', nombre: 'Desayunos', palabras: [
    'desayuno', 'calentado', 'changua', 'omelette', 'omelet', 'perico',
    'huevos revueltos', 'huevos rancheros', 'huevos al gusto', 'tamal',
    'pancake', 'caldo',
  ]),
  // Pollo ANTES que asados: «Pollo asado» y «Alitas BBQ» son pollo, aunque
  // lleven «asado» y «bbq», que también son palabras de la parrilla.
  Antojo(
    clave: 'pollo',
    nombre: 'Pollo',
    soloComoPlato: true,
    ingrediente: true,
    palabras: [
      'pollo', 'alita', 'broaster', 'nugget', 'pechuga', 'apanado',
    ],
  ),
  Antojo(clave: 'asados', nombre: 'Asados', palabras: [
    'churrasco', 'punta de anca', 'costilla', 'bbq', 'parrilla', 'lomo',
    'carne asada', 'asado', 'picada', 'chorizo', 'solomito', 'baby beef',
    'sobrebarriga', 'morcilla', 'parrillada',
  ], ingrediente: true, estilos: ['bbq']),
  Antojo(clave: 'almuerzos', nombre: 'Almuerzos', palabras: [
    'almuerzo', 'corrientazo', 'ejecutivo', 'menu del dia', 'plato del dia',
    'arroz con pollo',
    'bandeja paisa', 'sancocho', 'ajiaco', 'sopa', 'mondongo', 'frijolada',
  ]),
  Antojo(clave: 'postres', nombre: 'Postres', palabras: [
    'postre', 'torta', 'brownie', 'cheesecake', 'flan', 'tiramisu', 'waffle',
    'crepe', 'cupcake', 'gelatina', 'tres leches', 'arroz con leche',
    'merengon', 'fresas con crema', 'oblea', 'brevas',
  ]),
  Antojo(clave: 'helados', nombre: 'Helados', palabras: [
    'helado', 'paleta', 'cono', 'malteada', 'sundae', 'banana split',
    'granizado', 'frappe',
  ]),
  Antojo(clave: 'cafe', nombre: 'Café', palabras: [
    'cafe', 'tinto', 'capuchino', 'cappuccino', 'latte', 'espresso',
    'mocaccino', 'chocolate caliente', 'aromatica',
  ]),
  Antojo(clave: 'panaderia', nombre: 'Panadería', palabras: [
    'pan', 'pandebono', 'pan de bono', 'croissant', 'almojabana', 'bunuelo',
    'pandeyuca', 'roscon', 'mantecada', 'achira',
  ]),
];

/// Cuántos locales tienen que ofrecer un antojo para que se enseñe (regla 4).
///
/// Era DOS («con uno no es una categoría, es un local»), y en una ciudad que
/// empieza con pocos comercios eso escondía justo lo que el cliente buscaba:
/// con una sola pizzería, «Pizza» no salía nunca y parecía que la app no
/// reconocía las pizzas. Con uno la puerta lleva a ese local con sus pizzas,
/// que es una respuesta, no una lista vacía.
const int kMinLocalesPorAntojo = 1;

/// Texto comparable: minúscula, sin tildes, solo letras y números separados
/// por un espacio. «Hamburguésa  DOBLE!» → «hamburguesa doble».
String normalizarTexto(String texto) {
  const conTilde = 'áàäâãéèëêíìïîóòöôõúùüûñç';
  const sinTilde = 'aaaaaeeeeiiiiooooouuuunc';
  final b = StringBuffer();
  for (final r in texto.toLowerCase().runes) {
    final c = String.fromCharCode(r);
    final i = conTilde.indexOf(c);
    b.write(i >= 0 ? sinTilde[i] : c);
  }
  return b
      .toString()
      .replaceAll(RegExp('[^a-z0-9]+'), ' ')
      .trim();
}

final Map<String, RegExp> _patrones = {
  for (final a in kAntojos)
    a.clave: RegExp(
      // Palabra entera, con plural opcional: «taco» casa «tacos» y «perro»
      // casa «perros», pero «pan» no casa «panela» ni «pancho».
      '(^| )(${a.palabras.map(RegExp.escape).join('|')})(s|es)?( |\$)',
    ),
};

/// Palabras que, justo delante, convierten lo que sigue en un INGREDIENTE:
/// «empanada DE pollo», «arroz CON pollo», «pizza Y pollo».
const Set<String> _enlacesDeIngrediente = {
  'de', 'del', 'con', 'y', 'en', 'al', 'a', 'la', 'sin', 'extra', 'mas',
};

/// La coincidencia nombra el plato y no un ingrediente (ver
/// [Antojo.soloComoPlato]).
bool _nombraElPlato(String normalizado, Match m) {
  final antes = normalizado.substring(0, m.start).trim();
  if (antes.isEmpty) return true;
  final previa = antes.split(' ').last;
  return !_enlacesDeIngrediente.contains(previa);
}

/// Lo que un texto dice de un antojo, y si lo dice FLOJO: solo por un
/// ingrediente o un sabor (regla 5).
class _Casa {
  const _Casa(this.antojo, {required this.flojo, required this.soloEstilo});
  final Antojo antojo;

  /// Ingrediente o sabor: dice de qué es el plato, no qué es.
  final bool flojo;

  /// Casó SOLO por una palabra de sabor («Mexicana»). Esa la puede corregir
  /// también el local (regla 5); un ingrediente como el pollo no, porque unas
  /// «Alitas» en una hamburguesería siguen siendo pollo.
  final bool soloEstilo;
}

/// El antojo de un texto ya normalizado, o null.
_Casa? _casaDeTexto(String normalizado) {
  if (normalizado.isEmpty) return null;
  for (final a in kAntojos) {
    final patron = _patrones[a.clave]!;
    final casadas = patron
        .allMatches(normalizado)
        .where((m) => !a.soloComoPlato || _nombraElPlato(normalizado, m))
        .map((m) => m.group(2)!)
        .toList();
    if (casadas.isEmpty) continue;
    final soloEstilo = casadas.every(a.estilos.contains);
    return _Casa(a, flojo: a.ingrediente || soloEstilo, soloEstilo: soloEstilo);
  }
  return null;
}

Antojo? _antojoDeTexto(String normalizado) => _casaDeTexto(normalizado)?.antojo;

/// Un combo o una promoción no dice en su nombre qué es («Combo 1»): lo dice
/// lo que trae («Hamburguesa sencilla + papas + gaseosa»).
final RegExp _esCombo =
    RegExp(r'(^| )(combo|combos|promo|promocion|oferta|paquete)( |$)');

/// Lo que NO es un plato aunque lo venda una pizzería: la bebida, el agua, la
/// salsa aparte. Sin esto, en «Pieros Pizza» el «Agua sin gas» de la sección
/// BEBIDAS acabaría en el antojo de pizza (regla 5).
final RegExp _noEsPlato = RegExp(
  r'(^| )(bebida|gaseosa|agua|jugo|limonada|naranjada|cerveza|soda|refresco|'
  r'coca|cola|pepsi|postobon|sprite|malta|te|vino|licor|michelada|bebidas|'
  r'adicion|adicional|adiciones|extra|extras|salsa|salsas|porcion|domicilio|'
  r'empaque|desechable|papa|papas|papitas|francesa)(s|es)?( |$)',
);

/// Secciones de OTRO tiempo de la comida: lo que va en ENTRADAS o en
/// ACOMPAÑAMIENTOS de una pizzería no es una pizza. Sin esto, en «Pieros
/// Pizza» la «Focaccina» y la «Mozzarella in Carrozza» de las entradas salían
/// en el antojo de pizza con el dibujo de la pizza.
final RegExp _seccionDeOtroTiempo = RegExp(
  r'(^| )(entrada|entradas|entrante|entrantes|antipasto|antipasti|aperitivo|'
  r'aperitivos|para compartir|para picar|acompanamiento|acompanamientos|'
  r'acompanante|acompanantes|guarnicion|guarniciones|insalata|insalate|'
  r'contorni)( |$)',
);

/// Es de verdad algo para ACOMPAÑAR (la gaseosa, las papas, el adicional) y
/// no un plato: lo que no clasifica al local ni lleva dibujo (regla 3).
///
/// EL DEFECTO QUE CORRIGE: en producción había PIZZAS marcadas «se ofrece al
/// pagar» — las 21 de Pieros, 14 de las 16 especiales de Hierbabuena, las 16
/// de «Pizza porciones» de Paolos —, y como la marca a secas las sacaba del
/// antojo, la pizzería salía en «Mostrando pizza» con sus panzerottis y sus
/// lasañas, y sus pizzas sin dibujo. Una pizza ofrecida al pagar sigue siendo
/// una pizza: la marca solo cuenta si el servidor dice que suena a bebida o
/// acompañamiento ([ProductEntity.pareceAcompanamiento]) o si el nombre o la
/// sección dicen que no es un plato («Papas fritas», «Porciones adicionales»:
/// el servidor no cuenta los adicionales como acompañamiento).
bool esParaAcompanar(ProductEntity p) {
  if (!p.suggestAsAddon) return false;
  if (p.pareceAcompanamiento) return true;
  return _noEsPlato.hasMatch(normalizarTexto(p.name)) ||
      _noEsPlato.hasMatch(normalizarTexto(p.category));
}

/// Palabras de una sección que NO dicen qué plato hay en ella: el adjetivo
/// («Especiales», «Tradicionales», «Gourmet»), el tamaño («Mini pequeña
/// mediana grande») o el relleno («Las de la casa»). Solo en una sección así
/// el plato hereda la especialidad del local (regla 5).
///
/// EL DEFECTO QUE CORRIGE: en «Pieros Pizza → Mostrando pizza» salían el
/// «Especial» de PANNE COOK, los panzerottis, el risotto, la lasaña y la
/// milanesa de CARNES. Ninguna de esas secciones dice «pizza», pero todas
/// dicen QUÉ son, solo que con un nombre que el catálogo no conoce — y lo que
/// no se conoce no es la especialidad por defecto.
const Set<String> _palabrasDeSeccionGenerica = {
  'general', 'menu', 'carta', 'especial', 'especiales', 'especialidad',
  'especialidades', 'tradicional', 'tradicionales', 'clasica', 'clasicas',
  'clasico', 'clasicos', 'casa', 'gourmet', 'premium', 'recomendado',
  'recomendados', 'recomendada', 'recomendadas', 'favorita', 'favoritas',
  'favorito', 'favoritos', 'promocion', 'promociones', 'promo', 'promos',
  'nueva', 'nuevas', 'nuevo', 'nuevos', 'top', 'chef', 'sabor', 'sabores',
  'mixta', 'mixtas', 'unica', 'unico', 'nuestra', 'nuestras', 'nuestro',
  'nuestros', 'mini', 'pequena', 'pequenas', 'mediana', 'medianas', 'grande',
  'grandes', 'familiar', 'familiares', 'personal', 'personales', 'tamano',
  'tamanos', 'la', 'las', 'el', 'los', 'de', 'del', 'y', 'e', 'con', 'mas',
};

bool _seccionGenerica(String seccionNormalizada) {
  if (seccionNormalizada.isEmpty) return true;
  return seccionNormalizada
      .split(' ')
      .where((w) => w.isNotEmpty)
      .every(_palabrasDeSeccionGenerica.contains);
}

/// El antojo de un plato (reglas 1, 2, 3 y 5). Null si no es de ninguno.
///
/// `delLocal` es el antojo del local entero ([antojoDelLocal]): solo se usa
/// cuando el plato no dice por sí mismo lo que es, o lo dice solo con un sabor.
Antojo? antojoDeProducto(ProductEntity p, {Antojo? delLocal}) {
  if (esParaAcompanar(p)) return null;
  final nombre = normalizarTexto(p.name);
  final seccion = normalizarTexto(p.category);
  final porNombre = _casaDeTexto(nombre);
  final porSeccion = _casaDeTexto(seccion);
  if (porNombre != null) {
    // Regla 5: «Mexicana» o «Pollo BBQ» en la sección PIZZAS es una pizza.
    if (porNombre.flojo && porSeccion != null && !porSeccion.flojo) {
      return porSeccion.antojo;
    }
    if (porNombre.soloEstilo && porSeccion == null && delLocal != null) {
      return delLocal;
    }
    return porNombre.antojo;
  }
  if (porSeccion != null) return porSeccion.antojo;
  if (_esCombo.hasMatch(nombre)) {
    final porLoQueTrae = _antojoDeTexto(normalizarTexto(p.description));
    if (porLoQueTrae != null) return porLoQueTrae;
  }
  if (delLocal != null &&
      _seccionGenerica(seccion) &&
      !_noEsPlato.hasMatch(nombre) &&
      !_noEsPlato.hasMatch(seccion) &&
      !_seccionDeOtroTiempo.hasMatch(seccion)) {
    return delLocal;
  }
  return null;
}

/// Cuántos platos tiene que tener reconocidos un local, y qué parte tiene que
/// ser de un mismo antojo, para darlo por «especialista» sin que su nombre lo
/// diga.
const int kMinPlatosParaEspecialidad = 3;
const double kParteParaEspecialidad = 0.6;

/// Lo que el local ENTERO vende, o null: el contexto de la regla 5.
///
/// Primero su NOMBRE («Pieros Pizza», «Burger House»); si no lo dice, sus
/// propios platos, cuando la gran mayoría de los que se reconocen son de un
/// mismo antojo. Solo cuentan las FORMAS de plato (pizza, hamburguesa,
/// sushi…): un local que se llama «Pollos Mario» o «La Mexicana» no convierte
/// en pollo o en tacos todo lo que vende.
Antojo? antojoDelLocal(BusinessEntity b) {
  final porNombre = _casaDeTexto(normalizarTexto(b.name));
  if (porNombre != null && !porNombre.flojo) return porNombre.antojo;
  final cuenta = <String, int>{};
  var reconocidos = 0;
  for (final p in b.products) {
    final a = antojoDeProducto(p);
    if (a == null) continue;
    reconocidos++;
    if (a.ingrediente || a.estilos.isNotEmpty) continue;
    cuenta[a.clave] = (cuenta[a.clave] ?? 0) + 1;
  }
  if (reconocidos < kMinPlatosParaEspecialidad || cuenta.isEmpty) return null;
  final mayor = cuenta.entries.reduce((x, y) => y.value > x.value ? y : x);
  if (mayor.value < kMinPlatosParaEspecialidad) return null;
  if (mayor.value / reconocidos < kParteParaEspecialidad) return null;
  return kAntojos.firstWhere((a) => a.clave == mayor.key);
}

/// ¿Este local vende comida PREPARADA, que es lo que se antoja?
///
/// Una carnicería tiene pollo crudo y una licorera, papas de paquete: sin esto
/// salían en «Pollo» y «Salchipapas» a quien quería almorzar ya.
bool vendePreparado(BusinessEntity b) =>
    b.category == BusinessCategory.restaurant ||
    b.category == BusinessCategory.other;

/// Los platos de un local que son de ese antojo.
List<ProductEntity> platosDelAntojo(BusinessEntity b, String clave) {
  if (esClaveDeLicor(clave)) return licoresDe(b, clave);
  if (!vendePreparado(b)) return const [];
  final delLocal = antojoDelLocal(b);
  return [
    for (final p in b.products)
      if (antojoDeProducto(p, delLocal: delLocal)?.clave == clave) p,
  ];
}

/// Los antojos que se enseñan en la home, del más ofrecido al menos (empate:
/// el orden del catálogo, para que no bailen entre aperturas).
List<Antojo> antojosPresentes(List<BusinessEntity> comercios) {
  final locales = <String, int>{};
  for (final b in comercios.where(vendePreparado)) {
    final especialidad = antojoDelLocal(b);
    final delLocal = <String>{
      for (final p in b.products)
        if (antojoDeProducto(p, delLocal: especialidad) case final a?) a.clave,
    };
    for (final c in delLocal) {
      locales[c] = (locales[c] ?? 0) + 1;
    }
  }
  final visibles = [
    for (final a in kAntojos)
      if ((locales[a.clave] ?? 0) >= kMinLocalesPorAntojo) a,
  ];
  visibles.sort((a, b) {
    final porLocales = locales[b.clave]!.compareTo(locales[a.clave]!);
    return porLocales != 0
        ? porLocales
        : kAntojos.indexOf(a).compareTo(kAntojos.indexOf(b));
  });
  return visibles;
}

/// Lo mínimo que hay que escribir para buscar entre platos. Con una letra
/// casa media carta y la lista de resultados no dice nada.
const int kMinLetrasBusqueda = 2;

/// Qué encontró una búsqueda en un local.
class CoincidenciaBusqueda {
  const CoincidenciaBusqueda({required this.porNombre, required this.platos});

  /// El nombre del LOCAL contiene lo buscado.
  final bool porNombre;

  /// Los platos que casan: por su nombre, sección o ingredientes, o porque lo
  /// buscado nombra su antojo («hamburguesas» trae «La Bestia»).
  final List<ProductEntity> platos;

  bool get algo => porNombre || platos.isNotEmpty;
}

/// Distancia de edición con transposición: «amburguesa» → «hamburguesa» es 1,
/// «pizaz» → «pizza» también.
int distanciaDeEdicion(String a, String b) {
  final m = a.length;
  final n = b.length;
  final d = List.generate(m + 1, (i) => List<int>.filled(n + 1, 0));
  for (var i = 0; i <= m; i++) {
    d[i][0] = i;
  }
  for (var j = 0; j <= n; j++) {
    d[0][j] = j;
  }
  for (var i = 1; i <= m; i++) {
    for (var j = 1; j <= n; j++) {
      final costo = a[i - 1] == b[j - 1] ? 0 : 1;
      var v = d[i - 1][j] + 1;
      if (d[i][j - 1] + 1 < v) v = d[i][j - 1] + 1;
      if (d[i - 1][j - 1] + costo < v) v = d[i - 1][j - 1] + costo;
      if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1]) {
        if (d[i - 2][j - 2] + 1 < v) v = d[i - 2][j - 2] + 1;
      }
      d[i][j] = v;
    }
  }
  return d[m][n];
}

/// Cuántas letras se le perdonan a una palabra buscada. Las cortas no: una
/// palabra de cinco letras a una de distancia suele ser OTRA palabra de
/// verdad («bollo» y «pollo», «pasa» y «pasta»), y entonces la búsqueda
/// enseñaría platos que nadie pidió.
int _toleranciaDe(String palabra) =>
    palabra.length >= 9 ? 2 : (palabra.length >= 6 ? 1 : 0);

/// «hamburguesas» → «hamburguesa»: el plural no cuenta como errata.
String _singular(String palabra) {
  if (palabra.length > 4 && palabra.endsWith('es')) {
    return palabra.substring(0, palabra.length - 2);
  }
  if (palabra.length > 3 && palabra.endsWith('s')) {
    return palabra.substring(0, palabra.length - 1);
  }
  return palabra;
}

/// La palabra buscada está en el texto: al PRINCIPIO de una de sus palabras
/// («hambur» casa «hamburguesa», quien escribe no ha terminado), o a una
/// errata de distancia («amburguesa»). Ya no basta con aparecer en medio de
/// otra: «pan» encontraba «empanada» y «ron» encontraba «macarrones».
bool _palabraEnTexto(String palabra, List<String> palabrasDelTexto) {
  final tope = _toleranciaDe(palabra);
  for (final w in palabrasDelTexto) {
    if (w.startsWith(palabra)) return true;
    if (tope == 0) continue;
    if ((w.length - palabra.length).abs() > tope + 1) continue;
    if (distanciaDeEdicion(_singular(palabra), _singular(w)) <= tope) return true;
  }
  return false;
}

/// Todas las palabras buscadas están en el texto.
bool _casaConsulta(List<String> buscadas, String textoNormalizado) {
  if (textoNormalizado.isEmpty) return false;
  final palabras = textoNormalizado.split(' ');
  return buscadas.every((b) => _palabraEnTexto(b, palabras));
}

/// El antojo que nombra lo buscado, aunque venga con una errata
/// («amburguesas», «piza»).
Antojo? _antojoDeConsulta(String q) {
  final exacto = _antojoDeTexto(q);
  if (exacto != null) return exacto;
  for (final palabra in q.split(' ')) {
    final tope = _toleranciaDe(palabra);
    if (tope == 0) continue;
    final buscada = _singular(palabra);
    for (final a in kAntojos) {
      for (final candidata in a.palabras) {
        // Solo hacia palabras largas del catálogo: «alita» o «taco» tienen
        // vecinas que también son palabras.
        if (candidata.contains(' ') || candidata.length < 6) continue;
        if (distanciaDeEdicion(buscada, candidata) <= tope) return a;
      }
    }
  }
  return null;
}

/// Busca `consulta` en un local. Sin tildes ni mayúsculas: «salchipapa» casa
/// «SALCHIPAPÁS». Perdona una errata («amburguesa»).
///
/// Los platos salen EN ORDEN de lo que más se parece a lo buscado: primero los
/// que SON ese antojo, luego los que lo llevan en el nombre, y al final los
/// que solo lo traen como ingrediente. Quien busca «pollo» quiere ver el pollo
/// asado antes que la empanada de pollo — pero la empanada también sale.
CoincidenciaBusqueda buscarEnComercio(BusinessEntity b, String consulta) {
  final q = normalizarTexto(consulta);
  if (q.length < kMinLetrasBusqueda) {
    return const CoincidenciaBusqueda(porNombre: false, platos: []);
  }
  final buscadas = q.split(' ');
  final antojoBuscado = _antojoDeConsulta(q);
  final especialidad = antojoBuscado == null ? null : antojoDelLocal(b);
  final licorBuscado = licorDeConsulta(q);
  final conPuesto = <(int, int, ProductEntity)>[];
  var orden = 0;
  for (final p in b.products) {
    // Una cerveza ofrecida al pagar sí es lo que busca quien escribe «poker».
    if (esParaAcompanar(p) && !p.alcohol) continue;
    final esDelAntojo =
        (antojoBuscado != null &&
            antojoDeProducto(p, delLocal: especialidad)?.clave ==
                antojoBuscado.clave) ||
        (licorBuscado != null &&
            licorDeProducto(p)?.clave == licorBuscado.clave);
    final porNombre = _casaConsulta(buscadas, normalizarTexto(p.name));
    final porLoDemas = _casaConsulta(buscadas, normalizarTexto(p.category)) ||
        _casaConsulta(buscadas, normalizarTexto(p.description));
    if (!esDelAntojo && !porNombre && !porLoDemas) continue;
    final puesto = esDelAntojo ? 0 : (porNombre ? 1 : 2);
    conPuesto.add((puesto, orden++, p));
  }
  conPuesto.sort((x, y) {
    final c = x.$1.compareTo(y.$1);
    return c != 0 ? c : x.$2.compareTo(y.$2);
  });
  return CoincidenciaBusqueda(
    porNombre: _casaConsulta(buscadas, normalizarTexto(b.name)),
    platos: [for (final e in conPuesto) e.$3],
  );
}

/// El plato más barato de una lista, para ordenar «Más barato». Null si no
/// hay ninguno (un local sin platos que comparar va al final, no al principio).
double? precioMasBajo(List<ProductEntity> platos) {
  if (platos.isEmpty) return null;
  return platos.map((p) => p.price).reduce((a, b) => a < b ? a : b);
}

/// Cómo ordenar los resultados de un antojo o una búsqueda.
enum OrdenResultados {
  recomendados('Recomendados'),
  masBarato('Más barato'),
  mejorCalificado('Mejor calificado');

  const OrdenResultados(this.etiqueta);
  final String etiqueta;
}

/// Ordena los locales con sus platos. Abiertos SIEMPRE primero: el más
/// barato de los cerrados no le sirve a quien quiere comer ahora. Un dato que
/// falta (sin calificación, sin platos) va al final, nunca al principio.
List<MapEntry<BusinessEntity, List<ProductEntity>>> ordenarResultados(
  List<MapEntry<BusinessEntity, List<ProductEntity>>> filas,
  OrdenResultados orden,
) {
  final indexada = [for (var i = 0; i < filas.length; i++) (i, filas[i])];
  int nulosAlFinal(num? a, num? b, {bool desc = false}) {
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return desc ? b.compareTo(a) : a.compareTo(b);
  }

  indexada.sort((x, y) {
    final a = x.$2;
    final b = y.$2;
    if (a.key.isOpen != b.key.isOpen) return a.key.isOpen ? -1 : 1;
    final c = switch (orden) {
      OrdenResultados.recomendados => 0,
      OrdenResultados.masBarato =>
        nulosAlFinal(precioMasBajo(a.value), precioMasBajo(b.value)),
      OrdenResultados.mejorCalificado =>
        nulosAlFinal(a.key.rating, b.key.rating, desc: true),
    };
    // Empate: el orden en que llegaron, para que la lista no baile.
    return c != 0 ? c : x.$1.compareTo(y.$1);
  });
  return [for (final e in indexada) e.$2];
}
