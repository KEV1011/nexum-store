// ── Despertar al conductor que cerró la app ──────────────────────────────────
//
// Las reglas y el porqué están en `lib/conductor-dormido.ts`. Aquí se guarda
// QUIÉN está dormido y se le avisa.
//
// El registro vive en memoria, a propósito: un reinicio del servidor lo
// olvida, y lo peor que eso causa es no despertar a alguien un rato (el
// comportamiento de antes). Guardarlo en la base para sobrevivir a un reinicio
// arriesgaría lo contrario —seguir avisando a quien se desconectó a mano justo
// antes del reinicio—, que molesta más que lo que arregla.

import { prisma } from '../lib/prisma';
import {
  Dormido,
  ServicioQueDespierta,
  estaCerca,
  mensajeDespertar,
  puedeDespertar,
  ventanaDormidoMs,
} from '../lib/conductor-dormido';
import { motivoParaNoConectar } from './driver-online-guard';
import { sendPushToDriver } from './push.service';
import { pilotSkipVerification } from './kyc.service';

const _dormidos = new Map<string, Dormido>();

/** Cerró la app sin desconectarse: desde ahora se le puede despertar. */
export function marcarDormido(driverId: string, ahora = Date.now()): void {
  _dormidos.set(driverId, { desde: ahora });
  // Purga de los que ya pasaron la ventana: el mapa no crece sin límite.
  if (_dormidos.size > 200) {
    const ventana = ventanaDormidoMs();
    for (const [id, d] of _dormidos) if (ahora - d.desde > ventana) _dormidos.delete(id);
  }
}

/** Se conectó, o se desconectó él: ya no hay a quién despertar. */
export function olvidarDormido(driverId: string): void {
  _dormidos.delete(driverId);
}

/** Solo para pruebas. */
export function _dormidosParaPruebas(): Map<string, Dormido> {
  return _dormidos;
}

const ACEPTA: Record<ServicioQueDespierta, 'acceptsTrips' | 'acceptsErrands' | 'acceptsOrders'> = {
  trip: 'acceptsTrips',
  errand: 'acceptsErrands',
  order: 'acceptsOrders',
};

/**
 * Avisa a los conductores dormidos que estaban cerca de este servicio.
 *
 * Se llama cuando la búsqueda NO encontró a nadie en línea. Best-effort: un
 * fallo aquí no puede frenar el despacho. Devuelve a cuántos se avisó.
 *
 * [vehicleTypes] solo para viajes: a quien tiene moto no se le despierta para
 * un taxi que no puede atender.
 */
export async function despertarConductoresCercanos(
  kind: ServicioQueDespierta,
  lat: number,
  lng: number,
  servicioId: string,
  vehicleTypes: string[] | null = null,
  ahora = Date.now(),
): Promise<number> {
  try {
    const ids = [..._dormidos.entries()]
      .filter(([, d]) => puedeDespertar(d, ahora))
      .map(([id]) => id);
    if (ids.length === 0) return 0;

    const conductores = await prisma.driver.findMany({
      where: {
        id: { in: ids },
        // Sigue «fuera de línea»: si volvió por otro camino, ya recibe la oferta.
        status: 'OFFLINE',
        fcmToken: { not: null },
        // El mismo criterio del despacho: el piloto puede saltarse la verificación.
        ...(pilotSkipVerification() ? {} : { isVerified: true }),
        deletedAt: null,
        [ACEPTA[kind]]: true,
      },
      select: {
        id: true,
        lastLat: true,
        lastLng: true,
        vehicles: { where: { isActive: true }, select: { type: true } },
      },
    });

    let avisados = 0;
    for (const c of conductores) {
      if (!estaCerca({ lat: c.lastLat, lng: c.lastLng }, { lat, lng }, kind)) continue;
      if (vehicleTypes && vehicleTypes.length > 0
        && !c.vehicles.some((v: { type: unknown }) => vehicleTypes.includes(String(v.type)))) continue;
      // La misma guarda que al conectarse: a quien no puede ponerse en línea
      // (documentos vencidos, identidad sin aprobar) no se le invita a hacerlo.
      if (await motivoParaNoConectar(c.id)) continue;
      const d = _dormidos.get(c.id);
      if (!d || !puedeDespertar(d, ahora)) continue;
      d.ultimoAviso = ahora;
      avisados++;
      const { title, body } = mensajeDespertar(kind);
      void sendPushToDriver(c.id, {
        title,
        body,
        data: { type: 'servicio_cerca', kind, servicioId },
      });
    }
    if (avisados > 0) {
      console.log(
        `[Despacho] Sin conductores en línea para ${kind} ${servicioId}: ` +
        `se avisó a ${avisados} que cerraron la app cerca.`,
      );
    }
    return avisados;
  } catch (err) {
    console.warn('[Despacho] No se pudo avisar a los conductores dormidos:', (err as Error).message);
    return 0;
  }
}
