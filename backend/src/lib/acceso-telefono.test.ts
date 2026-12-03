import { describe, expect, it } from 'vitest';
import { modoTelefonoCliente, telefonoClienteActivo } from './acceso-telefono';

describe('ingreso con número en la app del pasajero', () => {
  it('sin Twilio y sin decir nada, APAGADO: el SMS no llegaría', () => {
    expect(telefonoClienteActivo(undefined, false)).toBe(false);
    expect(telefonoClienteActivo('auto', false)).toBe(false);
    expect(modoTelefonoCliente('', false)).toBe('apagado');
  });

  it('con Twilio vuelve solo, sin tocar la app', () => {
    expect(telefonoClienteActivo(undefined, true)).toBe(true);
    expect(modoTelefonoCliente(undefined, true)).toBe('sms');
  });

  it('se puede forzar en los dos sentidos', () => {
    expect(modoTelefonoCliente('on', false)).toBe('encendido');
    expect(modoTelefonoCliente(' ON ', false)).toBe('encendido');
    expect(modoTelefonoCliente('off', true)).toBe('apagado');
    expect(modoTelefonoCliente('false', true)).toBe('apagado');
  });

  it('un valor ilegible se trata como «auto», nunca enciende a ciegas', () => {
    expect(modoTelefonoCliente('quizás', false)).toBe('apagado');
    expect(modoTelefonoCliente('quizás', true)).toBe('sms');
  });
});
