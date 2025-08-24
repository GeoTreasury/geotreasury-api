import { Router } from 'express';
import { z } from 'zod';
import { PrismaClient, Prisma } from '../generated/prisma';
import { appendAuditLog } from '../services/auditLog';
import crypto from 'crypto';
import { apiKeyAuth } from '../middleware/apiKey';

const prisma = new PrismaClient();
export const merchantsRouter = Router();

const SettingsSchema = z.object({
  ubiPercent: z.number().min(0.02).max(0.1),
  tokenPolicyId: z.string().min(1),
  tokenAssetNameHex: z.string().min(1),
  tokenDecimals: z.number().int().min(0),
  merchantPayoutAddress: z.string().min(1),
  ubiTreasuryAddress: z.string().min(1),
  metadata: z.record(z.string(), z.any()).optional(),
});

merchantsRouter.post('/v1/merchants/settings', apiKeyAuth, async (req, res) => {
  const parse = SettingsSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({ error: 'validation_error', details: parse.error.flatten() });
  }
  const merchantId = (req as any).merchantId as string;
  const b = parse.data;

  const updateData: Prisma.MerchantUpdateInput = {
    ubi_percent: b.ubiPercent,
    token_policy_id: b.tokenPolicyId,
    token_asset_name_hex: b.tokenAssetNameHex,
    token_decimals: b.tokenDecimals,
    merchant_payout_address: b.merchantPayoutAddress,
    ubi_treasury_address: b.ubiTreasuryAddress,
    ...(b.metadata !== undefined
      ? { metadata: b.metadata as unknown as Prisma.InputJsonValue }
      : {}),
  };

  await prisma.merchant.update({
    where: { id: merchantId },
    data: updateData,
  });
  await appendAuditLog({
    merchantId,
    actorKey: req.header('x-gt-api-key') || '',
    action: 'merchant.settings.update',
    resourceType: 'merchant',
    resourceId: merchantId,
    payload: b,
  });
  return res.json({ ok: true });
});

// Rotate API key: returns the new key once
merchantsRouter.post('/v1/merchants/api-keys/rotate', apiKeyAuth, async (req, res) => {
  const merchantId = (req as any).merchantId as string;
  const newKey = crypto.randomBytes(24).toString('hex');
  const hash = crypto.createHash('sha256').update(newKey).digest('hex');
  await prisma.merchant.update({ where: { id: merchantId }, data: { api_key_hash: hash } });
  await appendAuditLog({
    merchantId,
    actorKey: req.header('x-gt-api-key') || '',
    action: 'merchant.api_key.rotate',
    resourceType: 'merchant',
    resourceId: merchantId,
    payload: { lastFour: newKey.slice(-4) },
  });
  return res.status(200).json({ apiKey: newKey });
});
