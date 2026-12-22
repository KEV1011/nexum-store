import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import {
  costoPromedio, diasQueAlcanza, estadoDeExistencias, inventarioACsv, resumenDeInventario,
  saneaCantidad, saneaCosto, unidadesPorOpciones, type FilaInventario,
} from './inventario';
import { saneaGrupo } from './texto-opciones';

const fila = (x: Partial<FilaInventario>): FilaInventario => ({
  nombre: 'Arroz', seccion: 'Granos', codigo: null, unidad: 'unidad', precio: 5000,
  stock: 10, minimo: null, costo: 4000, ...x,
});

describe('la cantidad que escribe la persona', () => {
  it('entiende la coma decimal en lo que se vende por peso', () => {
    expect(saneaCantidad('1,5', { unidad: 'libra', producto: 'Lomo' })).toBe(1.5);
  });
  it('no deja media botella', () => {
    expect(() => saneaCantidad('1,5', { unidad: 'unidad', producto: 'Ron' })).toThrow(/número entero/);
    expect(() => saneaCantidad(1.5, { producto: 'Ron' })).toThrow(/número entero/);
  });
  it('vacío no es cero: cero borraría las existencias', () => {
    expect(() => saneaCantidad('', { producto: 'Ron', permiteCero: true })).toThrow(/Escribe la cantidad/);
    expect(saneaCantidad(0, { producto: 'Ron', permiteCero: true })).toBe(0);
    expect(() => saneaCantidad(0, { producto: 'Ron' })).toThrow(/mayor a cero/);
  });
  it('para el cero de más y el negativo', () => {
    expect(() => saneaCantidad(10_000_000, { producto: 'Ron' })).toThrow(/cero de más/);
    expect(() => saneaCantidad(-3, { producto: 'Ron' })).toThrow();
  });
});

describe('el costo', () => {
  it('promedia lo que había con lo que llega', () => {
    expect(costoPromedio(10, 1000, 10, 1200)).toBe(1100);
  });
  it('sin costo anterior o sin existencias, manda el nuevo', () => {
    expect(costoPromedio(10, null, 5, 1200)).toBe(1200);
    expect(costoPromedio(0, 900, 5, 1200)).toBe(1200);
  });
  it('recibir sin decir el costo no lo cambia ni lo pone en cero', () => {
    expect(costoPromedio(10, 1000, 10, null)).toBe(1000);
    expect(saneaCosto('', 'Ron')).toBeNull();
  });
});

describe('qué hay que reponer', () => {
  it('manda el mínimo del dueño y, sin él, el de fábrica', () => {
    expect(estadoDeExistencias(8, 10)).toBe('bajo');
    expect(estadoDeExistencias(2, 1)).toBe('bien');
    expect(estadoDeExistencias(5, null)).toBe('bajo');
    expect(estadoDeExistencias(0, 0)).toBe('agotado');
    expect(estadoDeExistencias(null, 10)).toBe('sin_control');
  });
  it('para cuánto alcanza, solo si se ha vendido', () => {
    expect(diasQueAlcanza(20, 30, 30)).toBe(20);
    // Vendió 50 en diez días contando: son 5 al día, no 50 al mes.
    expect(diasQueAlcanza(20, 50, 10)).toBe(4);
    // Con un día de datos no se predice nada.
    expect(diasQueAlcanza(20, 5, 1)).toBeNull();
    expect(diasQueAlcanza(20, 0, 30)).toBeNull();
  });
});

describe('cuántas unidades saca cada presentación', () => {
  const op = [{ id: 'u' }, { id: 'six', stockUnits: 6 }, { id: 'frio', stockUnits: null }];
  it('el six pack saca seis; sin decir nada, una', () => {
    expect(unidadesPorOpciones(op, ['six', 'frio'])).toBe(6);
    expect(unidadesPorOpciones(op, ['u'])).toBe(1);
    expect(unidadesPorOpciones(op, [])).toBe(1);
  });
  it('se guarda, y lo que no se entiende queda en una', () => {
    const r = saneaGrupo({ name: 'P', options: [
      { name: 'Six', stockUnits: 6 }, { name: 'Media', stockUnits: 0.5 }, { name: 'Mala', stockUnits: -2 },
    ] });
    expect('grupo' in r && r.grupo.options.map((o) => o.stockUnits)).toEqual([6, 0.5, null]);
  });
});

describe('el resumen', () => {
  it('lo que no tiene costo se cuenta aparte, no como si valiera cero', () => {
    const r = resumenDeInventario([fila({}), fila({ costo: null }), fila({ stock: 0 }), fila({ stock: null })]);
    expect(r).toMatchObject({ contados: 3, sinControl: 1, agotados: 1, sinCosto: 1, valorCosto: 40_000, valorVenta: 100_000 });
  });
  it('el Excel lleva punto y coma, coma decimal y no ejecuta fórmulas', () => {
    const csv = inventarioACsv([fila({ nombre: '=HYPERLINK("x")', stock: 1.5 }), fila({ stock: null })]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(';1,5;');
    expect(csv).toContain('No se cuenta');
  });
});

describe('una sola puerta para las existencias', () => {
  function fuentes(dir: string): string[] {
    return readdirSync(dir).flatMap((n) => {
      const r = join(dir, n);
      if (statSync(r).isDirectory()) return fuentes(r);
      return r.endsWith('.ts') && !r.endsWith('.test.ts') ? [r] : [];
    });
  }
  it('nadie suma, resta ni anota existencias fuera de inventario.service', () => {
    const malos = fuentes(join(__dirname, '..')).filter((r) => !r.endsWith('inventario.service.ts')).filter((r) => {
      const s = readFileSync(r, 'utf8');
      return /stock:\s*\{\s*(increment|decrement|set)/.test(s)
        || /stockMovement\.(create|update|delete)/.test(s)
        || /data:\s*\{\s*stock:/.test(s);
    });
    expect(malos).toEqual([]);
  });
});
