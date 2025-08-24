import crypto from 'crypto';
import axios from 'axios';
import { createRedisClient } from '../lib/redis';
import { PrismaClient } from '../generated/prisma';
import client from 'prom-client';

const prisma = new PrismaClient();

// AES-256-GCM decrypt for endpoint secrets (ciphertext format: iv(12) + tag(16) + enc)
const ENC_KEY = (process.env.GEOTREASURY_WEBHOOK_SECRET || 'dev-secret')
  .slice(0, 32)
  .padEnd(32, '0');
const IV_LEN = 12;

function decryptSecret(ciphertextB64: string): string {
  const buf = Buffer.from(ciphertextB64, 'base64');
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(IV_LEN, IV_LEN + 16);
  const enc = buf.subarray(IV_LEN + 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(ENC_KEY), iv);
  decipher.setAuthTag(tag);
  const dec = Buffer.concat([decipher.update(enc), decipher.final()]);
  return dec.toString('utf8');
}

export type WebhookEvent = {
  version?: string;
  subscriptionId: string;
  customerId: string;
  productId: string;
  priceId: string;
  status: string;
  nextDue: string | null;
  monthsFunded: number;
  amountBaseUnits: string;
  tokenUnit: string;
  interval: string;
  metadata: any;
  entitlements: any;
  occurredAt: string;
};

// v1 event types and payloads (per-event TypeScript types)
export type WebhookEventType =
  | 'subscription.created'
  | 'subscription.active'
  | 'subscription.past_due'
  | 'subscription.canceled'
  | 'topup_needed'
  | 'webhook.test';

export interface WebhookBaseV1 {
  version?: 'v1';
  subscriptionId: string;
  customerId: string;
  productId: string;
  priceId: string;
  status: string;
  nextDue: string | null;
  monthsFunded: number;
  amountBaseUnits: string;
  tokenUnit: string;
  interval: string;
  metadata: any;
  entitlements: any;
  occurredAt: string;
}

export type SubscriptionCreatedPayloadV1 = WebhookBaseV1;
export type SubscriptionActivePayloadV1 = WebhookBaseV1;
export type SubscriptionPastDuePayloadV1 = WebhookBaseV1;
export type SubscriptionCanceledPayloadV1 = WebhookBaseV1;
export type TopupNeededPayloadV1 = WebhookBaseV1;

export type WebhookPayloadByTypeV1 = {
  'subscription.created': SubscriptionCreatedPayloadV1;
  'subscription.active': SubscriptionActivePayloadV1;
  'subscription.past_due': SubscriptionPastDuePayloadV1;
  'subscription.canceled': SubscriptionCanceledPayloadV1;
  topup_needed: TopupNeededPayloadV1;
  'webhook.test': WebhookBaseV1;
};

function sign(body: string, timestamp: string, secret: string) {
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(timestamp + '.' + body);
  return hmac.digest('hex');
}

// Canonical JSON stringifier: deterministic key ordering, no whitespace
function canonicalStringify(value: any): string {
  return JSON.stringify(value, (_key, val) => {
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const sorted: Record<string, any> = {};
      Object.keys(val)
        .sort()
        .forEach((k) => {
          sorted[k] = (val as any)[k];
        });
      return sorted;
    }
    return val;
  });
}

export function verifyWebhookSignature(
  payload: any,
  signatureHex: string,
  timestamp: string,
  secret: string,
): boolean {
  try {
    const body = canonicalStringify(payload);
    const computed = crypto
      .createHmac('sha256', secret)
      .update(timestamp + '.' + body)
      .digest('hex');
    return crypto.timingSafeEqual(Buffer.from(computed, 'hex'), Buffer.from(signatureHex, 'hex'));
  } catch {
    return false;
  }
}

export function isWithinReplayWindow(timestamp: string, windowMs: number): boolean {
  const now = Date.now();
  const ts = Number(timestamp);
  return Number.isFinite(ts) && Math.abs(now - ts) <= windowMs;
}

const webhookDeliveries = new client.Counter({
  name: 'webhook_deliveries_total',
  help: 'Webhook deliveries',
  labelNames: ['result'],
});
client.register.registerMetric(webhookDeliveries);

const webhookDeliveryLatency = new client.Histogram({
  name: 'webhook_delivery_latency_ms',
  help: 'Webhook delivery latency in ms',
  buckets: [50, 100, 250, 500, 1000, 2000, 5000, 10000],
});
client.register.registerMetric(webhookDeliveryLatency);

const webhookEnqueued = new client.Counter({
  name: 'webhook_enqueued_total',
  help: 'Webhook enqueued jobs',
  labelNames: ['dedup'],
});
client.register.registerMetric(webhookEnqueued);

export async function emitWebhook(
  merchantId: string,
  type: string,
  payload: WebhookEvent,
): Promise<boolean> {
  // Prefer endpoint table; fallback to merchant.webhook_url + env secret if none exists
  const endpoint = await prisma.webhookEndpoint.findFirst({
    where: { merchantId, status: 'active' as any },
    orderBy: { created_at: 'desc' },
  });
  let url: string | null = endpoint?.url ?? null;
  let signingSecret: string | null = null;
  if (endpoint) {
    try {
      signingSecret = decryptSecret(endpoint.secret_ciphertext);
    } catch {
      signingSecret = null;
    }
  }
  if (!url) {
    const merchant = await prisma.merchant.findUnique({
      where: { id: merchantId },
      select: { webhook_url: true },
    });
    url = merchant?.webhook_url ?? null;
  }
  if (!url) return false;

  const timestamp = String(Date.now());
  const eventId = crypto
    .createHash('sha256')
    .update(`${merchantId}:${type}:${timestamp}:${Math.random()}`)
    .digest('hex');
  const payloadEnvelope = { version: payload.version ?? 'v1', ...payload };
  const body = canonicalStringify(payloadEnvelope);
  const secret = signingSecret || process.env.GEOTREASURY_WEBHOOK_SECRET || 'dev-secret';
  const signature = sign(body, timestamp, secret);

  const headers = {
    'x-gt-signature': signature,
    'x-gt-timestamp': timestamp,
    'x-gt-event': type,
    'x-gt-event-id': eventId,
    'x-gt-version': payloadEnvelope.version,
    'x-gt-replay-window-ms': String(endpoint?.replay_window_ms ?? 300000),
    'content-type': 'application/json',
  };

  // Enqueue delivery job in Redis for async processing with retries/DLQ
  const redis = await createRedisClient();
  // Idempotent enqueue: NX set with short TTL suppresses duplicates
  const enqueueKey = `webhooks:enqueue:${eventId}`;
  const setOk = await redis.set(enqueueKey, '1', 'EX', 60, 'NX');
  if (setOk !== 'OK') {
    webhookEnqueued.labels('duplicate').inc();
    await redis.quit();
    return true; // already enqueued recently
  }
  webhookEnqueued.labels('new').inc();
  const job = {
    id: eventId,
    merchantId,
    url,
    headers,
    body,
    attempt: 0,
    maxAttempts: 6,
    backoffScheduleMs: [60000, 300000, 900000, 3600000, 7200000, 14400000],
    createdAt: Date.now(),
    eventType: type,
  };
  await redis.lpush('webhooks:queue', JSON.stringify(job));
  await redis.quit();
  return true;
}

// Simple worker loop (polling). In production, run as separate process/service.
export async function processWebhookJobsOnce(): Promise<void> {
  const redis = await createRedisClient();
  const item = await redis.rpop('webhooks:queue');
  if (!item) {
    await redis.quit();
    return;
  }
  const job = JSON.parse(item) as {
    id: string;
    merchantId: string;
    url: string;
    headers: Record<string, string>;
    body: string;
    attempt: number;
    maxAttempts: number;
    backoffScheduleMs: number[];
    createdAt: number;
    eventType: string;
  };
  try {
    // Delivery idempotency: if delivered key exists, skip
    const deliveredKey = `webhooks:delivered:${job.id}`;
    const exists = await redis.exists(deliveredKey);
    if (exists) {
      await redis.quit();
      return;
    }
    const start = Date.now();
    await axios.post(job.url, job.body, { headers: job.headers, timeout: 5000 });
    webhookDeliveryLatency.observe(Date.now() - start);
    // Mark delivered for 24h
    await redis.set(deliveredKey, '1', 'EX', 24 * 60 * 60);
    webhookDeliveries.labels('success').inc();
    await redis.quit();
    return;
  } catch (err) {
    job.attempt += 1;
    if (job.attempt >= job.maxAttempts) {
      // push to DLQ
      await redis.lpush(
        'webhooks:dlq',
        JSON.stringify({ ...job, failedAt: Date.now(), error: (err as Error)?.message }),
      );
      webhookDeliveries.labels('failed').inc();
      await redis.quit();
      return;
    }
    // requeue with backoff + jitter
    const schedule =
      job.backoffScheduleMs && job.backoffScheduleMs.length ? job.backoffScheduleMs : [60000];
    const idx = Math.min(job.attempt - 1, schedule.length - 1);
    const baseMs = schedule[idx] ?? 60000;
    const jitter = Math.floor(
      Math.random() * Math.min(30000, Math.max(1000, Math.floor(baseMs * 0.1))),
    );
    const delayMs = baseMs + jitter;
    const runAt = Date.now() + delayMs;
    await redis.zadd('webhooks:scheduled', String(runAt), JSON.stringify(job));
    await redis.quit();
    return;
  }
}

// Promote scheduled jobs when due
export async function promoteScheduledWebhookJobs(): Promise<void> {
  const now = Date.now();
  const redis = await createRedisClient();
  const due = await redis.zrangebyscore('webhooks:scheduled', 0, now, 'LIMIT', 0, 50);
  if (due.length) {
    const multi = redis.multi();
    for (const item of due) {
      multi.lpush('webhooks:queue', item);
      multi.zrem('webhooks:scheduled', item);
    }
    await multi.exec();
  }
  await redis.quit();
}
