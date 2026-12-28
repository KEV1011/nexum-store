import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_client/core/config/api_config.dart';
import 'package:nexum_client/core/constants/app_constants.dart';

// ── Auth interceptor ──────────────────────────────────────────────────────────

class _AuthInterceptor extends Interceptor {
  static const _storage = FlutterSecureStorage(
    aOptions: AndroidOptions(encryptedSharedPreferences: true),
  );

  @override
  Future<void> onRequest(
    RequestOptions options,
    RequestInterceptorHandler handler,
  ) async {
    // La lectura del token NUNCA debe bloquear la petición: en algunos
    // dispositivos el almacenamiento seguro (Android Keystore) se cuelga y, sin
    // timeout, el interceptor jamás llamaría a handler.next() → la petición no
    // sale y el login se queda "cargando" para siempre, sin error. Con timeout
    // (y try/catch) la app sigue sin token — el login no lo necesita.
    String? token;
    try {
      token = await _storage
          .read(key: AppConstants.authTokenKey)
          .timeout(const Duration(seconds: 5), onTimeout: () => null);
    } catch (_) {
      token = null;
    }
    if (token != null && token.isNotEmpty) {
      options.headers['Authorization'] = 'Bearer $token';
    }
    handler.next(options);
  }

  @override
  void onError(DioException err, ErrorInterceptorHandler handler) {
    if (tokenRechazado(err.requestOptions, err.response?.statusCode)) {
      _storage.delete(key: AppConstants.authTokenKey);
    }
    handler.next(err);
  }
}

/// ¿Este 401 dice que el token GUARDADO ya no vale?
///
/// Solo si la petición LLEVABA el token. Una petición que salió sin él —porque
/// el almacén seguro tardó al volver del segundo plano y la lectura agotó su
/// tiempo— también recibe 401, y antes eso borraba un token perfectamente
/// válido: la persona volvía de otra app y tenía que entrar de nuevo con su
/// teléfono y su código.
bool tokenRechazado(RequestOptions peticion, int? status) {
  if (status != 401) return false;
  final auth = peticion.headers['Authorization'];
  return auth is String && auth.startsWith('Bearer ') && auth.length > 7;
}

/// El servidor no creó el servicio porque la persona tiene un saldo pendiente.
bool rechazoPorSaldo(Object? cuerpo) =>
    cuerpo is Map && cuerpo['code'] == 'saldo_pendiente';

/// Sube cada vez que un servicio se rechaza por saldo. Lo escucha `app.dart`.
final saldoBloqueadoProvider = StateProvider<int>((ref) => 0);

// ── Dio provider ──────────────────────────────────────────────────────────────

final apiClientProvider = Provider<Dio>((ref) {
  final dio = Dio(
    BaseOptions(
      baseUrl: ApiConfig.baseUrl,
      // Timeouts holgados para tolerar el cold-start del backend (el plan free
      // de Render tarda ~50s en despertar el primer request). En un backend
      // siempre encendido las respuestas son rápidas y nunca se alcanzan.
      connectTimeout: const Duration(seconds: 60),
      receiveTimeout: const Duration(seconds: 60),
      headers: {'Content-Type': 'application/json'},
    ),
  );
  dio.interceptors.add(_AuthInterceptor());
  // Debe un servicio que no recibió: las tres rutas que crean domicilios y
  // mandados lo rechazan igual, así que se atiende en un solo sitio (la app
  // abre «Saldo pendiente», donde dice cuánto es y a dónde se paga).
  dio.interceptors.add(
    InterceptorsWrapper(
      onError: (e, handler) {
        if (rechazoPorSaldo(e.response?.data)) {
          ref.read(saldoBloqueadoProvider.notifier).state++;
        }
        handler.next(e);
      },
    ),
  );
  return dio;
});
