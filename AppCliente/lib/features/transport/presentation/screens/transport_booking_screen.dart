import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:latlong2/latlong.dart';
import 'package:nexum_client/shared/widgets/cancelar_servicio.dart';
import 'package:nexum_client/shared/widgets/pedir_celular.dart';
import 'package:nexum_client/app/router/app_router.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/core/network/api_client.dart';
import 'package:nexum_client/core/services/geo_service.dart';
import 'package:nexum_client/shared/widgets/declaracion_envio.dart';
import 'package:nexum_client/core/ubicacion/ubicacion_gate.dart';
import 'package:nexum_client/core/ubicacion/ubicacion_precisa.dart';
import 'package:nexum_client/core/utils/currency_formatter.dart';
import 'package:nexum_client/core/utils/safe_back.dart';
import 'package:nexum_client/features/addresses/domain/entities/address_entity.dart';
import 'package:nexum_client/features/addresses/presentation/providers/addresses_provider.dart';
import 'package:nexum_client/features/payments/presentation/payment_checkout.dart';
import 'package:nexum_client/features/payments/presentation/providers/payment_method_provider.dart';
import 'package:nexum_client/features/payments/presentation/widgets/icono_metodo_pago.dart';
import 'package:nexum_client/features/payments/presentation/widgets/fila_cupon.dart';
import 'package:nexum_client/features/transport/domain/entities/transport_request_entity.dart';
import 'package:nexum_client/features/transport/domain/entities/trip_option_entity.dart';
import 'package:nexum_client/features/transport/presentation/providers/transport_provider.dart';
import 'package:nexum_client/features/transport/presentation/widgets/route_preview_map.dart';
import 'package:nexum_client/shared/providers/origen_sugerido_provider.dart';
import 'package:nexum_client/shared/widgets/address_autocomplete_field.dart';
import 'package:nexum_client/shared/widgets/vehicle_glyph.dart';
import 'package:nexum_client/shared/widgets/vehicle_side_view.dart';
import 'package:nexum_client/app/theme/contraste.dart';

/// Pantalla de reserva de servicio de transporte o envío.
class TransportBookingScreen extends ConsumerStatefulWidget {
  const TransportBookingScreen({required this.serviceType, super.key});

  final TransportServiceType serviceType;

  @override
  ConsumerState<TransportBookingScreen> createState() =>
      _TransportBookingScreenState();
}

class _TransportBookingScreenState
    extends ConsumerState<TransportBookingScreen> {
  final _formKey = GlobalKey<FormState>();
  final _originCtrl = TextEditingController();
  final _destCtrl = TextEditingController();
  /// Quién entrega y qué declara. Null mientras falte algo: el botón se
  /// apaga con esto en vez de dejar que el servidor rechace al final, que
  /// es cuando el cliente ya dio el envío por pedido.
  DatosDeEnvio? _datosEnvio;

  final _recipientNameCtrl = TextEditingController();
  final _recipientPhoneCtrl = TextEditingController();
  final _packageCtrl = TextEditingController();
  /// Indicación para el conductor («Estoy en la portería del edificio azul»).
  final _notaCtrl = TextEditingController();
  bool _loading = false;

  /// Manda la hoja arriba cuando sale el teclado. Sin esto, el campo de
  /// dirección queda debajo del teclado y se escribe a ciegas — que es
  /// exactamente lo que ya pasó una vez en la pantalla de pedidos.
  final _hojaCtrl = DraggableScrollableController();
  bool _tecladoAbierto = false;
  bool _teniaTrayecto = false;

  /// Con el trayecto puesto, los campos de dirección se pliegan y en su lugar
  /// queda una píldora sobre el mapa. Es lo que hacen las demás plataformas y
  /// no es capricho: dos campos de texto y el botón de "usar mi ubicación"
  /// ocupan media hoja, que es justo el sitio donde tienen que verse las
  /// categorías. Se vuelve a abrir tocando la píldora.
  bool _editandoDirecciones = false;

  // Coordenadas resueltas por el autocompletado, por el mapa o por el GPS.
  // Null = solo hay texto escrito a mano, y con eso NO se puede pedir el
  // viaje: el emparejamiento busca conductores alrededor del punto de
  // recogida, así que sin punto real la solicitud saldría a buscar a otra
  // parte. El botón queda deshabilitado y se explica qué falta.
  double? _originLat;
  double? _originLng;
  double? _destLat;
  double? _destLng;

  /// Paradas intermedias que el pasajero añade («pasa por»). Máx. 6, igual que
  /// el intermunicipal — el límite lo impone el backend y aquí solo se respeta.
  final List<_ParadaEdit> _paradas = [];
  static const int _maxParadas = 6;

  /// Las paradas CON punto, en el formato del servidor. Solo esas cuentan para
  /// el precio: una escrita a mano no se puede medir.
  String get _paradasClave => _paradas
      .where((p) => p.lat != null && p.lng != null)
      .map((p) => '${p.lat},${p.lng}')
      .join(';');

  /// Las que SE PUEDEN dibujar, en su orden. Una parada escrita a mano no
  /// tiene punto y no se pinta: ponerla en un sitio inventado haría creer que
  /// el viaje pasa por ahí.
  List<LatLng> get _paradasConPunto => _paradas
      .where((p) => p.lat != null && p.lng != null)
      .map((p) => LatLng(p.lat!, p.lng!))
      .toList();

  /// Lo que se manda al pedir: aquí sí van todas, con punto o sin él. Una
  /// parada sin coordenada no cambia el precio pero el conductor tiene que
  /// leerla igual («donde mi tía») para saber por dónde pasa.
  List<Map<String, dynamic>> get _paradasParaPedir {
    final out = <Map<String, dynamic>>[];
    for (final p in _paradas) {
      final nombre = p.ctrl.text.trim();
      if (nombre.isEmpty) continue;
      out.add({
        'name': nombre,
        // El spread es necesario: un `if` de colección solo protege la
        // ENTRADA siguiente, así que sin él 'lng' se colaría siempre y una
        // parada escrita a mano viajaría con longitud y sin latitud.
        if (p.lat != null && p.lng != null) ...{'lat': p.lat, 'lng': p.lng},
        'order': out.length,
      });
    }
    return out;
  }

  bool get _isEnvios =>
      widget.serviceType == TransportServiceType.envios;

  /// Categoría elegida en el selector ('TAXI' | 'PARTICULAR' | 'MOTO') y su
  /// precio, tal como los cotizó el servidor. Null mientras no haya elección.
  TripOptionEntity? _categoria;

  /// Cupón puesto por el pasajero. El descuento lo dice el SERVIDOR al
  /// validarlo: aquí solo se guarda para pintarlo y para mandar el código al
  /// pedir. Quien cobra de verdad vuelve a canjearlo contra la tarifa que él
  /// mismo midió, así que esto es una vista previa, nunca la cifra que manda.
  /// Para cuándo lo quiere. Null = ahora mismo.
  DateTime? _programadoPara;

  String? _cupon;
  int _descuentoCupon = 0;
  String? _errorCupon;
  bool _validandoCupon = false;

  /// El selector solo aplica a viajes de pasajero. Los envíos no eligen
  /// categoría (los lleva cualquier vehículo) y conservan su tarjeta.
  bool get _eligeCategoria => !_isEnvios;

  /// Los cuatro puntos del trayecto, o null si aún falta alguno.
  TripRoutePoints? get _puntos =>
      (_originLat != null && _originLng != null &&
              _destLat != null && _destLng != null)
          ? TripRoutePoints(
              originLat: _originLat!,
              originLng: _originLng!,
              destLat: _destLat!,
              destLng: _destLng!,
              paradas: _paradasClave,
            )
          : null;

  /// Qué punto falta por marcar, o null si ya se puede pedir el viaje.
  /// Escribir la dirección no basta: hace falta la coordenada, que sale del
  /// autocompletado, del mapa o del GPS.
  String? get _faltaPunto {
    final sinOrigen = _originLat == null;
    final sinDestino = _destLat == null;
    if (sinOrigen && sinDestino) {
      return 'Marca en el mapa el punto de recogida y el de destino, o usa tu '
          'ubicación actual para la recogida.';
    }
    if (sinOrigen) {
      return 'Falta el punto exacto de recogida: toca "Usar mi ubicación '
          'actual" o elígelo en el mapa.';
    }
    if (sinDestino) {
      return 'Falta el punto exacto del destino: elígelo en el mapa con el '
          'icono de la derecha del campo.';
    }
    return null;
  }

  /// Con el trayecto listo hay que elegir categoría antes de pedir: sin ella
  /// no se sabe si es un taxi o una moto, y son precios y vehículos distintos.
  bool get _faltaCategoria =>
      _eligeCategoria && _puntos != null && _categoria == null;

  /// El botón dice qué se pide y cuánto cuesta. Un "Solicitar" a secas obliga a
  /// mirar hacia arriba para recordar qué se eligió y por cuánto.
  ///
  /// [sinVehiculos] = la cotización llegó y NINGUNA categoría tiene vehículo
  /// cerca. Sin esto el botón se quedaba pidiendo "elige una categoría" cuando
  /// no había ninguna que elegir: un callejón sin salida sin explicación.
  String _textoBotonCon({required bool sinVehiculos}) {
    final c = _categoria;
    if (c != null) {
      // Con cupón el botón enseña lo que se va a pagar de verdad. Dejar la
      // tarifa completa y que el descuento apareciera solo en el recibo sería
      // la misma trampa al revés: prometer un precio y cobrar otro.
      final total = (c.fare - _descuentoCupon).clamp(0, c.fare);
      return 'Pedir ${c.nombre} · ${CurrencyFormatter.format(total.toDouble())}';
    }
    if (sinVehiculos) return 'No hay vehículos disponibles ahora';
    if (_faltaCategoria) return 'Elige una categoría';
    return 'Solicitar ${widget.serviceType.label}';
  }

  /// Pregunta al servidor cuánto descuenta este código sobre la tarifa elegida.
  ///
  /// Es una VISTA PREVIA. Al pedir el viaje el servidor vuelve a canjearlo
  /// contra la tarifa que él mismo midió, así que lo que se guarde aquí no
  /// puede cambiar lo que se cobra — solo lo que se enseña.
  Future<void> _aplicarCupon(String codigo) async {
    final c = _categoria;
    if (c == null) return;
    setState(() {
      _validandoCupon = true;
      _errorCupon = null;
    });
    try {
      final res = await ref.read(apiClientProvider).post<Map<String, dynamic>>(
        '/client/promos/validate',
        data: {'code': codigo, 'amount': c.fare, 'context': 'trip'},
      );
      final data = res.data?['data'] as Map<String, dynamic>?;
      final descuento = (data?['discount'] as num?)?.round() ?? 0;
      if (!mounted) return;
      setState(() {
        _validandoCupon = false;
        if (descuento > 0) {
          _cupon = (data?['code'] as String?) ?? codigo;
          _descuentoCupon = descuento;
        } else {
          _errorCupon = 'Ese código no descuenta nada en este viaje';
        }
      });
    } on DioException catch (e) {
      if (!mounted) return;
      // El motivo del servidor MANDA: dice si venció, si ya se usó o si el
      // viaje no llega al mínimo. «Código no válido» a secas hace que la
      // persona lo escriba tres veces.
      final motivo = (e.response?.data as Map?)?['error'] as String?;
      setState(() {
        _validandoCupon = false;
        _errorCupon = motivo ?? 'No se pudo validar el código';
      });
    }
  }

  /// Pide fecha y hora. Los límites los pone el servidor y los repite aquí la
  /// pantalla, para que no se pueda ni elegir algo que va a rechazar.
  Future<void> _elegirCuando() async {
    final ahora = DateTime.now();
    // El mínimo lo valida también el servidor (30 min). Aquí se ofrece a
    // partir de hoy y se comprueba después, porque el selector de fecha no
    // sabe de horas.
    final dia = await showDatePicker(
      context: context,
      initialDate: ahora,
      firstDate: DateTime(ahora.year, ahora.month, ahora.day),
      lastDate: ahora.add(const Duration(days: 7)),
      helpText: '¿Qué día?',
    );
    if (dia == null || !mounted) return;

    final hora = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(ahora.add(const Duration(hours: 1))),
      helpText: '¿A qué hora?',
    );
    if (hora == null || !mounted) return;

    final cuando = DateTime(dia.year, dia.month, dia.day, hora.hour, hora.minute);
    // Se comprueba ANTES de guardar: dejar elegir una hora que el servidor va
    // a rechazar y enterarse al tocar «Pedir» es hacerle repetir todo.
    if (cuando.difference(ahora).inMinutes < 30) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Programa con al menos 30 minutos de anticipación. '
            'Si lo necesitas ya, pídelo normal.',
          ),
        ),
      );
      return;
    }
    setState(() => _programadoPara = cuando);
  }

  void _quitarCupon() {
    setState(() {
      _cupon = null;
      _descuentoCupon = 0;
      _errorCupon = null;
    });
  }

  @override
  void initState() {
    super.initState();

    // El punto que el pasajero mandó con el botón de ubicación de WhatsApp
    // manda sobre todo lo demás: es de hace segundos y lo eligió a propósito
    // para ESTE viaje, mientras que la dirección guardada es «mi casa» y el GPS
    // puede tardar o fallar. Se consume aquí para que no se vuelva a aplicar si
    // regresa a esta pantalla más tarde, cuando ya no sería donde está.
    final sugerido = ref.read(origenSugeridoProvider);
    if (sugerido != null) {
      _originLat = sugerido.lat;
      _originLng = sugerido.lng;
      // Sin etiqueta no se inventa una dirección: se dice de dónde salió el
      // punto, que es verdad y además explica por qué el campo viene lleno.
      _originCtrl.text = sugerido.etiqueta ?? 'Ubicación que enviaste por WhatsApp';
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) ref.read(origenSugeridoProvider.notifier).state = null;
      });
      return;
    }

    final defaultAddr = ref.read(defaultAddressProvider);
    if (defaultAddr != null) {
      _originCtrl.text = defaultAddr.fullAddress;
      // Con sus coordenadas, no solo el texto: si se copiaba solo el nombre, el
      // punto quedaba sin resolver y el botón salía deshabilitado aunque el
      // campo se viera lleno — que es lo más desconcertante posible.
      _originLat = defaultAddr.lat;
      _originLng = defaultAddr.lng;
    }
    // Sin dirección guardada (o guardada sin punto), se intenta el GPS: pedir
    // un viaje desde donde uno está es el caso normal, y así el formulario
    // nace listo en vez de con el botón apagado esperando que la persona
    // descubra el icono del mapa.
    if (_originLat == null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) unawaited(_useCurrentLocation(silencioso: true));
      });
    }
  }

  @override
  void dispose() {
    _originCtrl.dispose();
    _destCtrl.dispose();
    _recipientNameCtrl.dispose();
    _recipientPhoneCtrl.dispose();
    _packageCtrl.dispose();
    _notaCtrl.dispose();
    _hojaCtrl.dispose();
    for (final p in _paradas) {
      p.ctrl.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // Misma clave que el selector ⇒ misma respuesta cacheada, no una segunda
    // consulta. Solo se mira si quedó alguna categoría con vehículo cerca.
    final puntos = _puntos;
    final cotizacion = (_eligeCategoria && puntos != null)
        ? ref.watch(tripOptionsProvider(puntos)).valueOrNull
        : null;
    final sinVehiculos = cotizacion != null && cotizacion.disponibles.isEmpty;

    // Los ENVÍOS conservan el formulario: llevan datos del destinatario y no
    // eligen categoría, así que un mapa protagonista solo les quitaría sitio.
    if (!_eligeCategoria) {
      return Scaffold(
        appBar: AppBar(
          title: Text('Solicitar ${widget.serviceType.label}'),
          leading: const BackButton(),
        ),
        body: Form(
          key: _formKey,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              _ServiceHeader(serviceType: widget.serviceType),
              const SizedBox(height: 24),
              ..._camposDelViaje(),
              const SizedBox(height: 24),
              _FareEstimateCard(serviceType: widget.serviceType),
              if (_faltaPunto != null) ...[
                const SizedBox(height: 16),
                _AvisoPunto(texto: _faltaPunto!),
              ],
              const SizedBox(height: 28),
              const AvisoCancelarAntes(viaje: true),
              const SizedBox(height: 12),
              _botonPedir(sinVehiculos: sinVehiculos),
              const SizedBox(height: 16),
            ],
          ),
        ),
      );
    }

    // Viaje de pasajero: el mapa manda y las opciones viven en una hoja
    // arrastrable encima, como en el resto de plataformas. La hoja arranca casi
    // entera mientras faltan puntos —ahí lo único que hay que hacer es
    // escribir— y se recoge cuando ya hay trayecto que mirar.
    final hayTrayecto = puntos != null;
    final inicial = hayTrayecto ? 0.56 : 0.9;
    final medios = MediaQuery.of(context);
    final alto = medios.size.height;
    final tecladoAlto = medios.viewInsets.bottom;
    _sincronizarConTeclado(tecladoAlto > 0);
    _sincronizarConTrayecto(hayTrayecto);

    return Scaffold(
      body: Stack(
        children: [
          Positioned.fill(child: _mapaOPlaceholder(inicial * alto)),
          // Píldora con el trayecto, como en las demás plataformas: con las
          // direcciones ya puestas no hacen falta dos campos de texto ocupando
          // media hoja. Tocarla los devuelve.
          if (puntos != null && !_editandoDirecciones)
            Positioned(
              top: medios.padding.top + 8,
              left: 64,
              right: 12,
              child: _PildoraTrayecto(
                origen: _originCtrl.text.trim(),
                destino: _destCtrl.text.trim(),
                onTap: () => setState(() => _editandoDirecciones = true),
              ),
            ),
          // Botón de volver flotante en vez de una AppBar transparente: sobre
          // las teselas del mapa una barra sin fondo se lee mal, y con la hoja
          // casi entera se le metía por debajo.
          Positioned(
            top: medios.padding.top + 8,
            left: 12,
            child: Material(
              color: Theme.of(context).colorScheme.surface,
              shape: const CircleBorder(),
              elevation: 3,
              child: InkWell(
                customBorder: const CircleBorder(),
                onTap: () => safeBack(context),
                child: const Padding(
                  padding: EdgeInsets.all(10),
                  child: Icon(Icons.arrow_back_rounded, size: 20),
                ),
              ),
            ),
          ),
          DraggableScrollableSheet(
            controller: _hojaCtrl,
            initialChildSize: inicial,
            minChildSize: 0.28,
            maxChildSize: 0.92,
            snap: true,
            snapSizes: const [0.28, 0.56, 0.92],
            builder: (context, scrollController) => Container(
              decoration: BoxDecoration(
                color: context.surfaceColor,
                borderRadius:
                    const BorderRadius.vertical(top: Radius.circular(22)),
                boxShadow: const [
                  BoxShadow(color: AppColors.shadow, blurRadius: 18),
                ],
              ),
              child: Form(
                key: _formKey,
                child: ListView(
                  controller: scrollController,
                  // El hueco del teclado se suma abajo: si no, el último campo
                  // queda justo debajo de él y no hay forma de verlo.
                  padding: EdgeInsets.fromLTRB(16, 10, 16, 24 + tecladoAlto),
                  children: [
                    Center(
                      child: Container(
                        width: 42,
                        height: 4,
                        margin: const EdgeInsets.only(bottom: 14),
                        decoration: BoxDecoration(
                          color: context.outlineColor,
                          borderRadius: BorderRadius.circular(2),
                        ),
                      ),
                    ),
                    Center(
                      child: Text(
                        puntos == null || _editandoDirecciones
                            ? 'Solicitar ${widget.serviceType.label}'
                            : 'Elige tu viaje',
                        style: TextStyle(
                          fontSize: 17,
                          fontWeight: FontWeight.w800,
                          color: context.textPrimaryColor,
                        ),
                      ),
                    ),
                    const SizedBox(height: 14),
                    if (puntos == null || _editandoDirecciones) ...[
                      ..._camposDelViaje(),
                      if (puntos != null)
                        Align(
                          alignment: Alignment.centerRight,
                          child: TextButton(
                            onPressed: () =>
                                setState(() => _editandoDirecciones = false),
                            child: const Text('Listo'),
                          ),
                        ),
                      const SizedBox(height: 20),
                    ],
                    if (puntos != null && !_editandoDirecciones)
                      _CategorySelector(
                        puntos: puntos,
                        seleccionada: _categoria,
                        entroPor: widget.serviceType,
                        onSeleccionar: (o) {
                          if (!mounted) return;
                          final cambio = _categoria?.categoria != o.categoria;
                          setState(() => _categoria = o);
                          // Un cupón de porcentaje descuenta distinto sobre una
                          // tarifa distinta: al cambiar de categoría hay que
                          // volver a preguntar, o el botón enseñaría el
                          // descuento de la categoría anterior.
                          final vigente = _cupon;
                          if (cambio && vigente != null) {
                            unawaited(_aplicarCupon(vigente));
                          }
                        },
                      ),
                    if (_faltaPunto != null) ...[
                      const SizedBox(height: 8),
                      _AvisoPunto(texto: _faltaPunto!),
                    ],
                    const SizedBox(height: 16),
                    // El método de pago se elige AQUÍ, antes de confirmar.
                    // Antes se preguntaba después de crear el viaje: quien
                    // cerraba esa hoja se quedaba con el viaje ya buscando
                    // conductor y sin haber decidido cómo iba a pagar.
                    const _FilaMetodoPago(),
                    // Programar solo tiene sentido en viajes de pasajero: un
                    // envío se despacha cuando el paquete está listo.
                    if (!_isEnvios) ...[
                      const SizedBox(height: 10),
                      _FilaProgramar(
                        para: _programadoPara,
                        onElegir: _elegirCuando,
                        onQuitar: () => setState(() => _programadoPara = null),
                      ),
                      const SizedBox(height: 10),
                      // La indicación que ahorra la llamada de «¿dónde está
                      // usted?». Opcional y corta: se lee conduciendo.
                      TextField(
                        controller: _notaCtrl,
                        maxLength: 140,
                        maxLines: 1,
                        textCapitalization: TextCapitalization.sentences,
                        decoration: InputDecoration(
                          hintText: 'Nota para el conductor (opcional)',
                          counterText: '',
                          prefixIcon: Icon(
                            Icons.sticky_note_2_outlined,
                            color: context.textSecondaryColor,
                          ),
                          filled: true,
                          fillColor: context.surfaceVariantColor,
                          isDense: true,
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(12),
                            borderSide: BorderSide.none,
                          ),
                        ),
                      ),
                    ],
                    // El cupón solo se ofrece cuando ya hay un precio contra
                    // el que aplicarlo: sin tarifa, validar un código no puede
                    // decir cuánto descuenta.
                    if (_categoria != null) ...[
                      const SizedBox(height: 10),
                      FilaCupon(
                        codigo: _cupon,
                        descuento: _descuentoCupon,
                        error: _errorCupon,
                        cargando: _validandoCupon,
                        onAplicar: _aplicarCupon,
                        onQuitar: _quitarCupon,
                      ),
                    ],
                    const SizedBox(height: 14),
                    const AvisoCancelarAntes(viaje: true),
                    const SizedBox(height: 12),
                    _botonPedir(sinVehiculos: sinVehiculos),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// Recoge la hoja en cuanto hay trayecto que mirar.
  ///
  /// Hace falta hacerlo a mano: `initialChildSize` solo se lee la primera vez
  /// que se construye la hoja, así que cambiar ese número en los siguientes
  /// repintados no la mueve — la hoja se habría quedado tapando el mapa justo
  /// cuando por fin había algo que enseñar.
  void _sincronizarConTrayecto(bool hayTrayecto) {
    if (hayTrayecto == _teniaTrayecto) return;
    _teniaTrayecto = hayTrayecto;
    if (_tecladoAbierto) return; // el teclado manda mientras esté abierto
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_hojaCtrl.isAttached) return;
      _hojaCtrl.animateTo(
        hayTrayecto ? 0.56 : 0.9,
        duration: const Duration(milliseconds: 260),
        curve: Curves.easeOut,
      );
    });
  }

  /// Sube la hoja al abrirse el teclado y la devuelve a su sitio al cerrarse.
  /// Se hace después del frame: mover la hoja mientras se construye la pantalla
  /// es pelearse con el propio layout.
  void _sincronizarConTeclado(bool abierto) {
    if (abierto == _tecladoAbierto) return;
    _tecladoAbierto = abierto;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_hojaCtrl.isAttached) return;
      final destino = abierto ? 0.92 : (_puntos != null ? 0.56 : 0.9);
      _hojaCtrl.animateTo(
        destino,
        duration: const Duration(milliseconds: 220),
        curve: Curves.easeOut,
      );
    });
  }

  /// El mapa del trayecto, o una superficie neutra mientras no haya un punto
  /// de recogida. No se centra en ninguna parte "por defecto": un mapa apuntando
  /// a un sitio que nadie eligió es peor que no tener mapa.
  Widget _mapaOPlaceholder(double tapadoPorLaHoja) {
    if (_originLat == null || _originLng == null) {
      return ColoredBox(
        color: context.surfaceVariantColor,
        child: Center(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 32),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.map_outlined, size: 34, color: context.textTertiaryColor),
                const SizedBox(height: 8),
                Text(
                  'Marca el punto de recogida y verás el trayecto aquí',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 13, color: context.textSecondaryColor),
                ),
              ],
            ),
          ),
        ),
      );
    }
    return RoutePreviewMap(
      // La clave fuerza a rehacer el mapa si cambia el trayecto: así el
      // encuadre se recalcula en vez de quedarse en el viaje anterior.
      // Las paradas entran en la clave: sin ellas, agregar una no reencuadraba
      // y el marcador nuevo podía nacer fuera de la vista.
      key: ValueKey(
        '$_originLat,$_originLng>$_destLat,$_destLng|$_paradasClave',
      ),
      originLat: _originLat!,
      originLng: _originLng!,
      destLat: _destLat,
      destLng: _destLng,
      bottomPadding: tapadoPorLaHoja,
      // Los minutos que se pintan sobre el mapa son los de la categoría
      // elegida: cambiar de taxi a moto cambia la espera, y el mapa tiene que
      // decir lo mismo que la fila seleccionada.
      etaMinutos: _categoria?.etaMinutes,
      paradas: _paradasConPunto,
    );
  }

  /// Botón de confirmar. Vive aparte porque lo usan las dos disposiciones
  /// (el formulario de envíos y la hoja del viaje de pasajero).
  Widget _botonPedir({required bool sinVehiculos}) {
    final color = _colorOf(widget.serviceType);
    return FilledButton(
      style: FilledButton.styleFrom(
        foregroundColor: colorDeTextoSobre(color),
        backgroundColor: color,
        padding: const EdgeInsets.symmetric(vertical: 16),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
      onPressed: (_loading ||
              _faltaPunto != null ||
              _faltaCategoria ||
              // En un envío hace falta saber quién lo entrega y qué va
              // dentro antes de llamar a nadie.
              (_isEnvios && _datosEnvio == null))
          ? null
          : _submit,
      child: _loading
          ? const SizedBox(
              height: 20,
              width: 20,
              child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
            )
          : Text(
              _textoBotonCon(sinVehiculos: sinVehiculos),
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
            ),
    );
  }

  /// Origen, destino y —solo en envíos— los datos del destinatario.
  List<Widget> _camposDelViaje() {
    return [
      AddressAutocompleteField(
        controller: _originCtrl,
        punto: (lat: _originLat, lng: _originLng),
        label: 'Origen',
        hint: '¿Desde dónde saldrás?',
        requiredField: true,
        // `setState`: el mapa, el aviso y el botón dependen de que haya punto
        // resuelto, así que la pantalla tiene que repintarse.
        onPlaceSelected: (place) => setState(() {
          _originLat = place.lat;
          _originLng = place.lng;
        }),
        onManualEdit: () {
          if (_originLat == null) return;
          setState(() {
            _originLat = null;
            _originLng = null;
          });
        },
        suffixIcon: IconButton(
          icon: const Icon(Icons.bookmarks_outlined, size: 20),
          tooltip: 'Mis direcciones',
          onPressed: () => _pickAddress(_originCtrl),
        ),
      ),
      Align(
        alignment: Alignment.centerLeft,
        child: TextButton.icon(
          onPressed: () => unawaited(_useCurrentLocation()),
          icon: const Icon(Icons.my_location_rounded, size: 18),
          label: const Text('Usar mi ubicación actual'),
          style: TextButton.styleFrom(
            padding: const EdgeInsets.symmetric(horizontal: 8),
            visualDensity: VisualDensity.compact,
          ),
        ),
      ),
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(
          children: [
            const SizedBox(width: 16),
            Icon(Icons.more_vert_rounded, color: context.textTertiaryColor, size: 20),
          ],
        ),
      ),
      AddressAutocompleteField(
        controller: _destCtrl,
        punto: (lat: _destLat, lng: _destLng),
        label: 'Destino',
        hint: '¿A dónde vas?',
        requiredField: true,
        onPlaceSelected: (place) => setState(() {
          _destLat = place.lat;
          _destLng = place.lng;
        }),
        onManualEdit: () {
          if (_destLat == null) return;
          setState(() {
            _destLat = null;
            _destLng = null;
          });
        },
        suffixIcon: IconButton(
          icon: const Icon(Icons.bookmarks_outlined, size: 20),
          tooltip: 'Mis direcciones',
          onPressed: () => _pickAddress(_destCtrl),
        ),
      ),

      // ── Paradas por el camino ────────────────────────────────────────────
      // Van con autocompletado, no con un campo de texto suelto, porque solo
      // las que tienen punto se pueden medir: una parada sin coordenada se
      // guarda para que el conductor la lea, pero no cambia el precio.
      for (var i = 0; i < _paradas.length; i++) ...[
        const SizedBox(height: 8),
        Row(
          children: [
            Expanded(
              child: AddressAutocompleteField(
                controller: _paradas[i].ctrl,
                label: 'Parada ${i + 1}',
                hint: '¿Por dónde pasamos?',
                // Una parada es opcional por definición: el pasajero la añadió
                // él mismo y puede quitarla con la X de al lado.
                requiredField: false,
                onPlaceSelected: (place) => setState(() {
                  _paradas[i].lat = place.lat;
                  _paradas[i].lng = place.lng;
                }),
                onManualEdit: () {
                  if (_paradas[i].lat == null) return;
                  // Al reescribir a mano se pierde el punto: mantenerlo
                  // cobraría por un desvío a un sitio que ya no es ese.
                  setState(() {
                    _paradas[i].lat = null;
                    _paradas[i].lng = null;
                  });
                },
              ),
            ),
            IconButton(
              icon: const Icon(Icons.close_rounded, size: 20),
              tooltip: 'Quitar parada',
              onPressed: () => setState(() => _paradas.removeAt(i).ctrl.dispose()),
            ),
          ],
        ),
      ],
      if (!_isEnvios && _paradas.length < _maxParadas) ...[
        const SizedBox(height: 4),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: () => setState(() => _paradas.add(_ParadaEdit())),
            icon: const Icon(Icons.add_location_alt_outlined, size: 18),
            label: Text(
              _paradas.isEmpty ? 'Agregar parada' : 'Agregar otra parada',
            ),
            style: TextButton.styleFrom(
              foregroundColor: AppColors.primary,
              padding: const EdgeInsets.symmetric(horizontal: 8),
              visualDensity: VisualDensity.compact,
            ),
          ),
        ),
        if (_paradas.any((p) => p.lat != null))
          Padding(
            padding: const EdgeInsets.only(left: 8, bottom: 4),
            child: Text(
              'Las paradas alargan el trayecto y el precio ya las incluye.',
              style: TextStyle(fontSize: 11.5, color: context.textTertiaryColor),
            ),
          ),
      ],

      if (_isEnvios) ...[
        const SizedBox(height: 24),
        _SectionTitle(title: 'Datos del destinatario'),
        const SizedBox(height: 12),
        TextFormField(
          controller: _recipientNameCtrl,
          textCapitalization: TextCapitalization.words,
          decoration: const InputDecoration(
            labelText: 'Nombre del destinatario',
            prefixIcon: Icon(Icons.person_outline_rounded),
          ),
          validator: (v) => (v == null || v.trim().isEmpty) ? 'Requerido' : null,
        ),
        const SizedBox(height: 12),
        TextFormField(
          controller: _recipientPhoneCtrl,
          keyboardType: TextInputType.phone,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          decoration: const InputDecoration(
            labelText: 'Teléfono del destinatario',
            prefixIcon: Icon(Icons.phone_outlined),
          ),
        ),
        const SizedBox(height: 12),
        TextFormField(
          controller: _packageCtrl,
          maxLines: 2,
          textCapitalization: TextCapitalization.sentences,
          decoration: const InputDecoration(
            labelText: 'Descripción del paquete (opcional)',
            prefixIcon: Icon(Icons.inventory_2_outlined),
            alignLabelWithHint: true,
          ),
        ),
        const SizedBox(height: 24),
        _SectionTitle(title: 'Remitente y contenido'),
        const SizedBox(height: 12),
        DeclaracionEnvio(
          dio: ref.read(apiClientProvider),
          onChanged: (d) => setState(() => _datosEnvio = d),
        ),
      ],
    ];
  }

  Future<void> _pickAddress(TextEditingController ctrl) async {
    final addresses = ref.read(addressesProvider);
    if (addresses.isEmpty) return;

    final selected = await showModalBottomSheet<AddressEntity>(
      context: context,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (_) => _AddressPicker(addresses: addresses),
    );

    if (selected != null) {
      // Las direcciones guardadas SÍ traen su punto (`AddressEntity.lat/lng`,
      // que se resuelve al guardarlas). El comentario anterior decía lo
      // contrario y por eso se descartaban: elegir "Casa" dejaba el campo lleno
      // y el botón de pedir apagado, sin explicación visible.
      setState(() {
        ctrl.text = selected.fullAddress;
        if (ctrl == _originCtrl) {
          _originLat = selected.lat;
          _originLng = selected.lng;
        } else if (ctrl == _destCtrl) {
          _destLat = selected.lat;
          _destLng = selected.lng;
        }
      });
    }
  }

  static const _kMiUbicacion = 'Mi ubicación actual';

  /// Toma la ubicación actual del dispositivo (GPS en móvil, API del navegador
  /// en web) y la fija como origen. Así se puede pedir un viaje sin depender del
  /// autocompletado de Google: el matching solo necesita el punto de recogida.
  /// [silencioso] = intento automático al abrir la pantalla: si no hay
  /// permiso o GPS no se molesta a nadie con un aviso, simplemente queda el
  /// mensaje de "falta el punto de recogida" y sus dos botones. Los avisos
  /// solo salen cuando la persona TOCÓ "usar mi ubicación" y espera respuesta.
  Future<void> _useCurrentLocation({bool silencioso = false}) async {
    final messenger = ScaffoldMessenger.of(context);
    try {
      // El intento automático al abrir NO pide nada: solo aprovecha el
      // permiso si ya está. Pedirlo sin que nadie lo haya tocado es lo que
      // Play castiga, y además gasta el único intento que da Android.
      //
      // Cuando la persona TOCÓ el botón, `Ubicacion.pedir` enseña primero la
      // divulgación y solo entonces sale el diálogo del sistema. También se
      // ocupa del GPS apagado y del permiso bloqueado, que antes eran dos
      // mensajes sin salida.
      final hayPermiso = silencioso
          ? await Ubicacion.concedido()
          : await Ubicacion.pedir(context);
      if (!hayPermiso) return;
      if (!mounted) return;
      // La mejor lectura en unos segundos, no la primera: esa suele ser la de
      // la antena y dejaba la recogida a varias cuadras.
      final pos = await ubicacionAfinada(
        limite: const Duration(seconds: 8),
      ).last;
      if (!mounted) return;
      setState(() {
        _originLat = pos.latitude;
        _originLng = pos.longitude;
        _originCtrl.text = _kMiUbicacion;
      });
      // «Mi ubicación actual» no le dice nada al conductor ni queda bien en el
      // historial: se busca la calle real y se pone en su lugar. Solo si la
      // persona no escribió otra cosa ni movió el punto mientras tanto. (El
      // servidor hace lo mismo por si se pide antes de que llegue.)
      final calle = await ref
          .read(geoServiceProvider)
          .reverseGeocode(pos.latitude, pos.longitude);
      if (!mounted || calle == null || calle.trim().isEmpty) return;
      if (_originCtrl.text != _kMiUbicacion ||
          _originLat != pos.latitude ||
          _originLng != pos.longitude) {
        return;
      }
      setState(() => _originCtrl.text = calle.trim());
    } catch (_) {
      if (!silencioso) {
        messenger.showSnackBar(const SnackBar(
            content: Text('No se pudo obtener tu ubicación.')));
      }
    }
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    if (!await asegurarCelular(context, ref) || !mounted) return;
    setState(() => _loading = true);

    final surgeMultiplier =
        ref.read(surgeEstimateProvider).valueOrNull?.surgeMultiplier ?? 1.0;

    // Ya no se pide la ruta a Google desde el teléfono: el servidor mide el
    // trayecto él mismo y descarta la distancia que mande la app, así que esa
    // llamada solo añadía una espera de red justo al tocar "Pedir".

    final String id;
    try {
      id = await ref.read(transportProvider.notifier).request(
            // La categoría elegida MANDA sobre la pestaña por la que se entró:
            // quien abrió "Transporte" y eligió Taxi pide un taxi, y así queda
            // registrado y tarifado.
            serviceType: _categoria?.serviceType ?? widget.serviceType,
            categoria: _categoria?.categoria,
            paymentMethod: ref.read(metodoPagoEfectivoProvider).valorApi,
            promoCode: _cupon,
            scheduledFor: _programadoPara?.toUtc().toIso8601String(),
            passengerNote: _isEnvios ? null : _notaCtrl.text.trim(),
            origin: _originCtrl.text.trim(),
            destination: _destCtrl.text.trim(),
            originLat: _originLat,
            originLng: _originLng,
            destLat: _destLat,
            destLng: _destLng,
            stops: _paradasParaPedir,
            recipientName: _isEnvios ? _recipientNameCtrl.text.trim() : null,
            recipientPhone: _isEnvios
                ? (_recipientPhoneCtrl.text.trim().isEmpty
                    ? null
                    : _recipientPhoneCtrl.text.trim())
                : null,
            packageDescription: _isEnvios
                ? (_packageCtrl.text.trim().isEmpty
                    ? null
                    : _packageCtrl.text.trim())
                : null,
            remitente: _isEnvios ? _datosEnvio?.remitente : null,
            declaracion: _isEnvios ? _datosEnvio?.declaracion : null,
            surgeMultiplier: surgeMultiplier,
          );
    } catch (e) {
      // El servidor no recibió el viaje: se informa en lugar de simular, y con
      // el motivo que dio él (el provider ya lo propaga) en vez de suponer que
      // siempre es la conexión.
      if (!mounted) return;
      setState(() => _loading = false);
      final motivo = e is Exception
          ? e.toString().replaceFirst('Exception: ', '')
          : 'No se pudo solicitar el viaje. Revisa tu conexión e inténtalo de nuevo.';
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(motivo)));
      return;
    }

    if (!mounted) return;

    // Si el cupón no se pudo aplicar, el viaje salió igual —dejar a alguien
    // sin taxi por un descuento sería un mal cambio— pero se dice. Cobrar de
    // más en silencio es lo que no se puede hacer.
    final aviso = ref.read(transportProvider.notifier).avisoCupon;
    if (aviso != null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('El cupón no se aplicó: $aviso')),
      );
    }

    final trip = ref.read(transportByIdProvider(id));
    // Lo que se cobra es lo que el SERVIDOR dice que paga el pasajero: ya trae
    // restado el cupón que él mismo selló. Cobrar la tarifa completa después de
    // haber enseñado el precio con descuento sería prometer una cifra y cobrar
    // otra. La estimación local queda como último recurso.
    final fare = trip?.totalPasajero ??
        trip?.estimatedFare ??
        _categoria?.fare.toDouble() ??
        widget.serviceType.estimateFare(4);

    // El método de pago YA está decidido: se eligió en la hoja, antes de
    // confirmar. Antes se preguntaba aquí, con el viaje ya creado y buscando
    // conductor; quien cerraba esa hoja se quedaba con un viaje en marcha y sin
    // método elegido, y no había forma de volver a preguntarle.
    //
    // Pago en línea: se cierra el ciclo dentro de la app (Wompi + sondeo de
    // estado). Efectivo: el pasajero paga al conductor al final del viaje.
    if (ref.read(metodoPagoEfectivoProvider) == MetodoPago.enLinea) {
      await showPaymentCheckout(
        context,
        ref,
        amount: fare,
        description: 'Pago viaje ${widget.serviceType.label}',
        tripId: id,
      );
      if (!mounted) return;
    }

    context.go(AppRoutes.transportTrackingPath(id));
  }
}

// ── Widgets ───────────────────────────────────────────────────────────────────

class _ServiceHeader extends StatelessWidget {
  const _ServiceHeader({required this.serviceType});

  final TransportServiceType serviceType;

  @override
  Widget build(BuildContext context) {
    final color = _colorOf(serviceType);
    // Mezclado con la superficie del tema, no el container fijo.
    //
    // `_containerColorOf` devuelve un pastel claro igual en los dos temas, y
    // aquí debajo hay un subtítulo en `context.textSecondaryColor`: en tema
    // oscuro salía texto claro sobre fondo claro. Mismo defecto que tenía la
    // tarjeta de categoría seleccionada, escondido detrás de una variable —
    // por eso el barrido que busca `AppColors.*Container` pegado al `color:`
    // no lo encontró.
    final containerColor = Color.alphaBlend(
      _containerColorOf(serviceType).withValues(
        alpha: Theme.of(context).brightness == Brightness.dark ? 0.16 : 1,
      ),
      context.surfaceVariantColor,
    );
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: containerColor,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: color.withValues(alpha: 0.25)),
      ),
      child: Row(
        children: [
          Container(
            width: 52,
            height: 52,
            decoration: BoxDecoration(
              color: color.withValues(alpha: 0.15),
              shape: BoxShape.circle,
            ),
            child: Icon(_iconOf(serviceType), color: color, size: 28),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  serviceType.label,
                  style: TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w800,
                    color: color,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  serviceType.description,
                  style: TextStyle(
                    fontSize: 13,
                    color: context.textSecondaryColor,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle({required this.title});

  final String title;

  @override
  Widget build(BuildContext context) {
    return Text(
      title,
      style: TextStyle(
        fontSize: 14,
        fontWeight: FontWeight.w700,
        color: context.textSecondaryColor,
      ),
    );
  }
}

/// Explica qué punto falta por marcar mientras el botón está deshabilitado.
/// Un botón apagado sin motivo se lee como una app rota; con el motivo, se
/// lee como un paso que falta.
class _AvisoPunto extends StatelessWidget {
  const _AvisoPunto({required this.texto});

  final String texto;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppColors.warningContainer,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.warning),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(Icons.place_outlined, size: 20, color: Color(0xFFB45309)),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              texto,
              // Texto FIJO oscuro, no adaptativo. `warningContainer` es un
              // ámbar claro en los DOS temas, así que con
              // `context.textPrimaryColor` el aviso salía claro sobre claro y
              // en modo oscuro no se leía una palabra. La regla del proyecto:
              // sobre un fondo fijo, el texto también va fijo.
              style: const TextStyle(
                fontSize: 13,
                height: 1.35,
                fontWeight: FontWeight.w500,
                color: Color(0xFF7C2D12),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _FareEstimateCard extends ConsumerWidget {
  const _FareEstimateCard({required this.serviceType});

  final TransportServiceType serviceType;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final color = _colorOf(serviceType);
    final minFare = serviceType.estimateFare(2);
    final maxFare = serviceType.estimateFare(7);
    final surgeAsync = ref.watch(surgeEstimateProvider);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: context.surfaceVariantColor,
            borderRadius: BorderRadius.circular(12),
          ),
          child: Row(
            children: [
              Icon(Icons.receipt_outlined,
                  color: context.textSecondaryColor, size: 20),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Precio estimado',
                      style: TextStyle(
                        fontSize: 12,
                        color: context.textSecondaryColor,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      '${CurrencyFormatter.format(minFare)} – '
                      '${CurrencyFormatter.format(maxFare)}',
                      style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w700,
                        color: color,
                      ),
                    ),
                  ],
                ),
              ),
              Text(
                '2–7 km',
                style: TextStyle(
                  fontSize: 12,
                  color: context.textTertiaryColor,
                ),
              ),
            ],
          ),
        ),
        surgeAsync.when(
          data: (estimate) => estimate != null && estimate.isSurge
              ? _SurgeBadge(multiplier: estimate.surgeMultiplier)
              : const SizedBox.shrink(),
          loading: () => const SizedBox.shrink(),
          error: (_, __) => const SizedBox.shrink(),
        ),
      ],
    );
  }
}

/// Selector de categoría, con los precios que cotizó el SERVIDOR.
///
/// Sustituye a la tarjeta de "precio estimado", que mostraba un rango sacado de
/// una fórmula escrita en la propia app: el número no era el que se iba a
/// cobrar y además dependía de la versión instalada.
class _CategorySelector extends ConsumerWidget {
  const _CategorySelector({
    required this.puntos,
    required this.seleccionada,
    required this.onSeleccionar,
    required this.entroPor,
  });

  final TripRoutePoints puntos;
  final TripOptionEntity? seleccionada;
  final void Function(TripOptionEntity) onSeleccionar;

  /// La pestaña por la que entró el pasajero: se usa para preseleccionar. Quien
  /// tocó "Moto" espera una moto, no tener que elegirla otra vez.
  final TransportServiceType entroPor;

  /// Preselección: la categoría de la pestaña por la que entró si está
  /// disponible; si no, la más barata de las que hay. Nunca una apagada — el
  /// botón se quedaría muerto sin decir por qué.
  TripOptionEntity? _preseleccion(List<TripOptionEntity> opciones) {
    final disponibles = opciones.where((o) => o.disponible).toList();
    if (disponibles.isEmpty) return null;
    final preferida = entroPor == TransportServiceType.moto ? 'MOTO' : 'TAXI';
    for (final o in disponibles) {
      if (o.categoria == preferida) return o;
    }
    for (final o in disponibles) {
      if (o.cheapest) return o;
    }
    return disponibles.first;
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(tripOptionsProvider(puntos));

    return async.when(
      loading: () => const Padding(
        padding: EdgeInsets.symmetric(vertical: 28),
        child: Center(child: CircularProgressIndicator(strokeWidth: 2)),
      ),
      // Un fallo al cotizar se DICE. Dejar la tarjeta en blanco haría pedir un
      // viaje sin saber cuánto cuesta.
      error: (e, _) => _AvisoPunto(
        texto: e is Exception
            ? e.toString().replaceFirst('Exception: ', '')
            : 'No pudimos calcular las tarifas. Revisa tu conexión.',
      ),
      data: (opciones) {
        if (opciones.opciones.isEmpty) {
          return const _AvisoPunto(
            texto: 'No hay categorías disponibles para este trayecto.',
          );
        }
        // Preselección y RESINCRONIZACIÓN. Lo segundo importa tanto como lo
        // primero: si el pasajero cambia el destino después de elegir, esta
        // lista se vuelve a cotizar pero la elección guardada se quedaría con
        // el precio del trayecto anterior — el botón mostraría una cifra que
        // ya no es la suya. Se aplica después del build: cambiar el estado del
        // padre mientras se construye este widget es un error en Flutter.
        TripOptionEntity? elegida;
        if (seleccionada != null) {
          for (final o in opciones.opciones) {
            if (o.categoria == seleccionada!.categoria) {
              elegida = o;
              break;
            }
          }
        }
        final TripOptionEntity? aReportar;
        if (elegida == null || !elegida.disponible) {
          aReportar = _preseleccion(opciones.opciones);
        } else if (elegida.fare != seleccionada!.fare ||
            elegida.etaMinutes != seleccionada!.etaMinutes) {
          aReportar = elegida;
        } else {
          aReportar = null;
        }
        final nueva = aReportar;
        if (nueva != null) {
          WidgetsBinding.instance
              .addPostFrameCallback((_) => onSeleccionar(nueva));
        }
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _SectionTitle(title: 'Elige tu viaje'),
            const SizedBox(height: 4),
            Text(
              '${opciones.distanceKm.toStringAsFixed(1)} km · '
              '${opciones.durationMinutes} min',
              style: TextStyle(fontSize: 12, color: context.textSecondaryColor),
            ),
            // Sin ruta real de Google el trayecto se estimó en línea recta. Se
            // avisa: el precio es aproximado y conviene que se sepa antes, no
            // al recibir el cobro.
            if (!opciones.rutaReal) ...[
              const SizedBox(height: 4),
              Text(
                'Distancia aproximada: el precio puede variar según la ruta.',
                style: TextStyle(fontSize: 11, color: context.textTertiaryColor),
              ),
            ],
            const SizedBox(height: 12),
            ...opciones.opciones.map(
              (o) => Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: _CategoryCard(
                  opcion: o,
                  seleccionada: o.categoria == seleccionada?.categoria,
                  onTap: o.disponible ? () => onSeleccionar(o) : null,
                ),
              ),
            ),
          ],
        );
      },
    );
  }
}

/// El vehículo de la categoría: ilustración a color, de FRENTE.
///
/// Historia de esta esquina, porque ya cambió dos veces y conviene no volver
/// atrás por descuido:
///
///  1. Estaba el dibujo CENITAL del mapa, girado 24°. En el mapa esa vista es
///     la correcta —es la vista del mapa— pero a 46 px un carro visto desde
///     arriba se lee como una ficha de juego.
///  2. Se pasó a una silueta de PERFIL pintada a mano, casi monocroma.
///  3. Ahora son ilustraciones a color de frente. De frente el taxi se
///     distingue del particular por el cartel del techo y el amarillo, la moto
///     por lo angosta y el bus por lo grande — la misma decisión que toma el
///     pasajero, resuelta sin leer.
///
/// Los tamaños son RELATIVOS entre sí: la moto ocupa menos que el carro y el
/// bus más, y eso lo fija `tools/procesar-categorias.py` al generar los PNG, no
/// esta pantalla. Aquí solo se elige el archivo.
///
/// La caja es EXACTAMENTE la de antes (62x46) y las imágenes entran con
/// `contain`: cambiar la medida movería la altura de toda la fila, y sin
/// Flutter local eso se descubriría en el teléfono.
class _IlustracionVehiculo extends StatelessWidget {
  const _IlustracionVehiculo({required this.glyph, required this.resaltada});

  final VehicleGlyphKind glyph;

  /// La seleccionada va a color pleno; las demás, algo apagadas, para que la
  /// elección se vea sin leer.
  final bool resaltada;

  /// Ilustración de esa categoría, o `null` si no hay y toca el vector.
  ///
  /// Hoy el servidor solo cotiza tres categorías (taxi, particular, moto), así
  /// que el camión no llega nunca por aquí; el respaldo existe para que añadir
  /// una categoría no deje un hueco en pantalla mientras se dibuja su
  /// ilustración.
  static String? _ilustracion(VehicleGlyphKind g) => switch (g) {
        VehicleGlyphKind.taxi => 'assets/categorias/taxi.png',
        VehicleGlyphKind.car => 'assets/categorias/particular.png',
        VehicleGlyphKind.moto || VehicleGlyphKind.delivery =>
          'assets/categorias/moto.png',
        VehicleGlyphKind.truck => null,
      };

  @override
  Widget build(BuildContext context) {
    final ruta = _ilustracion(glyph);

    return SizedBox(
      width: 62,
      height: 46,
      child: Opacity(
        opacity: resaltada ? 1 : 0.62,
        child: ruta != null
            ? Image.asset(ruta, fit: BoxFit.contain)
            : CustomPaint(
                painter: VehicleSideViewPainter(
                  kind: VehicleSideKind.truck,
                  body: const Color(0xFF4B5563),
                ),
              ),
      ),
    );
  }
}

class _CategoryCard extends StatelessWidget {
  const _CategoryCard({
    required this.opcion,
    required this.seleccionada,
    required this.onTap,
  });

  final TripOptionEntity opcion;
  final bool seleccionada;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final glyph = vehicleGlyphKindFor(opcion.categoria);
    final activa = opcion.disponible;
    final oscuro = Theme.of(context).brightness == Brightness.dark;
    final acento = seleccionada
        ? AppColors.serviceParticular
        : context.textSecondaryColor;

    // El fondo de la seleccionada se MEZCLA con la superficie del tema en vez
    // de ser un color fijo.
    //
    // Era `AppColors.serviceParticularContainer`, un lavanda casi blanco fijo,
    // con el texto en `context.textPrimaryColor`, que en tema oscuro es claro:
    // el nombre de la categoría y EL PRECIO salían casi invisibles justo en la
    // tarjeta que el pasajero acaba de tocar. Es la co-ocurrencia que la regla
    // de contraste del repositorio prohíbe —fondo fijo con texto adaptativo en
    // el mismo subárbol— y aquí costaba no poder leer lo que vas a pagar.
    final fondoSeleccion = Color.alphaBlend(
      AppColors.serviceParticular.withValues(alpha: oscuro ? 0.30 : 0.14),
      context.surfaceVariantColor,
    );

    return Opacity(
      // Apagada, no escondida: si desapareciera, el selector cambiaría de
      // tamaño solo cada vez que un conductor se conecta o se va.
      opacity: activa ? 1 : 0.45,
      child: Material(
        color: seleccionada ? fondoSeleccion : context.surfaceVariantColor,
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(14),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(14),
              border: Border.all(
                color: seleccionada ? acento : Colors.transparent,
                width: 1.6,
              ),
            ),
            child: Row(
              children: [
                _IlustracionVehiculo(glyph: glyph, resaltada: seleccionada),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Text(
                            opcion.nombre,
                            style: TextStyle(
                              fontSize: 15,
                              fontWeight: FontWeight.w700,
                              color: context.textPrimaryColor,
                            ),
                          ),
                          const SizedBox(width: 6),
                          Icon(Icons.person_outline_rounded,
                              size: 13, color: context.textTertiaryColor),
                          Text(
                            '${opcion.capacidad}',
                            style: TextStyle(
                              fontSize: 12,
                              color: context.textTertiaryColor,
                            ),
                          ),
                          if (opcion.cheapest) ...[
                            const SizedBox(width: 8),
                            const _Etiqueta(
                                texto: 'La más barata', color: Color(0xFF0E9F6E)),
                          ],
                        ],
                      ),
                      const SizedBox(height: 2),
                      Text(
                        _cuando(),
                        style: TextStyle(
                          fontSize: 12,
                          color: context.textSecondaryColor,
                        ),
                      ),
                      // Para qué sirve la categoría. El dato lo manda el
                      // servidor y no se estaba pintando: es lo que distingue
                      // un taxi de un particular para quien no lo tiene claro.
                      if (opcion.disponible && opcion.descripcion.isNotEmpty)
                        Text(
                          opcion.descripcion,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 11.5,
                            color: context.textTertiaryColor,
                          ),
                        ),
                    ],
                  ),
                ),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(
                      CurrencyFormatter.format(opcion.fare.toDouble()),
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                        color: context.textPrimaryColor,
                      ),
                    ),
                    // La tarifa del taxi la fija el decreto municipal. Decirlo
                    // es parte de por qué el servicio es legal, y explica que
                    // su precio no baje aunque otra categoría cueste menos.
                    //
                    // Con tarifa de servicio no se dice nada: el precio es el
                    // total que paga, y «autorizada» ya no sería cierto.
                    if (opcion.tarifaServicio > 0)
                      const SizedBox.shrink()
                    else if (opcion.regulada)
                      Text(
                        'Tarifa autorizada',
                        style: TextStyle(
                            fontSize: 10, color: context.textTertiaryColor),
                      )
                    else if (opcion.conRecargo)
                      Text(
                        'x${opcion.surgeMultiplier.toStringAsFixed(1)} demanda',
                        style: const TextStyle(
                            fontSize: 10, color: Color(0xFFD97706)),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// Primera línea bajo el nombre: a qué hora te recogen y en cuántos minutos.
  ///
  /// La hora es la de AHORA más el ETA, calculada en el momento de pintar. No
  /// es un dato inventado: es la misma cuenta que hace quien mira el reloj, y
  /// sirve para decidir mucho mejor que un "5 min" suelto.
  String _cuando() {
    if (!opcion.disponible) return 'Sin ${opcion.nombre.toLowerCase()} cerca ahora';
    final eta = opcion.etaMinutes;
    final cuantos = opcion.availableNearby;
    final cerca = cuantos == 1 ? '1 cerca' : '$cuantos cerca';
    if (eta == null) return cerca;
    final llegada = DateTime.now().add(Duration(minutes: eta));
    final hh = llegada.hour.toString().padLeft(2, '0');
    final mm = llegada.minute.toString().padLeft(2, '0');
    return '$hh:$mm · $eta min · $cerca';
  }
}

class _Etiqueta extends StatelessWidget {
  const _Etiqueta({required this.texto, required this.color});

  final String texto;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.14),
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        texto,
        style: TextStyle(fontSize: 10, fontWeight: FontWeight.w700, color: color),
      ),
    );
  }
}

/// El trayecto resumido sobre el mapa: recogida en pequeño, destino en grande.
class _PildoraTrayecto extends StatelessWidget {
  const _PildoraTrayecto({
    required this.origen,
    required this.destino,
    required this.onTap,
  });

  final String origen;
  final String destino;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: context.surfaceColor,
      borderRadius: BorderRadius.circular(24),
      elevation: 3,
      child: InkWell(
        borderRadius: BorderRadius.circular(24),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 9),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(Icons.circle, size: 8, color: context.textTertiaryColor),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      origen.isEmpty ? 'Tu ubicación' : origen,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 11.5,
                        color: context.textSecondaryColor,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 1),
              Text(
                destino,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w700,
                  color: context.textPrimaryColor,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Método de pago, visible y editable ANTES de confirmar el viaje.
///
/// Sustituye a la hoja que salía después de crear el viaje. Además recuerda la
/// elección entre viajes: casi todo el mundo paga siempre igual, y volver a
/// preguntarlo cada vez era un paso de más en el peor momento.
class _FilaMetodoPago extends ConsumerWidget {
  const _FilaMetodoPago();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final metodo = ref.watch(metodoPagoEfectivoProvider);
    // La lista la manda el servidor; el catálogo local es el respaldo. Siempre
    // queda al menos el efectivo, así que el selector nunca se apaga.
    final disponibles = ref.watch(metodosDePagoProvider);

    return Material(
      color: context.surfaceVariantColor,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: () => _elegir(context, ref, disponibles),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          child: Row(
            children: [
              IconoMetodoPago(metodo, tamano: 34),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      metodo.etiqueta,
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w700,
                        color: context.textPrimaryColor,
                      ),
                    ),
                    Text(
                      metodo.detalle,
                      style: TextStyle(
                        fontSize: 11.5,
                        color: context.textSecondaryColor,
                      ),
                    ),
                  ],
                ),
              ),
              Text(
                'Cambiar',
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                  color: context.textSecondaryColor,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _elegir(
    BuildContext context,
    WidgetRef ref,
    List<MetodoPago> disponibles,
  ) async {
    final actual = ref.read(metodoPagoEfectivoProvider);
    final elegido = await showModalBottomSheet<MetodoPago>(
      context: context,
      // La lista crece y, con la letra grande del sistema, seis filas no caben
      // en la mitad de la pantalla: sin esto la hoja se desborda.
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (hoja) => SafeArea(
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.of(hoja).size.height * 0.8,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const SizedBox(height: 18),
              Text(
                'Paga con',
                style: TextStyle(
                  fontSize: 17,
                  fontWeight: FontWeight.w800,
                  color: context.textPrimaryColor,
                ),
              ),
              const SizedBox(height: 8),
              Flexible(
                child: ListView(
                  shrinkWrap: true,
                  children: [
                    for (final m in disponibles)
                      ListTile(
                        leading: IconoMetodoPago(m),
                        title: Text(m.etiqueta),
                        subtitle: Text(m.detalle),
                        // Se marca el que está puesto: una lista de opciones
                        // sin señalar la vigente obliga a cerrar y volver a
                        // abrir para saber cuál estaba.
                        trailing: m == actual
                            ? const Icon(Icons.check_circle_rounded)
                            : null,
                        onTap: () => Navigator.of(hoja).pop(m),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 12),
            ],
          ),
        ),
      ),
    );
    if (elegido != null) {
      await ref.read(metodoPagoProvider.notifier).elegir(elegido);
    }
  }
}

/// Fila para reservar el viaje para más tarde.
///
/// El precio que se enseña al reservar es una ESTIMACIÓN y se dice con todas
/// las letras: el de verdad se calcula cuando el viaje sale a buscar
/// conductor, con la tarifa vigente en ese momento. En un taxi esa tarifa la
/// fija el decreto municipal, no nosotros, y sellarla hoy sería prometer un
/// precio que mañana puede no ser el autorizado.
class _FilaProgramar extends StatelessWidget {
  const _FilaProgramar({
    required this.para,
    required this.onElegir,
    required this.onQuitar,
  });

  final DateTime? para;
  final Future<void> Function() onElegir;
  final VoidCallback onQuitar;

  String get _cuando {
    final d = para!;
    final hoy = DateTime.now();
    final esHoy = d.year == hoy.year && d.month == hoy.month && d.day == hoy.day;
    final hora = DateFormat('h:mm a', 'es_CO').format(d);
    if (esHoy) return 'Hoy a las $hora';
    return '${DateFormat('EEEE d \'de\' MMMM', 'es_CO').format(d)} a las $hora';
  }

  @override
  Widget build(BuildContext context) {
    final programado = para != null;
    return Material(
      color: context.surfaceVariantColor,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: () => onElegir(),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          child: Row(
            children: [
              Icon(
                programado
                    ? Icons.event_available_rounded
                    : Icons.schedule_rounded,
                size: 20,
                color: context.textSecondaryColor,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      programado ? _cuando : 'Programar para más tarde',
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: context.textPrimaryColor,
                      ),
                    ),
                    if (programado)
                      Text(
                        'El precio final se calcula al salir a buscar conductor',
                        style: TextStyle(
                          fontSize: 11.5,
                          color: context.textSecondaryColor,
                        ),
                      ),
                  ],
                ),
              ),
              if (programado)
                TextButton(onPressed: onQuitar, child: const Text('Quitar')),
            ],
          ),
        ),
      ),
    );
  }
}

class _SurgeBadge extends StatelessWidget {
  const _SurgeBadge({required this.multiplier});

  final double multiplier;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(top: 8),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: const Color(0xFFFFF3E0),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0xFFFFB74D)),
      ),
      child: Row(
        children: [
          const Icon(Icons.trending_up_rounded,
              color: Color(0xFFE65100), size: 16),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              'Tarifa más alta por alta demanda '
              '×${multiplier.toStringAsFixed(1)}',
              style: const TextStyle(
                fontSize: 12,
                color: Color(0xFFBF360C),
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

// ── Shared UI helpers ─────────────────────────────────────────────────────────

IconData _iconOf(TransportServiceType t) => switch (t) {
      TransportServiceType.transporte => Icons.directions_car_rounded,
      TransportServiceType.moto => Icons.two_wheeler_rounded,
      TransportServiceType.envios => Icons.inventory_2_rounded,
    };

Color _colorOf(TransportServiceType t) => switch (t) {
      TransportServiceType.transporte => AppColors.serviceParticular,
      TransportServiceType.moto => AppColors.serviceMoto,
      TransportServiceType.envios => AppColors.serviceEnvios,
    };

Color _containerColorOf(TransportServiceType t) => switch (t) {
      TransportServiceType.transporte => AppColors.serviceParticularContainer,
      TransportServiceType.moto => AppColors.serviceMotoContainer,
      TransportServiceType.envios => AppColors.serviceEnviosContainer,
    };

class _AddressPicker extends StatelessWidget {
  const _AddressPicker({required this.addresses});

  final List<AddressEntity> addresses;

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 8),
          child: Text(
            'Mis direcciones',
            style: Theme.of(context)
                .textTheme
                .titleMedium
                ?.copyWith(fontWeight: FontWeight.w700),
          ),
        ),
        const Divider(height: 1),
        ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.of(context).size.height * 0.4,
          ),
          child: ListView.builder(
            shrinkWrap: true,
            itemCount: addresses.length,
            itemBuilder: (_, i) {
              final addr = addresses[i];
              return ListTile(
                leading: const Icon(Icons.location_on_outlined,
                    color: AppColors.primary),
                title: Text(
                  addr.alias,
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
                subtitle: Text(
                  addr.fullAddress,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
                onTap: () => Navigator.of(context).pop(addr),
              );
            },
          ),
        ),
        const SizedBox(height: 12),
      ],
    );
  }
}

// ── Payment sheet ─────────────────────────────────────────────────────────────

/// Método de pago elegido por el pasajero para el viaje.


/// Una parada mientras se edita: su texto y, si se eligió del autocompletado,
/// su punto. Sin punto no se puede medir, así que no encarece el viaje — pero
/// el conductor la lee igual.
class _ParadaEdit {
  final TextEditingController ctrl = TextEditingController();
  double? lat;
  double? lng;
}
