import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { conservarAgotadas, estaALaVenta, filtroALaVenta } from './a-la-venta';
import { filtroProductosVisibles } from './campanas';

const CASOS: Array<[boolean, number | null, boolean]> = [
  [true, null, true], [true, 5, true], [true, 0.5, true],
  [true, 0, false], [true, -2, false], [false, null, false], [false, 5, false],
];

/** Evalúa el filtro de Prisma sobre un producto. */
function cumple(p: { isAvailable: boolean; stock: number | null }): boolean {
  const f = filtroALaVenta();
  return p.isAvailable === f.isAvailable && f.AND.every(({ OR }) => OR.some(({ stock }) =>
    stock === null ? p.stock === null : p.stock !== null && p.stock > stock.gt));
}

describe('qué se le ofrece al cliente', () => {
  it.each(CASOS)('disponible=%s existencias=%s → %s', (isAvailable, stock, espera) => {
    expect(estaALaVenta({ isAvailable, stock })).toBe(espera);
    // La lista y la compra usan formas distintas de la MISMA regla.
    expect(cumple({ isAvailable, stock })).toBe(espera);
  });

  it('convive con el filtro de campañas sin pisarlo', () => {
    const comunes = Object.keys(filtroALaVenta()).filter((k) => k in filtroProductosVisibles());
    expect(comunes).toEqual([]);
  });

  it('nadie más filtra por su cuenta lo que ve el cliente', () => {
    // `isAvailable: true` a secas en una consulta es como vuelve el defecto.
    // Dentro de un `select` sí es legítimo: ahí solo pide la columna.
    for (const f of ['business.service.ts', 'campana.service.ts']) {
      const s = readFileSync(join(__dirname, '../services', f), 'utf8').replace(/select: \{[^}]*\}/g, '');
      expect(s.includes('isAvailable: true'), f).toBe(false);
    }
  });
});

describe('editar un grupo no repone lo agotado', () => {
  const actuales = [
    { id: 'a', name: 'Aguacate', isAvailable: false },
    { id: 'b', name: 'Queso', isAvailable: true },
  ];
  const editar = (enviadas: Array<{ id?: string; name: string }>) =>
    conservarAgotadas(enviadas.map((e) => ({ name: e.name, isAvailable: true })), enviadas, actuales)
      .map((o) => `${o.name}:${o.isAvailable}`);

  it('guardar un formulario abierto antes de que se agotara', () => {
    expect(editar([{ id: 'a', name: 'Aguacate' }, { id: 'b', name: 'Queso' }])).toEqual(['Aguacate:false', 'Queso:true']);
  });
  it('sigue agotado aunque le cambien el nombre', () => {
    expect(editar([{ id: 'a', name: 'Porción de aguacate' }])).toEqual(['Porción de aguacate:false']);
  });
  it('y si se borró y se escribió de nuevo', () => {
    expect(editar([{ name: ' AGUACATE ' }])).toEqual([' AGUACATE :false']);
  });
  it('una opción nueva nace disponible', () => {
    expect(editar([{ name: 'Tocineta' }])).toEqual(['Tocineta:true']);
  });
});
