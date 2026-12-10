// Textos de relleno que la app guardaba como si fueran una dirección.
//
// Reporte: al tomar la recogida del GPS, la app del cliente escribía «Mi
// ubicación actual» en el campo y ESO viajaba como dirección: el conductor, la
// reserva y el historial decían «Mi ubicación actual» en vez de la calle. Lo
// mismo con «Punto en el mapa» cuando la búsqueda inversa no respondía.

const GENERICAS = new Set([
  '',
  'mi ubicacion',
  'mi ubicacion actual',
  'tu ubicacion',
  'ubicacion actual',
  'punto en el mapa',
  'punto marcado en el mapa',
  'ubicacion en el mapa',
]);

function sinTildes(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** ¿El texto no dice dónde es (relleno de la app, o vacío)? */
export function esDireccionGenerica(texto: string | null | undefined): boolean {
  return GENERICAS.has(sinTildes((texto ?? '').trim().toLowerCase()).replace(/\s+/g, ' '));
}

/**
 * «Cra. 1 #3 Norte-98, Pamplona, Norte de Santander, Colombia» → «Cra. 1 #3
 * Norte-98, Pamplona». Lo que sobra (departamento, país) no ayuda a nadie a
 * llegar y corta la dirección en la pantalla del conductor.
 */
export function acortarDireccion(formateada: string): string {
  const partes = formateada.split(',').map((p) => p.trim()).filter(Boolean);
  return partes.slice(0, 2).join(', ');
}
