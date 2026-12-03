"""Imagen de encabezado de la página del producto en App Store, a los dos
tamaños que acepta App Store Connect: 5244 x 2950 y 3840 x 1646.

Se arma con las MISMAS capturas reales (y los mismos retoques que tapan
direcciones) que `capturas-app-store.py`, para que el encabezado y las
capturas se vean de la misma familia. Nada de ilustraciones estiradas: los
renders de la app miden 192 px y a este tamaño saldrían borrosos.

La marca se dibuja con los trazos de `zipa-mark.svg` (vector), no con el PNG.

Uso: python3.13 tools/cabecera-app-store.py
"""
import importlib.util
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

RAIZ = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location('capturas', RAIZ / 'tools/capturas-app-store.py')
cap = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cap)

SALIDA = RAIZ / 'docs/app-store/cabecera-cliente'
BLANCO = (255, 255, 255)

# (captura, color del brillo detrás) — de izquierda a derecha; la del
# centro va delante.
TELEFONOS = [
    ('571e3c7d-image.png', cap.AMARILLO),
    ('d74523fc-image.png', cap.VERDE),
    ('64f2e9b9-image.png', cap.NARANJA),
]


def marca(lado: int) -> Image.Image:
    """El ícono de la app: cuadro verde redondeado con la Z y la corona.

    Coordenadas de `zipa-mark.svg` (64 x 64), dibujadas 4 veces más grandes
    y reducidas, para que los bordes salgan limpios.
    """
    s = lado * 4 / 64
    im = Image.new('RGBA', (lado * 4, lado * 4), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, lado * 4 - 1, lado * 4 - 1], round(lado * 4 * 0.225), fill=cap.VERDE)
    grosor = round(9 * s)

    def trazo(p0, p1, color):
        a = (p0[0] * s, p0[1] * s)
        b = (p1[0] * s, p1[1] * s)
        d.line([a, b], fill=color, width=grosor)
        r = grosor / 2
        for x, y in (a, b):  # puntas redondas, como stroke-linecap="round"
            d.ellipse([x - r, y - r, x + r, y + r], fill=color)

    trazo((17, 20), (47, 20), (255, 255, 255))
    trazo((45, 22), (19, 42), (234, 247, 241))
    trazo((17, 44), (47, 44), (214, 239, 228))
    d.polygon([(x * s, y * s) for x, y in ((21, 14.5), (26, 7), (32, 12.5), (38, 7), (43, 14.5))],
              fill=(242, 199, 92))
    r = 1.6 * s
    d.ellipse([32 * s - r, 10 * s - r, 32 * s + r, 10 * s + r], fill=(255, 246, 220))
    return im.resize((lado, lado), Image.LANCZOS)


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


def tres_telefonos(lienzo, x_centro, ancho_frente, arriba_frente, separacion):
    ancho_lado = round(ancho_frente * 0.88)
    baja = round(ancho_frente * 0.16)
    (izq, _), (centro, _), (der, _) = TELEFONOS
    poner_telefono(lienzo, izq, ancho_lado, x_centro - separacion, arriba_frente + baja)
    poner_telefono(lienzo, der, ancho_lado, x_centro + separacion, arriba_frente + baja)
    poner_telefono(lienzo, centro, ancho_frente, x_centro, arriba_frente)


def grande() -> Image.Image:
    """5244 x 2950: todo centrado (marca, titular, y los teléfonos debajo)."""
    W, H = 5244, 2950
    lienzo = fondo(W, H).convert('RGBA')
    d = ImageDraw.Draw(lienzo)

    f_tit = cap.fuente('Sora-ExtraBold.ttf', 200)
    f_baj = cap.fuente('Inter-SemiBold.ttf', 92)
    lado = 230
    blanca, verde = 'Todo tu día, ', 'en una sola app'
    w_tit = d.textlength(blanca, font=f_tit) + d.textlength(verde, font=f_tit)
    hueco = 70
    total = lado + hueco + w_tit
    x = (W - total) / 2
    y = 170
    lienzo.alpha_composite(marca(lado), (round(x), y))
    x_txt = x + lado + hueco
    y_txt = y + (lado - 230) / 2
    d.text((x_txt, y_txt), blanca, font=f_tit, fill=BLANCO)
    d.text((x_txt + d.textlength(blanca, font=f_tit), y_txt), verde, font=f_tit, fill=cap.VERDE)
    bajada = 'Taxi, comida, envíos y mandados en tu ciudad'
    d.text(((W - d.textlength(bajada, font=f_baj)) / 2, y + lado + 70), bajada, font=f_baj, fill=cap.GRIS)

    tres_telefonos(lienzo, W // 2, 1080, 760, 1260)
    return lienzo


def ancho() -> Image.Image:
    """3840 x 1646: texto a la izquierda, teléfonos a la derecha."""
    W, H = 3840, 1646
    lienzo = fondo(W, H).convert('RGBA')
    d = ImageDraw.Draw(lienzo)

    x = 230
    lado = 200
    lienzo.alpha_composite(marca(lado), (x, 330))
    f_tit = cap.fuente('Sora-ExtraBold.ttf', 150)
    f_baj = cap.fuente('Inter-SemiBold.ttf', 68)
    y = 330 + lado + 70
    d.text((x, y), 'Todo tu día,', font=f_tit, fill=BLANCO)
    y += 178
    d.text((x, y), 'en una sola app', font=f_tit, fill=cap.VERDE)
    y += 210
    d.text((x, y), 'Taxi, comida, envíos y mandados', font=f_baj, fill=cap.GRIS)

    tres_telefonos(lienzo, 2660, 700, 200, 720)
    return lienzo


if __name__ == '__main__':
    SALIDA.mkdir(parents=True, exist_ok=True)
    for nombre, im in (('cabecera-5244x2950.png', grande()), ('cabecera-3840x1646.png', ancho())):
        destino = SALIDA / nombre
        im.convert('RGB').save(destino, optimize=True)
        print(destino, im.size)
