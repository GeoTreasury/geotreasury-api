import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { PrismaClient } from '../generated/prisma';

const prisma = new PrismaClient();

export async function apiKeyAuth(req: Request, res: Response, next: NextFunction) {
  const key = req.header('x-gt-api-key');
  if (!key) return res.status(401).json({ error: 'missing_api_key' });

  const hash = crypto.createHash('sha256').update(key).digest('hex');
  const merchant = await prisma.merchant.findFirst({ where: { api_key_hash: hash } });
  if (!merchant) return res.status(403).json({ error: 'invalid_api_key' });

  (req as any).merchantId = merchant.id;
  next();
}
