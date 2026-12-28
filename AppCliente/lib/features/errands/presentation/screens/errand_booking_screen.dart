import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_client/features/payments/presentation/widgets/cupon_de_domicilio.dart';
import 'package:nexum_client/shared/widgets/cancelar_servicio.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/core/services/geo_service.dart';
import 'package:nexum_client/shared/widgets/address_autocomplete_field.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/core/utils/currency_formatter.dart';
import 'package:nexum_client/features/errands/domain/entities/errand_entity.dart';
import 'package:nexum_client/features/errands/domain/encargo.dart';
import 'package:nexum_client/features/errands/presentation/providers/errand_provider.dart';
import 'package:nexum_client/features/errands/presentation/widgets/selector_categoria.dart';
import 'package:nexum_client/features/errands/presentation/widgets/lista_de_compra.dart';
import 'package:nexum_client/features/addresses/presentation/providers/addresses_provider.dart';
import 'package:nexum_client/features/payments/presentation/providers/payment_method_provider.dart';
import 'package:nexum_client/features/payments/presentation/widgets/icono_metodo_pago.dart';
import 'package:nexum_client/features/payments/presentation/widgets/opcion_metodo_pago.dart';
import 'package:nexum_client/core/constants/app_constants.dart';
import 'package:nexum_client/shared/widgets/pedir_celular.dart';
import 'package:nexum_client/app/theme/contraste.dart';

/// Tarifa base del servicio de encargo (lo que cobra el mensajero).
const double _kBaseServiceFee = 6000;

class ErrandBookingScreen extends ConsumerStatefulWidget {
  const ErrandBookingScreen({super.key, this.categoriaInicial});

  /// Categoría con la que se entra cuando se llega desde el carrusel del home.
  /// Null cuando se entra sin elegir (desde la hoja de envíos): ahí manda el
  /// valor por defecto de siempre.
  final ErrandCategory? categoriaInicial;

  @override
  ConsumerState<ErrandBookingScreen> createState() =>
      _ErrandBookingScreenState();
}

class _ErrandBookingScreenState extends ConsumerState<ErrandBookingScreen> {
  late ErrandCategory _category =
      widget.categoriaInicial ?? ErrandCategory.pharmacy;
  final _descCtrl = TextEditingController();
  final _pickupCtrl = TextEditingController();
  final _dropoffCtrl = TextEditingController();

  /// Coordenadas exactas cuando la dirección se eligió de la lista o del mapa.
  /// Null si se escribió a mano: el backend seguirá recibiendo solo el texto,
  /// igual que hasta ahora.
  PlaceDetails? _pickupPlace;

  /// Lo mismo para la entrega. Sin esto el repartidor no tenía a dónde
  /// navegar al final: el destino caía en el centro de Pamplona.
  PlaceDetails? _dropoffPlace;
  final _budgetCtrl = TextEditingController();
  final _notesCtrl = TextEditingController();
  List<ItemDeCompra> _lista = const [];
  SiNoHay _siNoHay = SiNoHay.llamar;
  bool _isSubmitting = false;
  CuponAplicado? _cupon;

  double get _budget {
    final cleaned = _budgetCtrl.text.replaceAll(RegExp(r'[^\d]'), '');
    return double.tryParse(cleaned) ?? 0;
  }

  /// El servicio exacto que cotizó el servidor para estas direcciones. Null
  /// mientras no hay entrega escrita o si no se pudo cotizar (ahí se dice
  /// «Desde», como antes).
  double? _servicio;
  bool _cotizando = false;
  int _cotizacion = 0;
  Timer? _espera;

  double get _servicioMostrado => _servicio ?? _kBaseServiceFee;
  double get _descuento => _cupon?.descuento ?? 0;
  double get _estimatedTotal =>
      _servicioMostrado -
      _descuento +
      (_category.usuallyBuys ? _budget : 0);

  String get _recogidaTexto => _pickupCtrl.text.trim().isEmpty
      ? 'A criterio del mensajero'
      : _pickupCtrl.text.trim();

  @override
  void initState() {
    super.initState();
    _pickupCtrl.addListener(_programarCotizacion);
    _dropoffCtrl.addListener(_programarCotizacion);
    // Se empieza con la dirección guardada: es a donde va casi siempre, y
    // escribirla otra vez era el paso más largo de la pantalla. Se ESCUCHA
    // porque se lee del disco y puede llegar después de abrir.
    ref.listenManual(
      defaultAddressProvider,
      (_, guardada) {
        if (guardada == null || _dropoffCtrl.text.isNotEmpty) return;
        if (guardada.lat != null && guardada.lng != null) {
          _dropoffPlace = PlaceDetails(
            address: guardada.fullAddress,
            lat: guardada.lat!,
            lng: guardada.lng!,
          );
        }
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted || _dropoffCtrl.text.isNotEmpty) return;
          _dropoffCtrl.text = guardada.fullAddress;
          _programarCotizacion(ya: true);
        });
      },
      fireImmediately: true,
    );
  }

  /// Vuelve a cotizar un momento después de que se deja de escribir (o al
  /// instante si se eligió de la lista o del mapa).
  void _programarCotizacion({bool ya = false}) {
    _espera?.cancel();
    if (_dropoffCtrl.text.trim().isEmpty) {
      if (_servicio != null || _cotizando) {
        setState(() {
          _servicio = null;
          _cotizando = false;
        });
      }
      return;
    }
    if (!_cotizando) setState(() => _cotizando = true);
    _espera = Timer(Duration(milliseconds: ya ? 0 : 900), _cotizar);
  }

  Future<void> _cotizar() async {
    final n = ++_cotizacion;
    final fee = await ref.read(errandProvider.notifier).cotizar(
          pickupAddress: _recogidaTexto,
          dropoffAddress: _dropoffCtrl.text.trim(),
          pickupLat: _pickupPlace?.lat,
          pickupLng: _pickupPlace?.lng,
          dropoffLat: _dropoffPlace?.lat,
          dropoffLng: _dropoffPlace?.lng,
        );
    // Solo la última respuesta cuenta: una vieja que llega tarde traería el
    // precio de otra dirección.
    if (!mounted || n != _cotizacion) return;
    setState(() {
      _servicio = fee;
      _cotizando = false;
    });
  }

  @override
  void dispose() {
    _espera?.cancel();
    _descCtrl.dispose();
    _pickupCtrl.dispose();
    _dropoffCtrl.dispose();
    _budgetCtrl.dispose();
    _notesCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final compra = _category.usuallyBuys;
    final encargo = compra ? describirLista(_lista) : _descCtrl.text.trim();
    if (compra && encargo.isEmpty) {
      _showError('Escribe al menos un producto.');
      return;
    }
    if (!compra && encargo.length < 5) {
      _showError('Cuéntanos un poco más de lo que necesitas.');
      return;
    }
    if (_dropoffCtrl.text.trim().isEmpty) {
      _showError('Indica a dónde quieres que te lo lleven.');
      return;
    }
    // Que haya a dónde llamar si en la puerta nadie baja.
    if (!await asegurarCelular(context, ref) || !mounted) return;
    HapticFeedback.mediumImpact();
    setState(() => _isSubmitting = true);

    final errand = ErrandEntity(
      id: 'ER_${DateTime.now().millisecondsSinceEpoch}',
      category: _category,
      description: encargo,
      pickupAddress: _recogidaTexto,
      dropoffAddress: _dropoffCtrl.text.trim(),
      serviceFee: _servicioMostrado,
      purchaseBudget: compra && _budget > 0 ? _budget : null,
      status: ErrandStatus.searching,
      createdAt: DateTime.now(),
      notes: notasDelEncargo(
        siNoHay: compra ? _siNoHay : null,
        notas: _notesCtrl.text,
      ),
    );

    try {
      await ref.read(errandProvider.notifier).createErrand(
            errand,
            pickupLat: _pickupPlace?.lat,
            pickupLng: _pickupPlace?.lng,
            dropoffLat: _dropoffPlace?.lat,
            dropoffLng: _dropoffPlace?.lng,
            paymentMethod: _pago(ref.read(metodoPagoEfectivoProvider)).valorApi,
            promoCode: _cupon?.codigo,
          );
    } catch (e) {
      if (!mounted) return;
      setState(() => _isSubmitting = false);
      // El motivo del servidor, que ya viene en español y dice qué hacer.
      _showError(e.toString().replaceFirst('Exception: ', ''));
      return;
    }
    if (!mounted) return;
    context.go('/errand/status');
  }

  /// El valor exacto si ya se cotizó; «Calculando…» mientras tanto; y
  /// «Desde» solo si no hubo forma de cotizar.
  String _textoServicio(double valor) {
    if (_cotizando) return 'Calculando…';
    final cifra = CurrencyFormatter.format(valor);
    return _servicio == null ? 'Desde $cifra' : cifra;
  }

  void _showError(String msg) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(msg),
        backgroundColor: AppColors.error,
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  Future<void> _elegirPago(MetodoPago actual) async {
    final elegido = await showModalBottomSheet<MetodoPago>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        top: false,
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              // El pago en línea cobra un monto fijo al pedir, y aquí el total
              // sale del recibo: no aplica.
              for (final m in MetodoPago.values.where((m) => !m.exigePasarela))
                OpcionMetodoPago(
                  metodo: m,
                  selected: m == actual,
                  onTap: () => Navigator.of(ctx).pop(m),
                ),
            ],
          ),
        ),
      ),
    );
    if (elegido != null) {
      await ref.read(metodoPagoProvider.notifier).elegir(elegido);
    }
  }

  @override
  Widget build(BuildContext context) {
    final compra = _category.usuallyBuys;
    final pago = _pago(ref.watch(metodoPagoEfectivoProvider));
    final conTeclado = MediaQuery.viewInsetsOf(context).bottom > 0;

    return Scaffold(
      backgroundColor: context.backgroundColor,
      appBar: AppBar(
        title: const Text(
          'Mandado',
          style: TextStyle(fontWeight: FontWeight.w700),
        ),
        centerTitle: false,
      ),
      // El botón va en una barra DENTRO del cuerpo, no en
      // `bottomNavigationBar`: ahí lo tapaba el teclado al escribir.
      body: Column(
        children: [
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(0, 8, 0, 24),
              keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
              children: [
                SelectorCategoria(
                  categorias: _ordenadas,
                  elegida: _category,
                  onElegir: (c) => setState(() => _category = c),
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const SizedBox(height: 22),
                      _Titulo(compra ? '¿Qué compramos?' : '¿Qué hacemos?'),
                      // Los dos quedan montados: cambiar de categoría para
                      // mirar otra no puede borrar lo que ya se escribió.
                      Offstage(
                        offstage: !compra,
                        child: ListaDeCompra(
                          ejemplo: _ejemploDeProducto(_category),
                          onCambio: (l) => _lista = l,
                        ),
                      ),
                      Offstage(
                        offstage: compra,
                        child: TextField(
                          controller: _descCtrl,
                          minLines: 3,
                          maxLines: 5,
                          inputFormatters: [
                            LengthLimitingTextInputFormatter(280),
                          ],
                          textCapitalization: TextCapitalization.sentences,
                          decoration: InputDecoration(hintText: _category.hint),
                        ),
                      ),
                      if (compra) ...[
                        const SizedBox(height: 14),
                        const _Titulo('¿Y si no hay algo?'),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: [
                            for (final o in SiNoHay.values)
                              ChoiceChip(
                                showCheckmark: false,
                                shape: const StadiumBorder(),
                                side: BorderSide(
                                  color: _siNoHay == o
                                      ? AppColors.primary
                                      : context.outlineColor,
                                  width: _siNoHay == o ? 2 : 1,
                                ),
                                selectedColor: context.surfaceVariantColor,
                                backgroundColor: context.surfaceVariantColor,
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 4,
                                  vertical: 8,
                                ),
                                materialTapTargetSize:
                                    MaterialTapTargetSize.shrinkWrap,
                                label: Text(
                                  o.etiqueta,
                                  style: TextStyle(
                                    color: context.textPrimaryColor,
                                  ),
                                ),
                                selected: _siNoHay == o,
                                onSelected: (_) => setState(() => _siNoHay = o),
                              ),
                          ],
                        ),
                      ],
                      const SizedBox(height: 22),
                      _Titulo(compra ? '¿Dónde lo compramos?' : '¿Dónde es?'),
                      AddressAutocompleteField(
                        controller: _pickupCtrl,
                        hint: compra
                            ? 'Ej: Droguería Central (opcional)'
                            : 'Dónde se hace el encargo (opcional)',
                        requiredField: false,
                        onPlaceSelected: (p) {
                          _pickupPlace = p;
                          _programarCotizacion(ya: true);
                        },
                        onManualEdit: () => _pickupPlace = null,
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'Si lo dejas vacío, tu mensajero escoge el sitio.',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: context.textSecondaryColor,
                        ),
                      ),
                      const SizedBox(height: 22),
                      const _Titulo('¿A dónde lo llevamos?'),
                      AddressAutocompleteField(
                        controller: _dropoffCtrl,
                        hint: 'Calle, número y barrio',
                        requiredField: true,
                        punto: (lat: _dropoffPlace?.lat, lng: _dropoffPlace?.lng),
                        onPlaceSelected: (p) {
                          _dropoffPlace = p;
                          _programarCotizacion(ya: true);
                        },
                        onManualEdit: () => _dropoffPlace = null,
                      ),
                      if (compra) ...[
                        const SizedBox(height: 22),
                        const _Titulo('¿Hasta cuánto podemos gastar?'),
                        // Es un TOPE, no un anticipo: se paga al final lo que
                        // costó de verdad. Prometer que «se devuelve lo que
                        // sobre» solo sería cierto si hubiera pagado antes.
                        TextField(
                          controller: _budgetCtrl,
                          keyboardType: TextInputType.number,
                          inputFormatters: [
                            FilteringTextInputFormatter.digitsOnly,
                            LengthLimitingTextInputFormatter(7),
                          ],
                          onChanged: (_) => setState(() {}),
                          decoration: InputDecoration(
                            // Siempre a la vista: `prefixText` solo sale al
                            // tocar el campo.
                            prefixIcon: Padding(
                              padding:
                                  const EdgeInsets.only(left: 16, right: 6),
                              child: Text(
                                r'$',
                                style: TextStyle(
                                  fontSize: 16,
                                  fontWeight: FontWeight.w700,
                                  color: context.textPrimaryColor,
                                ),
                              ),
                            ),
                            prefixIconConstraints: const BoxConstraints(),
                            hintText: 'Opcional',
                          ),
                        ),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          runSpacing: 4,
                          children: [
                            for (final v in const [20000, 50000, 100000])
                              ActionChip(
                                shape: const StadiumBorder(),
                                backgroundColor: context.surfaceVariantColor,
                                label: Text(
                                  CurrencyFormatter.format(v.toDouble()),
                                  style: TextStyle(
                                    color: context.textPrimaryColor,
                                  ),
                                ),
                                onPressed: () =>
                                    setState(() => _budgetCtrl.text = '$v'),
                              ),
                          ],
                        ),
                        const SizedBox(height: 4),
                        Text(
                          'Pagas lo que diga el recibo más el servicio.',
                          style: TextStyle(
                            fontSize: 12.5,
                            color: context.textSecondaryColor,
                          ),
                        ),
                      ],
                      const SizedBox(height: 22),
                      const _Titulo('¿Cómo le pagas?'),
                      _FilaPago(metodo: pago, onTap: () => _elegirPago(pago)),
                      const SizedBox(height: 10),
                      CuponDeDomicilio(
                        domicilio: _servicio,
                        total: _estimatedTotal + _descuento,
                        onCambio: (c) => setState(() => _cupon = c),
                      ),
                      const SizedBox(height: 22),
                      TextField(
                        controller: _notesCtrl,
                        maxLines: null,
                        inputFormatters: [LengthLimitingTextInputFormatter(200)],
                        textCapitalization: TextCapitalization.sentences,
                        decoration: const InputDecoration(
                          labelText: 'Algo más que deba saber (opcional)',
                          hintText: 'Ej: timbre dañado, llamar al llegar',
                        ),
                      ),
                      const SizedBox(height: 14),
                      const AvisoCancelarAntes(),
                    ],
                  ),
                ),
              ],
            ),
          ),
          _BarraPedir(
            compacta: conTeclado,
            filas: [
              // Sin compra, «Servicio» y «Total» eran el mismo número dos veces.
              if (compra && _budget > 0) ...[
                _CostRow(
                  label: 'Servicio',
                  value: _textoServicio(_servicioMostrado),
                ),
                _CostRow(
                  label: 'Compra, hasta',
                  value: CurrencyFormatter.format(_budget),
                ),
              ],
              if (_descuento > 0)
                _CostRow(
                  label: 'Cupón',
                  value: '−${CurrencyFormatter.format(_descuento)}',
                ),
            ],
            total: _CostRow(
              label: compra && _budget > 0 ? 'Pagas máximo' : 'Servicio',
              value: _textoServicio(_estimatedTotal),
              isBold: true,
            ),
            aviso: _servicio != null || _cotizando
                ? null
                : _dropoffCtrl.text.trim().isEmpty
                    ? 'Pon tu dirección para ver el valor exacto.'
                    : 'No pudimos calcular el valor exacto; lo verás al confirmar.',
            enviando: _isSubmitting,
            onPedir: _isSubmitting || _cotizando ? null : _submit,
          ),
        ],
      ),
    );
  }

  /// La que se eligió en el inicio va primera: la fila se desplaza, y con la
  /// quinta elegida no se vería cuál está marcada al entrar.
  late final List<ErrandCategory> _ordenadas = [
    _category,
    for (final c in ErrandCategory.values)
      if (c != _category) c,
  ];

  static MetodoPago _pago(MetodoPago m) =>
      m.exigePasarela ? MetodoPago.efectivo : m;

  static String _ejemploDeProducto(ErrandCategory c) => switch (c) {
        ErrandCategory.pharmacy => 'Ej: Acetaminofén 500 mg',
        ErrandCategory.groceries => 'Ej: Leche entera 1 litro',
        ErrandCategory.food => 'Ej: Almuerzo del día',
        _ => 'Ej: Cargador tipo C',
      };
}

// ── Sub-widgets ───────────────────────────────────────────────────────────────

class _Titulo extends StatelessWidget {
  const _Titulo(this.texto);
  final String texto;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: Text(
          texto,
          style: TextStyle(
            fontSize: 16,
            fontWeight: FontWeight.w800,
            color: context.textPrimaryColor,
          ),
        ),
      );
}

class _FilaPago extends StatelessWidget {
  const _FilaPago({required this.metodo, required this.onTap});

  final MetodoPago metodo;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: context.surfaceVariantColor,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(AppConstants.radiusMedium),
        side: BorderSide(color: context.outlineColor),
      ),
      clipBehavior: Clip.antiAlias,
      child: ListTile(
        onTap: onTap,
        leading: IconoMetodoPago(metodo, tamano: 34),
        title: Text(
          metodo.etiqueta,
          style: TextStyle(
            fontWeight: FontWeight.w700,
            color: context.textPrimaryColor,
          ),
        ),
        subtitle: Text(
          'Al recibir',
          style: TextStyle(color: context.textSecondaryColor),
        ),
        trailing: Icon(
          Icons.chevron_right_rounded,
          color: context.textSecondaryColor,
        ),
      ),
    );
  }
}

/// Lo que cuesta y el botón, siempre a la vista. Escribiendo se queda solo con
/// el total y el botón para no quitarle media pantalla al teclado.
class _BarraPedir extends StatelessWidget {
  const _BarraPedir({
    required this.compacta,
    required this.filas,
    required this.total,
    required this.enviando,
    required this.onPedir,
    this.aviso,
  });

  final bool compacta;
  final List<Widget> filas;
  final Widget total;
  final String? aviso;
  final bool enviando;
  final VoidCallback? onPedir;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: context.surfaceColor,
      shape: Border(top: BorderSide(color: context.outlineColor)),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (!compacta) ...[
                for (final f in filas)
                  Padding(padding: const EdgeInsets.only(bottom: 4), child: f),
              ],
              total,
              if (aviso != null && !compacta)
                Text(
                  aviso!,
                  style: TextStyle(
                    fontSize: 12.5,
                    color: context.textSecondaryColor,
                  ),
                ),
              const SizedBox(height: 10),
              FilledButton(
                style: FilledButton.styleFrom(
                  minimumSize: const Size(0, 48),
                  backgroundColor: AppColors.primary,
                  foregroundColor: textoSobreMarca,
                ),
                onPressed: onPedir,
                child: Text(
                  enviando ? 'Pidiendo…' : 'Pedir mandado',
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _CostRow extends StatelessWidget {
  const _CostRow({
    required this.label,
    required this.value,
    this.isBold = false,
  });

  final String label;
  final String value;
  final bool isBold;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Expanded(
          child: Text(
            label,
            style: TextStyle(
              fontSize: isBold ? 15 : 13,
              fontWeight: isBold ? FontWeight.w700 : FontWeight.w500,
              color:
                  isBold ? context.textPrimaryColor : context.textSecondaryColor,
            ),
          ),
        ),
        Text(
          value,
          style: TextStyle(
            fontSize: isBold ? 17 : 13,
            fontWeight: isBold ? FontWeight.w800 : FontWeight.w600,
            color: isBold ? context.primaryTextColor : context.textPrimaryColor,
          ),
        ),
      ],
    );
  }
}
