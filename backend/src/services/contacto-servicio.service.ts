// ── Llamar a la otra persona durante el servicio ─────────────────────────────
//
// POR QUÉ. El único canal era el chat, y el cliente no siempre está mirando el
// celular: el repartidor llegaba a la puerta y nadie bajaba. Una llamada suena.
//
// EL NÚMERO SOLO SALE POR AQUÍ, y con tres condiciones que decide el servidor:
//   · quien pregunta es parte de ESE servicio;
//   · el servicio está EN MARCHA (aceptado y sin cerrar). Terminado o
//     cancelado, el teléfono deja de entregarse;
//   · se pide al tocar «Llamar». No viaja en la oferta ni en ningún listado:
//     quien rechaza un servicio no se queda con el teléfono de nadie.
//
// `LLAMADAS_DIRECTAS=false` lo apaga entero y las apps vuelven al chat.

import { prisma } from '../lib/prisma';
import { faseDe, type TipoServicio } from '../lib/servicio-abierto';
import { telefonoUtil } from '../lib/telefono-contacto';

export interface ContactoDTO {
  /** Quién contesta: «Cliente», «Quien recibe», «El local»… */
  rotulo: string;
  nombre?: string;
  telefono: string;
}

export class ContactoError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

export function llamadasActivas(): boolean {
  return (process.env['LLAMADAS_DIRECTAS'] ?? '').trim().toLowerCase() !== 'false';
}

const NO_ES_TUYO = 'No encontramos ese servicio.';

function contacto(rotulo: string, nombre: string | null | undefined, tel: string | null | undefined): ContactoDTO[] {
  const telefono = telefonoUtil(tel);
  return telefono ? [{ rotulo, telefono, ...(nombre?.trim() ? { nombre: nombre.trim() } : {}) }] : [];
}

function exigirEnMarcha(tipo: TipoServicio, estado: string): void {
  if (faseDe(tipo, estado) === null) {
    throw new ContactoError('Solo se puede llamar mientras el servicio está en curso.', 409);
  }
}

const PERSONA = { select: { name: true, phone: true, contactPhone: true } } as const;
type Persona = { name: string | null; phone: string | null; contactPhone: string | null } | null;
const telDe = (p: Persona): string | null => telefonoUtil(p?.contactPhone) ?? p?.phone ?? null;

/** A quién puede llamar el conductor. El más útil en ese momento va primero. */
export async function contactosParaConductor(
  driverId: string, tipo: TipoServicio, id: string,
): Promise<ContactoDTO[]> {
  if (!llamadasActivas()) throw new ContactoError('Las llamadas están desactivadas. Escríbele por el chat.', 503);

  if (tipo === 'trip') {
    const t = await prisma.trip.findFirst({
      where: { id, driverId },
      select: {
        status: true, serviceType: true, senderPhone: true,
        recipientName: true, recipientPhone: true, passenger: PERSONA,
      },
    });
    if (!t) throw new ContactoError(NO_ES_TUYO, 404);
    exigirEnMarcha('trip', t.status);
    if (t.serviceType !== 'ENVIOS') return contacto('Pasajero', t.passenger?.name, telDe(t.passenger));
    const envia = contacto('Quien envía', t.passenger?.name, telefonoUtil(t.senderPhone) ?? telDe(t.passenger));
    const recibe = contacto('Quien recibe', t.recipientName, t.recipientPhone);
    // Camino a la recogida interesa quien envía; con el paquete, quien recibe.
    return sinRepetir(t.status === 'IN_PROGRESS' ? [...recibe, ...envia] : [...envia, ...recibe]);
  }

  if (tipo === 'order') {
    const o = await prisma.order.findFirst({
      where: { id, driverId },
      select: { status: true, user: PERSONA, business: { select: { name: true, phone: true } } },
    });
    if (!o) throw new ContactoError(NO_ES_TUYO, 404);
    exigirEnMarcha('order', o.status);
    return sinRepetir([
      ...contacto('Cliente', o.user?.name, telDe(o.user)),
      ...contacto('El local', o.business?.name, o.business?.phone),
    ]);
  }

  const e = await prisma.errand.findFirst({
    where: { id, driverId }, select: { status: true, user: PERSONA },
  });
  if (!e) throw new ContactoError(NO_ES_TUYO, 404);
  exigirEnMarcha('errand', e.status);
  return contacto('Cliente', e.user?.name, telDe(e.user));
}

/** El conductor o repartidor asignado, para el cliente. */
export async function contactoParaCliente(
  userId: string, tipo: TipoServicio, id: string,
): Promise<ContactoDTO[]> {
  if (!llamadasActivas()) throw new ContactoError('Las llamadas están desactivadas. Escríbele por el chat.', 503);
  const s = tipo === 'trip'
    ? await prisma.trip.findFirst({ where: { id, passengerId: userId }, select: { status: true, driverId: true } })
    : tipo === 'order'
      ? await prisma.order.findFirst({ where: { id, userId }, select: { status: true, driverId: true } })
      : await prisma.errand.findFirst({ where: { id, userId }, select: { status: true, driverId: true } });
  if (!s) throw new ContactoError(NO_ES_TUYO, 404);
  exigirEnMarcha(tipo, s.status);
  const d = s.driverId
    ? await prisma.driver.findUnique({ where: { id: s.driverId }, select: { name: true, phone: true } })
    : null;
  return contacto(tipo === 'trip' ? 'Tu conductor' : 'Tu repartidor', d?.name, d?.phone);
}

function sinRepetir(cs: ContactoDTO[]): ContactoDTO[] {
  const vistos = new Set<string>();
  return cs.filter((c) => !vistos.has(c.telefono) && vistos.add(c.telefono));
}
