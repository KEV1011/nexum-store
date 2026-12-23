"""Botellas 3D propias para los tipos de licor de la app cliente.

POR QUÉ SE GENERAN. Fluent Emoji (de donde salen los demás renders) tiene
cerveza, vino, cóctel y champaña, pero ninguna botella de aguardiente, ron,
whisky, vodka, tequila o ginebra: esas seis se habrían visto iguales o con un
dibujo que no es. Y una botella de marca no se puede usar.

CÓMO. Una botella es un sólido de revolución: con su perfil (radio a cada
altura) se calcula la normal de cada punto y se ilumina. La luz viene de arriba
a la izquierda y el brillo es suave, como en Fluent, para que al lado de sus
vasos se lean del mismo juego. Las etiquetas no llevan texto ni marca.

Lo usa `procesar-ilustraciones-3d.py --licor`, donde una pieza que empieza por
«@» sale de aquí.
"""

from __future__ import annotations

import numpy as np
from PIL import Image

# Perfil: (altura de 0 arriba a 1 abajo, radio relativo al alto).
CLASICA = [(0, .050), (.03, .050), (.27, .054), (.33, .075), (.41, .145), (.47, .160), (.96, .160), (.985, .150), (1, .125)]
HOMBRO = [(0, .056), (.03, .056), (.22, .058), (.255, .080), (.29, .150), (.33, .178), (.95, .178), (.985, .165), (1, .140)]
BAJA = [(0, .060), (.03, .060), (.24, .062), (.29, .085), (.35, .175), (.43, .215), (.94, .205), (.98, .190), (1, .160)]
ALTA = [(0, .048), (.03, .048), (.30, .050), (.38, .070), (.48, .132), (.55, .142), (.96, .142), (.985, .134), (1, .112)]
GORDA = [(0, .058), (.03, .058), (.25, .062), (.33, .110), (.46, .205), (.62, .232), (.80, .222), (.94, .185), (.985, .160), (1, .135)]

# vidrio, tapa, hasta dónde baja la tapa, etiqueta (de, a, color, franja).
BOTELLAS = {
    'aguardiente': dict(perfil=CLASICA, vidrio=(205, 232, 247), tapa=(214, 40, 48), corte=.13,
                        etiqueta=(.55, .84, (248, 250, 252), (28, 92, 190))),
    'ron': dict(perfil=HOMBRO, vidrio=(150, 72, 24), tapa=(52, 34, 28), corte=.12,
                etiqueta=(.46, .80, (246, 226, 184), (176, 42, 36))),
    'whisky': dict(perfil=BAJA, vidrio=(214, 128, 30), tapa=(40, 40, 46), corte=.13,
                   etiqueta=(.50, .80, (42, 42, 50), (226, 178, 74))),
    'vodka': dict(perfil=ALTA, vidrio=(222, 236, 250), tapa=(150, 162, 180), corte=.14,
                  etiqueta=(.60, .85, (36, 86, 200), (240, 246, 255))),
    'tequila': dict(perfil=GORDA, vidrio=(240, 196, 84), tapa=(150, 98, 54), corte=.12,
                    etiqueta=(.53, .78, (252, 246, 228), (46, 140, 78))),
    'ginebra': dict(perfil=HOMBRO, vidrio=(70, 176, 156), tapa=(224, 228, 232), corte=.13,
                    etiqueta=(.47, .77, (244, 250, 248), (24, 104, 96))),
    'crema': dict(perfil=HOMBRO, vidrio=(92, 60, 44), tapa=(200, 164, 92), corte=.13,
                  etiqueta=(.47, .80, (244, 230, 206), (150, 92, 54))),
    'vino': dict(perfil=CLASICA, vidrio=(52, 74, 46), tapa=(140, 26, 48), corte=.22,
                 etiqueta=(.55, .84, (248, 242, 230), (140, 26, 48))),
}


def _suave(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def botella(tipo: str, alto: int = 1400) -> Image.Image:
    e = BOTELLAS[tipo]
    alturas, radios = zip(*e['perfil'])
    ancho = int(alto * (2 * max(radios) + .06))
    yy, xx = np.mgrid[0:alto, 0:ancho].astype(float)
    x = (xx - ancho / 2) / alto
    # Perfil suavizado: una botella no tiene esquinas en el hombro.
    fino = np.interp(np.linspace(0, 1, alto), alturas, radios)
    k = np.hanning(int(alto * .10)); k /= k.sum()
    pad = len(k)
    fino = np.convolve(np.pad(fino, pad, mode='edge'), k, mode='same')[pad:-pad]
    # La boca y la base caen redondeadas.
    y1 = np.linspace(0, 1, alto)
    fino *= np.sqrt(np.clip(1 - (1 - np.clip(y1 / .014, 0, 1)) ** 2, 0, 1)) * .25 + .75
    fino *= np.sqrt(np.clip(1 - np.clip((y1 - .975) / .026, 0, 1) ** 2, 0, 1))
    r = fino[:, None]
    u = np.clip(x / np.maximum(r, 1e-4), -1, 1)
    z = np.sqrt(1 - u * u)
    pend = np.gradient(fino, 1 / alto)[:, None]
    nx, ny, nz = u, -pend * .55, z
    n = np.sqrt(nx * nx + ny * ny + nz * nz)
    nx, ny, nz = nx / n, ny / n, nz / n
    # Vista un poco desde arriba: los bordes horizontales se curvan.
    y = yy / alto - .10 * r * z

    luz = np.array([-.48, -.55, .68]); luz /= np.linalg.norm(luz)
    dif = np.clip(nx * luz[0] + ny * luz[1] + nz * luz[2], 0, 1)
    med = luz + np.array([0, 0, 1]); med /= np.linalg.norm(med)
    esp = np.clip(nx * med[0] + ny * med[1] + nz * med[2], 0, 1)

    def mate(c, piso=.62, brillo=.22):
        c = np.array(c, float) / 255
        s = (piso + (1.08 - piso) * dif)[..., None]
        return c * s + (esp ** 26 * brillo)[..., None]

    # Vidrio: más claro en el centro (la luz lo atraviesa), oscuro en el canto.
    c = np.array(e['vidrio'], float) / 255
    borde = (1 - z) ** 1.7
    vidrio = c * (.80 + .30 * dif[..., None]) + (1 - c) * (.20 * z * (1 - borde))[..., None]
    vidrio = vidrio * (1 - .42 * borde[..., None])
    # Dos reflejos verticales, el sello del vidrio.
    r1 = np.exp(-((u + .60) / .075) ** 2) * .75
    r2 = np.exp(-((u - .74) / .05) ** 2) * .30
    cuerpo = _suave(yy / alto, .05, .12) * (1 - _suave(yy / alto, .90, .96))
    reflejo = ((r1 + r2) * cuerpo)[..., None]
    img = vidrio * (1 - reflejo) + reflejo

    # Etiqueta: envuelve el frente y deja ver el vidrio a los lados.
    a, b, papel, franja = e['etiqueta']
    aa = .003
    enY = _suave(y, a - aa, a + aa) * (1 - _suave(y, b - aa, b + aa))
    ang = np.arcsin(u)
    m = enY * (1 - _suave(np.abs(ang), 1.18, 1.22))
    et = mate(papel, .70, .10)
    f1 = _suave(y, a + .035 - aa, a + .035 + aa) * (1 - _suave(y, a + .062 - aa, a + .062 + aa))
    f2 = _suave(y, b - .062 - aa, b - .062 + aa) * (1 - _suave(y, b - .035 - aa, b - .035 + aa))
    fr = np.clip(f1 + f2, 0, 1)
    # Un medallón en el centro: dice «etiqueta» sin escribir ninguna marca.
    cy = (a + b) / 2
    R = np.max(radios)
    d = np.hypot(ang * R * .95, y - cy)
    rm = (b - a) * .20
    med_ = 1 - _suave(d, rm - .002, rm + .002)
    fr = np.clip(fr + med_, 0, 1)[..., None]
    et = et * (1 - fr) + mate(franja, .70, .14) * fr
    m = m[..., None]
    img = img * (1 - m) + et * m

    # Tapa.
    ct = e['corte']
    t = (1 - _suave(y, ct - aa, ct + aa))[..., None]
    tapa = mate(e['tapa'], .58, .45)
    anillo = (_suave(y, ct - .022, ct - .018) * (1 - _suave(y, ct - .004, ct)))[..., None]
    tapa = tapa * (1 - .22 * anillo)
    img = img * (1 - t) + tapa * t

    # Borde suavizado del recorte.
    alfa = np.clip((r - np.abs(x)) * alto, 0, 1)
    rgba = np.dstack([np.clip(img, 0, 1), alfa])
    return Image.fromarray((rgba * 255).astype('uint8'), 'RGBA')


if __name__ == '__main__':
    import sys
    hoja = Image.new('RGBA', (len(BOTELLAS) * 420, 1000), (242, 243, 245, 255))
    for i, t in enumerate(BOTELLAS):
        b = botella(t).resize((int(botella(t).size[0] * 900 / 1400), 900), Image.LANCZOS)
        hoja.alpha_composite(b, (i * 420 + 210 - b.size[0] // 2, 50))
    hoja.save(sys.argv[1])
