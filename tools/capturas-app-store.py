"""Arma las capturas de la App Store (iPhone 6,9": 1290 x 2796) a partir de
capturas reales del teléfono: fondo de marca, titular y la pantalla con
esquinas redondeadas. Las zonas con datos personales (direcciones) se
difuminan antes de componer.

Uso: python3.13 tools/capturas-app-store.py
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

RAIZ = Path(__file__).resolve().parent.parent
FUENTES = RAIZ / 'AppCliente/assets/fonts'
SUBIDAS = Path('/root/.claude/uploads/f974d00d-4341-5314-99bd-4429b64112fa')
SALIDA = RAIZ / 'docs/app-store/capturas-cliente'

ANCHO, ALTO = 1290, 2796
VERDE = (0, 200, 83)
FONDO_ARRIBA = (11, 15, 22)
FONDO_ABAJO = (16, 38, 30)

# (archivo, titular, bajada, zonas a difuminar en px de la captura original)
CAPTURAS = [
    ('d74523fc-image.png', 'Todo tu día,\nen una sola app',
     'Taxi, comida, envíos y mandados', []),
    ('571e3c7d-image.png', 'Pide tu taxi\nen segundos',
     'Ves tu conductor en el mapa', [(170, 410, 960, 480)]),
    ('64f2e9b9-image.png', 'Lo que se te antoja,\ncerca de ti',
     'Busca por plato en los locales de tu ciudad', []),
    ('ffae16aa-image.png', 'Moto, envíos y\nviajes por puestos',
     'Comparte el taxi y paga solo tu silla', [(180, 2170, 1090, 2250)]),
    ('05af7000-image.png', 'Tu cuenta,\nsegura',
     'Contacto de confianza y botón SOS', []),
]


def degradado() -> Image.Image:
    img = Image.new('RGB', (ANCHO, ALTO))
    d = ImageDraw.Draw(img)
    for y in range(ALTO):
        t = y / ALTO
        c = tuple(round(a + (b - a) * t) for a, b in zip(FONDO_ARRIBA, FONDO_ABAJO))
        d.line([(0, y), (ANCHO, y)], fill=c)
    return img


def redondear(img: Image.Image, radio: int) -> Image.Image:
    mascara = Image.new('L', img.size, 0)
    ImageDraw.Draw(mascara).rounded_rectangle([0, 0, *img.size], radio, fill=255)
    out = img.convert('RGBA')
    out.putalpha(mascara)
    return out


def componer(archivo: str, titular: str, bajada: str, zonas, n: int) -> None:
    captura = Image.open(SUBIDAS / archivo).convert('RGB')
    for x0, y0, x1, y1 in zonas:
        trozo = captura.crop((x0, y0, x1, y1)).filter(ImageFilter.GaussianBlur(22))
        captura.paste(trozo, (x0, y0))

    lienzo = degradado()
    d = ImageDraw.Draw(lienzo)
    f_tit = ImageFont.truetype(str(FUENTES / 'Sora-ExtraBold.ttf'), 104)
    f_baj = ImageFont.truetype(str(FUENTES / 'Inter-Medium.ttf'), 50)

    y = 150
    for linea in titular.split('\n'):
        w = d.textlength(linea, font=f_tit)
        d.text(((ANCHO - w) / 2, y), linea, font=f_tit, fill='white')
        y += 122
    y += 18
    w = d.textlength(bajada, font=f_baj)
    d.text(((ANCHO - w) / 2, y), bajada, font=f_baj, fill=VERDE)

    # La pantalla: lo más grande que quepa bajo el texto, centrada.
    arriba = y + 110
    alto_disp = ALTO - arriba - 90
    escala = alto_disp / captura.height
    w_cap, h_cap = round(captura.width * escala), alto_disp
    pantalla = redondear(captura.resize((w_cap, h_cap), Image.LANCZOS), 70)

    sombra = Image.new('RGBA', (w_cap + 160, h_cap + 160), (0, 0, 0, 0))
    ImageDraw.Draw(sombra).rounded_rectangle(
        [80, 100, 80 + w_cap, 100 + h_cap], 70, fill=(0, 0, 0, 170))
    sombra = sombra.filter(ImageFilter.GaussianBlur(40))
    x = (ANCHO - w_cap) // 2
    lienzo.paste(sombra, (x - 80, arriba - 80), sombra)
    # Marco fino de vidrio alrededor de la pantalla.
    marco = Image.new('RGBA', (w_cap + 16, h_cap + 16), (0, 0, 0, 0))
    ImageDraw.Draw(marco).rounded_rectangle(
        [0, 0, w_cap + 15, h_cap + 15], 78, outline=(255, 255, 255, 60), width=6)
    lienzo.paste(marco, (x - 8, arriba - 8), marco)
    lienzo.paste(pantalla, (x, arriba), pantalla)

    destino = SALIDA / f'{n}-cliente-1290x2796.png'
    lienzo.save(destino, optimize=True)
    print(destino, lienzo.size)


if __name__ == '__main__':
    SALIDA.mkdir(parents=True, exist_ok=True)
    for i, (a, t, b, z) in enumerate(CAPTURAS, start=1):
        componer(a, t, b, z, i)
