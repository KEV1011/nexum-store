import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:latlong2/latlong.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/core/constants/app_constants.dart';
import 'package:nexum_client/core/services/geo_service.dart';
import 'package:nexum_client/core/ubicacion/ubicacion_gate.dart';
import 'package:nexum_client/core/ubicacion/ubicacion_precisa.dart';
import 'package:nexum_client/shared/widgets/google_map_tiles.dart';
import 'package:nexum_client/shared/widgets/map_pin.dart';
import 'package:nexum_client/shared/widgets/punto_usuario.dart';

/// Dirección elegida en el mapa: texto + coordenadas.
class PickedPlace {
  const PickedPlace({required this.address, required this.lat, required this.lng});

  final String address;
  final double lat;
  final double lng;
}

/// Selector de dirección sobre el mapa: "mueve el pin y confirma".
///
/// Escribir la dirección a mano falla mucho más de lo que parece — el cliente
/// pone "cerca del parque" y el repartidor no encuentra nada. Aquí el punto es
/// exacto por construcción, y el texto se resuelve por geocodificación inversa
/// para que la persona reconozca dónde marcó.
///
/// Sin GOOGLE_MAPS_API_KEY en el servidor los tiles caen a OpenStreetMap y la
/// dirección no se resuelve: se devuelve el punto con un texto genérico, que
/// sigue siendo mejor que nada porque las coordenadas son lo que importa.
class MapLocationPicker extends ConsumerStatefulWidget {
  const MapLocationPicker({
    required this.title,
    this.initial,
    this.texto,
    this.encuadre,
    super.key,
  });

  final String title;

  /// Punto ya marcado para esta dirección: se abre ahí, para corregirlo.
  final LatLng? initial;

  /// Cómo se llama ese punto (lo que la persona ya había escrito).
  final String? texto;

  /// Solo a dónde mirar al abrir (otra ciudad). No es un punto elegido.
  final LatLng? encuadre;

  /// Abre el selector a pantalla completa y devuelve lo elegido (o null).
  static Future<PickedPlace?> show(
    BuildContext context, {
    required String title,
    LatLng? initial,
    String? texto,
    LatLng? encuadre,
  }) {
    return Navigator.of(context).push<PickedPlace>(
      MaterialPageRoute(
        fullscreenDialog: true,
        builder: (_) => MapLocationPicker(
          title: title,
          initial: initial,
          texto: texto,
          encuadre: encuadre,
        ),
      ),
    );
  }

  @override
  ConsumerState<MapLocationPicker> createState() => _MapLocationPickerState();
}

class _MapLocationPickerState extends ConsumerState<MapLocationPicker> {
  // Centro de Pamplona: solo el encuadre inicial cuando no hay nada mejor.
  static const _fallback = LatLng(7.3754, -72.6486);
  static const double _zoomPuerta = 18;

  final _map = MapController();
  Timer? _debounce;
  StreamSubscription<Object?>? _gps;
  late LatLng _centro;
  bool _resolviendo = false;
  bool _ubicando = false;

  /// El pin señala un sitio que eligió la persona o su GPS. Mientras es solo el
  /// encuadre inicial no se propone dirección ni se deja confirmar: así salía
  /// «Pje. la Curia #6» —el centro de la ciudad— en pedidos de otro barrio.
  bool _elegido = false;

  /// El GPS no pudo decir dónde está (sin permiso, apagado o bajo techo).
  bool _sinGps = false;

  /// La persona ya movió el mapa: una lectura tardía del GPS no se lo quita de
  /// las manos.
  bool _movidoAMano = false;

  /// El texto de la dirección. EDITABLE: Google propone la calle más cercana
  /// al pin, que en un pueblo a menudo no es la de la persona. Se corrige aquí
  /// mismo y el pin no se mueve.
  final _texto = TextEditingController();

  /// La persona escribió su propia dirección: desde ahí, mover el mapa ya no
  /// se la pisa con la que propone Google.
  bool _editado = false;

  /// Cada consulta lleva su número y solo la ÚLTIMA escribe. Mover el mapa
  /// dos veces seguidas lanza dos consultas, y si la primera responde después
  /// dejaba en pantalla la dirección del punto ANTERIOR — con las coordenadas
  /// del nuevo.
  int _consulta = 0;

  /// Hay un movimiento cuya dirección todavía no se resolvió. Confirmar en ese
  /// momento guardaba el texto del punto viejo con las coordenadas del nuevo.
  bool _pendiente = false;

  /// Dónde está el usuario, para pintarlo. Null mientras no se sepa: un punto
  /// azul en el centro de Pamplona sin GPS diría que estás en el obelisco.
  LatLng? _miPosicion;

  List<LugarCercano> _cerca = const [];

  @override
  void initState() {
    super.initState();
    _centro = widget.initial ?? widget.encuadre ?? _fallback;
    if (widget.initial != null) {
      _elegido = true;
      _texto.text = widget.texto ?? '';
      if (_texto.text.trim().isEmpty) unawaited(_resolverDireccion());
      unawaited(_buscarCercanos());
    } else if (widget.encuadre == null) {
      unawaited(_irAMiUbicacion(silencioso: true));
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    unawaited(_gps?.cancel());
    _texto.dispose();
    super.dispose();
  }

  /// El texto se resuelve tras un respiro: mover el mapa dispara decenas de
  /// eventos y no vamos a preguntarle a Google en cada píxel.
  void _onMapMoved(MapCamera cam, bool conElDedo) {
    _centro = cam.center;
    if (!conElDedo) return;
    _movidoAMano = true;
    _marcar();
  }

  /// El centro pasa a ser el punto elegido y se averigua cómo se llama.
  void _marcar() {
    _pendiente = true;
    if (!_elegido) setState(() => _elegido = true);
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 500), () {
      unawaited(_resolverDireccion());
      unawaited(_buscarCercanos());
    });
  }

  Future<void> _resolverDireccion() async {
    final n = ++_consulta;
    setState(() => _resolviendo = true);
    final texto = await ref
        .read(geoServiceProvider)
        .reverseGeocode(_centro.latitude, _centro.longitude);
    if (!mounted || n != _consulta) return;
    setState(() {
      // Lo que escribió la persona manda: la propuesta de Google solo llena el
      // campo mientras no lo haya tocado.
      if (!_editado) _texto.text = texto ?? '';
      _resolviendo = false;
      _pendiente = false;
    });
  }

  Future<void> _buscarCercanos() async {
    final aqui = _centro;
    final lugares = await ref
        .read(geoServiceProvider)
        .lugaresCercanos(aqui.latitude, aqui.longitude);
    // Si el mapa ya va por otro lado, esta lista es de donde estaba.
    if (!mounted || aqui != _centro) return;
    setState(() => _cerca = lugares);
  }

  /// Toca un lugar conocido: el pin va ahí y la dirección es su nombre.
  void _irALugar(LugarCercano l) {
    _debounce?.cancel();
    _consulta++;
    _movidoAMano = true;
    _centro = LatLng(l.lat, l.lng);
    _map.move(_centro, _zoomPuerta);
    setState(() {
      _elegido = true;
      _editado = false;
      _pendiente = false;
      _resolviendo = false;
      _texto.text = l.nombre;
    });
    unawaited(_buscarCercanos());
  }

  Future<void> _confirmar() async {
    _debounce?.cancel();
    // Si el mapa se movió y su dirección no ha llegado, se espera a la del
    // punto donde quedó el pin — no se guarda la del anterior.
    if (_pendiente && !_editado) await _resolverDireccion();
    if (!mounted) return;
    final texto = _texto.text.trim();
    Navigator.of(context).pop(
      PickedPlace(
        address: texto.isEmpty ? 'Punto en el mapa' : texto,
        lat: _centro.latitude,
        lng: _centro.longitude,
      ),
    );
  }

  Future<void> _irAMiUbicacion({bool silencioso = false}) async {
    setState(() {
      _ubicando = true;
      _sinGps = false;
    });
    if (!silencioso) _movidoAMano = false;
    // Silencioso = centrado automático al abrir: solo si el permiso ya
    // está. Con el botón pulsado sí se pide, y `Ubicacion.pedir` enseña
    // antes la divulgación —además de resolver el GPS apagado y el permiso
    // bloqueado, que aquí acababan en un aviso sin salida.
    final hayPermiso = silencioso
        ? await Ubicacion.concedido()
        : mounted && await Ubicacion.pedir(context);
    if (!mounted) return;
    if (!hayPermiso) {
      setState(() {
        _ubicando = false;
        _sinGps = true;
      });
      return;
    }
    await _gps?.cancel();
    _gps = ubicacionAfinada().listen(
      (pos) {
        if (!mounted) return;
        final p = LatLng(pos.latitude, pos.longitude);
        setState(() => _miPosicion = p);
        // Se sigue afinando el punto azul, pero el pin ya es de la persona.
        if (_movidoAMano) return;
        _centro = p;
        _map.move(p, _zoomPuerta);
        _marcar();
      },
      onError: (_) => _terminarGps(),
      onDone: _terminarGps,
      cancelOnError: true,
    );
  }

  void _terminarGps() {
    if (!mounted) return;
    setState(() {
      _ubicando = false;
      _sinGps = _miPosicion == null;
    });
  }

  String get _ayuda {
    if (_ubicando && !_elegido) return 'Buscando dónde estás…';
    if (_sinGps && !_elegido) {
      return 'No pudimos ver tu ubicación. Mueve el mapa hasta tu puerta.';
    }
    if (!_elegido) return 'Mueve el mapa hasta el punto exacto';
    if (_resolviendo && !_editado) return 'Buscando dirección…';
    final t = _texto.text.trim();
    return t.isEmpty ? 'Punto marcado' : t;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: context.surfaceColor,
      appBar: AppBar(
        title: Text(widget.title),
        backgroundColor: context.surfaceColor,
        elevation: 0,
      ),
      // En columna y no superpuestos: el botón de ubicarme quedaba TAPADO por
      // la hoja de abajo, y el pin no caía en el centro de lo que se ve.
      body: Column(
        children: [
          Expanded(child: _mapa(context)),
          _hoja(context),
        ],
      ),
    );
  }

  Widget _mapa(BuildContext context) {
    return Stack(
      children: [
        FlutterMap(
          mapController: _map,
          options: MapOptions(
            backgroundColor: mapaFondoOscuro,
            initialCenter: _centro,
            initialZoom: widget.initial != null ? _zoomPuerta : 16,
            maxZoom: 20,
            // Sin girar: para marcar una puerta no hace falta y el mapa torcido
            // desorienta.
            interactionOptions: const InteractionOptions(
              flags: InteractiveFlag.all & ~InteractiveFlag.rotate,
            ),
            onPositionChanged: _onMapMoved,
          ),
          children: [
            const GoogleMapTiles(),
            // Dónde estás tú. Va DEBAJO del pin del centro en el árbol para
            // que, cuando coincidan, el que elige el punto quede encima.
            if (_miPosicion != null)
              MarkerLayer(
                markers: [
                  Marker(
                    point: _miPosicion!,
                    width: PuntoUsuario.lado,
                    height: PuntoUsuario.lado,
                    child: const PuntoUsuario(),
                  ),
                ],
              ),
          ],
        ),

        // Pin fijo al centro: se mueve el mapa, no el pin. Es el gesto que
        // ya conocen de Uber, DiDi y Rappi. Encima dice qué está señalando.
        IgnorePointer(
          child: Center(
            child: Transform.translate(
              offset: const Offset(0, -MapPin.markerHeight / 2),
              child: SizedBox(
                height: MapPin.markerHeight,
                child: Stack(
                  clipBehavior: Clip.none,
                  alignment: Alignment.bottomCenter,
                  children: [
                    const MapPin(
                      color: AppColors.primary,
                      icon: Icons.place_rounded,
                    ),
                    Positioned(
                      bottom: MapPin.markerHeight + 6,
                      child: _Globo(texto: _ayuda),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),

        Positioned(
          right: AppConstants.spacingM,
          bottom: AppConstants.spacingM,
          child: FloatingActionButton(
            heroTag: 'picker-gps',
            tooltip: 'Ir a mi ubicación',
            onPressed: _ubicando ? null : () => unawaited(_irAMiUbicacion()),
            backgroundColor: context.surfaceColor,
            child: _ubicando
                ? const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : Icon(Icons.my_location, color: context.textPrimaryColor),
          ),
        ),
      ],
    );
  }

  Widget _hoja(BuildContext context) {
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.all(AppConstants.spacingM),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (_cerca.isNotEmpty) ...[
              Text(
                'Cerca de aquí',
                style: TextStyle(
                  fontFamily: 'Inter',
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  color: context.textSecondaryColor,
                ),
              ),
              const SizedBox(height: 6),
              SizedBox(
                height: 44,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  itemCount: _cerca.length,
                  separatorBuilder: (_, __) => const SizedBox(width: 8),
                  itemBuilder: (_, i) => ActionChip(
                    avatar: Icon(
                      Icons.place_outlined,
                      size: 18,
                      color: context.textSecondaryColor,
                    ),
                    label: Text('${_cerca[i].nombre} · ${_cerca[i].metros} m'),
                    onPressed: () => _irALugar(_cerca[i]),
                  ),
                ),
              ),
              const SizedBox(height: AppConstants.spacingS),
            ],
            TextField(
              controller: _texto,
              minLines: 1,
              maxLines: 2,
              textCapitalization: TextCapitalization.sentences,
              onChanged: (_) => setState(() => _editado = true),
              style: TextStyle(
                fontFamily: 'Inter',
                fontSize: 15,
                fontWeight: FontWeight.w600,
                color: context.textPrimaryColor,
              ),
              decoration: const InputDecoration(
                labelText: 'Dirección (puedes corregirla)',
                hintText: 'Calle, número, barrio',
                isDense: true,
              ),
            ),
            const SizedBox(height: AppConstants.spacingM),
            SizedBox(
              height: AppConstants.minTouchTarget + 6,
              child: FilledButton(
                onPressed: _elegido ? () => unawaited(_confirmar()) : null,
                child: const Text('Confirmar esta dirección'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Lo que señala el pin, encima de él.
class _Globo extends StatelessWidget {
  const _Globo({required this.texto});

  final String texto;

  @override
  Widget build(BuildContext context) {
    return Container(
      constraints: BoxConstraints(
        maxWidth: MediaQuery.sizeOf(context).width * .72,
      ),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
      decoration: BoxDecoration(
        // Fijo y no del tema: flota sobre el mapa, que es oscuro siempre.
        color: const Color(0xFF0F1317),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: const Color(0x33FFFFFF)),
      ),
      child: Text(
        texto,
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
        textAlign: TextAlign.center,
        style: const TextStyle(
          fontFamily: 'Inter',
          fontSize: 13.5,
          fontWeight: FontWeight.w700,
          color: Colors.white,
        ),
      ),
    );
  }
}
