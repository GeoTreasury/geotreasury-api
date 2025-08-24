import { Request, Response, NextFunction } from 'express';
import { verifyWebhookSignature, isWithinReplayWindow } from '../services/webhooks';

export type BlockfrostVerifierOptions = {
  windowMs?: number;
};

// Verifies Blockfrost-style webhook using env BLOCKFROST_WEBHOOK_SECRET
// Expects headers: x-bf-signature, x-bf-timestamp, x-bf-event-id (optional)
export function verifyBlockfrostWebhook(options?: BlockfrostVerifierOptions) {
  const windowMs = options?.windowMs ?? 5 * 60 * 1000;
  const secret = process.env.BLOCKFROST_WEBHOOK_SECRET;

  return function (req: Request, res: Response, next: NextFunction) {
    if (!secret) return res.status(503).json({ error: 'blockfrost_webhook_secret_missing' });

    const signature = req.header('x-bf-signature');
    const timestamp = req.header('x-bf-timestamp');
    if (!signature || !timestamp)
      return res.status(400).json({ error: 'missing_blockfrost_headers' });

    if (!isWithinReplayWindow(timestamp, windowMs)) {
      return res.status(401).json({ error: 'stale_timestamp' });
    }

    const ok = verifyWebhookSignature(req.body, signature, timestamp, secret);
    if (!ok) return res.status(401).json({ error: 'invalid_signature' });

    return next();
  };
}
