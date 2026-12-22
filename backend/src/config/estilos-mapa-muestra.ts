import { ESTILO_MAPA_OSCURO } from './estilo-mapa';

/**
 * Los dibujos del mapa que se pueden MIRAR en `/geo/muestra/<estilo>/<zoom>`.
 *
 * POR QUÉ. El estilo solo se ve con la llave de Google puesta, o sea en
 * producción. Ajustarlo leyendo el JSON salió mal dos veces: el código decía
 * que las calles eran más claras y en el teléfono no había ni una. Con esto se
 * compara el estilo vigente contra otros sin desplegar uno por uno.
 */
type Estilo = ReadonlyArray<Record<string, unknown>>;

const SUELO = '#1f2429';
const sinBase = ESTILO_MAPA_OSCURO.filter((e) => e['featureType'] || e['elementType'] !== 'geometry');

export const ESTILOS_DE_MUESTRA: Record<string, Estilo> = {
  actual: ESTILO_MAPA_OSCURO,
  /** Sin tocar: enseña qué hay de verdad en cada zoom. */
  google: [],
  /** El suelo se pinta por TIPO y no con una regla para todo. */
  suelo: [
    { featureType: 'landscape', elementType: 'geometry', stylers: [{ color: SUELO }] },
    ...sinBase,
  ],
  /** Las vías con `geometry` completo, sin partir relleno y borde. */
  vias: [
    ...ESTILO_MAPA_OSCURO.filter((e) => !String(e['featureType'] ?? '').startsWith('road')),
    { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#4a5663' }] },
    { featureType: 'road.arterial', elementType: 'geometry', stylers: [{ color: '#5d6b79' }] },
    { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#768696' }] },
    { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#c3ccd4' }] },
    { featureType: 'road', elementType: 'labels.text.stroke', stylers: [{ color: SUELO }] },
  ],
  /** El nocturno de la documentación de Google. */
  nocturno: [
    { elementType: 'geometry', stylers: [{ color: '#242f3e' }] },
    { elementType: 'labels.text.stroke', stylers: [{ color: '#242f3e' }] },
    { elementType: 'labels.text.fill', stylers: [{ color: '#746855' }] },
    { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#38414e' }] },
    { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#212a37' }] },
    { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#746855' }] },
    { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#17263c' }] },
  ],
  /** El mapa claro de Google, invertido: cada cosa conserva su contraste. */
  invertido: [
    { stylers: [{ invert_lightness: true }, { saturation: -70 }, { lightness: 12 }] },
    { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  ],
};

export const ZOOMS_DE_MUESTRA = [13, 14, 15, 16, 17, 18] as const;
