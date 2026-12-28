import type { NextFunction, Request, Response } from 'express';

import { saldoPendiente } from '../services/no-recibido.service';
import { sendPushToClient } from '../services/push.service';

/**
 * Quien debe un servicio que no recibió, o que canceló tarde, no puede pedir
 * nada hasta pagarlo: ni domicilios, ni mandados, ni viajes (decisión del dueño,
 * 28 dic 2026). Va en las rutas que los crean, después de `clientAuthMiddleware`
 * y ANTES del freno anti-spam (un rechazo por deuda no debe gastarle intentos).
 */
export async function clienteSinDeuda(req: Request, res: Response, next: NextFunction): Promise<void> {
  const clientId = req.clientId;
  if (!clientId) { next(); return; }
  try {
    const saldo = await saldoPendiente(clientId);
    if (saldo.total <= 0) { next(); return; }
    // La app de mandados anterior a esta regla cambia cualquier rechazo por
    // «revisa tu conexión»: la notificación es lo único que le dice la verdad.
    void sendPushToClient(clientId, {
      title: 'No pudimos crear tu solicitud', body: saldo.mensaje!, data: { type: 'saldo_pendiente' },
    });
    res.status(403).json({ success: false, code: 'saldo_pendiente', error: saldo.mensaje, data: saldo });
  } catch (err) {
    // Si no se pudo consultar, se deja pedir: un fallo nuestro no puede
    // apagarle los domicilios a toda la ciudad.
    console.error('[NoRecibido] no se pudo consultar el saldo:', err instanceof Error ? err.message : err);
    next();
  }
}
