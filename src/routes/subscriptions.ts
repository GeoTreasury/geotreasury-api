import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { PrismaClient, Prisma } from '../generated/prisma';
import { apiKeyAuth } from '../middleware/apiKey';
import { emitWebhook, WebhookEvent } from '../services/webhooks';
import { createRedisClient } from '../lib/redis';
import crypto from 'crypto';
import { mintSubscriptionNft } from '../services/mint';
import { buildSubscriptionDatum, deriveScriptAddress } from '../services/datum';

const prisma = new PrismaClient();
export const subscriptionsRouter = Router();

const CreateSubSchema = z.object({
  customerId: z.string().min(1),
  priceId: z.string().min(1),
  returnUrl: z.string().url().optional(),
  metadata: z.record(z.string(), z.any()).optional(),
  entitlements: z.record(z.string(), z.any()).optional(),
});

function toEvent(sub: any): WebhookEvent {
  return {
    subscriptionId: sub.id,
    customerId: sub.customerId,
    productId: sub.productId,
    priceId: sub.priceId,
    status: sub.status,
    nextDue: sub.next_due_at ? new Date(sub.next_due_at).toISOString() : null,
    monthsFunded: sub.months_funded_cache ?? 0,
    amountBaseUnits: sub.amount_base_units?.toString() ?? '0',
    tokenUnit: sub.token_unit,
    interval: sub.interval,
    metadata: sub.metadata ?? null,
    entitlements: sub.entitlements ?? null,
    occurredAt: new Date().toISOString(),
  };
}

subscriptionsRouter.post('/v1/subscriptions', apiKeyAuth, async (req: Request, res: Response) => {
  const parsed = CreateSubSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  }
  const merchantId = (req as any).merchantId as string;
  const b = parsed.data;

  // Ownership checks
  const [customer, price] = await Promise.all([
    prisma.customer.findFirst({ where: { id: b.customerId, merchantId }, select: { id: true } }),
    prisma.price.findFirst({
      where: { id: b.priceId, product: { merchantId } },
      include: { product: { select: { id: true } } },
    }),
  ]);

  if (!customer) return res.status(404).json({ error: 'customer_not_found' });
  if (!price) return res.status(404).json({ error: 'price_not_found' });

  const tokenUnit = `${price.token_policy_id}.${price.token_asset_name_hex}`;

  // Idempotency: suppress duplicate creations for same (merchant, customer, price) briefly
  const redis = await createRedisClient();
  const idemKey = `subs:create:${merchantId}:${customer?.id}:${price.id}`;
  const nx = await redis.set(idemKey, '1', 'EX', 60, 'NX');
  if (nx !== 'OK') {
    const existing = await prisma.subscription.findFirst({
      where: { merchantId, customerId: customer.id, priceId: price.id },
      orderBy: { created_at: 'desc' },
      select: { id: true, script_address: true, next_due_at: true },
    });
    await redis.quit();
    if (existing) {
      return res.status(200).json({
        subscriptionId: existing.id,
        onchain: {
          scriptAddress: existing.script_address,
          tokenUnit,
          tokenDecimals: price.token_decimals,
          amountPerInterval: price.amount_base_units.toString(),
          nextDue: existing.next_due_at ? new Date(existing.next_due_at).toISOString() : null,
        },
      });
    }
    return res.status(409).json({ error: 'duplicate_request' });
  }

  // Compute initial next due (MVP: month=30d, year=365d)
  const now = Date.now();
  const nextDueAt = new Date(
    price.interval === ('year' as any)
      ? now + 365 * 24 * 60 * 60 * 1000
      : now + 30 * 24 * 60 * 60 * 1000,
  );

  // Placeholder script address & subscription NFT
  const scriptAddress = deriveScriptAddress(
    (process.env.CARDANO_NETWORK as 'preprod' | 'mainnet') || 'preprod',
    merchantId,
    price.product.id,
  );
  async function generateUniqueNft(): Promise<string> {
    for (let i = 0; i < 5; i++) {
      const candidate = `nft_sub_${crypto.randomBytes(8).toString('hex')}`;
      const exists = await prisma.subscription.findFirst({
        where: { subscription_nft: candidate },
        select: { id: true },
      });
      if (!exists) return candidate;
    }
    // Fallback to timestamp entropy
    return `nft_sub_${Date.now().toString(16)}_${Math.random().toString(16).slice(2)}`;
  }
  const subscriptionNft = await generateUniqueNft();

  const data: Prisma.SubscriptionCreateInput = {
    merchant: { connect: { id: merchantId } },
    customer: { connect: { id: customer.id } },
    product: { connect: { id: price.product.id } },
    price: { connect: { id: price.id } },
    provider: 'cardano' as any,
    amount_base_units: price.amount_base_units,
    token_unit: tokenUnit,
    interval: price.interval as any,
    status: 'pending' as any,
    next_due_at: nextDueAt,
    script_address: scriptAddress,
    subscription_nft: subscriptionNft,
    ...(b.metadata !== undefined
      ? { metadata: b.metadata as unknown as Prisma.InputJsonValue }
      : {}),
    ...(b.entitlements !== undefined
      ? { entitlements: b.entitlements as unknown as Prisma.InputJsonValue }
      : {}),
  };

  const created = await prisma.subscription.create({ data, select: { id: true } });

  // Optionally mint NFT via external service (non-fatal)
  let mintWarning: string | undefined;
  if (process.env.NFT_MINTING_MODE === 'external') {
    try {
      await mintSubscriptionNft(created.id, {
        name: 'GeoTreasury Subscription',
        subscriptionId: created.id,
      });
    } catch (err: any) {
      mintWarning = err?.message || 'mint_failed';
    }
  }

  const full = await prisma.subscription.findUnique({ where: { id: created.id } });
  if (full) {
    // Build datum placeholder for client/off-chain coordination (not used on-chain yet)
    const intervalSecs =
      price.interval === ('year' as any) ? 365 * 24 * 60 * 60 : 30 * 24 * 60 * 60;
    const datum = buildSubscriptionDatum({
      merchantPkh: 'merchant_pkh_placeholder',
      userPkh: 'user_pkh_placeholder',
      tokenUnit,
      amountPerInterval: price.amount_base_units.toString(),
      intervalSecs,
      nextDueMs: nextDueAt.getTime(),
      subscriptionNft: full.subscription_nft || 'nft_placeholder',
    });
    void emitWebhook(merchantId, 'subscription.created', toEvent(full));
  }

  await redis.quit();
  return res.status(200).json({
    subscriptionId: created.id,
    onchain: {
      scriptAddress,
      tokenUnit,
      tokenDecimals: price.token_decimals,
      amountPerInterval: price.amount_base_units.toString(),
      nextDue: nextDueAt.toISOString(),
    },
    ...(mintWarning ? { warnings: { nftMint: mintWarning } } : {}),
  });
});

subscriptionsRouter.get(
  '/v1/subscriptions/:id',
  apiKeyAuth,
  async (req: Request, res: Response) => {
    const merchantId = (req as any).merchantId as string;
    const id = req.params.id as string;

    const s = await prisma.subscription.findFirst({
      where: { id, merchantId },
      select: {
        status: true,
        next_due_at: true,
        months_funded_cache: true,
        productId: true,
        priceId: true,
        metadata: true,
        entitlements: true,
      },
    });

    if (!s) return res.status(404).json({ error: 'not_found' });

    return res.status(200).json({
      status: s.status,
      nextDue: s.next_due_at,
      monthsFunded: s.months_funded_cache ?? 0,
      productId: s.productId,
      priceId: s.priceId,
      metadata: s.metadata ?? null,
      entitlements: s.entitlements ?? null,
    });
  },
);

// PATCH metadata / entitlements (partial merge)
const PatchMetaSchema = z.object({
  metadata: z.record(z.string(), z.any()).optional(),
  entitlements: z.record(z.string(), z.any()).optional(),
});

subscriptionsRouter.patch(
  '/v1/subscriptions/:id/metadata',
  apiKeyAuth,
  async (req: Request, res: Response) => {
    const merchantId = (req as any).merchantId as string;
    const id = req.params.id as string;
    const parsed = PatchMetaSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
    }
    const sub = await prisma.subscription.findFirst({ where: { id, merchantId } });
    if (!sub) return res.status(404).json({ error: 'not_found' });

    const merge = (a: any, b: any) => (a && b ? { ...a, ...b } : (b ?? a ?? null));
    const newMetadata = merge(sub.metadata as any, parsed.data.metadata as any);
    const newEntitlements = merge(sub.entitlements as any, parsed.data.entitlements as any);

    const updated = await prisma.subscription.update({
      where: { id },
      data: {
        ...(parsed.data.metadata !== undefined
          ? { metadata: (newMetadata ?? null) as unknown as Prisma.InputJsonValue }
          : {}),
        ...(parsed.data.entitlements !== undefined
          ? { entitlements: (newEntitlements ?? null) as unknown as Prisma.InputJsonValue }
          : {}),
      },
    });

    void emitWebhook(merchantId, 'subscription.updated', toEvent(updated));

    return res.status(200).json({
      subscriptionId: id,
      metadata: newMetadata ?? null,
      entitlements: newEntitlements ?? null,
    });
  },
);

// POST change price (schedule at next cycle; for MVP we update immediately and return effectiveOn)
const ChangePriceSchema = z.object({ priceId: z.string().min(1) });

subscriptionsRouter.post(
  '/v1/subscriptions/:id/change-price',
  apiKeyAuth,
  async (req: Request, res: Response) => {
    const merchantId = (req as any).merchantId as string;
    const id = req.params.id as string;
    const parsed = ChangePriceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
    }

    const sub = await prisma.subscription.findFirst({
      where: { id, merchantId },
      include: { price: { include: { product: true } } },
    });
    if (!sub) return res.status(404).json({ error: 'not_found' });

    const newPrice = await prisma.price.findFirst({
      where: { id: parsed.data.priceId, product: { merchantId } },
      include: { product: true },
    });
    if (!newPrice) return res.status(404).json({ error: 'price_not_found' });

    const updated = await prisma.subscription.update({
      where: { id },
      data: {
        priceId: newPrice.id,
        productId: newPrice.product.id,
        amount_base_units: newPrice.amount_base_units,
        token_unit: `${newPrice.token_policy_id}.${newPrice.token_asset_name_hex}`,
        interval: newPrice.interval as any,
      },
    });

    void emitWebhook(merchantId, 'subscription.updated', toEvent(updated));

    return res.status(200).json({
      subscriptionId: id,
      productId: newPrice.product.id,
      priceId: newPrice.id,
      effectiveOn: 'next_cycle',
    });
  },
);

// POST cancel
subscriptionsRouter.post(
  '/v1/subscriptions/:id/cancel',
  apiKeyAuth,
  async (req: Request, res: Response) => {
    const merchantId = (req as any).merchantId as string;
    const id = req.params.id as string;

    const sub = await prisma.subscription.findFirst({
      where: { id, merchantId },
      select: { id: true },
    });
    if (!sub) return res.status(404).json({ error: 'not_found' });

    const updated = await prisma.subscription.update({
      where: { id },
      data: { status: 'canceled' as any },
    });
    void emitWebhook(merchantId, 'subscription.canceled', toEvent(updated));
    return res.status(200).json({ status: 'canceled' });
  },
);
