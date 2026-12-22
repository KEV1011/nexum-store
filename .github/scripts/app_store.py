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


def main():
    for bundle in ("com.zipa.cliente", "com.zipa.conductor"):
        apps = api("GET", "/v1/apps", **{"filter[bundleId]": bundle})["data"]
        mostrar(next(a for a in apps if a["attributes"]["bundleId"] == bundle))


if __name__ == "__main__":
    try:
        main()
    except ErrorApple as e:
        print("::error::" + str(e).replace("\n", "%0A"))
        sys.exit(1)
