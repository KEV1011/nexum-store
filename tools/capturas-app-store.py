"""Arma las capturas de la App Store (iPhone 6,9": 1290 x 2796) a partir de
capturas reales del teléfono.

Cada una: fondo oscuro con un brillo del color del servicio, titular a dos
tonos y el teléfono GRANDE con marco de iPhone y su isla, que sale por el
borde de abajo (así la interfaz se lee en la tienda, donde la imagen se ve
reducida).

Datos personales: las direcciones que se ven en las capturas NO se publican.
Se tapan con el color exacto del fondo de su tarjeta (un borrón se ve como
una mancha) y, donde la tarjeta quedaría vacía, se escribe un lugar público.

Uso: python3.13 tools/capturas-app-store.py
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

RAIZ = Path(__file__).resolve().parent.parent
FUENTES = RAIZ / 'AppCliente/assets/fonts'
SUBIDAS = Path('/root/.claude/uploads/f974d00d-4341-5314-99bd-4429b64112fa')
SALIDA = RAIZ / 'docs/app-store/capturas-cliente'

ANCHO, ALTO = 1290, 2796
# iPhone de pantalla mediana con isla: 6,3" (16 Pro/17) y 6,1" (15/16).
MEDIANAS = [(1206, 2622), (1179, 2556)]
FONDO = (9, 12, 18)
GRIS = (170, 178, 195)

VERDE = (0, 200, 83)
AMARILLO = (255, 196, 0)
NARANJA = (255, 122, 48)
AZUL = (92, 124, 255)

# Retoques de cada captura, en px de la captura original (1170 x 2532).
#   ('tapar', (x0, y0, x1, y1), color)       → rectángulo del color del fondo
#   ('texto', (x, y), texto, tamaño, color)  → texto encima
RETOQUES = {
    '571e3c7d-image.png': [
        ('tapar', (176, 424, 945, 472), (57, 73, 171)),
        ('texto', (181, 428), 'Universidad de Pamplona', 33, (196, 203, 240)),
    ],
    'ffae16aa-image.png': [
        # La segunda fila de «Recientes» es una dirección de casa. Lo que
        # queda de ella debajo de la barra de vidrio se repinta con la barra
        # (fondo, canto y exterior) para que no asome nada.
        ('tapar', (40, 2182, 1130, 2231), (26, 29, 39)),
        ('barra', (40, 2232, 163, 2290)),
        ('barra', (1070, 2232, 1135, 2290)),
    ],
}

# (archivo, línea blanca, línea de color, bajada, color del brillo)
CAPTURAS = [
    ('d74523fc-image.png', 'Todo tu día,', 'en una sola app',
     'Taxi, comida, envíos y mandados', VERDE),
    ('571e3c7d-image.png', 'Pide tu taxi', 'en segundos',
     'Ves a tu conductor llegar en el mapa', AMARILLO),
    ('64f2e9b9-image.png', 'Lo que se te antoja,', 'cerca de ti',
     'Busca por plato en los locales de tu ciudad', NARANJA),
    ('ffae16aa-image.png', 'Moto, envíos y', 'viajes por puestos',
     'Comparte el taxi y paga solo tu silla', AZUL),
    ('05af7000-image.png', 'Viaja tranquilo,', 'siempre acompañado',
     'Contacto de confianza y botón SOS', VERDE),
]


def fuente(nombre: str, tam: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FUENTES / nombre), tam)


def fondo(color) -> Image.Image:
    lienzo = Image.new('RGB', (ANCHO, ALTO), FONDO)
    # Brillo del color del servicio detrás del teléfono, y uno tenue arriba.
    brillo = Image.new('RGB', (ANCHO, ALTO), (0, 0, 0))
    d = ImageDraw.Draw(brillo)
    d.ellipse([-250, 1150, ANCHO + 250, ALTO + 600], fill=tuple(int(c * 0.55) for c in color))
    d.ellipse([350, -350, ANCHO + 300, 650], fill=tuple(int(c * 0.22) for c in color))
    brillo = brillo.filter(ImageFilter.GaussianBlur(260))
    return Image.blend(lienzo, Image.composite(brillo, lienzo, Image.new('L', lienzo.size, 255)), 1.0)


# La barra inferior de la app en la captura 1170 x 2532: borde exterior,
# grosor del canto y colores medidos en la imagen.
BARRA = {'caja': (54, 2232, 1115, 2429), 'radio': 98, 'canto': 3,
         'dentro': (28, 31, 41), 'borde': (64, 66, 74), 'fuera': (25, 27, 36)}


def repintar_barra(captura: Image.Image, zona) -> None:
    exterior = Image.new('L', captura.size, 0)
    ImageDraw.Draw(exterior).rounded_rectangle(BARRA['caja'], BARRA['radio'], fill=255)
    x0, y0, x1, y1 = BARRA['caja']
    c = BARRA['canto']
    interior = Image.new('L', captura.size, 0)
    ImageDraw.Draw(interior).rounded_rectangle(
        (x0 + c, y0 + c, x1 - c, y1 - c), BARRA['radio'] - c, fill=255)
    px = captura.load()
    ext, inte = exterior.load(), interior.load()
    zx0, zy0, zx1, zy1 = zona
    for y in range(zy0, zy1):
        for x in range(zx0, zx1):
            if inte[x, y]:
                px[x, y] = BARRA['dentro']
            elif ext[x, y]:
                px[x, y] = BARRA['borde']
            else:
                px[x, y] = BARRA['fuera']


def retocar(captura: Image.Image, archivo: str) -> Image.Image:
    d = ImageDraw.Draw(captura)
    for paso in RETOQUES.get(archivo, []):
        if paso[0] == 'tapar':
            d.rectangle(paso[1], fill=paso[2])
        elif paso[0] == 'barra':
            repintar_barra(captura, paso[1])
        else:
            _, pos, texto, tam, color = paso
            d.text(pos, texto, font=fuente('Inter-Regular.ttf', tam), fill=color)
    return captura


def telefono(captura: Image.Image, ancho_pantalla: int) -> Image.Image:
    """Pantalla con esquinas redondeadas, marco negro e isla dinámica."""
    escala = ancho_pantalla / captura.width
    alto_pantalla = round(captura.height * escala)
    pantalla = captura.resize((ancho_pantalla, alto_pantalla), Image.LANCZOS)

    bisel = 26
    radio = 120
    w, h = ancho_pantalla + 2 * bisel, alto_pantalla + 2 * bisel
    cuerpo = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(cuerpo)
    d.rounded_rectangle([0, 0, w - 1, h - 1], radio + bisel, fill=(14, 15, 18, 255))
    # Canto metálico fino.
    d.rounded_rectangle([2, 2, w - 3, h - 3], radio + bisel - 2,
                        outline=(78, 82, 92, 255), width=4)

    mascara = Image.new('L', pantalla.size, 0)
    ImageDraw.Draw(mascara).rounded_rectangle(
        [0, 0, ancho_pantalla - 1, alto_pantalla - 1], radio, fill=255)
    cuerpo.paste(pantalla, (bisel, bisel), mascara)

    # Isla dinámica, centrada en la franja de la hora.
    isla_w, isla_h = round(250 * escala * 1.08), round(74 * escala * 1.08)
    cx = w // 2
    top = bisel + round(26 * escala)
    d.rounded_rectangle([cx - isla_w // 2, top, cx + isla_w // 2, top + isla_h],
                        isla_h // 2, fill=(0, 0, 0, 255))
    return cuerpo


def componer(archivo, blanca, color_txt, bajada, color, n) -> None:
    captura = retocar(Image.open(SUBIDAS / archivo).convert('RGB'), archivo)
    lienzo = fondo(color).convert('RGBA')
    d = ImageDraw.Draw(lienzo)

    # El titular se achica solo si alguna línea no cabe con margen.
    tam = 112
    while tam > 80 and max(d.textlength(l, font=fuente('Sora-ExtraBold.ttf', tam))
                           for l in (blanca, color_txt)) > ANCHO - 140:
        tam -= 2
    f_tit = fuente('Sora-ExtraBold.ttf', tam)
    f_baj = fuente('Inter-SemiBold.ttf', 52)
    y = 150
    for linea, tinta in ((blanca, (255, 255, 255)), (color_txt, color)):
        w = d.textlength(linea, font=f_tit)
        d.text(((ANCHO - w) / 2, y), linea, font=f_tit, fill=tinta)
        y += round(tam * 1.18)
    y += 22
    w = d.textlength(bajada, font=f_baj)
    d.text(((ANCHO - w) / 2, y), bajada, font=f_baj, fill=GRIS)

    tel = telefono(captura, 1040)
    x = (ANCHO - tel.width) // 2
    arriba = y + 120
    sombra = Image.new('RGBA', (tel.width + 240, tel.height + 240), (0, 0, 0, 0))
    ImageDraw.Draw(sombra).rounded_rectangle(
        [120, 150, 120 + tel.width, 150 + tel.height], 150, fill=(0, 0, 0, 190))
    sombra = sombra.filter(ImageFilter.GaussianBlur(55))
    lienzo.alpha_composite(sombra, (x - 120, arriba - 120))
    lienzo.alpha_composite(tel, (x, arriba))

    final = lienzo.convert('RGB')
    destino = SALIDA / f'{n}-cliente-1290x2796.png'
    final.save(destino, optimize=True)
    print(destino)
    # Los mismos diseños en los tamaños de iPhone de pantalla MEDIANA
    # (App Store Connect los pide aparte y rechaza 1290 x 2796 ahí). Se
    # escala para cubrir y se recorta el sobrante del centro (unos px).
    for w, h in MEDIANAS:
        escala = max(w / ANCHO, h / ALTO)
        tw, th = round(ANCHO * escala), round(ALTO * escala)
        im = final.resize((tw, th), Image.LANCZOS)
        x0, y0 = (tw - w) // 2, (th - h) // 2
        carpeta = SALIDA / f'mediana-{w}x{h}'
        carpeta.mkdir(exist_ok=True)
        im.crop((x0, y0, x0 + w, y0 + h)).save(carpeta / f'{n}-cliente-{w}x{h}.png', optimize=True)


if __name__ == '__main__':
    SALIDA.mkdir(parents=True, exist_ok=True)
    for i, (a, b, c, baj, col) in enumerate(CAPTURAS, start=1):
        componer(a, b, c, baj, col, i)
