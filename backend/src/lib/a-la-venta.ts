// ── ¿Este producto se le puede ofrecer al cliente ahora? ────────────────────
//
// Hay dos maneras de que un producto se acabe y las dos valen lo mismo para
// quien compra: alguien lo marcó «Agotado», o el inventario llegó a cero.
// Mirando solo la primera, un producto en cero seguía en la app como si
// hubiera y el cliente se enteraba al pagar.
//
// Las dos formas —la función y el filtro de Prisma— dicen lo MISMO: la prueba
// las evalúa sobre los mismos casos. Lo que se enseña y lo que se rechaza en la
// compra salen de aquí.

export interface Vendible {
  isAvailable: boolean;
  /** null = el local no cuenta existencias de este producto. */
  stock: number | null;
}

export function estaALaVenta(p: Vendible): boolean {
  return p.isAvailable && (p.stock === null || p.stock > 0);
}

/** La misma regla como filtro. Usa `AND` para convivir con el `OR` de campañas. */
export function filtroALaVenta() {
  return {
    isAvailable: true,
    AND: [{ OR: [{ stock: null }, { stock: { gt: 0 } }] }],
  };
}

// ── Editar un grupo no puede «reponer» lo que se agotó ──────────────────────
//
// Guardar un grupo borra sus opciones y las vuelve a crear con lo que traiga
// el formulario. El dueño que abrió el editor a las 6 y guarda a las 8 le
// devolvería a la carta el aguacate que la cocina marcó agotado a las 7. El
// editor no cambia la disponibilidad —eso tiene su propio botón—, así que
// manda lo que hay en la base: por id, y si se escribió de nuevo, por nombre.

interface OpcionActual { id: string; name: string; isAvailable: boolean }

const clave = (s: string | undefined) => (s ?? '').trim().toLowerCase();

export function conservarAgotadas<T extends { name: string; isAvailable: boolean }>(
  nuevas: readonly T[],
  enviadas: ReadonlyArray<{ id?: string; name?: string }>,
  actuales: readonly OpcionActual[],
): T[] {
  return nuevas.map((n) => {
    const id = enviadas.find((e) => clave(e.name) === clave(n.name))?.id;
    const era = actuales.find((a) => a.id === id) ?? actuales.find((a) => clave(a.name) === clave(n.name));
    return era ? { ...n, isAvailable: era.isAvailable } : n;
  });
}
