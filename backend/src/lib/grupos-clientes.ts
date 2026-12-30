// En qué momento está cada cliente, para escribirle a cada uno lo suyo.
//
// Son grupos que no se cruzan: con uno solo por persona, nadie recibe dos
// avisos distintos el mismo día, y quien ya compra no lee «tu primer pedido».

export const GRUPOS = ['nunca_pidio', 'sin_recibir', 'ya_clientes'] as const;
export type GrupoCliente = (typeof GRUPOS)[number];

export interface HistorialCliente {
  /** Servicios que ha pedido, también los cancelados. */
  pidio: number;
  /** Los que sí se completaron. */
  recibio: number;
  /** Tiene uno en marcha ahora mismo. */
  enMarcha: boolean;
  /** Tiene un caso de «no recibido» abierto: no abrió la puerta o canceló tarde. */
  conCaso: boolean;
}

export const SIN_HISTORIAL: HistorialCliente = { pidio: 0, recibio: 0, enMarcha: false, conCaso: false };

/** Null: no es momento de escribirle (está esperando uno, o tiene un caso abierto). */
export function grupoDe(h: HistorialCliente): GrupoCliente | null {
  if (h.recibio > 0) return 'ya_clientes';
  if (h.enMarcha || h.conCaso) return null;
  return h.pidio > 0 ? 'sin_recibir' : 'nunca_pidio';
}
