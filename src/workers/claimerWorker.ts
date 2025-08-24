import 'dotenv/config';
import { PrismaClient } from '../generated/prisma';
import { createRedisClient } from '../lib/redis';
import { emitWebhook } from '../services/webhooks';
import { createTransactionBuilder } from '../services/cardano/builder';
import { createCardanoProvider } from '../services/cardano';

const prisma = new PrismaClient();

async function selectDue(limit = 25) {
  const now = new Date();
  return prisma.subscription.findMany({
    where: { next_due_at: { lte: now }, status: 'active' as any },
    orderBy: { next_due_at: 'asc' },
    take: limit,
    select: {
      id: true,
      merchantId: true,
      customerId: true,
      productId: true,
      priceId: true,
      next_due_at: true,
      months_funded_cache: true,
      amount_base_units: true,
      token_unit: true,
      interval: true,
      metadata: true,
      entitlements: true,
    },
  });
}

async function withLock<T>(
  redis: import('ioredis').default,
  key: string,
  ttlMs: number,
  fn: () => Promise<T>,
): Promise<T | null> {
  const ok = await redis.set(`lock:${key}`, '1', 'PX', ttlMs, 'NX');
  if (ok !== 'OK') return null;
  try {
    return await fn();
  } finally {
    await redis.del(`lock:${key}`);
  }
}

async function processOne(redis: import('ioredis').default, sub: any) {
  // Fetch merchant payout configuration
  const merchant = await prisma.merchant.findUnique({
    where: { id: sub.merchantId },
    select: { ubi_percent: true, merchant_payout_address: true, ubi_treasury_address: true },
  });
  if (!merchant) return;

  // Compute split amounts using BigInt scaled math (ubi_percent has 4 decimal places)
  const amount: bigint = BigInt(sub.amount_base_units as any);
  const rateScaled = BigInt(Math.round(Number(merchant.ubi_percent) * 10000));
  const ubiAmount = (amount * rateScaled) / 10000n;
  const merchantAmount = amount - ubiAmount;

  // Build unsigned transaction (placeholder builder)
  const env = process.env;
  const network = (env.CARDANO_NETWORK as 'preprod' | 'mainnet') || 'preprod';
  const apiKey =
    network === 'mainnet' ? env.BLOCKFROST_API_KEY_MAINNET : env.BLOCKFROST_API_KEY_PREPROD;
  const provider = apiKey
    ? createCardanoProvider(network, { blockfrostApiKey: apiKey })
    : undefined;
  const builder = provider
    ? createTransactionBuilder(provider as any)
    : createTransactionBuilder({} as any);

  const outputs = [
    {
      address: merchant.merchant_payout_address,
      amount: [{ unit: sub.token_unit, quantity: String(merchantAmount) }],
    },
    {
      address: merchant.ubi_treasury_address,
      amount: [{ unit: sub.token_unit, quantity: String(ubiAmount) }],
    },
  ];
  const tx = await builder.buildUnsigned({
    inputs: [],
    outputs,
    metadata: { subscriptionId: sub.id },
  });

  let confirmed = false;
  let txHash: string | undefined;
  try {
    if (provider) {
      txHash = await (provider as any).submitTransaction(tx.unsignedCborHex);
      // Poll for confirmation (up to ~30s)
      for (let i = 0; i < 15; i++) {
        const status = await (provider as any).getTransactionStatus(txHash);
        if (status === 'confirmed') {
          confirmed = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  } catch (_err) {
    confirmed = false;
  }

  // Compute next due by interval; for MVP: add 30 days
  const nextDue = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  // Atomic update + event log
  await prisma.$transaction([
    prisma.subscription.update({
      where: { id: sub.id },
      data: {
        next_due_at: nextDue,
        months_funded_cache: (sub.months_funded_cache ?? 0) + 1,
      },
    }),
    prisma.event.create({
      data: {
        merchantId: sub.merchantId,
        type: 'subscription.claimed',
        payload_json: {
          subscriptionId: sub.id,
          amountBaseUnits: String(sub.amount_base_units),
          tokenUnit: sub.token_unit,
          txHash: txHash || null,
          confirmed,
        } as any,
      },
    }),
  ]);
  // Idempotent webhook emission per (subscription, nextDue)
  const idempKey = `claim:${sub.id}:${nextDue.toISOString()}`;
  const idempSet = await redis.set(idempKey, '1', 'EX', 24 * 60 * 60, 'NX');
  if (idempSet === 'OK') {
    await emitWebhook(sub.merchantId, 'subscription.active', {
      version: 'v1',
      subscriptionId: sub.id,
      customerId: sub.customerId,
      productId: sub.productId,
      priceId: sub.priceId,
      status: 'active',
      nextDue: nextDue.toISOString(),
      monthsFunded: (sub.months_funded_cache ?? 0) + 1,
      amountBaseUnits: String(sub.amount_base_units),
      tokenUnit: sub.token_unit,
      interval: sub.interval as any,
      metadata: sub.metadata,
      entitlements: sub.entitlements,
      occurredAt: new Date().toISOString(),
    });
  }
}

async function runOnce() {
  const redis = await createRedisClient();
  try {
    const candidates = await selectDue();
    const concurrency = Math.max(1, parseInt(process.env.CLAIMER_CONCURRENCY || '4', 10));
    for (let i = 0; i < candidates.length; i += concurrency) {
      const slice = candidates.slice(i, i + concurrency);
      await Promise.all(
        slice.map(async (sub) => {
          const lockKey = `subscription:${sub.id}:claim`;
          await withLock(redis, lockKey, 30_000, async () => {
            try {
              await processOne(redis, sub);
            } catch (err: any) {
              const retryKey = `claim:retry:${sub.id}`;
              const attempts = await redis.incr(retryKey);
              const maxAttempts = Math.max(
                1,
                parseInt(process.env.CLAIMER_MAX_ATTEMPTS || '5', 10),
              );
              await redis.expire(retryKey, 24 * 60 * 60);
              if (attempts >= maxAttempts) {
                await redis.lpush(
                  'claimer:dlq',
                  JSON.stringify({
                    subscriptionId: sub.id,
                    merchantId: sub.merchantId,
                    error: err?.message || String(err),
                    occurredAt: Date.now(),
                  }),
                );
              }
            }
            return null;
          });
        }),
      );
      // Brief pause between batches for backpressure
      await new Promise((r) => setTimeout(r, 250));
    }
  } finally {
    await redis.quit();
  }
}

async function main() {
  while (true) {
    await runOnce();
    await new Promise((r) => setTimeout(r, 1000));
  }
}

main().catch((err) => {
  console.error('claimerWorker failed', err);
  process.exit(1);
});
