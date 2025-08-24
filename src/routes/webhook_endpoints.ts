import { Router, Request, Response } from 'express';
import { z } from 'zod';
import crypto from 'crypto';
import { PrismaClient, Prisma } from '../generated/prisma';
import { apiKeyAuth } from '../middleware/apiKey';
import { emitWebhook } from '../services/webhooks';

const prisma = new PrismaClient();
export const webhookEndpointsRouter = Router();

// Simple symmetric encryption for secrets at rest (for demo; replace with KMS in prod)
const ENC_KEY = (process.env.GEOTREASURY_WEBHOOK_SECRET || 'dev-secret')
  .slice(0, 32)
  .padEnd(32, '0');
const IV_LEN = 12;

function encrypt(plain: string) {
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(ENC_KEY), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64');
}

function generateSecret() {
  return crypto.randomBytes(24).toString('hex');
}

const CreateSchema = z.object({
  url: z.string().url(),
  replayWindowMs: z.number().int().min(60000).max(3600000).optional(),
});

webhookEndpointsRouter.post(
  '/v1/webhooks/endpoints',
  apiKeyAuth,
  async (req: Request, res: Response) => {
    const parsed = CreateSchema.safeParse(req.body);
    if (!parsed.success)
      return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
    const merchantId = (req as any).merchantId as string;
    const secret = generateSecret();
    const lastFour = secret.slice(-4);
    const ciphertext = encrypt(secret);

    const endpoint = await prisma.webhookEndpoint.create({
      data: {
        merchant: { connect: { id: merchantId } },
        url: parsed.data.url,
        secret_ciphertext: ciphertext,
        last_four: lastFour,
        replay_window_ms: parsed.data.replayWindowMs ?? 300000,
      },
      select: { id: true, url: true, last_four: true, replay_window_ms: true, status: true },
    });

    return res.status(200).json({ endpoint, secret }); // show secret once
  },
);

webhookEndpointsRouter.get(
  '/v1/webhooks/endpoints',
  apiKeyAuth,
  async (req: Request, res: Response) => {
    const merchantId = (req as any).merchantId as string;
    const endpoints = await prisma.webhookEndpoint.findMany({
      where: { merchantId },
      select: {
        id: true,
        url: true,
        last_four: true,
        status: true,
        replay_window_ms: true,
        created_at: true,
        last_used_at: true,
      },
    });
    return res.status(200).json({ items: endpoints });
  },
);

webhookEndpointsRouter.post(
  '/v1/webhooks/endpoints/:id/revoke',
  apiKeyAuth,
  async (req: Request, res: Response) => {
    const merchantId = (req as any).merchantId as string;
    const id = req.params.id as string;
    const updated = await prisma.webhookEndpoint.updateMany({
      where: { id, merchantId },
      data: { status: 'revoked' as any },
    });
    if (!updated.count) return res.status(404).json({ error: 'not_found' });
    return res.status(200).json({ ok: true });
  },
);

webhookEndpointsRouter.post(
  '/v1/webhooks/endpoints/:id/rotate',
  apiKeyAuth,
  async (req: Request, res: Response) => {
    const merchantId = (req as any).merchantId as string;
    const id = req.params.id as string;
    const secret = generateSecret();
    const ciphertext = encrypt(secret);
    const lastFour = secret.slice(-4);
    const updated = await prisma.webhookEndpoint.updateMany({
      where: { id, merchantId, status: 'active' as any },
      data: { secret_ciphertext: ciphertext, last_four: lastFour },
    });
    if (!updated.count) return res.status(404).json({ error: 'not_found_or_revoked' });
    return res.status(200).json({ secret, lastFour }); // show new secret once
  },
);

webhookEndpointsRouter.post(
  '/v1/webhooks/endpoints/test',
  apiKeyAuth,
  async (req: Request, res: Response) => {
    const merchantId = (req as any).merchantId as string;
    const ok = await emitWebhook(merchantId, 'webhook.test', {
      version: 'v1',
      subscriptionId: 'test',
      customerId: 'test',
      productId: 'test',
      priceId: 'test',
      status: 'test',
      nextDue: null,
      monthsFunded: 0,
      amountBaseUnits: '0',
      tokenUnit: 'lovelace',
      interval: 'none',
      metadata: { type: 'test' },
      entitlements: {},
      occurredAt: new Date().toISOString(),
    });
    if (ok) return res.status(200).json({ delivered: true });
    return res.status(502).json({ delivered: false });
  },
);
