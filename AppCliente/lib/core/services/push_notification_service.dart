import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart'
    show
        TargetPlatform,
        debugPrint,
        defaultTargetPlatform,
        kIsWeb,
        visibleForTesting;
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:nexum_client/core/voces/canales_voz.dart';
import 'package:go_router/go_router.dart';
import 'package:nexum_client/app/router/app_router.dart';
import 'package:nexum_client/core/services/opciones_firebase.dart';
import 'package:nexum_client/core/services/push_routing.dart';
import 'package:nexum_client/shared/widgets/aviso_general.dart';

/// Background handler — debe ser top-level o static para FCM.
@pragma('vm:entry-point')
Future<void> _firebaseBgHandler(RemoteMessage message) async {
  // Las MISMAS opciones que en main(): este manejador corre en otro isolate y
  // en iPhone, sin ellas, Firebase no tiene con qué arrancar.
  await Firebase.initializeApp(options: opcionesFirebase());
  debugPrint('[FCM-BG] ${message.messageId} → ${message.notification?.title}');
}

/// Firebase Cloud Messaging + notificaciones locales (app cliente).
///
/// Orden de inicialización (desde main.dart, antes de runApp):
///   await Firebase.initializeApp();
///   await PushNotificationService().init();
class PushNotificationService {
  factory PushNotificationService() => _instance;
  PushNotificationService._();
  static final PushNotificationService _instance =
      PushNotificationService._();

  final FlutterLocalNotificationsPlugin _local =
      FlutterLocalNotificationsPlugin();

  bool _initialized = false;
  String? _fcmToken;

  /// Último token FCM conocido (null hasta que init termina).
  String? get fcmToken => _fcmToken;

  /// Dio autenticado para re-registrar el token cuando FCM lo rota.
  /// Lo fija AuthNotifier al iniciar sesión.
  Dio? _dio;

  // ── init ────────────────────────────────────────────────────────────────────

  Future<void> init() async {
    if (_initialized || kIsWeb) return;

    try {
      // Android 13+ exige permiso de notificaciones en runtime.
      final settings = await FirebaseMessaging.instance.requestPermission(
        alert: true,
        badge: true,
        sound: true,
      );
      if (settings.authorizationStatus == AuthorizationStatus.denied) {
        debugPrint('[FCM] Permission denied');
        return;
      }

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
            'nexum_client',
            'Notificaciones ZIPA',
            description: 'Estado de tus viajes, pedidos, pagos y promociones',
            importance: Importance.high,
          ),
        );
        for (final canal in canalesDeVoz()) {
          await android?.createNotificationChannel(canal);
        }
      }

      FirebaseMessaging.onBackgroundMessage(_firebaseBgHandler);
      FirebaseMessaging.onMessage.listen(_onForegroundMessage);

      // App en segundo plano y el pasajero toca la notificación.
      FirebaseMessaging.onMessageOpenedApp.listen(_abrirDesdeNotificacion);

      // App CERRADA: la notificación que la lanzó. Aquí todavía no hay árbol de
      // widgets (init() corre antes de runApp()), por eso se navega en diferido.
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
        final dio = _dio;
        if (dio != null) await syncTokenToBackend(dio);
      }

      // Si FCM rota el token, re-registrarlo en el backend.
      FirebaseMessaging.instance.onTokenRefresh.listen((token) {
        _fcmToken = token;
        final dio = _dio;
        if (dio != null) syncTokenToBackend(dio);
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
          // Si ya hay sesión, se registra ya; si no, al iniciarla.
          final dio = _dio;
          if (dio != null) await syncTokenToBackend(dio);
          return;
        }
        await Future<void>.delayed(const Duration(seconds: 1));
      }
      debugPrint('[FCM] APNs no entregó token todavía');
    } catch (e) {
      debugPrint('[FCM] token iOS: $e');
    }
  }

  /// Registra el token del dispositivo en el backend
  /// (PUT /client/fcm-token, requiere sesión activa).
  ///
  /// Llamar tras autenticarse. Falla en silencio: sin token FCM o sin red
  /// simplemente no registra y se reintenta en el próximo login/arranque.
  Future<void> syncTokenToBackend(Dio dio) async {
    _dio = dio;
    final token = _fcmToken;
    if (token == null || token.isEmpty) return;
    // Se intenta hasta 4 veces. Antes era UNA: si justo al iniciar sesión el
    // servidor estaba despertando (Render tarda en arrancar) o la señal se
    // cortaba, el token no quedaba registrado y al pasajero no le llegaba
    // ningún aviso hasta volver a abrir la app — sin que nada lo dijera.
    for (var intento = 0; intento < 4; intento++) {
      if (intento > 0) {
        await Future<void>.delayed(Duration(seconds: 5 * intento * intento));
        // Mientras se esperaba llegó otro token: lo registra esa otra llamada.
        if (_fcmToken != token) return;
      }
      try {
        await dio.put<Map<String, dynamic>>(
          '/client/fcm-token',
          data: {'token': token},
        );
        debugPrint('[FCM] Token registered with backend');
        return;
      } on DioException catch (e) {
        if (!reintentarRegistroDeToken(e.response?.statusCode)) return;
      }
    }
  }

  // ── Foreground handler ──────────────────────────────────────────────────────

  /// Lleva al pasajero a donde la notificación promete llevarlo.
  ///
  /// Antes esto no existía: tocar «Tu conductor llegó» abría la app en la
  /// pantalla en la que se hubiera quedado, y el usuario tenía que ir a buscar
  /// su viaje con el taxi esperando en la puerta.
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
    unawaited(_navegarCuandoSePueda(ruta));
  }

  /// Navega en cuanto haya árbol de widgets, y se rinde en silencio si no llega.
  Future<void> _navegarCuandoSePueda(String ruta) async {
    for (var i = 0; i < 20; i++) {
      final ctx = rootNavigatorKey.currentContext;
      if (ctx != null && ctx.mounted) {
        ctx.go(ruta);
        return;
      }
      await Future<void>.delayed(const Duration(milliseconds: 250));
    }
    debugPrint('[FCM] No se pudo abrir $ruta: la app no llegó a montarse');
  }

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
          'nexum_client',
          'Notificaciones ZIPA',
          channelDescription:
              'Estado de tus viajes, pedidos, pagos y promociones',
          importance: Importance.high,
          priority: Priority.high,
          styleInformation: entero,
        ),
      ),
      payload: payload,
    );
  }
}

/// ¿Vale la pena reintentar registrar el token tras este fallo?
///
/// Sin respuesta (red, servidor despertando), 5xx, 408 y 429: sí. Un 401/403
/// es que no hay sesión, y un 400 que el servidor rechaza el token: insistir
/// no cambia nada.
@visibleForTesting
bool reintentarRegistroDeToken(int? status) {
  if (status == null) return true;
  return status >= 500 || status == 408 || status == 429;
}
