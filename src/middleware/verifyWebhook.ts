import { Request, Response, NextFunction } from 'express';
import { verifyWebhookSignature, isWithinReplayWindow } from '../services/webhooks';
import { createRedisClient } from '../lib/redis';

type SecretProvider = string | ((req: Request) => Promise<string> | string);

export type WebhookVerifierOptions = {
  windowMs?: number;
  useRedisIdempotency?: boolean;
};

export function createGeoTreasuryWebhookVerifier(
  getSecret: SecretProvider,
  options?: WebhookVerifierOptions,
) {
  const windowMs = options?.windowMs ?? 5 * 60 * 1000;
  const useRedis = options?.useRedisIdempotency ?? true;

  return async function verify(req: Request, res: Response, next: NextFunction) {
    const signature = req.header('x-gt-signature');
    const timestamp = req.header('x-gt-timestamp');
    const eventId = req.header('x-gt-event-id');

    if (!signature || !timestamp) {
      return res.status(400).json({ error: 'missing_signature_headers' });
    }

    if (!isWithinReplayWindow(timestamp, windowMs)) {
      return res.status(401).json({ error: 'stale_timestamp' });
    }

    const secret = typeof getSecret === 'string' ? getSecret : await getSecret(req);
    const valid = verifyWebhookSignature(req.body, signature, timestamp, secret);
    if (!valid) {
      return res.status(401).json({ error: 'invalid_signature' });
    }

    if (useRedis && eventId) {
      const redis = await createRedisClient();
      const key = `webhooks:inbound:${eventId}`;
      const seconds = Math.max(1, Math.floor(windowMs / 1000));
      const setOk = await redis.set(key, '1', 'EX', seconds, 'NX');
      await redis.quit();
      if (setOk !== 'OK') {
        return res.status(409).json({ error: 'duplicate_event' });
      }
    }

    return next();
  };
}
