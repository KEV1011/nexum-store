import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_client/features/avisos/presentation/avisos_screen.dart';
import 'package:nexum_client/features/campanas/data/campanas_api.dart';
import 'package:nexum_client/features/errands/presentation/providers/errand_provider.dart';
import 'package:nexum_client/features/campanas/presentation/campana_screen.dart';
import 'package:nexum_client/features/mesa/presentation/screens/escanear_mesa_screen.dart';
import 'package:nexum_client/features/mesa/presentation/screens/mesa_carta_screen.dart';
import 'package:nexum_client/features/mesa/presentation/screens/mesa_pedido_screen.dart';
import 'package:nexum_client/features/mesa/presentation/screens/mis_pedidos_mesa_screen.dart';
import 'package:nexum_client/app/router/app_transitions.dart';
import 'package:nexum_client/app/router/splash_screen.dart';
import 'package:nexum_client/core/constants/app_constants.dart';
import 'package:nexum_client/core/session/reanudar.dart';
import 'package:nexum_client/features/transport/presentation/screens/'
    'driver_profile_screen.dart';
import 'package:nexum_client/features/orders/presentation/providers/'
    'orders_provider.dart';
import 'package:nexum_client/features/transport/presentation/providers/'
    'transport_provider.dart';
import 'package:nexum_client/features/addresses/presentation/screens/'
    'addresses_screen.dart';
import 'package:nexum_client/features/auth/presentation/providers/'
    'auth_provider.dart';
import 'package:nexum_client/features/auth/presentation/screens/'
    'nombre_screen.dart';
import 'package:nexum_client/features/auth/presentation/screens/'
    'otp_screen.dart';
import 'package:nexum_client/features/auth/presentation/screens/'
    'phone_input_screen.dart';
import 'package:nexum_client/features/auth/presentation/screens/'
    'entrar_con_enlace_screen.dart';
import 'package:nexum_client/features/businesses/domain/entities/'
    'business_entity.dart';
import 'package:nexum_client/features/businesses/presentation/screens/'
    'business_detail_screen.dart';
import 'package:nexum_client/features/cart/presentation/screens/'
    'pedido_varios_screen.dart';
import 'package:nexum_client/features/cart/presentation/screens/'
    'cart_screen.dart';
import 'package:nexum_client/features/cart/presentation/screens/'
    'checkout_screen.dart';
import 'package:nexum_client/features/cart/presentation/screens/'
    'compra_comercio_screen.dart';
import 'package:nexum_client/features/errands/domain/entities/'
    'errand_entity.dart';
import 'package:nexum_client/features/errands/presentation/screens/'
    'errand_booking_screen.dart';
import 'package:nexum_client/features/errands/presentation/screens/'
    'errand_status_screen.dart';
import 'package:nexum_client/features/intercity/domain/entities/'
    'intercity_entity.dart' show IntercityCity;
import 'package:nexum_client/features/intercity/presentation/screens/'
    'intercity_booking_screen.dart';
import 'package:nexum_client/features/intercity/presentation/screens/'
    'intercity_history_screen.dart';
import 'package:nexum_client/features/intercity/presentation/screens/'
    'intercity_status_screen.dart';
import 'package:nexum_client/features/freight/presentation/screens/'
    'freight_screen.dart';
import 'package:nexum_client/features/pooled/presentation/screens/'
    'pooled_search_screen.dart';
import 'package:nexum_client/features/pooled/presentation/screens/'
    'pooled_bookings_screen.dart';
import 'package:nexum_client/features/pooled/presentation/screens/'
    'puesto_urbano_screen.dart';
import 'package:nexum_client/features/pooled/presentation/screens/puesto_viaje_screen.dart';
import 'package:nexum_client/features/ride_negotiation/presentation/screens/'
    'request_ride_screen.dart';
import 'package:nexum_client/features/onboarding/presentation/screens/'
    'onboarding_screen.dart';
import 'package:nexum_client/features/saldo/saldo_pendiente.dart';
import 'package:nexum_client/features/safety/presentation/screens/'
    'trusted_contact_screen.dart';
import 'package:nexum_client/features/orders/presentation/screens/'
    'order_tracking_screen.dart';
import 'package:nexum_client/features/shell/presentation/screens/'
    'home_shell.dart';
import 'package:nexum_client/features/transport/domain/entities/'
    'transport_request_entity.dart';
import 'package:nexum_client/features/transport/presentation/screens/'
    'transport_booking_screen.dart';
import 'package:nexum_client/features/transport/presentation/screens/'
    'transport_tracking_screen.dart';
import 'package:nexum_client/features/transport/presentation/screens/'
    'trip_history_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Rutas con nombre de la app ZIPA Cliente.
abstract final class AppRoutes {
  static const String splash = '/';
  static const String onboarding = '/onboarding';
  static const String login = '/login';
  static const String otp = '/otp';

  /// Último paso del registro: el nombre con el que lo verá su conductor.
  static const String nombre = '/nombre';

  /// Entrada desde el enlace de WhatsApp: `#/entrar?c=<código>`.
  static const String entrar = '/entrar';
  static const String home = '/home';
  static const String cart = '/cart';
  static const String checkout = '/checkout';
  /// Comprar en un comercio que todavía no es cliente: no es un checkout, es
  /// un mandado de compra. Ver `CompraComercioScreen`.
  static const String compraComercio = '/comprar-en-comercio';
  /// Pedir en varios locales a la vez: un pedido por local.
  static const String pedidoVarios = '/pedir-en-varios';
  static const String addresses = '/addresses';

  /// Lo que debe por servicios que pidió y no recibió.
  static const String saldoPendiente = '/saldo-pendiente';

  // Rutas paramétricas
  static const String business = '/business/:id';
  static const String order = '/order/:id';
  static const String transportTracking = '/transport/tracking/:id';
  static const String driverProfile = '/driver/:id';
  static const String tripHistory = '/transport/history';

  // Rutas de transporte
  static const String transportBooking = '/transport/booking';

  // Rutas intermunicipales
  static const String intercityBooking = '/intercity/booking';
  static const String intercityStatus = '/intercity/status';
  static const String intercityHistory = '/intercity/history';
  static const String freight = '/freight';
  static const String pooledSearch = '/pooled/search';
  static const String pooledBookings = '/pooled/bookings';
  /// Puestos de taxi dentro de la ciudad.
  static const String puestoUrbano = '/puesto-urbano';
  /// Un viaje por puestos del pasajero (publicado o reservado): estado, mapa,
  /// chat y calificación.
  static const String puestoViaje = '/puesto-urbano/viaje/:id';
  static String puestoViajePath(String id) =>
      '/puesto-urbano/viaje/${Uri.encodeComponent(id)}';
  static const String requestRide = '/ride/request';

  // Rutas de envíos por encargo (motor errands)
  static const String errandBooking = '/errand/booking';
  static const String errandStatus = '/errand/status';

  // Seguridad
  static const String trustedContact = '/safety/trusted-contact';

  static String businessPath(String id, {String? antojo, String? busqueda}) {
    final q = <String, String>{
      if (antojo != null && antojo.isNotEmpty) 'antojo': antojo,
      if (busqueda != null && busqueda.trim().isNotEmpty) 'q': busqueda.trim(),
    };
    return Uri(path: '/business/$id', queryParameters: q.isEmpty ? null : q)
        .toString();
  }
  static String orderPath(String id) => '/order/$id';

  /// Avisos y promociones que manda ZIPA (la campana del inicio).
  static const String avisos = '/avisos';

  /// Sección de una campaña de temporada («Burger Show»).
  static const String campana = '/campana/:id';
  static String campanaPath(String id) =>
      '/campana/${Uri.encodeComponent(id)}';

  // Pedir en la mesa del local (la misma carta del QR).
  static const String mesaCarta = '/carta/:codigo';
  static const String mesaPedido = '/carta/:codigo/pedido/:id';
  static const String escanearMesa = '/escanear-mesa';
  static const String pedidosMesa = '/pedidos-en-el-local';

  static String mesaCartaPath(String codigo, {String? mesa}) => Uri(
        path: '/carta/$codigo',
        queryParameters: mesa == null || mesa.isEmpty ? null : {'mesa': mesa},
      ).toString();
  static String mesaPedidoPath(String codigo, String id) =>
      '/carta/$codigo/pedido/$id';
  static String transportTrackingPath(String id) => '/transport/tracking/$id';
  static String driverProfilePath(String id) => '/driver/$id';
}

/// Navegador raíz, para poder navegar desde fuera del árbol de widgets.
///
/// Lo necesita el push: cuando el usuario toca una notificación no hay ningún
/// `BuildContext` a mano — el aviso llega a un servicio, no a una pantalla.
final rootNavigatorKey = GlobalKey<NavigatorState>();

final routerProvider = Provider<GoRouter>((ref) {
  return GoRouter(
    navigatorKey: rootNavigatorKey,
    initialLocation: AppRoutes.splash,
    routes: [
      GoRoute(
        path: AppRoutes.splash,
        pageBuilder: (context, state) => AppTransitions.fade(
          pageKey: state.pageKey,
          child: const _SplashGate(),
        ),
      ),
      GoRoute(
        path: AppRoutes.onboarding,
        pageBuilder: (context, state) => AppTransitions.fade(
          pageKey: state.pageKey,
          child: const OnboardingScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.login,
        pageBuilder: (context, state) => AppTransitions.fade(
          pageKey: state.pageKey,
          child: const PhoneInputScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.otp,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: OtpScreen(phone: state.extra as String? ?? ''),
        ),
      ),
      GoRoute(
        path: AppRoutes.nombre,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: NombreScreen(seguirAPedirViaje: state.extra == true),
        ),
      ),
      // Enlace de WhatsApp. El código llega como query DETRÁS del `#`, que es
      // lo que hace que no viaje al servidor que sirve la web ni al robot que
      // arma la vista previa del chat.
      GoRoute(
        path: AppRoutes.entrar,
        pageBuilder: (context, state) => AppTransitions.fade(
          pageKey: state.pageKey,
          child: EntrarConEnlaceScreen(codigo: state.uri.queryParameters['c']),
        ),
      ),
      GoRoute(
        path: AppRoutes.home,
        pageBuilder: (context, state) => AppTransitions.fade(
          pageKey: state.pageKey,
          child: const HomeShell(),
        ),
      ),
      GoRoute(
        path: AppRoutes.business,
        pageBuilder: (context, state) {
          final business = state.extra as BusinessEntity?;
          return AppTransitions.slideLeft(
            pageKey: state.pageKey,
            child: BusinessDetailScreen(
              businessId: state.pathParameters['id'] ?? '',
              initialBusiness: business,
              // Desde «¿Qué se te antoja?» o el buscador de la home: la carta
              // abre con eso a la vista. Van en la URL y no en `extra`, que
              // ya lleva el negocio.
              antojoInicial: state.uri.queryParameters['antojo'],
              busquedaInicial: state.uri.queryParameters['q'],
            ),
          );
        },
      ),
      GoRoute(
        path: AppRoutes.avisos,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: const AvisosScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.campana,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: CampanaScreen(
            campanaId: state.pathParameters['id'] ?? '',
            // `is` y no `as`: un extra de otra forma abre la sección igual,
            // con la cabecera genérica, en vez de reventar la navegación.
            campana: state.extra is Campana ? state.extra! as Campana : null,
          ),
        ),
      ),
      // La mesa: llega también por el enlace del QR (App Links) cuando la app
      // está instalada — por eso la ruta es la MISMA que la de la web.
      GoRoute(
        path: AppRoutes.mesaCarta,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: MesaCartaScreen(
            codigo: state.pathParameters['codigo'] ?? '',
            mesa: state.uri.queryParameters['mesa'],
            paraLlevar: state.uri.queryParameters['llevar'] == '1',
          ),
        ),
      ),
      GoRoute(
        path: AppRoutes.mesaPedido,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: MesaPedidoScreen(
            codigo: state.pathParameters['codigo'] ?? '',
            pedidoId: state.pathParameters['id'] ?? '',
          ),
        ),
      ),
      // La hoja de imprimir los QR también vive bajo `/carta/` en el portal y
      // el App Link la manda a la app: aquí no existe, así que se abre la
      // carta en vez de una pantalla de error.
      GoRoute(
        path: '/carta/:codigo/imprimir',
        redirect: (context, state) =>
            AppRoutes.mesaCartaPath(state.pathParameters['codigo'] ?? ''),
      ),
      GoRoute(
        path: AppRoutes.escanearMesa,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: const EscanearMesaScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.pedidosMesa,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: const MisPedidosMesaScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.driverProfile,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: DriverProfileScreen(
            driverId: state.pathParameters['id'] ?? '',
          ),
        ),
      ),
      GoRoute(
        path: AppRoutes.cart,
        pageBuilder: (context, state) => AppTransitions.slideUp(
          pageKey: state.pageKey,
          child: const CartScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.checkout,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: const CheckoutScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.compraComercio,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: const CompraComercioScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.pedidoVarios,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: const PedidoVariosScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.order,
        pageBuilder: (context, state) => AppTransitions.slideUp(
          pageKey: state.pageKey,
          child: OrderTrackingScreen(
            orderId: state.pathParameters['id'] ?? '',
          ),
        ),
      ),
      GoRoute(
        path: AppRoutes.saldoPendiente,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: const SaldoPendienteScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.addresses,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: const AddressesScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.transportBooking,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: TransportBookingScreen(
            serviceType: state.extra! as TransportServiceType,
          ),
        ),
      ),
      GoRoute(
        path: AppRoutes.transportTracking,
        pageBuilder: (context, state) => AppTransitions.slideUp(
          pageKey: state.pageKey,
          child: TransportTrackingScreen(
            requestId: state.pathParameters['id'] ?? '',
            // Llegó tocando el «¿Todo bien?»: la pregunta se abre sola.
            preguntarSiTodoBien: state.uri.queryParameters['revisar'] == '1',
          ),
        ),
      ),
      GoRoute(
        path: AppRoutes.tripHistory,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: const TripHistoryScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.intercityBooking,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: const IntercityBookingScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.intercityStatus,
        pageBuilder: (context, state) => AppTransitions.slideUp(
          pageKey: state.pageKey,
          child: const IntercityStatusScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.intercityHistory,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: const IntercityHistoryScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.freight,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: const FreightScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.pooledSearch,
        pageBuilder: (context, state) {
          // Trayecto opcional: se llega con él desde la reserva a demanda, y
          // sin él desde el menú (y entonces abre mostrándolo todo). Con `is`
          // y no con `as`: un extra de otra forma abre el buscador completo,
          // que es un resultado útil, en vez de reventar la navegación.
          final extra = state.extra;
          final ruta = extra is ({IntercityCity? origen, IntercityCity? destino})
              ? extra
              : null;
          return AppTransitions.slideLeft(
            pageKey: state.pageKey,
            child: PooledSearchScreen(
              origenInicial: ruta?.origen,
              destinoInicial: ruta?.destino,
            ),
          );
        },
      ),
      GoRoute(
        path: AppRoutes.pooledBookings,
        pageBuilder: (context, state) => AppTransitions.slideUp(
          pageKey: state.pageKey,
          child: const PooledBookingsScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.puestoUrbano,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: const PuestoUrbanoScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.puestoViaje,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: PuestoViajeScreen(tripId: state.pathParameters['id'] ?? ''),
        ),
      ),
      GoRoute(
        path: AppRoutes.requestRide,
        pageBuilder: (context, state) => AppTransitions.slideUp(
          pageKey: state.pageKey,
          child: const RequestRideScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.trustedContact,
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: const TrustedContactScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.errandBooking,
        // El carrusel del home manda la categoría ya elegida; la hoja de
        // envíos entra sin nada y la pantalla usa su valor por defecto.
        pageBuilder: (context, state) => AppTransitions.slideLeft(
          pageKey: state.pageKey,
          child: ErrandBookingScreen(
            categoriaInicial:
                state.extra is ErrandCategory ? state.extra! as ErrandCategory : null,
          ),
        ),
      ),
      GoRoute(
        path: AppRoutes.errandStatus,
        pageBuilder: (context, state) => AppTransitions.slideUp(
          pageKey: state.pageKey,
          child: switch (state.uri.queryParameters['id']) {
            final String id when id.isNotEmpty => AbrirMandadoScreen(id: id),
            _ => const ErrandStatusScreen(),
          },
        ),
      ),
    ],
    errorBuilder: (context, state) => _RouterErrorScreen(error: state.error),
  );
});

/// Muestra el splash brevemente y luego redirige según estado de auth.
class _SplashGate extends ConsumerStatefulWidget {
  const _SplashGate();

  @override
  ConsumerState<_SplashGate> createState() => _SplashGateState();
}

class _SplashGateState extends ConsumerState<_SplashGate> {
  @override
  void initState() {
    super.initState();
    // La sesión guardada empieza a leerse YA, en paralelo con el splash: el
    // provider se crea perezosamente y, si nadie lo tocaba antes, la lectura
    // arrancaba recién al terminar la animación.
    ref.read(authProvider.notifier);
    Future<void>.delayed(const Duration(milliseconds: 1600), _navigate);
  }

  Future<void> _navigate() async {
    if (!mounted) return;
    final router = GoRouter.of(context);
    final prefs = await SharedPreferences.getInstance();
    if (!mounted) return;
    final done =
        prefs.getBool(AppConstants.onboardingCompleteKey) ?? false;
    if (!done) {
      router.go(AppRoutes.onboarding);
      return;
    }
    // Se ESPERA a que la sesión termine de leerse. Leer el estado sin esperar
    // daba «cargando» y mandaba al login a quien ya tenía sesión — justo lo
    // que pasaba al volver de otra app con el proceso cerrado por el sistema.
    final auth = await ref.read(authProvider.notifier).listo();
    if (!mounted) return;
    if (auth is! AuthAuthenticated) {
      router.go(AppRoutes.login);
      return;
    }

    // Si quedó un servicio en curso, se vuelve a ÉL y no al inicio. Este es el
    // caso de quien sale a otra app con un taxi en camino y el sistema mata el
    // proceso: al volver, la app arranca de cero y sin esto aterrizaba en la
    // pantalla de pedir un viaje, como si no estuviera pasando nada.
    final destino = await _servicioEnCurso();
    if (!mounted) return;
    router.go(destino ?? AppRoutes.home);
  }

  /// La ruta del servicio abierto más reciente, o `null` si no hay ninguno.
  ///
  /// Los dos providers cargan de su caché local antes que del servidor, así
  /// que esto también responde sin red. El tiempo de espera es la red del
  /// arranque: si tarda más, se entra al inicio y el seguimiento se engancha
  /// solo cuando el provider termine — más vale entrar que quedarse en el
  /// splash.
  Future<String?> _servicioEnCurso() async {
    try {
      final viajes = ref.read(transportProvider.notifier);
      final pedidos = ref.read(ordersProvider.notifier);
      final mandados = ref.read(errandProvider.notifier);
      await Future.wait([viajes.cargado, pedidos.cargado, mandados.cargado])
          .timeout(const Duration(seconds: 3));
      if (!mounted) return null;

      final abiertos = <ServicioAbierto>[
        for (final v in ref.read(transportProvider).active)
          ServicioAbierto(
            id: v.id,
            tipo: TipoServicioAbierto.viaje,
            creado: v.createdAt,
          ),
        for (final p in ref.read(ordersProvider).active)
          ServicioAbierto(
            id: p.id,
            tipo: TipoServicioAbierto.pedido,
            creado: p.createdAt,
          ),
        // El mandado (también la compra a un local sin portal): sin esto, quien
        // volvía a la app no encontraba el PIN para recibir su compra.
        if (ref.read(errandProvider).active case final m? when m.isActive)
          ServicioAbierto(
            id: m.id,
            tipo: TipoServicioAbierto.mandado,
            creado: m.createdAt,
          ),
      ];
      return rutaDeReanudacion(abiertos);
    } catch (_) {
      // Sin red, con la caché corrupta o si un provider tarda: al inicio.
      return null;
    }
  }

  @override
  Widget build(BuildContext context) => const SplashScreen();
}

class _RouterErrorScreen extends StatelessWidget {
  const _RouterErrorScreen({this.error});

  final Exception? error;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Página no encontrada')),
      body: Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const Icon(Icons.error_outline, size: 64, color: Colors.red),
            const SizedBox(height: 16),
            const Text(
              'Ruta no encontrada',
              style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 8),
            Text(
              error?.toString() ?? 'Error desconocido',
              style: const TextStyle(color: Colors.grey),
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: () => context.go(AppRoutes.home),
              child: const Text('Ir al inicio'),
            ),
          ],
        ),
      ),
    );
  }
}
