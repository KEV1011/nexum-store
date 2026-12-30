// Las cuentas del equipo no son clientes: con ellas dentro, una tarde de
// pruebas se lee en Métricas como una tarde de ventas.

import { prisma } from '../lib/prisma';

export async function idsDePrueba(): Promise<string[]> {
  return (await prisma.user.findMany({ where: { isTest: true }, select: { id: true } })).map((u) => u.id);
}

export async function marcarDePrueba(id: string, esPrueba: boolean): Promise<boolean> {
  const r = await prisma.user.updateMany({ where: { id, deletedAt: null }, data: { isTest: esPrueba } });
  return r.count > 0;
}

/**
 * Filtro para una columna que puede ser null (un viaje sin cuenta). `notIn` a
 * secas también quitaría esas filas: en SQL, null no está «fuera» de una lista.
 */
export function sinPruebas<C extends string>(campo: C, ids: string[]): { AND?: object[] } {
  return ids.length ? { AND: [{ OR: [{ [campo]: null }, { [campo]: { notIn: ids } }] }] } : {};
}

export function fueraPruebas(ids: string[]): { notIn: string[] } | undefined {
  return ids.length ? { notIn: ids } : undefined;
}
