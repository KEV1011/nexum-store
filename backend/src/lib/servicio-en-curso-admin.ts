// ── Servicios en curso, vistos desde el panel de administración ──────────────
//
// POR QUÉ EXISTE. Reportado: desde el panel no se podía «liberar cualquiera de
// estos (pedidos, envíos, mandados, viajes) ni suministrar el código para que
// el repartidor/conductor pueda terminar». Medido: el panel tenía dos puertas,
// y ninguna era ésta:
//   · «Liberar conductor» cancela TODO lo que lleva el conductor. Con un
//     pedido apilado sobre otro, liberar uno se llevaba los dos.
//   · «Servicios sin conductor» solo ve lo que nadie tomó.
// Y el código de custodia (recogida/entrega) solo lo veían el negocio y el
// cliente: si el cliente no contestaba el teléfono en la puerta, el
// repartidor no tenía cómo cerrar la entrega y nadie en ZIPA podía dárselo.
//
// Aquí viven las reglas puras: qué códigos se le enseñan al admin de cada
// servicio y cómo se dice el estado. La ejecución está en
// `services/admin-servicios.service.ts`.

/** Los tres servicios que un conductor lleva asignados (los de `servicio-abierto`). */
export type TipoEnCurso = 'trip' | 'order' | 'errand';

export function esTipoEnCurso(v: unknown): v is TipoEnCurso {
  return v === 'trip' || v === 'order' || v === 'errand';
}

/** Estados en los que el servicio tiene conductor y aún no se cerró. */
export const ESTADOS_EN_CURSO: Record<TipoEnCurso, readonly string[]> = {
  trip: ['ACCEPTED', 'ARRIVING', 'ARRIVED', 'IN_PROGRESS'],
  order: ['DRIVER_TO_PICKUP', 'AT_PICKUP', 'IN_TRANSIT'],
  errand: ['ACCEPTED', 'SHOPPING', 'ON_THE_WAY'],
};

export interface CodigoServicio {
  /** Para qué sirve, con la palabra que ve el conductor en su pantalla. */
  etiqueta: string;
  valor: string;
  /** Quién lo da en condiciones normales: a quien el admin está reemplazando. */
  quienLoDa: string;
}

export interface DatosCodigos {
  tipo: TipoEnCurso;
  status: string;
  /** Solo en viajes: el envío es el único que se cierra con código. */
  serviceType?: string | null;
  pickupPin?: string | null;
  deliveryPin?: string | null;
  boardingPin?: string | null;
}

/**
 * Los códigos que el conductor necesita AHORA para avanzar, y nada más.
 *
 * Se enseña solo lo que todavía sirve: el de recogida de un pedido que ya
 * salió del local no le dice nada a nadie, y el de abordaje de un viaje con el
 * pasajero a bordo tampoco. Un código vencido en pantalla es una invitación a
 * dictar el que no es.
 *
 * El del mandado de recogida NO se enseña: el servidor no lo pide para
 * avanzar (solo el de entrega), y mostrarlo haría creer que hace falta.
 */
export function codigosParaElAdmin(d: DatosCodigos): CodigoServicio[] {
  const out: CodigoServicio[] = [];
  const estado = d.status.toUpperCase();
  if (d.tipo === 'trip') {
    if (d.boardingPin && estado !== 'IN_PROGRESS') {
      out.push({ etiqueta: 'Código de abordaje', valor: d.boardingPin, quienLoDa: 'el pasajero' });
    }
    if (d.deliveryPin && (d.serviceType ?? '').toUpperCase() === 'ENVIOS') {
      out.push({ etiqueta: 'Código de entrega', valor: d.deliveryPin, quienLoDa: 'quien recibe el envío' });
    }
    return out;
  }
  if (d.tipo === 'order') {
    if (d.pickupPin && (estado === 'DRIVER_TO_PICKUP' || estado === 'AT_PICKUP')) {
      out.push({ etiqueta: 'Código de recogida', valor: d.pickupPin, quienLoDa: 'el negocio' });
    }
    if (d.deliveryPin) {
      out.push({ etiqueta: 'Código de entrega', valor: d.deliveryPin, quienLoDa: 'el cliente' });
    }
    return out;
  }
  if (d.deliveryPin) {
    out.push({ etiqueta: 'Código de entrega', valor: d.deliveryPin, quienLoDa: 'el cliente' });
  }
  return out;
}

const ESTADOS_LEGIBLES: Record<TipoEnCurso, Record<string, string>> = {
  trip: {
    ACCEPTED: 'Va a recoger', ARRIVING: 'Va a recoger', ARRIVED: 'Esperando en la recogida',
    IN_PROGRESS: 'En viaje',
  },
  order: {
    DRIVER_TO_PICKUP: 'Va al local', AT_PICKUP: 'En el local', IN_TRANSIT: 'Llevando el pedido',
  },
  errand: { ACCEPTED: 'Va a comprar', SHOPPING: 'Comprando', ON_THE_WAY: 'Llevando la compra' },
};

export function estadoLegible(tipo: TipoEnCurso, status: string): string {
  return ESTADOS_LEGIBLES[tipo][status.toUpperCase()] ?? status;
}

/** Cómo se nombra el servicio en el panel. Un viaje puede ser un envío. */
export function nombreDelServicio(tipo: TipoEnCurso, serviceType?: string | null): string {
  if (tipo === 'order') return 'Pedido';
  if (tipo === 'errand') return 'Mandado';
  return (serviceType ?? '').toUpperCase() === 'ENVIOS' ? 'Envío' : 'Viaje';
}

/**
 * Por qué el admin NO puede cancelar, o null si puede.
 *
 * El único caso es un viaje con el pasajero a bordo: cancelarlo desde aquí lo
 * cerraría sin cobrar un trayecto que se está haciendo, y el pasajero seguiría
 * en el carro. Eso lo cierra el conductor (o «Liberar conductor», que es la
 * herramienta para el conductor que desapareció).
 */
export function motivoParaNoCancelar(tipo: TipoEnCurso, status: string): string | null {
  if (tipo === 'trip' && status.toUpperCase() === 'IN_PROGRESS') {
    return 'Ya va con el pasajero o el envío a bordo: lo termina el conductor desde su app (si es un envío, dale el código de entrega). Si el conductor desapareció, usa «Liberar conductor».';
  }
  return null;
}
