import { describe, expect, it } from 'vitest';
import { cercaDe, esRecogidaACriterio, puntoValido, separarPuntos } from './punto-mandado';

const casa = { lat: 7.3778, lng: -72.6512 };

describe('puntos del mandado (reporte: el local siempre en el Pasaje La Curia)', () => {
  it('«A criterio del mensajero» no es una recogida', () => {
    expect(esRecogidaACriterio('A criterio del mensajero')).toBe(true);
    expect(esRecogidaACriterio('  a criterio del mensajero ')).toBe(true);
    expect(esRecogidaACriterio('Parque principal')).toBe(false);
  });

  // Las apps viejas mandaban el GPS del cliente como recogida.
  it('app vieja + «a criterio»: el punto mandado es el cliente, no un local', () => {
    const p = separarPuntos({ pickupAddress: 'A criterio del mensajero', pickupLat: casa.lat, pickupLng: casa.lng });
    expect(p.recogida).toBeNull();
    expect(p.cliente).toEqual(casa);
  });

  it('una recogida elegida en el mapa se respeta', () => {
    const p = separarPuntos({ pickupAddress: 'Droguería X', pickupLat: 7.37, pickupLng: -72.64 });
    expect(p.recogida).toEqual({ lat: 7.37, lng: -72.64 });
  });

  it('(0,0) y valores raros no son un punto', () => {
    expect(puntoValido(0, 0)).toBeNull();
    expect(puntoValido('7', -72)).toBeNull();
    expect(puntoValido(95, -72)).toBeNull();
    expect(puntoValido(7.37, -72.64)).toEqual({ lat: 7.37, lng: -72.64 });
  });

  // «Parque Principal» existe en todos los pueblos.
  it('lo geocodificado se descarta si cae lejos del cliente o sin referencia', () => {
    expect(cercaDe({ lat: 7.3757, lng: -72.6479 }, casa)).not.toBeNull();
    expect(cercaDe({ lat: 4.711, lng: -74.072 }, casa)).toBeNull(); // Bogotá
    expect(cercaDe({ lat: 7.3757, lng: -72.6479 }, null)).toBeNull();
  });
});
