// El aviso del panel que SE QUEDA en la app.
//
// El texto vivía solo en la notificación: al tocarla o descartarla el teléfono
// la borra, y el cliente no tenía dónde volver a leer la promoción. Aquí se
// guarda; la app del pasajero lo enseña en «Avisos» (la campana del inicio) y
// la del conductor en su pantalla de notificaciones, que ya venía del servidor.

import { prisma } from '../lib/prisma';
import { esGrupo, type AvisoValido, type PublicoAviso } from '../lib/aviso-masivo';
import { GRUPOS } from '../lib/grupos-clientes';
import { grupoDelCliente } from './historial-clientes.service';
import { enviarAvisoMasivo, type ResultadoAvisoMasivo } from './push.service';

export interface AvisoDTO {
  id: string;
  titulo: string;
  cuerpo: string;
  fecha: string;
}

const DIA_MS = 24 * 60 * 60_000;
const VISIBLES = 20;

/**
 * Los avisos vigentes para ese público, el más nuevo primero. Los de un grupo,
 * solo a quien está en él: sin sesión no se sabe quién es y no se enseñan.
 */
export async function avisosPara(
  quien: 'pasajeros' | 'conductores',
  ahora: Date = new Date(),
  clienteId: string | null = null,
): Promise<AvisoDTO[]> {
  const grupos = clienteId ? [...GRUPOS] : [];
  const filas = await prisma.avisoGeneral.findMany({
    where: { publico: { in: [quien, 'todos', ...grupos] }, expiresAt: { gt: ahora } },
    orderBy: { createdAt: 'desc' },
    take: VISIBLES,
  });
  const deGrupo = (p: string) => esGrupo(p as PublicoAviso);
  const suGrupo = clienteId && filas.some((a) => deGrupo(a.publico)) ? await grupoDelCliente(clienteId) : null;
  return filas.filter((a) => !deGrupo(a.publico) || a.publico === suGrupo).map((a) => ({
    id: a.id, titulo: a.titulo, cuerpo: a.cuerpo, fecha: a.createdAt.toISOString(),
  }));
}

/**
 * Deja el aviso en la app y, si `notificar`, lo manda además al teléfono.
 *
 * Se guarda ANTES de enviar: quien toque la notificación al instante tiene que
 * encontrarlo. Si el envío se rechaza por repetido, el guardado se deshace.
 */
export async function publicarAviso(
  aviso: AvisoValido,
  opciones: { dias: number; notificar: boolean },
  ahora: Date = new Date(),
): Promise<ResultadoAvisoMasivo | { esperarMin: number }> {
  const fila = await prisma.avisoGeneral.create({
    data: { ...aviso, createdAt: ahora, expiresAt: new Date(ahora.getTime() + opciones.dias * DIA_MS) },
  });
  if (!opciones.notificar) return { intentados: 0, enviados: 0, fallidos: 0 };
  const r = await enviarAvisoMasivo(aviso, ahora.getTime());
  if ('esperarMin' in r) await prisma.avisoGeneral.delete({ where: { id: fila.id } });
  return r;
}

export async function listarAvisosAdmin(): Promise<Array<AvisoDTO & { publico: string; hasta: string }>> {
  const filas = await prisma.avisoGeneral.findMany({
    where: { expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return filas.map((a) => ({
    id: a.id, titulo: a.titulo, cuerpo: a.cuerpo, fecha: a.createdAt.toISOString(),
    publico: a.publico, hasta: a.expiresAt.toISOString(),
  }));
}

/** Lo quita de la app ya mismo (la promoción terminó antes, o salió mal escrita). */
export async function quitarAviso(id: string): Promise<boolean> {
  const r = await prisma.avisoGeneral.deleteMany({ where: { id } });
  return r.count > 0;
}
