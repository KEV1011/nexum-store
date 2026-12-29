"""Versiones de ZIPA en App Store Connect: mirar la ficha o enviarla a revisión.

Modo «revisar» (por defecto): solo lee. Modo «enviar»: crea la versión si no
existe, le pone el build y las novedades, y la manda a revisión.

Los datos del revisor (teléfono, código, correo) NUNCA se imprimen: los
registros de GitHub los lee cualquiera con acceso al repositorio.
"""
import base64, json, os, subprocess, sys, time, urllib.error, urllib.parse, urllib.request


def _b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _token():
    head = _b64(json.dumps({"alg": "ES256", "kid": os.environ["ASC_KEY_ID"], "typ": "JWT"}).encode())
    now = int(time.time())
    body = _b64(json.dumps({"iss": os.environ["ASC_ISSUER_ID"], "iat": now, "exp": now + 900,
                            "aud": "appstoreconnect-v1"}).encode())
    der = subprocess.run(["openssl", "dgst", "-sha256", "-sign", os.environ["ASC_KEY_PATH"]],
                         input=f"{head}.{body}".encode(), capture_output=True, check=True).stdout
    i = 2 if der[1] < 0x80 else 3

    def entero(j):
        n = der[j + 1]
        return der[j + 2:j + 2 + n][-32:].rjust(32, b"\0"), j + 2 + n
    r, j = entero(i)
    s, _ = entero(j)
    return f"{head}.{body}.{_b64(r + s)}"


TOKEN = _token()


class ErrorApple(Exception):
    pass


def api(metodo, ruta, cuerpo=None, **q):
    url = "https://api.appstoreconnect.apple.com" + ruta + ("?" + urllib.parse.urlencode(q) if q else "")
    req = urllib.request.Request(url, method=metodo, data=json.dumps(cuerpo).encode() if cuerpo else None,
                                 headers={"Authorization": "Bearer " + TOKEN, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            t = res.read()
            return json.loads(t) if t else {}
    except urllib.error.HTTPError as e:
        texto = e.read().decode()
        try:
            errores = []
            for x in json.loads(texto)["errors"]:
                errores.append(f"{x.get('code')}: {x.get('detail')}")
                for lista in (x.get("meta") or {}).get("associatedErrors", {}).values():
                    errores += [f"   - {y.get('code')}: {y.get('detail')}" for y in lista]
            texto = "\n".join(errores)
        except Exception:
            texto = texto[:800]
        raise ErrorApple(f"HTTP {e.code} {metodo} {ruta}\n{texto}")


def leer(ruta, **q):
    try:
        return api("GET", ruta, **q)
    except ErrorApple as e:
        print("  (no se pudo leer)", str(e)[:300])
        return {"data": []}


def mostrar(app):
    aid = app["id"]
    print(f"\n{'=' * 60}\n{app['attributes']['name']} · {app['attributes']['bundleId']} · {aid}\n{'=' * 60}")
    for v in leer(f"/v1/apps/{aid}/appStoreVersions", limit=5, include="build")["data"]:
        a = v["attributes"]
        print(f"\n- Versión {a['versionString']}: {a.get('appVersionState') or a['appStoreState']}"
              f" · publicación {a.get('releaseType')} · build {'sí' if (v['relationships'].get('build', {}).get('data')) else 'no'}"
              f" · creada {a.get('createdDate', '')[:16]}")
        for loc in leer(f"/v1/appStoreVersions/{v['id']}/appStoreVersionLocalizations")["data"]:
            l = loc["attributes"]
            caps = leer(f"/v1/appStoreVersionLocalizations/{loc['id']}/appScreenshotSets", include="appScreenshots")
            print(f"    {l['locale']}: descripción {len(l.get('description') or '')} letras · soporte {l.get('supportUrl')}"
                  f" · capturas {[(s['attributes']['screenshotDisplayType'], len(s['relationships']['appScreenshots'].get('data') or [])) for s in caps['data']]}")
            print("    novedades:", repr(l.get("whatsNew")))
        rd = leer(f"/v1/appStoreVersions/{v['id']}/appStoreReviewDetail").get("data")
        if rd:
            r = rd["attributes"]
            print("    revisor: contacto", bool(r.get("contactEmail")), "· cuenta demo requerida", r.get("demoAccountRequired"),
                  "· usuario", bool(r.get("demoAccountName")), "· clave", bool(r.get("demoAccountPassword")), "· notas", len(r.get("notes") or ""), "letras")
    for i in leer(f"/v1/apps/{aid}/appInfos")["data"]:
        print("\n  Ficha:", i["attributes"].get("state") or i["attributes"].get("appStoreState"), "· edad", i["attributes"].get("appStoreAgeRating"))
        ed = leer(f"/v1/appInfos/{i['id']}/ageRatingDeclaration").get("data")
        if ed:
            print("  Clasificación:", json.dumps(ed["attributes"], ensure_ascii=False))
    for s in leer("/v1/reviewSubmissions", **{"filter[app]": aid, "filter[platform]": "IOS", "limit": 5})["data"]:
        print("  Envío a revisión:", s["attributes"].get("state"), s["attributes"].get("submittedDate"))


# Lo que sale en el próximo envío. Cambiarlo AQUÍ antes de cada publicación.
ENVIO = {
    "com.zipa.cliente": {
        "version": "1.0.6", "build": "40",
        "novedades": "Pedir un mandado es más fácil: escribes tu lista por renglones y dices qué hacer si "
                     "no hay algo. Ahora puedes llamar o escribirle a tu conductor o repartidor desde el "
                     "mismo servicio, y usar cupones que bajan el valor de tu domicilio. Antes de cancelar, "
                     "la app te dice si es gratis o cuánto cuesta.",
        # Hay una sección de licores por tipo: ya no es una mención ocasional.
        "edad": {"alcoholTobaccoOrDrugUseOrReferences": "FREQUENT_OR_INTENSE"},
    },
    "com.zipa.conductor": {
        "version": "1.0.4", "build": "40",
        "novedades": "Las solicitudes nuevas aparecen también cuando ya llevas un encargo. El chat, la "
                     "llamada y la navegación quedan juntos en un solo lugar, y el botón de ubicar centra "
                     "tu vehículo en el mapa. Si el cliente no recibe el pedido, ahora puedes reportarlo "
                     "desde la app.",
    },
}
EDITABLES = {"PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED", "INVALID_BINARY"}


def _estado(v):
    return v["attributes"].get("appVersionState") or v["attributes"]["appStoreState"]


def clasificar_edad(app, cambios):
    """Cambia la clasificación en la ficha EDITABLE y comprueba que quedó.

    La ficha publicada no se puede tocar; la editable nace con la versión nueva.
    """
    nombre = app["attributes"]["name"]
    fichas = api("GET", f"/v1/apps/{app['id']}/appInfos")["data"]
    editable = next((i for i in fichas if (i["attributes"].get("state") or i["attributes"].get("appStoreState"))
                     in EDITABLES), None)
    if not editable:
        raise ErrorApple(f"{nombre}: no hay ficha editable para cambiar la clasificación de edad")
    ruta = f"/v1/appInfos/{editable['id']}/ageRatingDeclaration"
    actual = api("GET", ruta)["data"]
    if any(actual["attributes"].get(c) != v for c, v in cambios.items()):
        api("PATCH", f"/v1/ageRatingDeclarations/{actual['id']}", {"data": {
            "type": "ageRatingDeclarations", "id": actual["id"], "attributes": cambios}})
        actual = api("GET", ruta)["data"]
    if any(actual["attributes"].get(c) != v for c, v in cambios.items()):
        raise ErrorApple(f"{nombre}: la clasificación de edad no quedó guardada")
    print(f"{nombre}: clasificación de edad al día {cambios}")


def preparar(app, plan):
    """Deja la versión lista y devuelve su id, o None si ya estaba enviada."""
    aid, nombre = app["id"], app["attributes"]["name"]
    builds = api("GET", "/v1/builds", **{"filter[app]": aid, "filter[version]": plan["build"],
                                         "filter[preReleaseVersion.version]": plan["version"]})["data"]
    if len(builds) != 1 or builds[0]["attributes"]["processingState"] != "VALID" or builds[0]["attributes"].get("expired"):
        raise ErrorApple(f"{nombre}: el build {plan['build']} de la {plan['version']} no está listo")
    if builds[0]["attributes"].get("usesNonExemptEncryption") is None:
        raise ErrorApple(f"{nombre}: al build le falta responder la pregunta de cifrado")
    ref_build = {"data": {"type": "builds", "id": builds[0]["id"]}}

    versiones = api("GET", f"/v1/apps/{aid}/appStoreVersions", limit=10)["data"]
    v = next((x for x in versiones if x["attributes"]["versionString"] == plan["version"]), None)
    if v and _estado(v) not in EDITABLES:
        print(f"{nombre} {plan['version']}: ya está en {_estado(v)}, no se toca")
        return None
    if not v:
        v = api("POST", "/v1/appStoreVersions", {"data": {
            "type": "appStoreVersions",
            "attributes": {"platform": "IOS", "versionString": plan["version"], "releaseType": "AFTER_APPROVAL"},
            "relationships": {"app": {"data": {"type": "apps", "id": aid}}, "build": ref_build}}})["data"]
        print(f"{nombre}: versión {plan['version']} creada")
    else:
        api("PATCH", f"/v1/appStoreVersions/{v['id']}/relationships/build", ref_build)

    if plan.get("edad"):
        clasificar_edad(app, plan["edad"])

    locs = api("GET", f"/v1/appStoreVersions/{v['id']}/appStoreVersionLocalizations")["data"]
    for loc in locs:
        api("PATCH", f"/v1/appStoreVersionLocalizations/{loc['id']}", {"data": {
            "type": "appStoreVersionLocalizations", "id": loc["id"],
            "attributes": {"whatsNew": plan["novedades"]}}})
        sets = api("GET", f"/v1/appStoreVersionLocalizations/{loc['id']}/appScreenshotSets", include="appScreenshots")["data"]
        if not loc["attributes"].get("description") or not any(x["relationships"]["appScreenshots"].get("data") for x in sets):
            raise ErrorApple(f"{nombre}: a la ficha {loc['attributes']['locale']} le faltan descripción o capturas")
    if not locs:
        raise ErrorApple(f"{nombre}: la versión nueva no tiene ficha en ningún idioma")

    # Los datos del revisor tienen que ser los de la versión que Apple ya aprobó.
    anterior = next(x for x in versiones if _estado(x) in ("READY_FOR_DISTRIBUTION", "READY_FOR_SALE"))
    campos = ("contactFirstName", "contactLastName", "contactPhone", "contactEmail",
              "demoAccountName", "demoAccountPassword", "demoAccountRequired", "notes")
    viejo = api("GET", f"/v1/appStoreVersions/{anterior['id']}/appStoreReviewDetail")["data"]["attributes"]
    datos = {c: viejo.get(c) for c in campos if viejo.get(c) is not None}
    nuevo = api("GET", f"/v1/appStoreVersions/{v['id']}/appStoreReviewDetail").get("data")
    if not nuevo:
        api("POST", "/v1/appStoreReviewDetails", {"data": {
            "type": "appStoreReviewDetails", "attributes": datos,
            "relationships": {"appStoreVersion": {"data": {"type": "appStoreVersions", "id": v["id"]}}}}})
    elif any(nuevo["attributes"].get(c) != x for c, x in datos.items()):
        api("PATCH", f"/v1/appStoreReviewDetails/{nuevo['id']}", {"data": {
            "type": "appStoreReviewDetails", "id": nuevo["id"], "attributes": datos}})
    print(f"{nombre} {plan['version']} ({plan['build']}): lista para enviar")
    return v["id"]


def enviar(app, version_id):
    aid = app["id"]
    abiertos = api("GET", "/v1/reviewSubmissions", **{"filter[app]": aid, "filter[platform]": "IOS",
                                                      "filter[state]": "READY_FOR_REVIEW"})["data"]
    envio = abiertos[0] if abiertos else api("POST", "/v1/reviewSubmissions", {"data": {
        "type": "reviewSubmissions", "attributes": {"platform": "IOS"},
        "relationships": {"app": {"data": {"type": "apps", "id": aid}}}}})["data"]
    if not api("GET", f"/v1/reviewSubmissions/{envio['id']}/items")["data"]:
        api("POST", "/v1/reviewSubmissionItems", {"data": {"type": "reviewSubmissionItems", "relationships": {
            "reviewSubmission": {"data": {"type": "reviewSubmissions", "id": envio["id"]}},
            "appStoreVersion": {"data": {"type": "appStoreVersions", "id": version_id}}}}})
    r = api("PATCH", f"/v1/reviewSubmissions/{envio['id']}", {"data": {
        "type": "reviewSubmissions", "id": envio["id"], "attributes": {"submitted": True}}})
    print(f"{app['attributes']['name']}: ENVIADA -> {r['data']['attributes']['state']}")


def main():
    apps = {}
    for bundle in ENVIO:
        todas = api("GET", "/v1/apps", **{"filter[bundleId]": bundle})["data"]
        apps[bundle] = next(a for a in todas if a["attributes"]["bundleId"] == bundle)
    if os.environ.get("MODO") == "enviar":
        # Primero las dos preparadas y completas; después se envían.
        listas = {b: preparar(apps[b], plan) for b, plan in ENVIO.items()}
        for b, version_id in listas.items():
            if version_id:
                enviar(apps[b], version_id)
    for app in apps.values():
        mostrar(app)


if __name__ == "__main__":
    try:
        main()
    except ErrorApple as e:
        print("::error::" + str(e).replace("\n", "%0A"))
        sys.exit(1)
