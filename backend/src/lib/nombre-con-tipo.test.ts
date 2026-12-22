import { describe, expect, it } from 'vitest';
import { nombreConTipo } from './nombre-con-tipo';

describe('el repartidor sabe qué plato es', () => {
  it('el tipo va delante cuando el nombre no lo dice (el pedido de Pieros)', () => {
    expect(nombreConTipo('Hawaiano', 'PANZEROTTIS')).toBe('Panzerottis · Hawaiano');
    expect(nombreConTipo('Ranchera', 'Hamburguesas')).toBe('Hamburguesas · Ranchera');
  });

  it('no lo repite cuando el nombre ya lo dice', () => {
    expect(nombreConTipo('Pizza hawaiana', 'PIZZAS')).toBe('Pizza hawaiana');
    expect(nombreConTipo('Hamburguesa doble', 'Hamburguesas Artesanales')).toBe('Hamburguesa doble');
    expect(nombreConTipo('Limonada de coco', 'Limonadas')).toBe('Limonada de coco');
  });

  it('una sección que no dice nada no se escribe', () => {
    for (const s of ['General', 'ESPECIALES', 'Menú', '', null, undefined]) {
      expect(nombreConTipo('Hawaiano', s)).toBe('Hawaiano');
    }
  });
});
