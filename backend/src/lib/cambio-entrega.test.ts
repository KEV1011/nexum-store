import { describe, expect, it } from 'vitest';
import { domicilioTrasCambio, motivoParaNoCambiarEntrega } from './cambio-entrega';

describe('cambiar a dónde se entrega', () => {
  it('se puede hasta que el repartidor sale con el pedido', () => {
    for (const s of ['PENDING', 'PREPARING', 'AT_PICKUP']) expect(motivoParaNoCambiarEntrega('order', s)).toBeNull();
    for (const s of ['SEARCHING', 'ACCEPTED', 'SHOPPING']) expect(motivoParaNoCambiarEntrega('errand', s)).toBeNull();
    expect(motivoParaNoCambiarEntrega('order', 'IN_TRANSIT')).toMatch(/chat/);
    expect(motivoParaNoCambiarEntrega('errand', 'ON_THE_WAY')).toMatch(/chat/);
    expect(motivoParaNoCambiarEntrega('errand', 'DELIVERED')).toMatch(/cerrado/);
  });

  it('con repartidor el domicilio no baja; sin él es el de la dirección nueva', () => {
    expect(domicilioTrasCambio(6000, 5000, true)).toBe(6000);
    expect(domicilioTrasCambio(5000, 8000, true)).toBe(8000);
    expect(domicilioTrasCambio(6000, 5000, false)).toBe(5000);
  });
});
