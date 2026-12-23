// ── «¿Qué vas a tomar?»: los tipos de licor ──────────────────────────────────
//
// Lo mismo que «¿Qué se te antoja?» (`antojos.dart`) dentro de Licores: quien
// busca aguardiente no busca un local, busca aguardiente.
//
// QUÉ ES LICOR LO DECIDE EL SERVIDOR (`ProductEntity.alcohol`, la misma regla
// que pide la cédula). Aquí solo se dice de QUÉ TIPO es. Por eso las marcas
// pueden ser palabras corrientes («Águila», «Cristal», «Corona»): nunca se
// miran en un producto que no sea licor.
//
// CÓMO SE ELIGE EL TIPO:
//
// 1. Lo que dice el nombre («Cerveza Poker», «Ron Medellín»). Gana lo que
//    aparece primero y, en empate, la frase más larga: «Crema de whisky» no es
//    un whisky y «Whisky sour» es un cóctel.
// 2. Si no lo dice, la MARCA («Old Parr 12 años», «Cer. Águila»).
// 3. Si tampoco, la SECCIÓN de la carta («VINOS · 9 lives carmenére»), y solo
//    si nombra un único tipo: «Rones y whiskys» no aclara nada.
// 4. Un café, una malteada o un postre con licor NO es de ningún tipo. En las
//    cartas de aquí «Whisky» es también un sabor de malteada.

import 'package:nexum_client/features/businesses/domain/antojos.dart';
import 'package:nexum_client/features/businesses/domain/entities/'
    'business_entity.dart';

/// Un tipo de licor. Es un [Antojo] para que la carta del local, el enlace
/// `?antojo=` y la búsqueda lo traten igual que a los de comida.
class TipoLicor extends Antojo {
  const TipoLicor({
    required super.clave,
    required super.nombre,
    required super.palabras,
    this.marcas = const [],
  });

  /// Marcas que lo delatan cuando el nombre no dice qué es (regla 2).
  final List<String> marcas;

  /// Botellas propias y vasos de Fluent (MIT). Ver
  /// `tools/procesar-ilustraciones-3d.py --licor`.
  @override
  String get ilustracion => 'assets/licores/$clave.png';
}

/// Lo que en una licorera no cae en ningún tipo conocido.
const TipoLicor kOtrosLicores = TipoLicor(
  clave: 'otros_licores',
  nombre: 'Otros licores',
  palabras: [
    'crema de whisky', 'crema de ron', 'crema de licor', 'crema irlandesa',
    'licor de', 'brandy', 'conac', 'cognac', 'sabajon', 'chirrinchi',
    'jagermeister', 'jager', 'aperol', 'campari', 'amaretto', 'baileys',
    'pisco', 'triple sec', 'sambuca', 'anisado',
  ],
);

/// En el orden en que se enseñan. Fijo, y no por cuántos locales lo tengan:
/// son pocos y la gente aprende dónde está cada uno.
const List<TipoLicor> kLicores = [
  TipoLicor(clave: 'cervezas', nombre: 'Cervezas', palabras: [
    'cerveza', 'cer', 'michelada', 'pola', 'beer',
  ], marcas: [
    'poker', 'aguila', 'club colombia', 'club dorada', 'club roja',
    'club negra', 'costena', 'costenita', 'corona', 'coronita', 'heineken',
    'budweiser', 'stella', 'bbc', 'andina', 'pilsen', 'redds', 'miller',
    'tecate', 'amstel', '3 cordilleras', 'tres cordilleras', 'cola y pola',
  ]),
  TipoLicor(clave: 'aguardiente', nombre: 'Aguardiente', palabras: [
    'aguardiente', 'guaro',
  ], marcas: [
    'antioqueno', 'nectar', 'cristal', 'blanco del valle', 'llanero',
    'tapa roja', 'amarillo de manzanares', 'manzanares', 'doble anis',
  ]),
  TipoLicor(clave: 'ron', nombre: 'Ron', palabras: ['ron'], marcas: [
    'viejo de caldas', 'medellin', 'bacardi', 'santa fe', 'havana club',
    'captain morgan', 'zacapa', 'diplomatico', 'flor de cana',
    'santa teresa', 'cacique', 'pampero', 'appleton', 'la hechicera',
    'dictador', 'tres esquinas', 'brugal', 'barcelo',
  ]),
  TipoLicor(clave: 'whisky', nombre: 'Whisky', palabras: [
    'whisky', 'whiskey', 'whiskies', 'wiski', 'bourbon', 'scotch',
  ], marcas: [
    'old parr', 'buchanan', 'buchanans', 'chivas', 'johnnie walker',
    'johnny walker', 'jack daniel', 'jack daniels', 'something special',
    'grant', 'grants', 'ballantine', 'ballantines', 'black white',
    'black and white', 'sello rojo', 'sello negro', 'red label',
    'black label', 'double black', 'gold label', 'jameson', 'jim beam',
    'glenfiddich', 'glenlivet', 'macallan', 'white horse', 'dewars', 'vat 69',
    'passport', 'monkey shoulder', 'wild turkey', 'queen margot',
  ]),
  TipoLicor(clave: 'vinos', nombre: 'Vinos', palabras: [
    'vino', 'sangria', 'vermouth', 'vermut',
  ], marcas: [
    'gato negro', 'casillero', 'casillero del diablo', 'concha y toro',
    'santa rita', 'santa helena', 'frontera', 'finca las moras', 'las moras',
    'jp chenet', 'moscato', 'moscatel', 'merlot', 'malbec', 'cabernet',
    'sauvignon', 'carmenere', 'chardonnay', 'lambrusco', 'rioja', 'dubonnet',
    'cinzano', 'undurraga', 'trapiche',
  ]),
  TipoLicor(clave: 'vodka', nombre: 'Vodka', palabras: ['vodka'], marcas: [
    'absolut', 'smirnoff', 'grey goose', 'stolichnaya', 'skyy', 'finlandia',
    'belvedere', 'ciroc', 'titos', 'eristoff',
  ]),
  TipoLicor(clave: 'tequila', nombre: 'Tequila', palabras: [
    'tequila', 'mezcal',
  ], marcas: [
    'jose cuervo', 'don julio', 'jimador', 'patron', 'olmeca', 'herradura',
    'cazadores', 'corralejo', 'casamigos', 'sauza', '400 conejos',
  ]),
  TipoLicor(clave: 'ginebra', nombre: 'Ginebra', palabras: [
    'ginebra', 'gin',
  ], marcas: [
    'tanqueray', 'bombay', 'beefeater', 'hendrick', 'hendricks', 'gordon',
    'gordons', 'larios', 'bulldog',
  ]),
  TipoLicor(clave: 'champana', nombre: 'Champaña', palabras: [
    'champana', 'champan', 'champagne', 'espumoso',
    'espumante', 'vino espumoso', 'vino espumante', 'prosecco', 'cava',
  ], marcas: ['moet', 'chandon', 'veuve clicquot', 'freixenet', 'codorniu', 'asti']),
  TipoLicor(clave: 'cocteles', nombre: 'Cócteles', palabras: [
    'coctel', 'cocktail', 'mojito', 'margarita', 'pina colada', 'cuba libre',
    'daiquiri', 'martini', 'cosmopolitan', 'gin tonic', 'gin y tonic',
    'gin and tonic', 'gin tonica', 'sex on the beach', 'tequila sunrise',
    'whisky sour', 'pisco sour', 'spritz', 'aperol spritz', 'caipirina',
    'caipirinha', 'caipiroska', 'moscow mule', 'long island', 'negroni',
    'paloma', 'bloody mary', 'vodka tonic', 'smirnoff ice', 'four loko',
  ]),
  kOtrosLicores,
];

RegExp _patron(List<String> palabras) => RegExp(
      // Las largas primero: la expresión se queda con la primera que casa.
      '(^| )(${([...palabras]..sort((a, b) => b.length - a.length)).map(RegExp.escape).join('|')})(s|es)?(?= |\$)',
    );

final Map<String, RegExp> _porPalabra = {
  for (final t in kLicores) t.clave: _patron(t.palabras),
};
final Map<String, RegExp> _porMarca = {
  for (final t in kLicores)
    if (t.marcas.isNotEmpty) t.clave: _patron(t.marcas),
};

/// Regla 4: lo que lleva licor sin SER un licor.
final RegExp _conLicor = RegExp(
  r'(^| )(cafe|capuchino|capuccino|cappuccino|latte|moka|mocaccino|affogato|'
  r'carajillo|malteada|frappe|leche|chocolate|helado|postre|torta|brownie)'
  r'(s|es)?(?= |$)',
);

/// El tipo que un texto normalizado nombra primero, y dónde.
(TipoLicor, int)? _primero(String texto, Map<String, RegExp> patrones) {
  (TipoLicor, int)? mejor;
  var largo = 0;
  for (final t in kLicores) {
    final m = patrones[t.clave]?.firstMatch(texto);
    if (m == null) continue;
    final inicio = m.start + m.group(1)!.length;
    final n = m.group(2)!.length;
    if (mejor == null ||
        inicio < mejor.$2 ||
        (inicio == mejor.$2 && n > largo)) {
      mejor = (t, inicio);
      largo = n;
    }
  }
  return mejor;
}

/// Los tipos que nombra una sección («Rones y whiskys» → dos).
List<TipoLicor> _tiposDeSeccion(String seccion) => [
      for (final t in kLicores)
        if (_porPalabra[t.clave]!.hasMatch(seccion)) t,
    ];

/// De qué tipo de licor es un producto, o null si no es licor o no se sabe.
TipoLicor? licorDeProducto(ProductEntity p) {
  if (!p.alcohol) return null;
  final nombre = normalizarTexto(p.name);
  final seccion = normalizarTexto(p.category);
  final deSeccion = _tiposDeSeccion(seccion);
  if (deSeccion.isEmpty && _conLicor.hasMatch(seccion)) return null;

  final hallado = _primero(nombre, _porPalabra) ?? _primero(nombre, _porMarca);
  // «Capuchino Baileys» es un café; «Licor de café», un licor.
  final cafe = _conLicor.firstMatch(nombre);
  if (cafe != null && (hallado == null || cafe.start <= hallado.$2)) return null;

  // «Vodka lulo» en la sección CÓCTELES es un trago, no la botella.
  if (deSeccion.length == 1 && deSeccion.single.clave == 'cocteles') {
    return deSeccion.single;
  }
  return hallado?.$1 ?? (deSeccion.length == 1 ? deSeccion.single : null);
}

/// Igual, pero sabiendo DÓNDE se vende: en una licorera, el licor que no se
/// reconoce va a «Otros licores» en vez de quedar donde nadie lo encuentra.
TipoLicor? _licorEn(BusinessEntity b, ProductEntity p) =>
    licorDeProducto(p) ??
    (p.alcohol && b.category == BusinessCategory.liquor ? kOtrosLicores : null);

bool esClaveDeLicor(String clave) => kLicores.any((t) => t.clave == clave);

/// El antojo o tipo de licor de una clave (la de un enlace), o null.
Antojo? antojoPorClave(String? clave) =>
    [...kAntojos, ...kLicores].where((a) => a.clave == clave).firstOrNull;

/// Los licores de un local; con [clave], solo los de ese tipo.
///
/// Aquí NO se descarta lo que «se ofrece al pagar», al revés que en la comida:
/// casi todas las cervezas de los restaurantes están marcadas así, y en
/// Licores son justo lo que se busca.
List<ProductEntity> licoresDe(BusinessEntity b, [String? clave]) => [
      for (final p in b.products)
        if (_licorEn(b, p) case final t? when clave == null || t.clave == clave)
          p,
    ];

/// ¿Sale este local en Licores? Las licoreras y quien venda algo de tomar: un
/// restaurante con cervezas también sirve a quien quiere una cerveza.
bool vendeLicor(BusinessEntity b) =>
    b.category == BusinessCategory.liquor || licoresDe(b).isNotEmpty;

/// Los tipos que se enseñan: solo los que algún local tiene hoy. Uno vacío
/// llevaría a una lista sin nada, que se lee como app rota.
List<TipoLicor> licoresPresentes(List<BusinessEntity> comercios) {
  final hay = <String>{
    for (final b in comercios)
      for (final p in b.products)
        if (_licorEn(b, p) case final t?) t.clave,
  };
  return [for (final t in kLicores) if (hay.contains(t.clave)) t];
}

/// El tipo de licor que nombra una búsqueda («ron», «cervezas»), o null.
TipoLicor? licorDeConsulta(String normalizada) =>
    _primero(normalizada, _porPalabra)?.$1;
