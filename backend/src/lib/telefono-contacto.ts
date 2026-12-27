// ── El teléfono al que se llama durante un servicio ──────────────────────────
//
// Dos números distintos conviven en la cuenta: `phone`, que es con el que se
// ENTRA, y `contactPhone`, que la persona escribe para que la llamen (quien
// entra con Google o Apple no tiene el primero). El segundo no está verificado
// y por eso solo sirve para marcar.

/** Celular colombiano en +57XXXXXXXXXX, o null. Los fijos no reciben WhatsApp ni SMS. */
export function celularDeContacto(crudo: string | null | undefined): string | null {
  const d = (crudo ?? '').replace(/\D/g, '');
  const local = d.length === 12 && d.startsWith('57') ? d.slice(2) : d;
  return /^3\d{9}$/.test(local) ? `+57${local}` : null;
}

/** ¿Se puede marcar? Una cuenta borrada deja un valor que no es un número. */
export function telefonoUtil(crudo: string | null | undefined): string | null {
  const v = (crudo ?? '').trim();
  if (!v || /[a-z]/i.test(v)) return null;
  const d = v.replace(/\D/g, '');
  if (d.length < 7 || d.length > 15) return null;
  return celularDeContacto(v) ?? (v.startsWith('+') ? `+${d}` : d);
}
