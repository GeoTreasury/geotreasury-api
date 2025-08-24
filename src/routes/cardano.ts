import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { apiKeyAuth } from '../middleware/apiKey';
import { verifyBlockfrostWebhook } from '../middleware/verifyBlockfrost';
import { ipAllowlistFromEnv } from '../middleware/ipAllowlist';
import { createRedisClient } from '../lib/redis';

export const cardanoRouter = Router();

const ValidateSchema = z.object({ address: z.string().min(1) });

cardanoRouter.post('/v1/cardano/validate', apiKeyAuth, async (req: Request, res: Response) => {
  const parsed = ValidateSchema.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  const provider = req.app.locals.cardano as any | undefined;
  if (!provider) return res.status(503).json({ error: 'cardano_unavailable' });
  const ok = await provider.validateAddress(parsed.data.address);
  return res.status(200).json({ valid: ok });
});

const UtxosSchema = z.object({ address: z.string().min(1) });

cardanoRouter.post('/v1/cardano/utxos', apiKeyAuth, async (req: Request, res: Response) => {
  const parsed = UtxosSchema.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  const provider = req.app.locals.cardano as any | undefined;
  if (!provider) return res.status(503).json({ error: 'cardano_unavailable' });
  const utxos = await provider.getUtxos(parsed.data.address);
  return res.status(200).json({ items: utxos });
});

// Inbound Blockfrost webhook to avoid polling
// Configure webhook in Blockfrost pointing to this URL
cardanoRouter.post(
  '/v1/cardano/blockfrost/webhook',
  ipAllowlistFromEnv('BLOCKFROST_IP_ALLOWLIST'),
  verifyBlockfrostWebhook(),
  async (req: Request, res: Response) => {
    try {
      const redis = await createRedisClient();
      const eventId = (req.headers['x-bf-event-id'] as string) || undefined;
      const payload = req.body;
      // Enqueue for an internal cardano worker to process
      await redis.lpush(
        'cardano:blockfrost:events',
        JSON.stringify({ id: eventId, payload, receivedAt: Date.now() }),
      );
      await redis.quit();
      return res.status(200).json({ ok: true });
    } catch (err: any) {
      return res.status(500).json({ error: 'internal_error', message: err?.message || 'failed' });
    }
  },
);
