import Flutter
import UIKit

// Los plugins se registran AQUÍ, dentro de didFinishLaunching, y no en
// `didInitializeImplicitFlutterEngine` (el patrón del ciclo de escenas).
//
// firebase_messaging hace todo su trabajo de iOS al recibir el aviso de
// «la app terminó de arrancar» (UIApplicationDidFinishLaunchingNotification):
// pedir el token de APNs, ponerse como delegado de las notificaciones y
// guardar la que abrió la app. Ese aviso sale justo al volver de este método.
// Registrado más tarde —como pasaba con el motor implícito— el plugin no lo
// recibe nunca: sin token de APNs no hay token de FCM, ningún aviso llega, y
// `getInitialMessage()` no responde jamás (eso dejó el build 17 congelado en
// la pantalla de inicio). Es el mismo patrón de la app del conductor.
@main
@objc class AppDelegate: FlutterAppDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    GeneratedPluginRegistrant.register(with: self)
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}
