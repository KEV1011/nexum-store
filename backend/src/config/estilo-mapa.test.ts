import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, it, expect } from 'vitest';
import { ESTILO_MAPA_OSCURO } from './estilo-mapa';
import { ESTILOS_DE_MUESTRA } from './estilos-mapa-muestra';
import { VERSION_MAPA } from '../services/geo.service';

/**
 * El estilo del mapa es un JSON que viaja a Google al abrir la sesión de
 * teselas. Si algo ahí está mal, Google rechaza la sesión, `/geo/tile` falla y
 * las apps caen a OpenStreetMap **sin decir nada**: el mapa se ve, solo que
 * claro y sin que nadie sepa por qué. Estas pruebas cubren esa clase de fallo,
 * y de paso fijan las decisiones de legibilidad para que un retoque futuro no
 * las deshaga sin darse cuenta.
 */

type Styler = Record<string, unknown>;

function colorDe(
  filtro: (e: Record<string, unknown>) => boolean,
): string | undefined {
  const entrada = ESTILO_MAPA_OSCURO.find(filtro);
  const stylers = entrada?.['stylers'] as Styler[] | undefined;
  return stylers?.map((s) => s['color']).find((c): c is string => typeof c === 'string');
}

/** Luminosidad percibida 0-255 (fórmula de Rec. 601). */
function brillo(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

describe('estilo oscuro del mapa', () => {
  it('es JSON serializable sin pérdidas', () => {
    const texto = JSON.stringify(ESTILO_MAPA_OSCURO);
    expect(JSON.parse(texto)).toEqual(JSON.parse(JSON.stringify(ESTILO_MAPA_OSCURO)));
  });

  it('toda entrada lleva stylers y al menos un selector', () => {
    for (const e of ESTILO_MAPA_OSCURO) {
      expect(Array.isArray(e['stylers']), JSON.stringify(e)).toBe(true);
      expect((e['stylers'] as unknown[]).length, JSON.stringify(e)).toBeGreaterThan(0);
      const tieneSelector = 'featureType' in e || 'elementType' in e;
      expect(tieneSelector, JSON.stringify(e)).toBe(true);
    }
  });

  it('todos los colores son #rrggbb', () => {
    for (const e of ESTILO_MAPA_OSCURO) {
      for (const s of e['stylers'] as Styler[]) {
        const c = s['color'];
        if (c === undefined) continue;
        expect(typeof c).toBe('string');
        expect(c as string).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
  });

  it('solo usa stylers que Google entiende', () => {
    const validos = new Set([
      'color', 'visibility', 'weight', 'saturation', 'lightness', 'gamma',
      'hue', 'invert_lightness',
    ]);
    for (const e of ESTILO_MAPA_OSCURO) {
      for (const s of e['stylers'] as Styler[]) {
        for (const k of Object.keys(s)) {
          expect(validos.has(k), `styler desconocido: ${k}`).toBe(true);
        }
      }
    }
  });

  // ── Las decisiones de legibilidad, fijadas ──────────────────────────────────

  it('el suelo es oscuro pero no negro puro', () => {
    const suelo = colorDe((e) => e['elementType'] === 'geometry' && !e['featureType']);
    expect(suelo).toBeDefined();
    const b = brillo(suelo!);
    // Sobre negro puro no se distingue la sombra del vehículo ni la ruta.
    expect(b).toBeGreaterThan(10);
    expect(b).toBeLessThan(80);
  });

  it('las vías son MÁS CLARAS que el suelo, y en tres niveles', () => {
    const suelo = brillo(colorDe((e) => e['elementType'] === 'geometry' && !e['featureType'])!);
    const via = (tipo: string) =>
      brillo(colorDe((e) => e['featureType'] === tipo && e['elementType'] === 'geometry')!);

    const autopista = via('road.highway');
    const arteria = via('road.arterial');
    // Las locales no llevan regla propia: son la general.
    const local = via('road');

    expect(local).toBeGreaterThan(suelo);
    expect(arteria).toBeGreaterThan(local);
    expect(autopista).toBeGreaterThan(arteria);
    // «Más clara» no bastaba: con 17 puntos de diferencia pasaba esta prueba y
    // en el teléfono no se veía ni una calle.
    // Y con 40, tampoco del todo: con 65 se lee a zoom 14-18 (visto en teselas).
    expect(local - suelo).toBeGreaterThan(65);
  });

  it('ninguna vía lleva un borde de otro color', () => {
    // El borde oscuro se comía la mitad del ancho de la calle a zoom 15-17.
    const conBorde = ESTILO_MAPA_OSCURO.filter((e) =>
      String(e['featureType'] ?? '').startsWith('road') && String(e['elementType']).startsWith('geometry.'));
    expect(conBorde).toEqual([]);
  });

  it('de cerca, la cuadra se distingue del suelo y de la calle', () => {
    const suelo = brillo(colorDe((e) => e['elementType'] === 'geometry' && !e['featureType'])!);
    const cuadra = brillo(
      colorDe((e) => e['featureType'] === 'landscape.man_made' && e['elementType'] === 'geometry.fill')!,
    );
    const calle = brillo(
      colorDe((e) => e['featureType'] === 'road' && e['elementType'] === 'geometry')!,
    );
    expect(cuadra).toBeGreaterThan(suelo);
    expect(calle).toBeGreaterThan(cuadra);
  });

  it('los lugares conocidos se ven: nadie apaga los puntos de interés', () => {
    const apagado = ESTILO_MAPA_OSCURO.some(
      (e) =>
        String(e['featureType'] ?? '').startsWith('poi') &&
        (e['stylers'] as Styler[]).some((s) => s['visibility'] === 'off'),
    );
    expect(apagado).toBe(false);
  });

  it('el agua es más oscura que el suelo', () => {
    const suelo = brillo(colorDe((e) => e['elementType'] === 'geometry' && !e['featureType'])!);
    const agua = brillo(
      colorDe((e) => e['featureType'] === 'water' && e['elementType'] === 'geometry')!,
    );
    expect(agua).toBeLessThan(suelo);
  });

  it('el texto contrasta contra el suelo', () => {
    const suelo = brillo(colorDe((e) => e['elementType'] === 'geometry' && !e['featureType'])!);
    const texto = brillo(colorDe((e) => e['elementType'] === 'labels.text.fill')!);
    // Un mapa oscuro con nombres ilegibles es bonito y no sirve para llegar.
    expect(texto - suelo).toBeGreaterThan(60);
  });

  it('no apaga las etiquetas de texto', () => {
    const apagaTexto = ESTILO_MAPA_OSCURO.some(
      (e) =>
        String(e['elementType'] ?? '').startsWith('labels.text') &&
        (e['stylers'] as Styler[]).some((s) => s['visibility'] === 'off'),
    );
    expect(apagaTexto).toBe(false);
  });
});

describe('la muestra y la versión del dibujo', () => {
  it('«actual» es el estilo que ven las apps, no una copia', () => {
    expect(ESTILOS_DE_MUESTRA['actual']).toBe(ESTILO_MAPA_OSCURO);
  });
  it('la versión sale del estilo: otro estilo, otra versión', () => {
    expect(VERSION_MAPA).toMatch(/^[0-9a-f]{8}$/);
  });
  it('las dos apps usan la versión del servidor', () => {
    for (const app of ['AppCliente', 'AppTransport']) {
      const f = readFileSync(join(__dirname, `../../../${app}/lib/shared/widgets/google_map_tiles.dart`), 'utf8');
      expect(f).toContain("data?['version']");
      expect(f).toContain('v=${pase.version}');
    }
  });
});
