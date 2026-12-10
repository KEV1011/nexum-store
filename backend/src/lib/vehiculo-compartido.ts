// Un vehículo de flota que pasa de un conductor a otro.
//
// El dueño de un carro lo maneja en el día y se lo entrega a otro conductor en
// la noche. Todo el sistema (despacho, ficha del pasajero, reservas) sabe qué
// carro lleva un conductor por `Vehicle.driverId`, así que entregar el carro es
// cambiar ese campo; lo que vive aquí son las reglas para hacerlo sin romper
// nada.
//
// Y la razón de la tanda: los papeles del CARRO (SOAT, tarjeta de propiedad,
// foto) son del carro, no de quien lo maneja. Antes vivían solo como documentos
// del conductor, así que cada conductor que recibía el carro tenía que volver a
// subirlos y esperar a que el admin los aprobara otra vez.

/** Los documentos que son del vehículo y no de la persona. */
export const DOCUMENTOS_DEL_VEHICULO = ['SOAT', 'PROPERTY_CARD', 'VEHICLE_PHOTO'] as const;
export type DocumentoDelVehiculo = (typeof DOCUMENTOS_DEL_VEHICULO)[number];

export function esDocumentoDelVehiculo(tipo: string): tipo is DocumentoDelVehiculo {
  return (DOCUMENTOS_DEL_VEHICULO as readonly string[]).includes(tipo);
}

export interface DocumentoGuardado {
  type: string;
  vehicleId: string | null;
  status: string;
  uploadedAt: Date;
}

/**
 * Qué documentos del vehículo hay que copiarle a quien lo recibe.
 *
 * `fuentes`: documentos APROBADOS de ese vehículo, de cualquier conductor.
 * `actuales`: los documentos que ya tiene quien lo recibe.
 *
 * Por tipo se toma el aprobado más reciente. Se copia salvo que quien lo recibe
 * ya tenga uno de ESTE vehículo igual de reciente o más (por ejemplo, el SOAT
 * renovado que acaba de subir y está esperando revisión: pisarlo con el viejo
 * borraría la renovación).
 */
export function documentosAHeredar<T extends DocumentoGuardado>(
  fuentes: T[],
  actuales: DocumentoGuardado[],
  vehicleId: string,
): T[] {
  const masReciente = new Map<string, T>();
  for (const f of fuentes) {
    if (f.status !== 'APPROVED' || f.vehicleId !== vehicleId || !esDocumentoDelVehiculo(f.type)) continue;
    const previo = masReciente.get(f.type);
    if (!previo || f.uploadedAt > previo.uploadedAt) masReciente.set(f.type, f);
  }
  const propios = new Map(actuales.map((a) => [a.type, a]));
  return [...masReciente.values()].filter((f) => {
    const propio = propios.get(f.type);
    if (!propio) return true;
    if (propio.vehicleId !== vehicleId) return true;
    return propio.uploadedAt < f.uploadedAt;
  });
}

/**
 * Por qué no se puede entregar el carro ahora, o null si se puede.
 *
 * Con un servicio en curso no: el pasajero o el pedido van en ESE carro, y
 * cambiarle el conductor a mitad de camino dejaría la ficha del viaje diciendo
 * otra cosa que la calle. Un carro guardado (inactivo) sí se entrega: entregarlo
 * es justamente ponerlo a andar.
 */
export function motivoParaNoEntregar(e: {
  vehiculoActivo: boolean;
  mismoConductor: boolean;
  serviciosDelQueLoTiene: number;
  serviciosDelQueLoRecibe: number;
  nombreDelQueLoTiene: string;
  nombreDelQueLoRecibe: string;
}): string | null {
  if (e.mismoConductor && e.vehiculoActivo) return `${e.nombreDelQueLoRecibe} ya tiene este vehículo.`;
  if (e.vehiculoActivo && !e.mismoConductor && e.serviciosDelQueLoTiene > 0) {
    return `${e.nombreDelQueLoTiene} está en un servicio con este vehículo. Entrégalo cuando termine.`;
  }
  if (e.serviciosDelQueLoRecibe > 0) {
    return `${e.nombreDelQueLoRecibe} está en un servicio con otro vehículo. Entrégaselo cuando termine.`;
  }
  return null;
}
