import { randomBytes } from 'crypto';
import { PromoScope, PromoType, type Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { SIN_DOMICILIO, cabeSinSaberElDomicilio, descuentoDeDomicilio } from '../lib/cupon-domicilio';

// ─────────────────────────────────────────────────────────────────────────────
// Promociones: cupones de descuento y programa de referidos.
//
// El descuento se valida, se canjea y se SELLA en el servicio aquí, en el
// servidor. En un viaje baja la tarifa; en pedidos, compras y mandados baja
// solo el domicilio (`lib/cupon-domicilio`). Siempre lo paga ZIPA.
//
// Referidos: cada usuario tiene un código (NX-XXXXXX). Un usuario nuevo lo
// canjea una sola vez y AMBOS reciben un cupón personal de bienvenida.
// ─────────────────────────────────────────────────────────────────────────────

/** Valor del cupón que reciben referidor y referido (COP, descuento fijo). */
const REFERRAL_REWARD_COP = parseInt(process.env['REFERRAL_REWARD_COP'] ?? '4000', 10);
/** Vigencia de los cupones de referido (días). */
const REFERRAL_REWARD_TTL_DAYS = 30;

export class PromoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PromoError';
  }
}

export type PromoContext = 'trip' | 'order' | 'pooled';

// ─── Referidos ────────────────────────────────────────────────────────────────

function _generateCode(prefix: string): string {
  // Sin 0/O/1/I para que sea fácil de dictar.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i++) suffix += alphabet[bytes[i]! % alphabet.length];
  return `${prefix}-${suffix}`;
}

export async function getOrCreateReferralCode(userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { referralCode: true } });
  if (!user) throw new PromoError('Usuario no encontrado');
  if (user.referralCode) return user.referralCode;

  // Reintenta ante la (improbable) colisión del índice único.
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = _generateCode('NX');
    try {
      const updated = await prisma.user.update({
        where: { id: userId },
        data: { referralCode: code },
      });
      return updated.referralCode!;
    } catch {
      continue;
    }
  }
  throw new PromoError('No se pudo generar el código de referido');
}

async function _grantPersonalCoupon(userId: string, description: string): Promise<void> {
  const expiresAt = new Date(Date.now() + REFERRAL_REWARD_TTL_DAYS * 24 * 60 * 60 * 1000);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await prisma.promoCode.create({
        data: {
          code: _generateCode('REGALO'),
          description,
          type: PromoType.FIXED,
          value: REFERRAL_REWARD_COP,
          scope: PromoScope.ALL,
          perUserLimit: 1,
          maxRedemptions: 1,
          expiresAt,
          createdBy: 'referral',
          ownerUserId: userId,
        },
      });
      return;
    } catch {
      continue;
    }
  }
  throw new PromoError('No se pudo crear el cupón de referido');
}

/**
 * Canjea un código de referido. Solo usuarios que no hayan sido referidos
 * antes y que no se refieran a sí mismos. Premia a ambos con un cupón personal.
 */
export async function redeemReferral(
  userId: string,
  rawCode: string,
): Promise<{ rewardCop: number }> {
  const code = rawCode.trim().toUpperCase();
  if (!code) throw new PromoError('Ingresa un código');

  const referrer = await prisma.user.findUnique({ where: { referralCode: code } });
  if (!referrer) throw new PromoError('Código de referido no válido');
  if (referrer.id === userId) throw new PromoError('No puedes usar tu propio código');

  const me = await prisma.user.findUnique({ where: { id: userId } });
  if (!me) throw new PromoError('Usuario no encontrado');
  if (me.referredById) throw new PromoError('Ya canjeaste un código de referido');

  // El canje se sella con `referredById: null` en el WHERE: quien consigue
  // escribirlo es el único que reparte cupones. Con `update` a secas, dos
  // toques seguidos del botón leían los dos `referredById: null`, pasaban el
  // `if` de arriba y regalaban dos cupones al invitado y dos al que invita.
  const canje = await prisma.user.updateMany({
    where: { id: userId, referredById: null },
    data: { referredById: referrer.id },
  });
  if (canje.count === 0) throw new PromoError('Ya canjeaste un código de referido');

  await _grantPersonalCoupon(userId, 'Bienvenida por referido');
  await _grantPersonalCoupon(referrer.id, `Premio por invitar a ${me.name ?? 'un amigo'}`);

  return { rewardCop: REFERRAL_REWARD_COP };
}

// ─── Cupones ─────────────────────────────────────────────────────────────────

export interface PromoQuote {
  code: string;
  description: string | null;
  discount: number;
  amountAfter: number;
}

function _computeDiscount(
  promo: { type: PromoType; value: number; maxDiscount: number | null },
  amount: number,
): number {
  const raw = promo.type === PromoType.PERCENT
    ? amount * (Math.min(promo.value, 100) / 100)
    : promo.value;
  const capped = promo.maxDiscount != null ? Math.min(raw, promo.maxDiscount) : raw;
  // Nunca descontar más que el total; redondeo a peso.
  return Math.round(Math.min(capped, amount));
}

type Db = Prisma.TransactionClient | typeof prisma;

/**
 * El cupón, si esta persona lo puede usar aquí. Lanza con el motivo. La usan
 * la vista previa y el canje: antes el canje no miraba a qué servicio
 * aplicaba, así que un código «solo pedidos» también bajaba un viaje.
 */
async function _findValidPromo(
  db: Db,
  userId: string,
  rawCode: string,
  amount: number,
  context: PromoContext,
) {
  const code = rawCode.trim().toUpperCase();
  if (!code) throw new PromoError('Ingresa un código');

  const promo = await db.promoCode.findUnique({
    where: { code },
    include: { _count: { select: { redemptions: true } } },
  });
  if (!promo || !promo.active) throw new PromoError('Código no válido');
  if (promo.expiresAt && promo.expiresAt < new Date()) throw new PromoError('Este código ya venció');
  if (promo.ownerUserId && promo.ownerUserId !== userId) throw new PromoError('Código no válido');
  if (promo.scope !== PromoScope.ALL) {
    const needed = context === 'trip' ? PromoScope.TRIPS
      : context === 'pooled' ? PromoScope.INTERCITY
      : PromoScope.ORDERS;
    if (promo.scope !== needed) {
      throw new PromoError(context === 'trip'
        ? 'Este código solo aplica para pedidos'
        : context === 'pooled'
          ? 'Este código no aplica para pasajes intermunicipales'
          : 'Este código solo aplica para viajes');
    }
  }
  if (amount < promo.minAmount) {
    throw new PromoError(`Monto mínimo: $${promo.minAmount.toLocaleString('es-CO')}`);
  }
  if (promo.maxRedemptions != null && promo._count.redemptions >= promo.maxRedemptions) {
    throw new PromoError('Este código alcanzó su límite de usos');
  }
  const myUses = await db.promoRedemption.count({
    where: { promoCodeId: promo.id, userId },
  });
  if (myUses >= promo.perUserLimit) throw new PromoError('Ya usaste este código');

  return promo;
}

/** Valida un código sin canjearlo (para previsualizar el descuento en la app). */
export async function validatePromo(
  userId: string,
  code: string,
  amount: number,
  context: PromoContext,
  /** Lo que vale el domicilio. Las apps de antes no lo mandan. */
  domicilio?: number,
): Promise<PromoQuote> {
  const promo = await _findValidPromo(prisma, userId, code, amount, context);
  const discount = context === 'order'
    ? _descuentoEnDomicilio(promo, domicilio)
    : _computeDiscount(promo, amount);
  return {
    code: promo.code,
    description: promo.description,
    discount,
    amountAfter: Math.max(0, Math.round(amount - discount)),
  };
}

/** En domicilios el cupón baja solo el domicilio (`lib/cupon-domicilio`). */
function _descuentoEnDomicilio(
  promo: { type: PromoType; value: number; maxDiscount: number | null },
  domicilio: number | undefined,
): number {
  if (domicilio === undefined) {
    if (!cabeSinSaberElDomicilio(promo)) {
      throw new PromoError('Actualiza ZIPA para usar este código en domicilios');
    }
    return Math.round(promo.value);
  }
  const d = descuentoDeDomicilio(promo, domicilio);
  if (d <= 0) throw new PromoError(SIN_DOMICILIO);
  return d;
}

/**
 * Canjea el código dentro de una transacción y con la fila del cupón
 * BLOQUEADA: sin eso, dos personas a la vez pasaban las dos el último uso.
 */
async function _canjear(
  userId: string,
  code: string,
  amount: number,
  context: PromoContext,
  descuentoDe: (promo: { type: PromoType; value: number; maxDiscount: number | null }) => number,
  serviceId: string | null = null,
): Promise<PromoQuote & { redemptionId: string }> {
  return prisma.$transaction(async (tx) => {
    const normalized = code.trim().toUpperCase();
    await tx.$queryRaw`SELECT "id" FROM "promo_codes" WHERE "code" = ${normalized} FOR UPDATE`;
    const promo = await _findValidPromo(tx, userId, normalized, amount, context);
    const discount = descuentoDe(promo);
    const r = await tx.promoRedemption.create({
      data: { promoCodeId: promo.id, userId, context, amountBefore: amount, discount, serviceId },
    });
    return {
      redemptionId: r.id,
      code: promo.code,
      description: promo.description,
      discount,
      amountAfter: Math.max(0, Math.round(amount - discount)),
    };
  });
}

/** Canjea el código en un viaje: registra la redención y devuelve el descuento. */
export async function redeemPromo(
  userId: string,
  code: string,
  amount: number,
  context: PromoContext,
): Promise<PromoQuote & { redemptionId: string }> {
  return _canjear(userId, code, amount, context, (p) => _computeDiscount(p, amount));
}

// ─── Cupones en domicilios ────────────────────────────────────────────────────

/**
 * Canjea un cupón contra el domicilio de un servicio que se está creando.
 * Quien llama lo liga al servicio (`ligarCupon`) o, si la creación falla, lo
 * devuelve (`soltarCanje`).
 */
export async function canjearEnDomicilio(
  userId: string,
  code: string,
  montos: { total: number; domicilio: number },
): Promise<{ redemptionId: string; code: string; descuento: number }> {
  const r = await _canjear(
    userId, code, montos.total, 'order', (p) => _descuentoEnDomicilio(p, montos.domicilio),
  );
  return { redemptionId: r.redemptionId, code: r.code, descuento: r.discount };
}

export async function ligarCupon(redemptionId: string, serviceId: string): Promise<void> {
  await prisma.promoRedemption.update({ where: { id: redemptionId }, data: { serviceId } });
}

export async function soltarCanje(redemptionId: string): Promise<void> {
  await prisma.promoRedemption.deleteMany({ where: { id: redemptionId } });
}

/** El servicio se cayó sin costo: el cupón vuelve a quedar disponible. */
export async function devolverCupon(serviceId: string): Promise<void> {
  try {
    await prisma.promoRedemption.deleteMany({ where: { serviceId } });
  } catch (err) {
    console.error('[promo] no se pudo devolver el cupón de', serviceId, err);
  }
}

/**
 * Las apps de antes crean el pedido SIN el código y lo canjean después. Se le
 * aplica al pedido que acaban de crear, para que el descuento que ya vieron en
 * pantalla sea el que de verdad se cobra.
 */
export async function canjearEnPedidoReciente(userId: string, code: string): Promise<PromoQuote> {
  const o = await prisma.order.findFirst({
    where: {
      userId, couponCode: null, mode: 'DELIVERY',
      status: { notIn: ['DELIVERED', 'CANCELLED'] },
      createdAt: { gte: new Date(Date.now() - 3 * 60_000) },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, total: true, deliveryFee: true },
  });
  if (!o) throw new PromoError('No encontramos el pedido para aplicarle el código');
  const r = await _canjear(
    userId, code, o.total, 'order', (p) => _descuentoEnDomicilio(p, o.deliveryFee), o.id,
  );
  const puesto = await prisma.order.updateMany({
    where: { id: o.id, couponCode: null },
    data: { couponCode: r.code, couponDiscount: r.discount, total: { decrement: r.discount } },
  });
  if (puesto.count === 0) {
    await soltarCanje(r.redemptionId);
    throw new PromoError('Ese pedido ya tenía un código');
  }
  return { code: r.code, description: r.description, discount: r.discount, amountAfter: r.amountAfter };
}

// ─── Vista del cliente ────────────────────────────────────────────────────────

export interface ClientPromoOverview {
  referralCode: string;
  referralRewardCop: number;
  alreadyReferred: boolean;
  coupons: Array<{
    code: string;
    description: string | null;
    type: string;
    value: number;
    expiresAt: string | null;
  }>;
}

export async function getClientPromoOverview(userId: string): Promise<ClientPromoOverview> {
  const referralCode = await getOrCreateReferralCode(userId);
  const me = await prisma.user.findUnique({
    where: { id: userId },
    select: { referredById: true },
  });

  // Cupones personales vigentes y aún no usados por este usuario.
  const personal = await prisma.promoCode.findMany({
    where: {
      ownerUserId: userId,
      active: true,
      OR: [{ expiresAt: null }, { expiresAt: { gte: new Date() } }],
    },
    include: { redemptions: { where: { userId } } },
    orderBy: { createdAt: 'desc' },
  });

  return {
    referralCode,
    referralRewardCop: REFERRAL_REWARD_COP,
    alreadyReferred: Boolean(me?.referredById),
    coupons: personal
      .filter((p) => p.redemptions.length < p.perUserLimit)
      .map((p) => ({
        code: p.code,
        description: p.description,
        type: p.type,
        value: p.value,
        expiresAt: p.expiresAt?.toISOString() ?? null,
      })),
  };
}

// ─── Admin ────────────────────────────────────────────────────────────────────

export async function adminCreatePromo(params: {
  code: string;
  description?: string;
  type: 'PERCENT' | 'FIXED';
  value: number;
  scope?: 'ALL' | 'TRIPS' | 'ORDERS' | 'INTERCITY';
  minAmount?: number;
  maxDiscount?: number;
  maxRedemptions?: number;
  perUserLimit?: number;
  expiresAt?: string;
  createdBy: string;
}) {
  const code = params.code.trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,24}$/.test(code)) {
    throw new PromoError('El código debe tener 3–24 caracteres (letras, números, guiones)');
  }
  if (params.type === 'PERCENT' && (params.value <= 0 || params.value > 100)) {
    throw new PromoError('Porcentaje inválido (1–100)');
  }
  if (params.type === 'FIXED' && params.value <= 0) {
    throw new PromoError('El monto debe ser mayor que 0');
  }
  try {
    return await prisma.promoCode.create({
      data: {
        code,
        description: params.description ?? null,
        type: params.type === 'PERCENT' ? PromoType.PERCENT : PromoType.FIXED,
        value: params.value,
        scope: params.scope === 'TRIPS' ? PromoScope.TRIPS
          : params.scope === 'ORDERS' ? PromoScope.ORDERS
          : params.scope === 'INTERCITY' ? PromoScope.INTERCITY
          : PromoScope.ALL,
        minAmount: params.minAmount ?? 0,
        maxDiscount: params.maxDiscount ?? null,
        maxRedemptions: params.maxRedemptions ?? null,
        perUserLimit: params.perUserLimit ?? 1,
        expiresAt: params.expiresAt ? new Date(params.expiresAt) : null,
        createdBy: params.createdBy,
      },
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('Unique constraint')) {
      throw new PromoError('Ya existe un código con ese nombre');
    }
    throw err;
  }
}

// ─── Cupones de una empresa de transporte ────────────────────────────────────
//
// Los emite la EMPRESA y los asume ella: es la única forma de que un descuento
// en un pasaje de bus se pueda ejecutar hoy, porque ese dinero no pasa por la
// plataforma y no hay comisión de la que descontarlo (ver `lib/cupon-pasaje.ts`).
// Por eso nacen con scope INTERCITY y con su `operatorId` puesto.

export async function operatorCreatePromo(operatorId: string, params: {
  code: string;
  description?: string;
  type: 'PERCENT' | 'FIXED';
  value: number;
  minAmount?: number;
  maxDiscount?: number;
  maxRedemptions?: number;
  perUserLimit?: number;
  expiresAt?: string;
}) {
  const promo = await adminCreatePromo({
    ...params,
    scope: 'INTERCITY',
    createdBy: `operator:${operatorId}`,
  });
  // `adminCreatePromo` no conoce empresas: se marca aquí, en la misma llamada,
  // para que no exista ni un instante un cupón de pasaje sin dueño — uno así
  // se leería como «de la plataforma» y se rechazaría al canjearlo.
  return prisma.promoCode.update({
    where: { id: promo.id },
    data: { operatorId },
  });
}

export async function operatorListPromos(operatorId: string) {
  const promos = await prisma.promoCode.findMany({
    where: { operatorId },
    include: { _count: { select: { redemptions: true } } },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  return promos.map((p) => ({
    id: p.id,
    code: p.code,
    description: p.description,
    type: p.type,
    value: p.value,
    minAmount: p.minAmount,
    maxDiscount: p.maxDiscount,
    maxRedemptions: p.maxRedemptions,
    perUserLimit: p.perUserLimit,
    expiresAt: p.expiresAt?.toISOString() ?? null,
    active: p.active,
    redemptions: p._count.redemptions,
    createdAt: p.createdAt.toISOString(),
  }));
}

/** Activa o desactiva uno SUYO. El `operatorId` en el where es la pertenencia. */
export async function operatorTogglePromo(operatorId: string, id: string, active: boolean) {
  const r = await prisma.promoCode.updateMany({
    where: { id, operatorId },
    data: { active },
  });
  if (r.count === 0) throw new PromoError('Ese código no es de tu empresa.');
  return { id, active };
}

export async function adminListPromos() {
  const promos = await prisma.promoCode.findMany({
    where: { createdBy: { not: 'referral' } },
    include: { _count: { select: { redemptions: true } } },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });

  // De quién es cada uno. Desde que las empresas emiten los suyos, esta lista
  // los mezcla con los de la plataforma, y sin el nombre delante un admin
  // podría desactivar la promoción de una empresa creyendo que es nuestra.
  const ids = [...new Set(promos.map((p) => p.operatorId).filter((x): x is string => !!x))];
  const empresas = ids.length
    ? new Map(
        (await prisma.operator.findMany({
          where: { id: { in: ids } },
          select: { id: true, legalName: true, tradeName: true },
        })).map((o) => [o.id, o.tradeName ?? o.legalName]),
      )
    : new Map<string, string>();

  return promos.map((p) => ({
    operatorName: p.operatorId ? empresas.get(p.operatorId) ?? 'Empresa' : null,
    id: p.id,
    code: p.code,
    description: p.description,
    type: p.type,
    value: p.value,
    scope: p.scope,
    minAmount: p.minAmount,
    maxRedemptions: p.maxRedemptions,
    perUserLimit: p.perUserLimit,
    redemptions: p._count.redemptions,
    expiresAt: p.expiresAt?.toISOString() ?? null,
    active: p.active,
    createdAt: p.createdAt.toISOString(),
  }));
}

export async function adminTogglePromo(id: string, active: boolean) {
  return prisma.promoCode.update({ where: { id }, data: { active } });
}
