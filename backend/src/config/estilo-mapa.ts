/**
 * Estilo OSCURO del mapa (el aspecto tipo Uber/DiDi de noche).
 *
 * Va en `createSession` de Map Tiles API, que acepta el mismo formato JSON de
 * estilos que Google Maps. Como TODOS los mapas —los ocho de las dos apps y el
 * de la torre de control del portal— piden sus teselas a `/geo/tile`, cambiarlo
 * aquí los oscurece a la vez y no hay forma de que uno se quede claro.
 *
 * Criterios del estilo, que no son de gusto sino de legibilidad sobre un mapa
 * de reparto:
 *
 * - El suelo es gris muy oscuro, no negro: sobre negro puro no se distingue la
 *   sombra del vehículo ni el trazo de la ruta.
 * - Las vías van MÁS CLARAS que el suelo y en tres niveles (autopista, arteria,
 *   local). Es lo único que el conductor necesita leer de reojo.
 * - El agua es más oscura que el suelo, para que el río de Pamplona no compita
 *   con las calles.
 * - Los puntos de interés SÍ se ven, apagados: en un pueblo la gente se ubica
 *   por «el hospital» o «la plazuela», no por la nomenclatura. Se apagaban del
 *   todo y el selector de dirección era un fondo liso sin una sola referencia.
 *   Google decide cuántos caben según el zoom, así que no tapan las calles.
 * - Los tonos se eligieron MIRANDO teselas reales de Pamplona a zoom 14-18
 *   (`/geo/muestra/actual/16`), no leyendo este archivo: leyéndolo se dio por
 *   bueno dos veces un mapa en el que casi no se veían las calles. Al cambiar
 *   algo aquí, desplegar y mirar la muestra.
 * - Se conservan las etiquetas de calles y localidades. Un mapa oscuro sin
 *   nombres es bonito y no sirve para llegar a ninguna parte.
 */
export const ESTILO_MAPA_OSCURO: ReadonlyArray<Record<string, unknown>> = [
  // Base: todo el suelo y todo el texto.
  { elementType: 'geometry', stylers: [{ color: '#1f2429' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#9aa4ad' }] },
  // El halo del texto en el color del suelo: así el nombre se lee encima de
  // cualquier cosa sin dibujar un recuadro.
  { elementType: 'labels.text.stroke', stylers: [{ color: '#1f2429' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },

  // Manzanas y edificios: apenas más claros que el suelo, para que de cerca
  // se vea la forma de la cuadra.
  {
    featureType: 'landscape.man_made',
    elementType: 'geometry.fill',
    stylers: [{ color: '#282f36' }],
  },
  {
    featureType: 'landscape.man_made',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#363f48' }],
  },

  // Puntos de interés: nombre e icono, en tono apagado.
  { featureType: 'poi', elementType: 'geometry', stylers: [{ color: '#262d34' }] },
  { featureType: 'poi', elementType: 'labels.text.fill', stylers: [{ color: '#b9a77c' }] },
  { featureType: 'poi', elementType: 'labels.icon', stylers: [{ visibility: 'on' }] },
  {
    featureType: 'poi.park',
    elementType: 'geometry',
    stylers: [{ color: '#23332a' }],
  },

  // Vías, con `geometry` COMPLETO (relleno y borde del mismo color). Con un
  // borde oscuro aparte, a zoom 15-17 el borde se comía la mitad del ancho y la
  // calle local quedaba en un hilo casi del color del suelo.
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#66747f' }] },
  { featureType: 'road.arterial', elementType: 'geometry', stylers: [{ color: '#7a8996' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#93a3b1' }] },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#e3e9ee' }] },

  // Tránsito y agua.
  {
    featureType: 'transit',
    elementType: 'geometry',
    stylers: [{ color: '#2a3138' }],
  },
  {
    featureType: 'water',
    elementType: 'geometry',
    stylers: [{ color: '#141a1f' }],
  },
  {
    featureType: 'water',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#4d5860' }],
  },

  // Fronteras administrativas, apenas insinuadas.
  {
    featureType: 'administrative',
    elementType: 'geometry',
    stylers: [{ color: '#39424b' }],
  },
  {
    featureType: 'administrative.locality',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#b0b9c1' }],
  },
];
