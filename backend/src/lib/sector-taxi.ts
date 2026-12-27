// La carrera de taxi por SECTOR del decreto, con coordenadas.
//
// El decreto de Pamplona no tarifa por kilómetro: es una tabla de sectores con
// precio fijo (Cristo Rey, la periferia…). Sin saber en qué barrio cae cada
// punta, la app solo podía estimar «dentro del sobre» por distancia. Con los
// sectores marcados en el mapa (`TAXI_SECTORES`), la carrera que empieza o
// termina en uno cuesta SU casilla — la que el taxista lleva en la tabla.
//
//   TAXI_SECTORES='[{"nombre":"Cristo Rey","lat":7.36,"lng":-72.64,"radioM":500,"precio":9500}]'
//
// Si las dos puntas caen en sectores, manda el más caro (es la casilla del
// trayecto más largo). Fuera de todo sector, se estima como antes.

import { valorTarifa } from './tarifas-ciudad';
import { leerSectores, sectorDe, type Sector } from './tarifa-domicilio-distancia';

type Punto = { lat: number; lng: number };

export interface CarreraDeSector {
  precio: number;
  sector: string;
}

export function sectoresTaxi(valor = valorTarifa('TAXI_SECTORES')): Sector[] {
  return leerSectores(valor);
}

function valido(p: Partial<Punto> | null | undefined): p is Punto {
  return !!p && typeof p.lat === 'number' && typeof p.lng === 'number'
    && Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(p.lat === 0 && p.lng === 0);
}

export function carreraDeSector(
  origen: Partial<Punto> | null | undefined,
  destino: Partial<Punto> | null | undefined,
  sectores: Sector[] = sectoresTaxi(),
): CarreraDeSector | null {
  if (sectores.length === 0) return null;
  const candidatos = [origen, destino]
    .filter(valido)
    .map((p) => sectorDe(p, sectores))
    .filter((s): s is Sector => s != null);
  if (candidatos.length === 0) return null;
  const mayor = candidatos.reduce((a, b) => (b.minimo > a.minimo ? b : a));
  return { precio: mayor.minimo, sector: mayor.nombre };
}
