import { describe, expect, it } from 'vitest';
import { appDe, enlaceDeTienda, origenLimpio, plataformaDe, TIENDAS } from '../../../app/descargar/destino';

// El QR de los afiches: uno solo para iPhone y Android. Vive en `app/` y se
// prueba aquí (como `app/moneda.ts`).

describe('enlace único de descarga', () => {
  it('reconoce iPhone, iPad y Android por el navegador', () => {
    expect(plataformaDe('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15')).toBe('ios');
    expect(plataformaDe('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)')).toBe('ios');
    expect(plataformaDe('Mozilla/5.0 (Linux; Android 14; SM-A145M) AppleWebKit/537.36 Chrome/131 Mobile')).toBe('android');
    expect(plataformaDe('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('otro');
    expect(plataformaDe(null)).toBe('otro');
  });

  it('cada app va a SU ficha en cada tienda', () => {
    expect(enlaceDeTienda('pasajero', 'android', 'taxi')).toContain('id=com.zipa.cliente');
    expect(enlaceDeTienda('conductor', 'android', 'taxi')).toContain('id=com.zipa.conductor');
    expect(enlaceDeTienda('pasajero', 'ios', 'taxi')).toContain(TIENDAS.pasajero.appStore);
    expect(enlaceDeTienda('conductor', 'ios', 'taxi')).toContain(TIENDAS.conductor.appStore);
  });

  it('lleva el origen para medir de qué QR viene cada descarga', () => {
    expect(enlaceDeTienda('pasajero', 'ios', 'local-beto')).toMatch(/\?ct=local-beto$/);
    expect(decodeURIComponent(enlaceDeTienda('pasajero', 'android', 'taxi'))).toContain('utm_source=taxi&utm_medium=qr');
  });

  it('el origen se limpia: va dentro de una URL de tienda', () => {
    expect(origenLimpio('Local BETO!')).toBe('localbeto');
    expect(origenLimpio('')).toBe('qr');
    expect(origenLimpio(undefined)).toBe('qr');
    expect(origenLimpio('a'.repeat(50))).toHaveLength(30);
  });

  it('sin decir la app, es la del pasajero', () => {
    expect(appDe(undefined)).toBe('pasajero');
    expect(appDe('conductor')).toBe('conductor');
    expect(appDe('otra')).toBe('pasajero');
  });
});
