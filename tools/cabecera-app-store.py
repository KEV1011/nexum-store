"""Imagen de encabezado de la página del producto en App Store, a los dos
tamaños que acepta App Store Connect: 5244 x 2950 y 3840 x 1646.

Se arma con las MISMAS capturas reales (y los mismos retoques que tapan
direcciones) que `capturas-app-store.py`, para que el encabezado y las
capturas se vean de la misma familia. Nada de ilustraciones estiradas: los
renders de la app miden 192 px y a este tamaño saldrían borrosos.

La marca es el ícono real de la app (`AppCliente/assets/icons/app_icon.png`).

Uso: python3.13 tools/cabecera-app-store.py [cliente|conductor]
"""
import importlib.util
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

RAIZ = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location('capturas', RAIZ / 'tools/capturas-app-store.py')
cap = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cap)

BLANCO = (255, 255, 255)

# Por app: ícono, capturas (izquierda, centro —va delante—, derecha) y textos.
APPS = {
    'cliente': {
        'icono': 'AppCliente/assets/icons/app_icon.png',
        'telefonos': ['571e3c7d-image.png', 'd74523fc-image.png', '64f2e9b9-image.png'],
        'blanca': 'Todo tu día,', 'color': 'en una sola app',
        'bajada': 'Taxi, comida, envíos y mandados en tu ciudad',
        'bajada_corta': 'Taxi, comida, envíos y mandados',
    },
    'conductor': {
        'icono': 'AppTransport/assets/icons/app_icon.png',
        'telefonos': ['45f5557b-image.png', 'ce6b8802-image.png', '710323bd-image.png'],
        'blanca': 'Recibe viajes', 'color': 'cerca de ti',
        'bajada': 'Pasajeros, pedidos y mandados en tu ciudad',
        'bajada_corta': 'Pasajeros, pedidos y mandados',
    },
}


def marca(lado: int, ruta: str = 'AppCliente/assets/icons/app_icon.png') -> Image.Image:
    """El ícono REAL de la app (el que sale en la tienda), con las esquinas
    redondeadas como lo dibuja iOS. Uno dibujado aparte acabaría con otro
    verde: pasó, y el encabezado no se parecía al ícono de al lado.
    """
    icono = Image.open(RAIZ / ruta).convert('RGBA')
    icono = icono.resize((lado, lado), Image.LANCZOS)
    mascara = Image.new('L', (lado * 4, lado * 4), 0)
    ImageDraw.Draw(mascara).rounded_rectangle(
        [0, 0, lado * 4 - 1, lado * 4 - 1], round(lado * 4 * 0.225), fill=255)
    icono.putalpha(mascara.resize((lado, lado), Image.LANCZOS))
    return icono


def fondo(ancho: int, alto: int) -> Image.Image:
    lienzo = Image.new('RGB', (ancho, alto), cap.FONDO)
    brillo = Image.new('RGB', (ancho, alto), (0, 0, 0))
    d = ImageDraw.Draw(brillo)
    # Un brillo por servicio, de izquierda a derecha.
    for i, color in enumerate((cap.AMARILLO, cap.VERDE, cap.NARANJA)):
        cx = ancho * (0.22 + 0.28 * i)
        d.ellipse([cx - ancho * 0.30, alto * 0.35, cx + ancho * 0.30, alto * 1.35],
                  fill=tuple(int(c * 0.38) for c in color))
    brillo = brillo.filter(ImageFilter.GaussianBlur(round(ancho / 18)))
    return Image.blend(lienzo, brillo, 0.85)


def poner_telefono(lienzo: Image.Image, archivo: str, ancho_pantalla: int, x_centro: int, arriba: int) -> None:
    captura = cap.retocar(Image.open(cap.SUBIDAS / archivo).convert('RGB'), archivo)
    tel = cap.telefono(captura, ancho_pantalla)
    x = x_centro - tel.width // 2
    margen = round(ancho_pantalla * 0.23)
    sombra = Image.new('RGBA', (tel.width + 2 * margen, tel.height + 2 * margen), (0, 0, 0, 0))
    ImageDraw.Draw(sombra).rounded_rectangle(
        [margen, margen + margen // 4, margen + tel.width, margen + margen // 4 + tel.height],
        150, fill=(0, 0, 0, 200))
    sombra = sombra.filter(ImageFilter.GaussianBlur(round(margen / 2.2)))
    lienzo.alpha_composite(sombra, (x - margen, arriba - margen))
    lienzo.alpha_composite(tel, (x, arriba))


def tres_telefonos(lienzo, telefonos, x_centro, ancho_frente, arriba_frente, separacion):
    ancho_lado = round(ancho_frente * 0.88)
    baja = round(ancho_frente * 0.16)
    izq, centro, der = telefonos
    poner_telefono(lienzo, izq, ancho_lado, x_centro - separacion, arriba_frente + baja)
    poner_telefono(lienzo, der, ancho_lado, x_centro + separacion, arriba_frente + baja)
    poner_telefono(lienzo, centro, ancho_frente, x_centro, arriba_frente)


def grande(a: dict) -> Image.Image:
    """5244 x 2950: todo centrado (marca, titular, y los teléfonos debajo)."""
    W, H = 5244, 2950
    lienzo = fondo(W, H).convert('RGBA')
    d = ImageDraw.Draw(lienzo)

    f_tit = cap.fuente('Sora-ExtraBold.ttf', 200)
    f_baj = cap.fuente('Inter-SemiBold.ttf', 92)
    lado = 230
    blanca, verde = a['blanca'] + ' ', a['color']
    w_tit = d.textlength(blanca, font=f_tit) + d.textlength(verde, font=f_tit)
    hueco = 70
    total = lado + hueco + w_tit
    x = (W - total) / 2
    y = 170
    lienzo.alpha_composite(marca(lado, a['icono']), (round(x), y))
    x_txt = x + lado + hueco
    y_txt = y + (lado - 230) / 2
    d.text((x_txt, y_txt), blanca, font=f_tit, fill=BLANCO)
    d.text((x_txt + d.textlength(blanca, font=f_tit), y_txt), verde, font=f_tit, fill=cap.VERDE)
    bajada = a['bajada']
    d.text(((W - d.textlength(bajada, font=f_baj)) / 2, y + lado + 70), bajada, font=f_baj, fill=cap.GRIS)

    tres_telefonos(lienzo, a['telefonos'], W // 2, 1080, 760, 1260)
    return lienzo


def ancho(a: dict) -> Image.Image:
    """3840 x 1646: texto a la izquierda, teléfonos a la derecha."""
    W, H = 3840, 1646
    lienzo = fondo(W, H).convert('RGBA')
    d = ImageDraw.Draw(lienzo)

    x = 230
    lado = 200
    lienzo.alpha_composite(marca(lado, a['icono']), (x, 330))
    f_tit = cap.fuente('Sora-ExtraBold.ttf', 150)
    f_baj = cap.fuente('Inter-SemiBold.ttf', 68)
    y = 330 + lado + 70
    d.text((x, y), a['blanca'], font=f_tit, fill=BLANCO)
    y += 178
    d.text((x, y), a['color'], font=f_tit, fill=cap.VERDE)
    y += 210
    d.text((x, y), a['bajada_corta'], font=f_baj, fill=cap.GRIS)

    tres_telefonos(lienzo, a['telefonos'], 2660, 700, 200, 720)
    return lienzo


if __name__ == '__main__':
    import sys
    for app in (sys.argv[1:] or list(APPS)):
        salida = RAIZ / f'docs/app-store/cabecera-{app}'
        salida.mkdir(parents=True, exist_ok=True)
        a = APPS[app]
        for nombre, im in (('cabecera-5244x2950.png', grande(a)), ('cabecera-3840x1646.png', ancho(a))):
            destino = salida / nombre
            im.convert('RGB').save(destino, optimize=True)
            print(destino, im.size)
