import { ESTILO_MAPA_OSCURO } from './estilo-mapa';

/**
 * Los dibujos del mapa que se pueden MIRAR en `/geo/muestra/<estilo>/<zoom>`.
 *
 * POR QUÉ. El estilo solo se ve con la llave de Google puesta, o sea en
 * producción. Ajustarlo leyendo el JSON salió mal dos veces: el código decía
 * que las calles eran más claras y en el teléfono no había ni una. Con esto se
 * mira el resultado, y para comparar alternativas basta añadirlas aquí.
 */
type Estilo = ReadonlyArray<Record<string, unknown>>;

export const ESTILOS_DE_MUESTRA: Record<string, Estilo> = {
  /** El que ven las apps. */
  actual: ESTILO_MAPA_OSCURO,
  /** Sin tocar: enseña qué hay de verdad en cada zoom. */
  google: [],
};

export const ZOOMS_DE_MUESTRA = [13, 14, 15, 16, 17, 18] as const;
