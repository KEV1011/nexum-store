import { describe, expect, it } from 'vitest';
import { CobroError, datosDePago, estadoDeCobro, inicioDeHoyColombia, validarReporte, bloqueoPorComision, modoCobro, validarPagoAdmin } from './cobro-comision';

// Miércoles 9 de diciembre de 2026, en hora de Colombia (UTC−5).
const a = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 9, h + 5, m));

describe('cobro de la comisión al día siguiente de 8 a 10', () => {
  it('el día empieza a medianoche de Colombia, no de UTC', () => {
    expect(inicioDeHoyColombia(a(23, 30)).toISOString()).toBe('2026-12-09T05:00:00.000Z');
    expect(inicioDeHoyColombia(a(0, 10)).toISOString()).toBe('2026-12-09T05:00:00.000Z');
  });

  it('lo de días anteriores se paga hoy; lo de hoy, mañana', () => {
    const e = estadoDeCobro({ debidoTotal: 9000, debidoAntesDeHoy: 6000, aprobado: 0, reportado: 0, ahora: a(7) });
    expect(e.aPagarHoy).toBe(6000);
    expect(e.acumuladoHoy).toBe(3000);
    expect(e.fase).toBe('antes-de-la-ventana');
  });

  it('las fases según la hora', () => {
    const base = { debidoTotal: 6000, debidoAntesDeHoy: 6000, aprobado: 0, reportado: 0 };
    expect(estadoDeCobro({ ...base, ahora: a(8, 30) }).fase).toBe('ventana-abierta');
    expect(estadoDeCobro({ ...base, ahora: a(9, 59) }).fase).toBe('ventana-abierta');
    expect(estadoDeCobro({ ...base, ahora: a(10) }).fase).toBe('vencida');
  });

  it('lo aprobado paga primero lo más viejo; lo reportado deja «al día» mientras se revisa', () => {
    const e = estadoDeCobro({ debidoTotal: 9000, debidoAntesDeHoy: 6000, aprobado: 6000, reportado: 0, ahora: a(11) });
    expect(e.aPagarHoy).toBe(0);
    expect(e.deudaTotal).toBe(3000);
    expect(e.fase).toBe('al-dia');
    const r = estadoDeCobro({ debidoTotal: 6000, debidoAntesDeHoy: 6000, aprobado: 0, reportado: 6000, ahora: a(11) });
    expect(r.fase).toBe('al-dia');
    expect(r.mensaje).toMatch(/revisando/);
  });

  it('sin deuda no hay nada que pagar', () => {
    const e = estadoDeCobro({ debidoTotal: 0, debidoAntesDeHoy: 0, aprobado: 0, reportado: 0, ahora: a(9) });
    expect(e.fase).toBe('al-dia');
    expect(e.mensaje).toBe('Estás al día con ZIPA.');
  });

  it('valida el reporte: monto, medio, y no más de lo pendiente', () => {
    expect(validarReporte({ amount: '4500', method: 'nequi', deudaTotal: 9000, enRevision: 0 })).toEqual({ monto: 4500, metodo: 'nequi' });
    expect(() => validarReporte({ amount: 0, method: 'nequi', deudaTotal: 9000, enRevision: 0 })).toThrow(CobroError);
    expect(() => validarReporte({ amount: 1000, method: 'efectivo', deudaTotal: 9000, enRevision: 0 })).toThrow(/Bre-B o por Nequi/);
    expect(() => validarReporte({ amount: 90000, method: 'breb', deudaTotal: 9000, enRevision: 0 })).toThrow(/\$9\.000/);
    expect(() => validarReporte({ amount: 1000, method: 'breb', deudaTotal: 9000, enRevision: 9000 })).toThrow(/No tienes/);
  });

  it('los datos de pago de ZIPA por defecto, y por variable', () => {
    expect(datosDePago({})).toEqual({ llaveBreb: '@PLATA3243144665', nequi: '3243144665' });
    expect(datosDePago({ COMISION_NEQUI: '3000000000' }).nequi).toBe('3000000000');
  });

  it('el bloqueo por comisión vencida está apagado por defecto', () => {
    expect(bloqueoPorComision({})).toBe(false);
    expect(bloqueoPorComision({ COMISION_BLOQUEO: 'true' })).toBe(true);
  });

  it('el cobro es manual por defecto mientras arranca el piloto', () => {
    expect(modoCobro({})).toBe('manual');
    expect(modoCobro({ COMISION_COBRO: 'automatico' })).toBe('automatico');
    expect(modoCobro({ COMISION_COBRO: 'cualquier cosa' })).toBe('manual');
  });

  it('en cobro manual nadie queda «vencido»: lo dice como pendiente', () => {
    const e = estadoDeCobro({ debidoTotal: 9000, debidoAntesDeHoy: 7000, aprobado: 0, reportado: 0, ahora: a(15), modo: 'manual' });
    expect(e.fase).toBe('pendiente');
    expect(e.mensaje).toContain('$9.000');
    expect(e.mensaje).toContain('te avisará');
    // Lo de hoy solo también es pendiente (no «se paga mañana de 8 a 10»).
    expect(estadoDeCobro({ debidoTotal: 2000, debidoAntesDeHoy: 0, aprobado: 0, reportado: 0, ahora: a(15), modo: 'manual' }).fase).toBe('pendiente');
    expect(estadoDeCobro({ debidoTotal: 2000, debidoAntesDeHoy: 0, aprobado: 2000, reportado: 0, ahora: a(15), modo: 'manual' }).fase).toBe('al-dia');
  });

  it('el admin registra o perdona hasta lo que debe', () => {
    expect(validarPagoAdmin({ amount: 3000, method: 'condonado', deudaTotal: 5000 })).toEqual({ monto: 3000, metodo: 'condonado' });
    expect(validarPagoAdmin({ amount: '5000', method: 'efectivo', deudaTotal: 5000 }).monto).toBe(5000);
    expect(() => validarPagoAdmin({ amount: 50000, method: 'efectivo', deudaTotal: 5000 })).toThrow(/Debe \$5\.000/);
    expect(() => validarPagoAdmin({ amount: 1000, method: 'regalo', deudaTotal: 5000 })).toThrow(CobroError);
    expect(() => validarPagoAdmin({ amount: 1000, method: 'efectivo', deudaTotal: 0 })).toThrow(/no debe/);
  });
});
