import 'dotenv/config';
import { PrismaClient } from '../generated/prisma';
import { createRedisClient } from '../lib/redis';
import { emitWebhook } from '../services/webhooks';
import { createCardanoProvider } from '../services/cardano';
import client from 'prom-client';
import http from 'http';

const prisma = new PrismaClient();

// Metrics
const scansTotal = new client.Counter({
  name: 'monitor_scans_total',
  help: 'Number of subscriptions scanned',
});
const alertsTotal = new client.Counter({
  name: 'monitor_alerts_total',
  help: 'Number of topup_needed alerts sent',
});
const balanceFetchMs = new client.Histogram({
  name: 'monitor_balance_fetch_ms',
  help: 'Balance fetch latency ms',
  buckets: [10, 25, 50, 100, 250, 500, 1000],
});
client.register.registerMetric(scansTotal);
client.register.registerMetric(alertsTotal);
client.register.registerMetric(balanceFetchMs);

function maybeStartMetricsServer() {
  const portStr = process.env.MONITOR_METRICS_PORT;
  if (!portStr) return;
  const port = parseInt(portStr, 10);
  if (!Number.isFinite(port)) return;
  const server = http.createServer(async (req, res) => {
    if (req.url === '/metrics') {
      res.setHeader('Content-Type', client.register.contentType);
      res.end(await client.register.metrics());
      return;
    }
    res.statusCode = 404;
    res.end('not found');
  });
  server.listen(port, () => {
    console.log(`Monitor metrics listening on :${port}/metrics`);
  });
}
maybeStartMetricsServer();

async function getProvider() {
  const env = process.env;
  const network = (env.CARDANO_NETWORK as 'preprod' | 'mainnet') || 'preprod';
  const apiKey =
    network === 'mainnet' ? env.BLOCKFROST_API_KEY_MAINNET : env.BLOCKFROST_API_KEY_PREPROD;
  return apiKey ? createCardanoProvider(network, { blockfrostApiKey: apiKey }) : undefined;
}

async function listActiveSubs(limit = 50) {
  return prisma.subscription.findMany({
    where: { status: 'active' as any },
    orderBy: { updated_at: 'asc' },
    take: limit,
    select: {
      id: true,
      merchantId: true,
      productId: true,
      priceId: true,
      script_address: true,
      token_unit: true,
      amount_base_units: true,
      interval: true,
      next_due_at: true,
      months_funded_cache: true,
      metadata: true,
      entitlements: true,
    },
  });
}

async function computeBalanceForToken(
  redis: import('ioredis').default,
  provider: any,
  address: string,
  tokenUnit: string,
): Promise<bigint> {
  if (!provider) return 0n;
  const cacheTtlSec = Math.max(1, parseInt(process.env.MONITOR_BALANCE_TTL_SEC || '30', 10));
  const key = `monitor:bal:${address}:${tokenUnit}`;
  const cached = await redis.get(key);
  if (cached) return BigInt(cached);
  const t0 = Date.now();
  const utxos = await provider.getUtxos(address);
  balanceFetchMs.observe(Date.now() - t0);
  let sum = 0n;
  for (const u of utxos) {
    const arr = u.amount as Array<{ unit: string; quantity: string }>;
    for (const a of arr) {
      if (a.unit === tokenUnit) sum += BigInt(a.quantity);
    }
  }
  await redis.set(key, sum.toString(), 'EX', cacheTtlSec);
  return sum;
}

async function processOne(redis: import('ioredis').default, provider: any, sub: any) {
  if (!sub.script_address) return;
  const bal = await computeBalanceForToken(redis, provider, sub.script_address, sub.token_unit);
  const perInterval = BigInt(sub.amount_base_units as any);
  if (perInterval <= 0) return;
  const monthsFunded = Number(bal / perInterval);

  const thresholdMonths = Math.max(1, parseInt(process.env.MONITOR_THRESHOLD_MONTHS || '1', 10));
  // Also alert if approaching next due within N days
  const daysBeforeDue = Math.max(0, parseInt(process.env.MONITOR_DAYS_BEFORE_DUE || '7', 10));
  const now = Date.now();
  const nextDueMs = sub.next_due_at ? new Date(sub.next_due_at).getTime() : null;
  const dueSoon = nextDueMs ? nextDueMs - now <= daysBeforeDue * 24 * 60 * 60 * 1000 : false;

  scansTotal.inc();
  if (monthsFunded < thresholdMonths || dueSoon) {
    const idempKey = `monitor:topup:${sub.id}:${thresholdMonths}`;
    const nx = await redis.set(idempKey, '1', 'EX', 24 * 60 * 60, 'NX');
    if (nx === 'OK') {
      await emitWebhook(sub.merchantId, 'topup_needed', {
        version: 'v1',
        subscriptionId: sub.id,
        customerId: '',
        productId: sub.productId,
        priceId: sub.priceId,
        status: 'active',
        nextDue: sub.next_due_at ? new Date(sub.next_due_at).toISOString() : null,
        monthsFunded,
        amountBaseUnits: String(sub.amount_base_units),
        tokenUnit: sub.token_unit,
        interval: sub.interval as any,
        metadata: sub.metadata,
        entitlements: sub.entitlements,
        occurredAt: new Date().toISOString(),
      });
      alertsTotal.inc();
      await prisma.event.create({
        data: {
          merchantId: sub.merchantId,
          type: 'subscription.topup_needed',
          payload_json: {
            subscriptionId: sub.id,
            monthsFunded,
            thresholdMonths,
            dueSoon,
          } as any,
        },
      });
    }
  }
}

async function runOnce() {
  const redis = await createRedisClient();
  try {
    const provider = await getProvider();
    const subs = await listActiveSubs();
    const concurrency = Math.max(1, parseInt(process.env.MONITOR_CONCURRENCY || '4', 10));
    const batchJitterMs = Math.max(0, parseInt(process.env.MONITOR_BATCH_JITTER_MS || '100', 10));
    for (let i = 0; i < subs.length; i += concurrency) {
      const slice = subs.slice(i, i + concurrency);
      await Promise.all(slice.map((s) => processOne(redis, provider, s)));
      const jitter = Math.floor(Math.random() * batchJitterMs);
      await new Promise((r) => setTimeout(r, 250 + jitter));
    }
  } finally {
    await redis.quit();
  }
}

async function main() {
  while (true) {
    await runOnce();
    await new Promise((r) => setTimeout(r, 2000));
  }
}

main().catch((err) => {
  console.error('monitorWorker failed', err);
  process.exit(1);
});
