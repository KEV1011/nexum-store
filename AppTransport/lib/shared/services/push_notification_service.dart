import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart'
    show TargetPlatform, debugPrint, defaultTargetPlatform, kIsWeb;
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:nexum_driver/core/widgets/app_snackbar.dart';
import 'package:nexum_driver/core/voces/canales_voz.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_driver/app/router/app_router.dart';
import 'package:nexum_driver/core/network/dio_client.dart';
import 'package:nexum_driver/shared/services/driver_ws_service.dart';
import 'package:nexum_driver/shared/services/opciones_firebase.dart';
import 'package:nexum_driver/shared/services/push_routing.dart';
import 'package:nexum_driver/shared/widgets/aviso_general.dart';

/// Background handler — debe ser top-level o static para FCM.
@pragma('vm:entry-point')
Future<void> _firebaseBgHandler(RemoteMessage message) async {
  // Las MISMAS opciones que en main(): este manejador corre en otro isolate y
  // en iPhone, sin ellas, Firebase no tiene con qué arrancar.
  await Firebase.initializeApp(options: opcionesFirebase());
  debugPrint('[FCM-BG] ${message.messageId} → ${message.notification?.title}');
}

/// Firebase Cloud Messaging + local notifications service.
///
/// Initialization order (call from main.dart before runApp):
///   await Firebase.initializeApp();
///   await PushNotificationService().init();
class PushNotificationService {
  PushNotificationService._();
  static final PushNotificationService _instance = PushNotificationService._();
  factory PushNotificationService() => _instance;

  final FlutterLocalNotificationsPlugin _local =
      FlutterLocalNotificationsPlugin();

  bool _initialized = false;
  String? _fcmToken;

  /// Last known FCM token (null until init completes).
  String? get fcmToken => _fcmToken;

  // ── init ────────────────────────────────────────────────────────────────────

  Future<void> init() async {
    if (_initialized || kIsWeb) return;

    try {
      // Request permission (Android 13+ requires runtime permission)
      final settings = await FirebaseMessaging.instance.requestPermission(
        alert: true,
        badge: true,
        sound: true,
      );
      if (settings.authorizationStatus == AuthorizationStatus.denied) {
        debugPrint('[FCM] Permission denied');
        return;
      }

      // Local notifications channel
      // Solo Android pinta notificaciones locales. En iPhone las muestra el
      // sistema, y además `initialize` sin ajustes de iOS LANZA (el plugin
      // hace `iOS!`): `init()` se cortaba aquí, antes de pedir el token, y
      // ningún aviso llegaba nunca. Tampoco se configura para iOS a propósito:
      // al inicializarse se registra como delegado de las notificaciones y
      // puede quitarle a FCM el «tocar el aviso».
      if (!_esIos) {
        await _local.initialize(
          const InitializationSettings(
            android: AndroidInitializationSettings('@mipmap/ic_launcher'),
          ),
          // El aviso que llegó con la app ABIERTA lo pinta la app, y sin esto
          // tocarlo no hacía nada.
          onDidReceiveNotificationResponse: (r) => _abrirDesdeLocal(r.payload),
        );
        // Un canal por frase hablada: el servidor manda cada aviso con voz
        // al suyo. Crearlo de nuevo no hace nada si ya existe.
        final android = _local.resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin>();
        // El canal con sonido, creado YA y no al primer aviso con la app
        // abierta: con la app cerrada el aviso lo pinta el sistema en el
        // canal que diga el servidor (o el del manifiesto), y si ese canal no
        // existe cae al de reserva de Firebase, que en muchos teléfonos es
        // mudo. Es el mismo de `_onForegroundMessage`.
        await android?.createNotificationChannel(
          const AndroidNotificationChannel(
            'nexum_trips',
            'Solicitudes de viaje',
            description: 'Alertas de nuevas solicitudes de viaje',
            importance: Importance.high,
          ),
        );
        for (final canal in canalesDeVoz()) {
          await android?.createNotificationChannel(canal);
        }
      }

      // Background handler
      FirebaseMessaging.onBackgroundMessage(_firebaseBgHandler);

      // Foreground handler — show local notification
      FirebaseMessaging.onMessage.listen(_onForegroundMessage);

      // App en segundo plano y el conductor toca la notificación.
      FirebaseMessaging.onMessageOpenedApp.listen(_abrirDesdeNotificacion);

      // App CERRADA: la notificación que la lanzó. Se consulta una sola vez y
      // se navega en cuanto el árbol esté montado — aquí todavía no lo está,
      // porque init() corre antes de runApp().
      //
      // Con tope: en iPhone con el ciclo de escenas (UIScene) el plugin se
      // registra DESPUÉS de `didFinishLaunching`, y entonces esta llamada no
      // responde nunca. Esperarla sin tope dejó la app congelada en la
      // pantalla de inicio (build 17 de TestFlight).
      final inicial = await FirebaseMessaging.instance
          .getInitialMessage()
          .timeout(const Duration(seconds: 3), onTimeout: () => null);
      if (inicial != null) _abrirDesdeNotificacion(inicial);

      // Lo mismo si llegó con la app abierta, se cerró, y se toca después.
      if (!_esIos) {
        final lanzada = await _local
            .getNotificationAppLaunchDetails()
            .timeout(const Duration(seconds: 3), onTimeout: () => null);
        if (lanzada?.didNotificationLaunchApp ?? false) {
          _abrirDesdeLocal(lanzada?.notificationResponse?.payload);
        }
      }

      if (_esIos) {
        // En iPhone el aviso entra por APNs, y FCM no da token hasta tener el
        // de APNs: pedirlo antes LANZA (`apns-token-not-set`) y cortaba
        // `init()`. Se espera aparte para no retrasar el arranque de la app.
        await FirebaseMessaging.instance.setForegroundNotificationPresentationOptions(
          alert: true,
          badge: true,
          sound: true,
        );
        unawaited(_tokenCuandoLlegueApns());
      } else {
        _fcmToken = await FirebaseMessaging.instance.getToken();
        debugPrint('[FCM] Token obtained: ${_fcmToken != null}');
        // init() ya no frena el arranque: la sesión pudo restaurarse antes
        // de tener el token. Si es así, se registra ahora.
        await syncTokenToBackend();
      }

      // Si FCM rota el token, re-registrarlo en el backend.
      FirebaseMessaging.instance.onTokenRefresh.listen((token) {
        _fcmToken = token;
        syncTokenToBackend();
      });

      _initialized = true;
    } catch (e) {
      debugPrint('[FCM] init failed: $e');
    }
  }

  static bool get _esIos =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS;

  /// En iPhone: espera el token de APNs (unos segundos tras el arranque) y
  /// entonces pide el de FCM. Si no llega en 30 s se rinde en silencio:
  /// cuando por fin llegue, FCM lo anuncia por `onTokenRefresh`, que ya está
  /// escuchando.
  Future<void> _tokenCuandoLlegueApns() async {
    try {
      for (var i = 0; i < 30; i++) {
        if (await FirebaseMessaging.instance.getAPNSToken() != null) {
          _fcmToken = await FirebaseMessaging.instance.getToken();
          debugPrint('[FCM] Token obtained: ${_fcmToken != null}');
          // Sin sesión no registra nada; el home lo vuelve a intentar.
          await syncTokenToBackend();
          return;
        }
        await Future<void>.delayed(const Duration(seconds: 1));
      }
      debugPrint('[FCM] APNs no entregó token todavía');
    } catch (e) {
      debugPrint('[FCM] token iOS: $e');
    }
  }

  /// Registra el token del dispositivo en el backend (PUT /driver/fcm-token).
  ///
  /// Llamar cuando hay sesión activa (p. ej. al entrar al home). Falla en
  /// silencio: sin token FCM o sin sesión simplemente no registra.
  Future<void> syncTokenToBackend() async {
    final token = _fcmToken;
    if (token == null || token.isEmpty) return;
    try {
      await DioClient().put<Map<String, dynamic>>(
        '/driver/fcm-token',
        data: {'token': token},
      );
      debugPrint('[FCM] Token registered with backend');
    } catch (_) {
      // Sin sesión o sin red: se reintentará en el próximo arranque del home.
    }
  }

  // ── Al tocar la notificación ────────────────────────────────────────────────

  /// Lleva al conductor a donde la notificación promete llevarlo.
  ///
  /// Antes esto no existía: la notificación abría la app donde se hubiera
  /// quedado y el conductor tenía que buscarse la vida, con la mano en el
  /// volante.
  void _abrirDesdeNotificacion(RemoteMessage msg) =>
      _abrir(msg.data, msg.notification?.title, msg.notification?.body);

  /// Un aviso pintado por la propia app: los datos viajan en su `payload`.
  void _abrirDesdeLocal(String? payload) {
    if (payload == null || payload.isEmpty) return;
    try {
      final p = jsonDecode(payload) as Map<String, dynamic>;
      _abrir(
        (p['data'] as Map?)?.cast<String, dynamic>() ?? const {},
        p['titulo'] as String?,
        p['cuerpo'] as String?,
      );
    } catch (e) {
      debugPrint('[FCM] payload ilegible: $e');
    }
  }

  void _abrir(Map<String, dynamic> data, String? titulo, String? cuerpo) {
    // La promoción o el aviso del panel: se enseña entero, donde esté.
    final aviso = AvisoGeneral.desde(data, titulo: titulo, cuerpo: cuerpo);
    if (aviso != null) {
      unawaited(mostrarAvisoGeneral(aviso));
      return;
    }
    final ruta = rutaDeNotificacion(data);
    if (ruta == null) return;
    final esOferta = esAvisoDeOferta(data);
    // La oferta no viaja en el aviso: se le pide al servidor que la vuelva a
    // mandar. Si el socket está caído, al reconectar la reenvía él solo.
    if (esOferta) DriverWsService().alVolverALaApp();
    unawaited(_navegarCuandoSePueda(ruta, noSacarDelViaje: esOferta));
    if (esOferta) unawaited(_decirSiYaNoEsta(DateTime.now()));
  }

  /// Tocó el aviso y no apareció ninguna solicitud: se le dice por qué. El aviso
  /// se queda en el teléfono aunque el servicio ya lo haya tomado otro, y un
  /// inicio vacío sin explicación se lee como que la app falla.
  Future<void> _decirSiYaNoEsta(DateTime tocado) async {
    await Future<void>.delayed(const Duration(seconds: 12));
    if (DriverWsService().ultimaOferta.isAfter(tocado)) return;
    final ctx = rootNavigatorKey.currentContext;
    if (ctx == null || !ctx.mounted) return;
    AppSnackbar.showInfo(
      ctx,
      'Esa solicitud ya no está disponible. Si entra otra, te sale aquí.',
    );
  }

  /// Navega en cuanto haya árbol de widgets.
  ///
  /// Con la app cerrada, `getInitialMessage()` responde antes de `runApp()`, así
  /// que no hay `context` todavía. Se reintenta un rato corto y se abandona en
  /// silencio: quedarse esperando para siempre a un árbol que no llega (login
  /// pendiente, arranque fallido) sería peor que no navegar.
  Future<void> _navegarCuandoSePueda(
    String ruta, {
    bool noSacarDelViaje = false,
  }) async {
    for (var i = 0; i < 20; i++) {
      final ctx = rootNavigatorKey.currentContext;
      if (ctx != null && ctx.mounted) {
        // Con un servicio en curso en pantalla, una oferta nueva (encadenada
        // o apilada) se muestra AHÍ. Mandarlo al inicio lo sacaba del viaje.
        if (noSacarDelViaje &&
            GoRouter.of(ctx).routerDelegate.currentConfiguration.uri.path ==
                AppRoutes.activeTrip) {
          return;
        }
        ctx.go(ruta);
        return;
      }
      await Future<void>.delayed(const Duration(milliseconds: 250));
    }
    debugPrint('[FCM] No se pudo abrir $ruta: la app no llegó a montarse');
  }

  // ── Foreground handler ──────────────────────────────────────────────────────

  void _onForegroundMessage(RemoteMessage msg) {
    // En iPhone la muestra el sistema (ver
    // `setForegroundNotificationPresentationOptions` en `init`): pintarla
    // también aquí la duplicaría.
    if (_esIos) return;
    final n = msg.notification;
    if (n == null) return;
    final payload = jsonEncode({
      'data': msg.data,
      'titulo': n.title,
      'cuerpo': n.body,
    });
    // Sin esto Android deja el texto en un solo renglón y corta el resto.
    final entero = BigTextStyleInformation(n.body ?? '');

    // Con la app abierta la pinta la app: si el aviso trae voz, en SU canal,
    // que es el que la hace sonar.
    final voz = canalDeVozDe(n.android?.channelId);
    if (voz != null) {
      _local.show(
        msg.hashCode,
        n.title,
        n.body,
        NotificationDetails(
          android: AndroidNotificationDetails(
            voz,
            'Voz',
            importance: Importance.high,
            priority: Priority.high,
            styleInformation: entero,
          ),
        ),
        payload: payload,
      );
      return;
    }

    _local.show(
      msg.hashCode,
      n.title,
      n.body,
      NotificationDetails(
        android: AndroidNotificationDetails(
          'nexum_trips',
          'Solicitudes de viaje',
          channelDescription: 'Alertas de nuevas solicitudes de viaje',
          importance: Importance.high,
          priority: Priority.high,
          styleInformation: entero,
        ),
      ),
      payload: payload,
    );
  }
}
