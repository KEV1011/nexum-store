// El cliente corrige a dónde le llevan el pedido o la compra.
//
// Antes no había forma: con el pin mal puesto tocaba cancelar y volver a pedir,
// o explicárselo por chat a un repartidor cuyo mapa seguía apuntando al sitio
// equivocado. El precio se cotiza con LA MISMA función que cobró el pedido, y
// el cliente lo ve y lo acepta antes: si entre medias cambió, no se aplica.

import { prisma } from '../lib/prisma';
import {
  domicilioTrasCambio, estadosEditables, motivoParaNoCambiarEntrega, type TipoEntrega,
} from '../lib/cambio-entrega';
import { esCompraEnComercio } from '../lib/comercio-no-reclamado';
import { ERRAND_SERVICE_FEE } from '../config/constants';
import { puntoValido } from '../lib/punto-mandado';
import { cotizarDomicilio, domicilioPorDistancia } from './domicilio-distancia.service';
import { plazaDeCoordenadas } from './municipality.service';
import { avisarCambioDePedido, cotizarEnvio } from './client.service';
import { avisarEstadoMandado } from './errand.service';
import { direccionLegible } from './direccion-legible.service';
import { sendPushToDriver } from './push.service';

export class CambioEntregaError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

let _alConductor: ((driverId: string, msg: Record<string, unknown>) => void) | null = null;
export function registerCambioEntregaSendToDriver(
  fn: (driverId: string, msg: Record<string, unknown>) => void,
): void {
  _alConductor = fn;
}

export interface NuevaEntrega { address: string; lat: number; lng: number }

export interface CotizacionCambio {
  /** Lo que se cobra hoy y lo que se cobraría con la dirección nueva. */
  actual: number;
  nuevo: number;
}

interface Servicio {
  status: string;
  driverId: string | null;
  domicilio: number;
  /** Lo que ya descontó el cupón de ZIPA. */
  cupon: number;
  /** Un punto de la ciudad donde ya está este pedido, para no sacarlo de ella. */
  aqui: { lat: number; lng: number } | null;
  precioEn: (p: { lat: number; lng: number }) => Promise<number>;
}

async function _cargar(tipo: TipoEntrega, id: string, clientId: string): Promise<Servicio> {
  if (tipo === 'order') {
    const o = await prisma.order.findFirst({
      where: { id, userId: clientId },
      include: { business: true },
    });
    if (!o) throw new CambioEntregaError('No encontramos ese pedido.', 404);
    if (o.mode !== 'DELIVERY' || o.isIntercity) {
      throw new CambioEntregaError('La entrega de este pedido no se puede cambiar desde aquí. Escríbenos por soporte.');
    }
    return {
      status: o.status,
      driverId: o.driverId,
      domicilio: o.deliveryFee,
      cupon: o.couponDiscount,
      aqui: puntoValido(o.deliveryLat, o.deliveryLng) ?? puntoValido(o.business.lat, o.business.lng),
      precioEn: async (p) => {
        const q = await cotizarEnvio(
          {
            id: o.business.id, name: o.business.name, citySlug: o.business.citySlug,
            deliveryFee: o.business.deliveryFee, etaMinutes: o.business.etaMinutes,
          },
          { ...p, estudiante: o.studentRate },
        );
        if (q.rechazo) throw new CambioEntregaError(q.rechazo);
        return q.deliveryFee;
      },
    };
  }
  const e = await prisma.errand.findFirst({ where: { id, userId: clientId } });
  if (!e) throw new CambioEntregaError('No encontramos ese envío.', 404);
  return {
    status: e.status,
    driverId: e.driverId,
    domicilio: e.serviceFee,
    cupon: e.couponDiscount,
    aqui: puntoValido(e.dropoffLat, e.dropoffLng) ?? puntoValido(e.pickupLat, e.pickupLng),
    precioEn: async (p) => {
      if (!domicilioPorDistancia()) return e.serviceFee;
      const recogida = e.pickupLat != null && e.pickupLng != null
        ? { lat: e.pickupLat, lng: e.pickupLng } : null;
      // Una compra a un local cuesta como un domicilio; un mandado tiene su piso.
      const compra = esCompraEnComercio(e.description);
      return (await cotizarDomicilio(
        recogida, p, compra ? undefined : ERRAND_SERVICE_FEE, e.studentRate, !compra,
      )).total;
    },
  };
}

function _validar(e: Partial<NuevaEntrega>): NuevaEntrega {
  const p = puntoValido(e.lat, e.lng);
  if (!p) throw new CambioEntregaError('Marca la nueva dirección en el mapa o elígela de la lista.');
  return { address: String(e.address ?? '').trim(), ...p };
}

async function _cotizar(
  tipo: TipoEntrega, id: string, clientId: string, entrega: NuevaEntrega,
): Promise<{ s: Servicio; cotizacion: CotizacionCambio }> {
  const s = await _cargar(tipo, id, clientId);
  const motivo = motivoParaNoCambiarEntrega(tipo, s.status);
  if (motivo) throw new CambioEntregaError(motivo, 409);
  const ciudad = await plazaDeCoordenadas(entrega.lat, entrega.lng);
  const ciudadActual = s.aqui ? await plazaDeCoordenadas(s.aqui.lat, s.aqui.lng) : ciudad;
  if (!ciudad || ciudad !== ciudadActual) {
    throw new CambioEntregaError('Esa dirección queda fuera de la ciudad donde te podemos entregar.');
  }
  // Nunca por debajo del cupón ya aplicado: el descuento es del domicilio y si
  // este bajara más, saldría de la comida.
  const nuevo = Math.max(
    domicilioTrasCambio(s.domicilio, await s.precioEn(entrega), s.driverId != null), s.cupon,
  );
  return { s, cotizacion: { actual: s.domicilio, nuevo } };
}

export async function cotizarCambioEntrega(
  tipo: TipoEntrega, id: string, clientId: string, entrega: Partial<NuevaEntrega>,
): Promise<CotizacionCambio> {
  return (await _cotizar(tipo, id, clientId, _validar(entrega))).cotizacion;
}

/**
 * Aplica el cambio. `aceptado` es el domicilio que el cliente vio: si ya no es
 * ese (cruzó la hora del recargo, lo tomó un repartidor), se rechaza con 409 y
 * la app vuelve a preguntar. Nunca se cobra un valor que no vio.
 */
export async function cambiarEntrega(
  tipo: TipoEntrega,
  id: string,
  clientId: string,
  dto: Partial<NuevaEntrega> & { aceptado?: unknown },
): Promise<CotizacionCambio & NuevaEntrega> {
  const pedida = _validar(dto);
  const { s, cotizacion } = await _cotizar(tipo, id, clientId, pedida);
  if (dto.aceptado !== cotizacion.nuevo) {
    throw new CambioEntregaError('El valor del domicilio cambió. Revísalo y confirma otra vez.', 409);
  }
  const entrega: NuevaEntrega = {
    ...pedida,
    address: await direccionLegible(pedida.address, pedida.lat, pedida.lng),
  };

  // Atómico con lo que se cotizó: si el repartidor salió o alguien lo tomó en
  // medio, no se escribe nada.
  const where = {
    id, userId: clientId, driverId: s.driverId,
    status: { in: estadosEditables(tipo) as never },
  };
  const diferencia = cotizacion.nuevo - cotizacion.actual;
  const r = tipo === 'order'
    ? await prisma.order.updateMany({
        where,
        data: {
          deliveryAddress: entrega.address, deliveryLat: entrega.lat, deliveryLng: entrega.lng,
          deliveryFee: cotizacion.nuevo, total: { increment: diferencia },
        },
      })
    : await prisma.errand.updateMany({
        where,
        data: {
          dropoffAddress: entrega.address, dropoffLat: entrega.lat, dropoffLng: entrega.lng,
          serviceFee: cotizacion.nuevo,
        },
      });
  if (r.count === 0) {
    throw new CambioEntregaError('Tu pedido acaba de cambiar de estado. Vuelve a intentarlo.', 409);
  }

  if (tipo === 'order') await avisarCambioDePedido(id);
  else await avisarEstadoMandado(id);

  if (s.driverId) {
    _alConductor?.(s.driverId, { type: 'entrega_cambiada', ...(await entregaVigente(tipo, id)) });
    void sendPushToDriver(s.driverId, {
      title: 'Cambió la dirección de entrega',
      body: `Ahora es en ${entrega.address}.`,
      data: { type: 'entrega_cambiada', kind: tipo, id },
    });
  }
  return { ...cotizacion, ...entrega };
}

/**
 * A dónde se lleva AHORA. Se manda también al aceptar: la oferta que tenía el
 * repartidor delante pudo salir antes de que el cliente corrigiera el punto.
 */
export async function entregaVigente(
  tipo: TipoEntrega, id: string,
): Promise<{ kind: TipoEntrega; id: string; address: string; lat: number | null; lng: number | null; fee: number } | null> {
  if (tipo === 'order') {
    const o = await prisma.order.findUnique({
      where: { id },
      select: { deliveryAddress: true, deliveryLat: true, deliveryLng: true, deliveryFee: true },
    });
    return o && { kind: tipo, id, address: o.deliveryAddress, lat: o.deliveryLat, lng: o.deliveryLng, fee: o.deliveryFee };
  }
  const e = await prisma.errand.findUnique({
    where: { id },
    select: { dropoffAddress: true, dropoffLat: true, dropoffLng: true, serviceFee: true },
  });
  return e && { kind: tipo, id, address: e.dropoffAddress, lat: e.dropoffLat, lng: e.dropoffLng, fee: e.serviceFee };
}
