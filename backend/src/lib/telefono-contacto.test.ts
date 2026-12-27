import { describe, expect, it } from 'vitest';
import { celularDeContacto, telefonoUtil } from './telefono-contacto';

describe('teléfono de contacto', () => {
  it('normaliza el celular como lo escriba la persona', () => {
    for (const t of ['3001112233', '300 111 2233', '+57 300 111 22 33', '573001112233']) {
      expect(celularDeContacto(t)).toBe('+573001112233');
    }
  });
  it('rechaza lo que no es un celular de aquí', () => {
    for (const t of ['', null, '12345', '6075681234', '30011122334', 'abc']) expect(celularDeContacto(t)).toBeNull();
  });
  it('una cuenta borrada no deja un número marcable', () => {
    expect(telefonoUtil('borrado:cku1234567890')).toBeNull();
    expect(telefonoUtil(null)).toBeNull();
    // Un local puede tener fijo: ese sí se puede marcar.
    expect(telefonoUtil('607 568 1234')).toBe('6075681234');
  });
});
