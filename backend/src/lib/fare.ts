import { FARE_BASE, FARE_PER_KM, FARE_PER_MIN, FARE_MINIMUM } from '../config/constants';
import { repartir, COMISION_GLOBAL } from './comision';
import { categoriaDeServicio, tablaTarifas, precioCategoria } from './tarifa-categoria';
import { recargosDeCarrera } from './tarifa-decreto';

export interface FareBreakdown {
  grossFare: number;
  commission: number;
  netEarning: number;
}

/**
 * Cálculo de tarifa canónico. Compartido por el despacho en memoria
 * (trip.service) y por el ciclo de viaje real basado en WebSocket
 * (client.service) para que ambos liquiden EXACTAMENTE igual.
 */
export function calcFare(
  distanceKm: number,
  minutes: number,
  tasaComision?: number,
): FareBreakdown {
  const raw = FARE_BASE + distanceKm * FARE_PER_KM + minutes * FARE_PER_MIN;
  const grossFare = Math.round(Math.max(raw, FARE_MINIMUM));
  return desglosar(conTope(grossFare, distanceKm, minutes), tasaComision);
}

/**
 * Techo de lo que puede costar un servicio urbano, dado su trayecto.
 *
 * Existe porque no había NADA entre un número mal calculado y la billetera del
 * conductor. En las pruebas apareció una carrera de 89.887 $ sobre 3,2 km —de
 * 119.721 $ de ganancias totales, una sola carrera— y nada chilló: se liquidó,
 * se sumó al histórico y ahí se quedó. Un cero de más en una tarifa, un
 * `distanceKm` en metros, o una demanda mal multiplicada llegan por el mismo
 * camino, y cuando el dinero ya está abonado deshacerlo es una conversación
 * con un conductor, no un `UPDATE`.
 *
 * El techo se deriva de la propia tabla de tarifas —el banderazo, el precio por
 * kilómetro y el precio por minuto MÁS CAROS de todas las categorías— para que
 * no se quede desfasado cuando alguien suba una tarifa. Encima, un factor
 * holgado que deja pasar la demanda alta y cualquier espera razonable: esto no
 * es para afinar el precio, es para atrapar lo absurdo.
 */
const FACTOR_CORDURA = 3;

export function topeDeCordura(distanceKm: number, minutes: number): number {
  const tarifas = Object.values(tablaTarifas());
  const max = (f: (t: (typeof tarifas)[number]) => number) =>
    tarifas.reduce((a, t) => Math.max(a, f(t)), 0);

  const km = Number.isFinite(distanceKm) ? Math.max(0, distanceKm) : 0;
  const min = Number.isFinite(minutes) ? Math.max(0, minutes) : 0;

  const plausible =
    max((t) => t.banderazo) + km * max((t) => t.porKm) + min * max((t) => t.porMin);

  // El suelo es el mínimo más caro: una carrera de 0 km cobrando la mínima es
  // correcto y no debe caer en el tope.
  return Math.round(Math.max(plausible, max((t) => t.minimo)) * FACTOR_CORDURA);
}

/**
 * Aplica el techo y DEJA CONSTANCIA. Recortar en silencio cambiaría un error
 * ruidoso por uno callado: el viaje se cobraría mal igual, solo que sin rastro.
 */
export function conTope(grossFare: number, distanceKm: number, minutes: number): number {
  if (!Number.isFinite(grossFare) || grossFare < 0) {
    console.error(`[Tarifa] bruto inválido (${grossFare}); se cobra 0`);
    return 0;
  }
  const tope = topeDeCordura(distanceKm, minutes);
  if (grossFare <= tope) return grossFare;
  console.error(
    `[Tarifa] ${grossFare} supera el tope de cordura ${tope} ` +
    `(${distanceKm} km, ${minutes} min): se cobra el tope. Revisa el cálculo.`,
  );
  return tope;
}

/**
 * Reparte un bruto entre comisión y neto del conductor.
 *
 * [tasa] llega resuelta desde fuera (flota → ciudad → global) al LIQUIDAR. Al
 * cotizar se omite y se usa la global: el precio que ve el pasajero no depende
 * de con qué empresa acabe viajando, y de hecho todavía no se sabe.
 */
export function desglosar(grossFare: number, tasa?: number): FareBreakdown {
  return repartir(grossFare, tasa ?? COMISION_GLOBAL);
}

/**
 * Liquidación de un viaje de pasajero, por su categoría.
 *
 * Existe porque al cobrar se usaba `calcFare` —la fórmula genérica— aunque al
 * pedir se hubiera cotizado con la tarifa del taxi: el pasajero veía un precio
 * y pagaba otro, y el conductor cobraba por un baremo que no era el suyo.
 *
 * El multiplicador por demanda que se aplicó al cotizar se aplica también al
 * cobrar; en tarifa regulada `precioCategoria` lo ignora, así que un taxi
 * liquida por decreto pase lo que pase.
 */
export function liquidarViaje(
  serviceType: string | null | undefined,
  distanceKm: number,
  minutes: number,
  surgeMultiplier = 1,
  tasaComision?: number,
  // Cuándo ocurre la carrera. Por defecto ahora, que es lo correcto al cerrar
  // un viaje; se puede pasar otro instante para cotizar una reserva.
  cuando: Date = new Date(),
  // Casilla del sector del decreto para el taxi (`lib/sector-taxi.ts`). La
  // misma que se cotizó: si aquí se estimara por distancia, se cobraría otra
  // cosa que lo que vio el pasajero.
  carreraDeSector: number | null = null,
  // Lo que se le mostró al pasajero (con el servicio incluido). Al cerrar el
  // viaje NUNCA se cobra más: si entre la cotización y el final entró un
  // recargo (pidió a las 8:55 y llegó a las 9:05) o el cálculo dio otra
  // casilla, manda el precio que el pasajero aceptó. Puede salir menos.
  topeCotizado: number | null = null,
): FareBreakdown {
  const categoria = categoriaDeServicio(serviceType);
  // ENVIOS y demás: se liquida lo que se cotizó (con su multiplicador y el
  // mínimo de la zona de loma). Sin cotización (viajes viejos), la fórmula
  // genérica de siempre. La comisión resuelta aplica igual.
  if (!categoria) {
    return topeCotizado != null && topeCotizado > 0
      ? desglosar(topeCotizado, tasaComision)
      : calcFare(distanceKm, minutes, tasaComision);
  }
  const tarifa = tablaTarifas()[categoria];
  // Los recargos del decreto solo existen donde hay tarifa regulada.
  const recargos = tarifa.regulada ? recargosDeCarrera(cuando).total : 0;
  const bruto = precioCategoria(
    tarifa, distanceKm, minutes, surgeMultiplier, recargos, carreraDeSector,
  ).fare;
  let carrera = conTope(bruto, distanceKm, minutes);
  if (topeCotizado != null && topeCotizado > 0) {
    const servicio = tarifa.tarifaServicio > 0 ? Math.round(tarifa.tarifaServicio) : 0;
    carrera = Math.min(carrera, Math.max(0, topeCotizado - servicio));
  }
  return repartirConServicio(carrera, tarifa.tarifaServicio, tasaComision);
}

/**
 * Reparte la carrera cuando la categoría tiene tarifa de servicio (el taxi).
 *
 * El pasajero paga carrera + servicio. La carrera entera es del conductor y
 * el servicio entero es de ZIPA: ESA es la comisión, y reemplaza a la
 * porcentual. Sin tarifa de servicio, el reparto de siempre.
 */
export function repartirConServicio(
  carrera: number,
  servicio: number,
  tasaComision?: number,
): FareBreakdown {
  if (!(servicio > 0)) return desglosar(carrera, tasaComision);
  const fee = Math.round(servicio);
  return { grossFare: carrera + fee, commission: fee, netEarning: carrera };
}
