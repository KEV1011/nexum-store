# Activar «Continuar con Google» y «Continuar con Apple»

Los botones existen en la app cliente (Android y web) pero **solo aparecen si el
backend los anuncia**. Sin las variables de abajo, la pantalla de ingreso queda
como estaba (solo teléfono). Comprobación: `GET /health` → `accesoSocial`
(`apagado` · `google` · `apple` · `google+apple`).

## Por qué importa

Sin SMS, el login por teléfono usa un código fijo (`OTP_FALLBACK_CODE`) que
conoce todo el que prueba la app: con él se entra a la cuenta de **cualquier**
número. Google y Apple verifican a la persona y firman un token que el servidor
comprueba (`backend/src/lib/id-token.ts`). Se entra por el identificador de la
cuenta de Google/Apple, **nunca por el correo** (ver `acceso-social.service.ts`).

---

## Google (gratis, ~20 minutos)

Se hace en el **mismo proyecto de Google Cloud que usa Firebase** (el de las
notificaciones), en https://console.cloud.google.com → *APIs y servicios*.

1. **Pantalla de consentimiento de OAuth** → tipo *Externo* → nombre «ZIPA»,
   correo de soporte `zipalegalcolombia@gmail.com`, logo, y los enlaces a
   `…/legal/privacidad` y `…/legal/terminos`. Ámbitos: solo `email`,
   `profile`, `openid` (no piden verificación de Google). Publícala
   («En producción»); en «Prueba» solo entran los correos que agregues.
2. **Credenciales → Crear ID de cliente OAuth → Aplicación web.**
   *Orígenes de JavaScript autorizados*:
   - `https://kev1011.github.io` (la app web)
   - el dominio propio cuando exista.
   Copia el **ID de cliente** (`xxxx.apps.googleusercontent.com`). Ese es EL id:
   la app lo usa en la web y en Android.
3. **Credenciales → Crear ID de cliente OAuth → Android.**
   - Paquete: `com.zipa.cliente`
   - SHA-1: la huella de la llave con la que se firma el APK/AAB. Sale de
     `keytool -list -v -keystore nexum.jks -alias nexum` (la llave de los
     secrets `ANDROID_KEYSTORE_*`). **Si se publica en Play con «Firma de
     apps de Google Play», agrega TAMBIÉN la SHA-1 que muestra Play Console**
     (Configuración → Integridad de la app): es la que firma lo que instala la
     gente.
   No hay que copiar nada de este cliente: basta con que exista.
4. En **Render → nexum-api → Environment**:
   ```
   GOOGLE_OAUTH_CLIENT_IDS=xxxx.apps.googleusercontent.com
   ```
   (el id del cliente **web** del paso 2). Redesplegar.
5. Probar: `/health` debe decir `accesoSocial: google`; en la app aparece
   «Continuar con Google» bajo la casilla de términos.

### Si el botón aparece pero no deja entrar

Casi siempre es la huella: el cliente **Android** del paso 3 tiene que tener
las DOS SHA-1, en el MISMO proyecto que el id web de `GOOGLE_OAUTH_CLIENT_IDS`:

- **Clave de carga** (la de los APK que se instalan directo y la que firma el
  AAB): `BE:43:56:0E:CB:21:B4:2D:99:A7:5A:3C:B5:6F:B0:FA:05:B5:21:76`.
- **Clave de firma de la app** de Play (lo que instala quien baja la app de
  Play, incluida la prueba cerrada): Play Console → la app → *Probar y
  publicar → Configuración → Integridad de la app → Firma de apps*. Es OTRA
  huella; sin ella Google rechaza a todo el que instaló desde Play.

Android lo reporta como «cancelado» (`[16] Account reauth failed`); la app lo
dice como «Entrar con Google no está disponible en esta versión de la app».
Tras agregar la huella no hace falta compilar de nuevo: tarda unos minutos.

## Apple (requiere cuenta Apple Developer, US$99/año)

Sin esa cuenta no se puede activar. Cuando exista (https://developer.apple.com):

1. *Identifiers → App IDs*: el de la app (cuando haya app iOS), con la
   capacidad **Sign In with Apple**.
2. *Identifiers → Services IDs*: crear `com.zipa.cliente.web`, activar
   **Sign In with Apple** → *Configure*:
   - Domains: `kev1011.github.io` y el dominio del backend
     (p. ej. `nexum-api-trxr.onrender.com`).
   - Return URLs: `https://<backend>/client/auth/apple/callback` (Android) y
     la URL exacta de la app web (`https://kev1011.github.io/<ruta>/`).
3. En Render:
   ```
   APPLE_CLIENT_IDS=com.zipa.cliente.web
   APPLE_SERVICES_ID=com.zipa.cliente.web
   APPLE_REDIRECT_URI=https://<backend>/client/auth/apple/callback
   ```
   (Cuando haya app iOS, agrega su bundle id a `APPLE_CLIENT_IDS`, separado por
   coma.) **App Store exige Apple si la app iOS ofrece Google** (regla 4.8).

## Entrar con número: apagado mientras no haya Twilio

Sin Twilio no sale ningún SMS: quien escribe su número espera un código que
nunca llega. Por eso la app del pasajero **esconde el número** y deja solo
Google y Apple. Lo decide el servidor con la variable `CLIENT_PHONE_LOGIN`
(Render → nexum-api → Environment):

- sin poner (o `auto`): el número aparece solo cuando Twilio está configurado;
- `on`: el número aparece siempre (por ejemplo, para que el equipo pruebe);
- `off`: no aparece nunca.

Cambiarla no necesita otra versión de la app: basta con redesplegar el
servidor. `/health` dice cuál rige en `telefonoCliente`
(`apagado` · `sms` · `encendido`).

Dos salvaguardas, para que nadie quede afuera:

- si el servidor no anuncia ni Google ni Apple, el número se muestra igual;
- si en un teléfono Google falla por configuración (la huella de la firma no
  está registrada), la app vuelve a mostrar el número en esa pantalla.

**Revisores de las tiendas:** en «Acceso a la app» de Play Console y en las
notas de App Store Connect, indica que se entra con Google (Android) o con
Apple (iPhone). Las rutas del código siguen funcionando, así que la cuenta de
prueba por número sirve si pones `CLIENT_PHONE_LOGIN=on` durante la revisión.

## Lo que NO cambia

- El login por teléfono sigue. Mientras no haya SMS, **sigue siendo la puerta
  débil**: cuando Google esté activo, se puede cerrar quitando
  `OTP_FALLBACK_CODE` (las cuentas que entraron solo por teléfono quedarían
  fuera hasta tener SMS — decídelo antes).
- Las cuentas de Google/Apple nacen **sin teléfono**: no se pide uno que no
  podemos comprobar.

## Panel admin: código propio (hacer YA)

El panel aceptaba la misma llave que la app. Define en Render:
```
ADMIN_OTP_CODE=<8+ dígitos, distinto de OTP_FALLBACK_CODE>
```
Mientras no esté, `/health` muestra `otpAdmin: llave-maestra-COMPARTIDA-con-la-app`.
