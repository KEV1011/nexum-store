// Por qué se cayó un servicio, con lo que quedó guardado.
//
// POR QUÉ EXISTE. En una semana se cancelaron 36 de 48 mandados y el panel solo
// decía «cancelado: 36, sin conductor: 2». Lo segundo solo cuenta las búsquedas
// que se rindieron (diez minutos); quien se cansa a los cuatro y cancela contaba
// como un cliente que se arrepintió, y es un cliente que no encontró repartidor.
//
// Es el motivo PROBABLE: nadie le pregunta al cliente. Por eso el panel enseña
// también los minutos y si alguien lo había aceptado, y el teléfono para llamar.

export type MotivoCancelado =
  | 'sin_conductor'
  | 'no_espero'
  | 'arrepentido'
  | 'ya_aceptado'
  | 'no_recibido'
  | 'local'
  | 'zipa';

export const MOTIVOS: Record<MotivoCancelado, string> = {
  sin_conductor: 'Nadie lo tomó',
  no_espero: 'Se cansó de esperar conductor',
  arrepentido: 'Canceló enseguida',
  ya_aceptado: 'Canceló con conductor asignado',
  no_recibido: 'No lo recibió o canceló tarde',
  local: 'El local no lo tomó',
  zipa: 'Lo canceló ZIPA',
};

/** Menos que esto es un error o un cambio de idea, no una espera. */
export const MINUTOS_DE_ESPERA = 2;

export interface DatosCancelado {
  minutos: number;
  /** Un conductor lo tuvo asignado al cancelarse. */
  conConductor: boolean;
  /** La búsqueda se agotó y se le avisó al cliente. */
  seRindio: boolean;
  /** Hay un caso en «No recibidos». */
  noRecibido: boolean;
  /** Quién lo cerró, si se sabe. */
  quien: 'cliente' | 'local' | 'zipa' | null;
  /** Pedido que el local nunca aceptó: todavía no se buscaba conductor. */
  sinAceptarLocal?: boolean;
  /** Era una reserva y se canceló antes de la hora: nadie estaba esperando. */
  reservaAntesDeHora?: boolean;
}

export function motivoDeCancelado(d: DatosCancelado): MotivoCancelado {
  if (d.noRecibido) return 'no_recibido';
  if (d.conConductor) return d.quien === 'zipa' ? 'zipa' : 'ya_aceptado';
  // Antes que «lo canceló ZIPA»: lo que el admin cierra porque nadie lo tomó
  // se cayó porque nadie lo tomó.
  if (d.seRindio) return 'sin_conductor';
  if (d.quien === 'local') return 'local';
  if (d.quien === 'zipa') return 'zipa';
  if (d.reservaAntesDeHora || d.minutos < MINUTOS_DE_ESPERA) return 'arrepentido';
  return d.sinAceptarLocal ? 'local' : 'no_espero';
}

/**
 * En palabras: a quién le salió la solicitud. [ofertas] null = es de antes de
 * que se guardara, y eso no es lo mismo que cero.
 */
export function aQuienLeSalio(ofertas: number | null, conductor: string | null): string {
  if (conductor) return conductor;
  if (ofertas === null) return 'Nadie lo aceptó';
  if (ofertas === 0) return 'No le salió a ningún conductor';
  return ofertas === 1 ? 'Le salió a 1 y no lo aceptó' : `Le salió a ${ofertas} y no lo aceptaron`;
}

/** Los dos que son falta de conductores, se cuenten como se cuenten. */
export function faltoConductor(m: MotivoCancelado): boolean {
  return m === 'sin_conductor' || m === 'no_espero';
}
