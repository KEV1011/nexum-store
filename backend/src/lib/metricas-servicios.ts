// Todo lo que se trabaja en las dos apps, servicio por servicio.
//
// El tablero de métricas solo contaba los VIAJES: un día con veinte domicilios
// y ningún taxi salía en «$0 hoy». Aquí cada servicio tiene su fila con las
// mismas columnas, y la suma es la de toda la operación.
//
// Reglas que impiden que el tablero mienta:
//   - Se cuenta por COHORTE: de lo que se pidió en el período, cuánto se
//     completó, se canceló o se quedó sin conductor. Mezclar lo pedido ayer con
//     lo completado hoy da porcentajes de más del 100 %.
//   - Sin solicitudes no hay porcentaje (null, «—»): un «0 % de éxito» acusaría
//     al despacho de algo que no hizo.
//   - Sin completados no hay ticket promedio (null), en vez de dividir por cero.
//   - Lo que no se puede atribuir a una ciudad va en null, nunca en cero.

export type ClaveServicio =
  | 'taxi' | 'particular' | 'moto' | 'envios'
  | 'domicilios' | 'mesa' | 'mandados'
  | 'intermunicipal' | 'puestos' | 'fletes';

/** En este orden se pintan: primero lo del pasajero, luego comercio, luego ruta. */
export const SERVICIOS: ReadonlyArray<{ clave: ClaveServicio; etiqueta: string }> = [
  { clave: 'taxi', etiqueta: 'Taxi' },
  { clave: 'particular', etiqueta: 'Particular' },
  { clave: 'moto', etiqueta: 'Moto' },
  { clave: 'envios', etiqueta: 'Envíos' },
  { clave: 'domicilios', etiqueta: 'Domicilios de comercios' },
  { clave: 'mesa', etiqueta: 'Pedidos en mesa (QR)' },
  { clave: 'mandados', etiqueta: 'Mandados y compras' },
  { clave: 'intermunicipal', etiqueta: 'Intermunicipal' },
  { clave: 'puestos', etiqueta: 'Viajes por puestos' },
  { clave: 'fletes', etiqueta: 'Fletes de carga' },
];

/** Lo que se suma de cada servicio antes de calcular porcentajes. */
export interface ConteoServicio {
  solicitados: number;
  completados: number;
  cancelados: number;
  /** Cerrados o avisados por falta de conductor (lo que el despacho no cubrió). */
  sinConductor: number;
  /** Abiertos ahora mismo (no terminados), sin importar cuándo se pidieron. */
  enCurso: number;
  /** Lo que pagaron los clientes por lo completado (productos incluidos). */
  valorMovido: number;
  /** Lo que le queda a ZIPA de lo completado (comisión). */
  ingresoZipa: number;
}

export interface FilaServicio extends ConteoServicio {
  clave: ClaveServicio | 'total';
  etiqueta: string;
  /** Completados / solicitados. Null sin solicitudes. */
  exito: number | null;
  /** Valor movido / completados. Null sin completados. */
  ticket: number | null;
  /** True si esta fila no se pudo filtrar por la ciudad elegida. */
  sinPlaza?: boolean;
}

export function conteoVacio(): ConteoServicio {
  return { solicitados: 0, completados: 0, cancelados: 0, sinConductor: 0, enCurso: 0, valorMovido: 0, ingresoZipa: 0 };
}

export function cerrarFila(
  clave: ClaveServicio | 'total',
  etiqueta: string,
  c: ConteoServicio,
  sinPlaza = false,
): FilaServicio {
  return {
    clave,
    etiqueta,
    ...c,
    valorMovido: Math.round(c.valorMovido),
    ingresoZipa: Math.round(c.ingresoZipa),
    exito: c.solicitados > 0 ? Math.round((c.completados / c.solicitados) * 1000) / 10 : null,
    ticket: c.completados > 0 ? Math.round(c.valorMovido / c.completados) : null,
    ...(sinPlaza ? { sinPlaza: true } : {}),
  };
}

/** La fila de toda la operación. Las filas sin plaza no entran (no son de esta ciudad). */
export function totalizar(filas: FilaServicio[]): FilaServicio {
  const t = conteoVacio();
  for (const f of filas) {
    if (f.sinPlaza) continue;
    t.solicitados += f.solicitados;
    t.completados += f.completados;
    t.cancelados += f.cancelados;
    t.sinConductor += f.sinConductor;
    t.enCurso += f.enCurso;
    t.valorMovido += f.valorMovido;
    t.ingresoZipa += f.ingresoZipa;
  }
  return cerrarFila('total', 'Toda la operación', t);
}
