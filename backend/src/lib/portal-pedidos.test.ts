/**
 * El tablero de pedidos y el tiquete del portal del negocio.
 *
 * Vive aquí por lo de siempre: el portal no tiene corredor de pruebas y estas
 * piezas son TypeScript puro.
 */
import { describe, expect, it } from 'vitest';
import {
  coincide, columnaDe, diaColombia, nombreDelDia, porDia, repartir, resumenDeHoy, seccionDe,
} from '../../../app/negocio/tablero-pedidos';
import {
  TIQUETE_POR_DEFECTO, destinoDelTiquete, htmlDelTiquete, leerPreferencias,
} from '../../../app/negocio/tiquete';
import { PERFIL_OPERACION, operacionDe } from '../../../app/negocio/perfil-operacion';
import { PERFIL_CATALOGO, TIPOS_DE_LOCAL } from '../../../app/negocio/perfil-catalogo';
import { PLANTILLAS } from '../../../app/negocio/plantillas-opciones';
import { nombreEstadoPedido } from './estado-pedido';
import { BUSINESS_CATEGORIES } from '../types';
import { $Enums } from '@prisma/client';

const p = (status: string, extra: object = {}) =>
  ({ status, createdAt: '2026-12-22T15:00:00Z', subtotal: 10_000, ...extra });

describe('en qué sección va cada pedido', () => {
  it('lo que salió del local deja de estar en curso; lo terminado va aparte', () => {
    expect(['pending', 'preparing', 'driverToPickup', 'atPickup'].map((s) => seccionDe(p(s))))
      .toEqual(['curso', 'curso', 'curso', 'curso']);
    expect(seccionDe(p('inTransit'))).toBe('camino');
    expect(seccionDe(p('delivered'))).toBe('terminados');
    expect(seccionDe(p('cancelled'))).toBe('terminados');
  });

  it('un estado desconocido se queda A LA VISTA', () => {
    expect(seccionDe(p('loQueSea'))).toBe('curso');
  });

  it('todos los estados del servidor caen donde deben: solo dos son terminados', () => {
    const nombres = Object.values($Enums.OrderStatus).map((s) => nombreEstadoPedido(s));
    expect(nombres.filter((s) => seccionDe(p(s)) === 'terminados').sort()).toEqual(['cancelled', 'delivered']);
    expect(nombres.filter((s) => seccionDe(p(s)) === 'camino').sort())
      .toEqual(['atDestinationHub', 'inIntercityTransit', 'inTransit']);
  });

  it('las tres columnas', () => {
    expect(columnaDe(p('pending'))).toBe('nuevos');
    expect(columnaDe(p('preparing'))).toBe('haciendo');
    expect(columnaDe(p('driverToPickup'))).toBe('haciendo');
    expect(columnaDe(p('preparing', { readyAt: '2026-12-22T15:20:00Z' }))).toBe('listos');
    expect(columnaDe(p('atPickup'))).toBe('listos');
  });

  it('lo que espera va del más viejo al más nuevo; lo terminado, al revés', () => {
    const a = p('pending', { id: 'viejo', createdAt: '2026-12-22T14:00:00Z' });
    const b = p('pending', { id: 'nuevo', createdAt: '2026-12-22T15:00:00Z' });
    expect(repartir([b, a]).curso.nuevos).toEqual([a, b]);
    const c = p('delivered', { deliveredAt: '2026-12-22T14:00:00Z' });
    const d = p('delivered', { deliveredAt: '2026-12-22T16:00:00Z' });
    expect(repartir([c, d]).terminados).toEqual([d, c]);
  });
});

describe('lo de hoy, en hora de Colombia', () => {
  const ahora = new Date('2026-12-23T03:00:00Z'); // 10 p. m. del 22
  it('un pedido de las 9 de la noche es de HOY aunque en UTC ya sea mañana', () => {
    expect(diaColombia('2026-12-23T02:00:00Z')).toBe('2026-12-22');
    expect(nombreDelDia('2026-12-22', ahora)).toBe('Hoy');
    expect(nombreDelDia('2026-12-21', ahora)).toBe('Ayer');
    expect(nombreDelDia('2026-12-19', ahora)).toContain('19 de diciembre');
  });
  it('cuenta lo entregado hoy, sin domicilio y con la promoción restada', () => {
    const hoy = { deliveredAt: '2026-12-23T02:00:00Z', subtotal: 30_000, promoDiscount: 6_000 };
    const ayer = { deliveredAt: '2026-12-22T02:00:00Z' };
    expect(resumenDeHoy([p('delivered', hoy), p('delivered', ayer), p('cancelled', hoy), p('inTransit', hoy)], ahora))
      .toEqual({ entregados: 1, vendido: 24_000 });
  });
  it('agrupa por día sin perder ninguno', () => {
    const g = porDia([p('delivered', { deliveredAt: '2026-12-23T02:00:00Z' }), p('delivered', { deliveredAt: '2026-12-22T02:00:00Z' })]);
    expect(g.map((x) => x.dia)).toEqual(['2026-12-22', '2026-12-21']);
  });
});

describe('buscar en los terminados', () => {
  const o = { orderRef: 'NX-83L979', deliveryAddress: 'Cra. 9 # 7-88', cliente: 'Andrés', items: [{ productName: 'Limón' }] };
  it('sin tildes y en cualquier orden', () => {
    expect(coincide(o, 'limon andres')).toBe(true);
    expect(coincide(o, '83l979')).toBe(true);
    expect(coincide(o, 'pizza')).toBe(false);
    expect(coincide(o, '')).toBe(true);
  });
});

describe('el tiquete', () => {
  const base = { titulo: 'COCINA', negocio: 'BETO', ref: 'NX-1', lineas: [{ cantidad: 2, nombre: 'Arepa', nota: 'sin <b>ají</b>' }] };
  it('dice a dónde va, grande', () => {
    expect(destinoDelTiquete({ modo: 'DINE_IN', mesa: '7' })).toBe('MESA 7');
    expect(destinoDelTiquete({ modo: 'TAKEAWAY' })).toBe('PARA LLEVAR');
    expect(destinoDelTiquete({})).toBe('DOMICILIO');
  });
  it('lo que escribe el cliente no puede romper el papel', () => {
    const h = htmlDelTiquete(base);
    expect(h).toContain('sin &lt;b&gt;ají&lt;/b&gt;');
    expect(h).not.toContain('<b>ají</b>');
  });
  it('sin precios no imprime ninguno; con licor, avisa', () => {
    expect(htmlDelTiquete(base)).not.toContain('$');
    expect(htmlDelTiquete({ ...base, total: 5000 })).toContain('$5.000');
    expect(htmlDelTiquete({ ...base, llevaLicor: true })).toContain('PEDIR CÉDULA');
    expect(htmlDelTiquete(base)).not.toContain('CÉDULA');
  });
  it('el papel mide lo que se eligió y nunca se llama factura', () => {
    expect(htmlDelTiquete(base, 58)).toContain('size:58mm');
    expect(htmlDelTiquete(base)).toContain('no es factura');
  });
  it('unas preferencias rotas no dejan sin imprimir', () => {
    expect(leerPreferencias('{mal')).toEqual(TIQUETE_POR_DEFECTO);
    expect(leerPreferencias(null)).toEqual(TIQUETE_POR_DEFECTO);
    expect(leerPreferencias('{"ancho":58,"solo":"entrar","precios":true}')).toEqual({ ancho: 58, solo: 'entrar', precios: true });
  });
});

describe('cada rubro trabaja a su manera', () => {
  it('ningún rubro queda sin decidir', () => {
    for (const tabla of [PERFIL_OPERACION, PERFIL_CATALOGO, PLANTILLAS]) {
      expect(Object.keys(tabla).sort()).toEqual([...BUSINESS_CATEGORIES].sort());
    }
    expect(TIPOS_DE_LOCAL.at(-1)?.value).toBe('other');
  });
  it('solo el restaurante cocina y tiene mesas; los demás alistan', () => {
    for (const c of BUSINESS_CATEGORIES) {
      const op = operacionDe(c);
      expect(op.mesas, c).toBe(c === 'restaurant');
      expect(op.preparar.casillas, c).toBe(c !== 'restaurant');
      if (c !== 'restaurant') expect(JSON.stringify(op).toLowerCase(), c).not.toMatch(/cocina|plancha|plato/);
    }
  });
  it('sin saber el rubro se enseña lo de siempre', () => {
    expect(operacionDe(undefined)).toBe(PERFIL_OPERACION.restaurant);
  });
  it('la carnicería vende por libra y la licorera pregunta por el licor', () => {
    expect(PERFIL_CATALOGO.butcher.unidades[0]).toBe('libra');
    expect(PERFIL_CATALOGO.liquor.preguntaLicor).toBe(true);
    expect(PERFIL_CATALOGO.restaurant.preguntaLicor).toBe(true);
  });
});
