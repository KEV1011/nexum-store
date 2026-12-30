// ── Blindaje legal: términos versionados, consentimientos y takedown DMCA ─────
//
// Infraestructura para el clickwrap (aceptación explícita con constancia):
//  • Documentos legales VERSIONADOS servidos por el backend (una sola fuente de
//    verdad para apps y web). La v1 se siembra sola al primer uso con el texto
//    base en español — cláusula de arbitraje, transparencia de IA y takedown
//    DMCA incluidos. NOTA: la redacción final la valida un abogado; publicar
//    una versión nueva desactiva la anterior (re-aceptación).
//  • Constancia de aceptación { quién, versión, fecha, IP } al registrarse
//    (cliente/conductor/empresa) — soporte probatorio del arbitraje.
//  • Enforcement env-gated: LEGAL_CONSENT_ENFORCE=true exige acceptedTerms en
//    el registro (default false: las apps viejas siguen funcionando y la
//    constancia se guarda cuando el campo llega).
//  • Solicitudes de retiro DMCA (POST /legal/takedown) procesadas por el admin.

import { LegalDocKind } from '@prisma/client';
import { prisma } from '../lib/prisma';

export class LegalError extends Error {}

export function legalConsentEnforced(): boolean {
  return (process.env['LEGAL_CONSENT_ENFORCE'] ?? 'false').toLowerCase() === 'true';
}

import {
  canalDelTitular,
  canalDeSoporte,
  canalDeRetiros,
  contactos,
} from '../lib/contacto';

// ── Textos base (es-CO). El abogado ajusta; el versionado hace el resto. ──
//
// Son FUNCIONES y no constantes porque los canales de contacto salen del
// entorno: como constante, el texto quedaría congelado con lo que hubiera al
// arrancar el proceso, y publicar una versión nueva después de configurar el
// correo no cambiaría nada.

const V1 = '2026-09-25';

function textoTerminos(version: string): string {
  const c = contactos();
  return `TÉRMINOS Y CONDICIONES DE USO — ZIPA (v ${version})

1. OBJETO. ZIPA es una plataforma tecnológica que conecta usuarios con
conductores, mensajeros y empresas de transporte habilitadas para servicios de
movilidad, envíos, mandados, pedidos y transporte intermunicipal y de carga en
Colombia. ZIPA actúa como intermediario tecnológico.

2. REGISTRO Y VERACIDAD. El usuario declara que la información suministrada es
veraz. Los conductores se obligan a mantener vigentes sus documentos (cédula,
licencia, SOAT, tarjeta de propiedad y demás exigidos por la ley); la
plataforma puede suspender cuentas con documentos vencidos.

3. USO DE INTELIGENCIA ARTIFICIAL. ZIPA utiliza algoritmos y sistemas de
inteligencia artificial para: (a) emparejar solicitudes con conductores según
cercanía y disponibilidad; (b) estimar rutas, tiempos y tarifas; (c) detectar
anomalías y posibles fraudes (p. ej. señales GPS inconsistentes, desvíos de
ruta); y (d) priorizar la seguridad operativa. Estas decisiones automatizadas
pueden ser revisadas por personas a solicitud del usuario.

4. CONTENIDO DE USUARIOS Y RETIRO (DMCA/DERECHOS DE AUTOR). El usuario es el
único responsable del contenido que sube (documentos, fotografías, imágenes de
catálogo, pruebas de entrega, mensajes). Al subirlo declara tener los derechos
necesarios. ZIPA dispone de un procedimiento de notificación y retiro: los
${canalDeRetiros(c)}; ZIPA podrá
retirar el contenido reportado y suspender cuentas reincidentes. La
responsabilidad por contenido infractor recae en quien lo subió.

5. CLÁUSULA DE ARBITRAJE Y RENUNCIA A ACCIONES COLECTIVAS. Toda controversia
derivada de estos términos o del uso de la plataforma se resolverá mediante
arbitraje individual conforme a las reglas del centro de arbitraje que ZIPA
designe en la ciudad de domicilio del usuario en Colombia, renunciando las
partes, en la máxima medida permitida por la ley, a iniciar o participar en
acciones colectivas o de clase. Nada de lo anterior limita los derechos
irrenunciables del consumidor bajo la ley colombiana.

6. TARIFAS Y PAGOS. Las tarifas se informan antes de confirmar cada servicio.
Los pagos en línea se procesan a través de pasarelas certificadas; ZIPA no
almacena datos de tarjetas. Un domicilio o un mandado se puede cancelar sin
costo mientras ningún local ni repartidor lo haya aceptado, y hasta cinco
minutos después de que lo acepten si la comida no está lista ni el repartidor ha
llegado al local. Pasado ese tiempo, el usuario puede cancelar pagando lo que ya
se preparó, se compró o se recorrió: la aplicación le muestra el valor máximo
antes de confirmar y ZIPA lo revisa antes de cobrarlo. Un viaje o un envío se
puede cancelar sin costo hasta dos minutos después de que un conductor lo acepte,
siempre que no haya llegado; después se paga la carrera mínima de esa categoría,
por el desplazamiento del conductor. Si el usuario no recibe lo que
pidió —no contesta, no lo acepta o dio mal la dirección— cuando el repartidor
ya lo compró o lo recogió, ZIPA revisará el caso y podrá cobrarle el valor de la
compra y del domicilio. Mientras tenga un saldo pendiente no podrá pedir nuevos
servicios. El usuario puede pedir que se revise el cobro
por Ayuda y soporte, en la aplicación.

7. LIMITACIÓN DE RESPONSABILIDAD. En la máxima medida legal, ZIPA responde
como intermediario tecnológico; el servicio de transporte es prestado por el
conductor o la empresa habilitada.

8. MODIFICACIONES. ZIPA puede publicar nuevas versiones de estos términos; el
uso posterior de la plataforma tras la notificación implica la aceptación de
la versión vigente, y el registro exigirá re-aceptación cuando aplique.`;
}

function textoPrivacidad(version: string): string {
  const c = contactos();
  return `POLÍTICA DE PRIVACIDAD Y TRATAMIENTO DE DATOS — ZIPA (v ${version})

Conforme a la Ley 1581 de 2012 y sus decretos reglamentarios (Colombia).

1. RESPONSABLE Y CANAL DE ATENCIÓN. ZIPA, plataforma de movilidad y envíos.
${canalDeSoporte(c)}
${canalDelTitular(c)}

2. DATOS QUE RECOLECTAMOS Y SU FINALIDAD.
 • Identificación (nombre, teléfono, correo): crear y operar tu cuenta.
 • Ubicación (GPS del dispositivo): emparejar servicios, seguimiento en vivo,
   seguridad de la ruta y geocercas de llegada. También anotamos en qué
   municipio usas la app (solo el municipio). Los conductores comparten
   ubicación en segundo plano mientras están en línea.
 • Documentos e imágenes (cédula, licencia, SOAT, selfies, fotos de entrega):
   verificación de identidad y cumplimiento normativo del transporte.
 • Datos de uso y del dispositivo (identificadores, token de notificaciones):
   notificaciones push, prevención de fraude y soporte.
 • Datos de pago: procesados por la pasarela (Wompi); ZIPA no almacena
   números de tarjeta.

3. USO DE INTELIGENCIA ARTIFICIAL. Utilizamos algoritmos e inteligencia
artificial para el emparejamiento de servicios, la estimación de rutas y
tarifas y la detección de fraudes y anomalías de seguridad. Puedes solicitar
revisión humana de decisiones automatizadas a través de soporte.

4. CON QUIÉN COMPARTIMOS TUS DATOS.
 • Las partes de tu servicio: el conductor o el cliente ve tu nombre. Mientras
   el servicio está en curso puede ver también tu número de teléfono, solo para
   llamarte y coordinar la recogida o la entrega; al terminar deja de estar
   disponible en la app. La empresa de transporte ve el servicio cuando lo
   presta su flota, y el comercio ve tu pedido.
 • Autoridades, cuando la ley lo exige.
 • Proveedores tecnológicos que tratan datos por cuenta nuestra, nombrados uno
   a uno:
   - Google (Maps Platform): direcciones y coordenadas, para buscar
     direcciones, calcular rutas y mostrar mapas.
   - Google Firebase (Cloud Messaging): el identificador de notificaciones de
     tu dispositivo, para avisarte del estado de tu servicio.
   - Meta Platforms (WhatsApp Business Cloud API): tu número y los mensajes
     —incluida la ubicación que compartas— si pides el servicio por WhatsApp.
   - Twilio: tu número, para enviarte el código de verificación por SMS.
   - Wompi (Bancolombia): datos del pago. ZIPA no almacena números de tarjeta.
   - Amazon Web Services o Cloudflare R2: almacenamiento de los documentos y
     fotos que subes.
   - Anthropic (Claude): la foto y el texto de la carta de un comercio, para
     ordenar su menú. No recibe datos de pasajeros ni de conductores.
   - Render y Vercel: alojamiento de la plataforma y de la base de datos.
   - Proveedores de verificación de identidad y antecedentes, cuando el
     servicio esté activado.

5. TRANSFERENCIA INTERNACIONAL. Varios de esos proveedores operan servidores
fuera de Colombia (principalmente en Estados Unidos). Al aceptar esta política
autorizas esa transferencia y transmisión internacional de tus datos, conforme
al artículo 26 de la Ley 1581 de 2012, con proveedores que mantienen niveles
adecuados de protección y contratos de tratamiento de datos.

6. TUS DERECHOS (HABEAS DATA). Puedes conocer, actualizar, rectificar y
suprimir tus datos, y revocar la autorización.
 • Borrado desde la app: Cuenta → Eliminar mi cuenta, sin escribirle a nadie.
 • También desde la web, en la página de eliminación de cuenta, o por el canal
   de atención indicado arriba.
El borrado elimina tu perfil y tus datos de contacto. Conservamos, ya sin
identificarte, los registros de viajes, pagos y facturación que la ley
colombiana obliga a guardar (materia contable y tributaria), y no se puede
borrar una cuenta con un servicio en curso o con saldos pendientes: primero
hay que cerrarlos.

7. SEGURIDAD. Aplicamos medidas técnicas y organizativas razonables:
comunicación cifrada, números de teléfono enmascarados fuera del servicio en
curso y control de acceso interno.

8. MENORES. La plataforma no está dirigida a menores de edad.

9. CAMBIOS. Publicaremos las nuevas versiones en la app y la web; el registro
exigirá re-aceptación cuando la versión cambie.`;
}

// ── Documentos ────────────────────────────────────────────────────────────────

/** Documento vigente del tipo pedido; siembra la v1 si no existe ninguno. */
export async function getActiveLegalDoc(kind: LegalDocKind): Promise<{
  kind: LegalDocKind; version: string; title: string; body: string; publishedAt: string;
}> {
  let doc = await prisma.legalDocument.findFirst({
    where: { kind, active: true },
    orderBy: { publishedAt: 'desc' },
  });
  if (!doc) {
    doc = await prisma.legalDocument.create({
      data: { kind, version: V1, title: _titulo(kind), body: _cuerpo(kind, V1) },
    });
  }
  return {
    kind: doc.kind,
    version: doc.version,
    title: doc.title,
    body: doc.body,
    publishedAt: doc.publishedAt.toISOString(),
  };
}

function _titulo(kind: LegalDocKind): string {
  return kind === 'TERMS' ? 'Términos y Condiciones de Uso' : 'Política de Privacidad';
}

function _cuerpo(kind: LegalDocKind, version: string): string {
  return kind === 'TERMS' ? textoTerminos(version) : textoPrivacidad(version);
}

/** Versión que hoy produciría el código, para compararla con la publicada. */
export function versionDelDia(ahora: Date = new Date()): string {
  return ahora.toISOString().slice(0, 10);
}

/**
 * Publica una versión NUEVA y desactiva la anterior.
 *
 * Esto no existía. `getActiveLegalDoc` solo sembraba la v1 si no había
 * ninguna, así que en cuanto producción sembró la suya **la política de
 * privacidad dejó de poder corregirse**: cambiar el texto en el código no hacía
 * nada. Un documento legal que no se puede actualizar es un problema, no un
 * detalle — el abogado va a querer ajustarlo, y el canal de atención al titular
 * puede cambiar.
 *
 * OJO, y por eso es una acción explícita y no algo que pase al desplegar: el
 * consentimiento se guarda POR VERSIÓN, así que publicar una nueva obliga a
 * **todos** los usuarios a volver a aceptar (con `LEGAL_CONSENT_ENFORCE`
 * activo). Es barato hoy y caro con la app llena de gente.
 *
 * Sin `body` se publica el texto que está en el código, que es lo normal: así
 * el documento vive en git, revisable en un diff, y publicar es apretar un
 * botón. Con `body` se puede pegar la redacción del abogado sin desplegar.
 */
export async function publishLegalDoc(
  kind: LegalDocKind,
  opts: { version?: string; title?: string; body?: string } = {},
): Promise<{ kind: LegalDocKind; version: string; publishedAt: string }> {
  const version = (opts.version ?? versionDelDia()).trim();
  if (!version) throw new LegalError('La versión no puede ir vacía.');

  const yaExiste = await prisma.legalDocument.findUnique({
    where: { kind_version: { kind, version } },
  });
  if (yaExiste) {
    // Reutilizar un número de versión rompería la constancia: dos textos
    // distintos bajo la misma etiqueta y nadie sabría cuál aceptó cada quien.
    throw new LegalError(
      `Ya existe una versión ${version} de ese documento. Usa otra etiqueta.`,
    );
  }

  const body = opts.body?.trim() || _cuerpo(kind, version);
  if (body.length < 200) {
    throw new LegalError('El texto es demasiado corto para ser un documento legal.');
  }

  // Desactivar y crear en una transacción: si quedaran dos activos,
  // `getActiveLegalDoc` devolvería uno u otro según el orden y el usuario
  // aceptaría un documento distinto del que lee el siguiente.
  const [, creado] = await prisma.$transaction([
    prisma.legalDocument.updateMany({ where: { kind, active: true }, data: { active: false } }),
    prisma.legalDocument.create({
      data: { kind, version, title: opts.title?.trim() || _titulo(kind), body },
    }),
  ]);

  return {
    kind: creado.kind,
    version: creado.version,
    publishedAt: creado.publishedAt.toISOString(),
  };
}

// ── Consentimientos ───────────────────────────────────────────────────────────

export type ConsentSubject = 'user' | 'driver' | 'operator';

/**
 * Registra la aceptación de los documentos VIGENTES (términos + privacidad)
 * por el sujeto. Best-effort cuando se llama fire-and-forget desde el registro.
 */
export async function recordConsent(
  subjectKind: ConsentSubject,
  subjectId: string,
  ip?: string | null,
): Promise<void> {
  const [terms, privacy] = await Promise.all([
    getActiveLegalDoc('TERMS'),
    getActiveLegalDoc('PRIVACY'),
  ]);
  await prisma.legalConsent.createMany({
    data: [
      { subjectKind, subjectId, docKind: 'TERMS', docVersion: terms.version, ip: ip ?? null },
      { subjectKind, subjectId, docKind: 'PRIVACY', docVersion: privacy.version, ip: ip ?? null },
    ],
  });
}

/** ¿El sujeto ya aceptó la versión VIGENTE de ambos documentos? */
export async function hasCurrentConsent(
  subjectKind: ConsentSubject,
  subjectId: string,
): Promise<boolean> {
  const [terms, privacy] = await Promise.all([
    getActiveLegalDoc('TERMS'),
    getActiveLegalDoc('PRIVACY'),
  ]);
  const [t, p] = await Promise.all([
    prisma.legalConsent.findFirst({
      where: { subjectKind, subjectId, docKind: 'TERMS', docVersion: terms.version },
    }),
    prisma.legalConsent.findFirst({
      where: { subjectKind, subjectId, docKind: 'PRIVACY', docVersion: privacy.version },
    }),
  ]);
  return !!t && !!p;
}

// ── Takedown DMCA ─────────────────────────────────────────────────────────────

export interface TakedownDTO {
  id: string; reporterName: string; reporterEmail: string;
  contentUrl: string; reason: string; status: string;
  createdAt: string; resolvedAt: string | null; resolvedBy: string | null;
}

function _takedownToDTO(t: {
  id: string; reporterName: string; reporterEmail: string; contentUrl: string;
  reason: string; status: string; createdAt: Date; resolvedAt: Date | null; resolvedBy: string | null;
}): TakedownDTO {
  return {
    id: t.id, reporterName: t.reporterName, reporterEmail: t.reporterEmail,
    contentUrl: t.contentUrl, reason: t.reason, status: t.status,
    createdAt: t.createdAt.toISOString(),
    resolvedAt: t.resolvedAt?.toISOString() ?? null,
    resolvedBy: t.resolvedBy,
  };
}

export async function createTakedownRequest(dto: {
  reporterName?: string; reporterEmail?: string; contentUrl?: string; reason?: string;
}): Promise<TakedownDTO> {
  const name = dto.reporterName?.trim();
  const email = dto.reporterEmail?.trim();
  const url = dto.contentUrl?.trim();
  const reason = dto.reason?.trim();
  if (!name || !email || !url || !reason) {
    throw new LegalError('Se requieren reporterName, reporterEmail, contentUrl y reason.');
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new LegalError('El correo del reportante no es válido.');
  }
  const t = await prisma.takedownRequest.create({
    data: {
      reporterName: name.slice(0, 200),
      reporterEmail: email.slice(0, 200),
      contentUrl: url.slice(0, 500),
      reason: reason.slice(0, 2000),
    },
  });
  console.warn(`[DMCA] Nueva solicitud de retiro ${t.id}: ${url}`);
  return _takedownToDTO(t);
}

export async function listTakedowns(): Promise<TakedownDTO[]> {
  const rows = await prisma.takedownRequest.findMany({
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  return rows.map(_takedownToDTO);
}

export async function resolveTakedown(
  id: string,
  action: 'REMOVED' | 'REJECTED',
  resolvedBy: string,
): Promise<TakedownDTO | null> {
  const t = await prisma.takedownRequest.findUnique({ where: { id } });
  if (!t) return null;
  const updated = await prisma.takedownRequest.update({
    where: { id },
    data: { status: action, resolvedAt: new Date(), resolvedBy },
  });
  return _takedownToDTO(updated);
}
