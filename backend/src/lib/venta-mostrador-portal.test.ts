// Las cuentas del portal que no pueden separarse de las del servidor.
import { describe, expect, it } from 'vitest';
import { conUnidad, leerCantidad, vendeFracciones as enPortal } from '../../../app/negocio/cantidad';
import {
  cambioDe, faltaElegir, pideElegir, precioDe, subtotalDe, sumar, type ProductoVenta,
} from '../../../app/negocio/venta-mostrador';
import { htmlDelTiquete } from '../../../app/negocio/tiquete';
import { PERFIL_CATALOGO } from '../../../app/negocio/perfil-catalogo';
import { PLANTILLAS } from '../../../app/negocio/plantillas-opciones';
import { vendeFracciones } from './inventario';

const cerveza: ProductoVenta = {
  id: 'c', nombre: 'Cerveza', precio: 3000, seccion: 'Cervezas', codigo: '770', imageUrl: null, unidad: 'unidad', stock: 20,
  grupos: [{ id: 'g', name: 'Presentación', required: true, minSelect: 1, maxSelect: 1, options: [
    { id: 'u', name: 'Unidad', priceDelta: 0, isAvailable: true },
    { id: 's', name: 'Six pack', priceDelta: 14000, isAvailable: true },
  ] }],
};

describe('las cantidades del portal', () => {
  it('parte lo mismo que el servidor, en todas las unidades que ofrece', () => {
    const unidades = new Set(Object.values(PERFIL_CATALOGO).flatMap((p) => [...p.unidades]));
    for (const u of unidades) expect([u, enPortal(u)]).toEqual([u, vendeFracciones(u)]);
  });
  it('lee la coma, y «1.500» son mil quinientos', () => {
    expect(leerCantidad('1,5')).toBe(1.5);
    expect(leerCantidad('1.500')).toBe(1500);
    expect(leerCantidad('')).toBeNull();
    expect(leerCantidad('abc')).toBeNull();
  });
  it('escribe la unidad en plural', () => {
    expect(conUnidad(12.5, 'libra')).toBe('12,5 libras');
    expect(conUnidad(1, 'libra')).toBe('1 libra');
    expect(conUnidad(3, 'kg')).toBe('3 kg');
    expect(conUnidad(3, 'unidad')).toBe('3');
  });
});

describe('la venta en el local', () => {
  it('pregunta la presentación antes de sumar', () => {
    expect(pideElegir(cerveza)).toBe(true);
    expect(faltaElegir(cerveza, [])).toBe('Presentación');
    expect(faltaElegir(cerveza, ['s'])).toBeNull();
    expect(precioDe(cerveza, ['s'])).toBe(17000);
  });
  it('lo mismo dos veces sube la cantidad; otra presentación va aparte', () => {
    let l = sumar(sumar([], cerveza, ['s']), cerveza, ['s']);
    expect(l).toHaveLength(1);
    expect(subtotalDe(l[0]!)).toBe(34000);
    l = sumar(l, cerveza, ['u']);
    expect(l).toHaveLength(2);
  });
  it('el cambio solo sale si alcanza', () => {
    expect(cambioDe(17000, 20000)).toBe(3000);
    expect(cambioDe(17000, 17000)).toBe(0);
    expect(cambioDe(17000, 10000)).toBeNull();
    expect(cambioDe(17000, null)).toBeNull();
  });
  it('el comprobante dice que no es factura, con decimales y descuento', () => {
    const h = htmlDelTiquete({
      titulo: 'COMPROBANTE', encabezado: 'Licorera', negocio: 'Gracias', ref: 'VL-1', total: 29000, descuento: 1000,
      lineas: [{ cantidad: 1.5, nombre: 'Lomo', subtotal: 30000 }],
    });
    expect(h).toContain('>1,5<');
    expect(h).toContain('<h1>Licorera</h1>');
    expect(h).toContain('-$1.000');
    expect(h).toContain('no es factura');
  });
  it('la plantilla del six pack ya trae las seis unidades', () => {
    const six = PLANTILLAS.liquor.flatMap((p) => p.grupo.options).find((o) => o.name === 'Six pack');
    expect(six?.stockUnits).toBe(6);
  });
});
