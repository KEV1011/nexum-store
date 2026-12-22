// «Hawaiano» puede ser pizza, panzerotti o hamburguesa, y en la carta lo dice
// la SECCIÓN, no el nombre. El repartidor solo recibía el nombre: tenía que
// escribirle al cliente o buscar la carta para saber qué pedir en el mostrador.

const sinTildes = (s: string): string =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Secciones que no dicen qué es el plato. */
const GENERICAS = new Set([
  'general', 'especial', 'especiales', 'especialidades', 'menu', 'carta', 'productos', 'otros',
  'otro', 'varios', 'promociones', 'promocion', 'promos', 'destacados', 'recomendados',
  // «Gaseosa 1.5 L» ya se entiende sola.
  'bebida', 'bebidas',
  'tradicional', 'tradicionales', 'clasicos', 'clasicas', 'platos', 'de la casa',
]);

/** Raíz corta para comparar «Hamburguesas» con «Hamburguesa». */
const raiz = (p: string): string => p.replace(/(es|s)$/, '');

export function nombreConTipo(nombre: string, seccion: string | null | undefined): string {
  const tipo = (seccion ?? '').replace(/\s+/g, ' ').trim();
  if (!tipo || GENERICAS.has(sinTildes(tipo))) return nombre;
  const palabras = (t: string): string[] =>
    sinTildes(t).split(/[^a-z0-9ñ]+/).filter((p) => p.length > 3).map(raiz);
  const delNombre = new Set(palabras(nombre));
  // «Pizza hawaiana» en la sección PIZZAS ya lo dice.
  if (palabras(tipo).some((p) => delNombre.has(p))) return nombre;
  const legible = tipo === tipo.toUpperCase()
    ? tipo.charAt(0) + tipo.slice(1).toLowerCase()
    : tipo;
  return `${legible} · ${nombre}`;
}
