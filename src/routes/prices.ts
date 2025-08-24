import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { PrismaClient, Prisma } from '../generated/prisma';
import { apiKeyAuth } from '../middleware/apiKey';

const prisma = new PrismaClient();
export const pricesRouter = Router();

const serializePrice = (p: any) => ({
  id: p.id,
  productId: p.productId,
  active: p.active,
  amountBaseUnits: p.amount_base_units?.toString(),
  interval: p.interval,
  tokenPolicyId: p.token_policy_id,
  tokenAssetNameHex: p.token_asset_name_hex,
  tokenDecimals: p.token_decimals,
  taxInclusive: p.tax_inclusive,
  metadata: p.metadata,
  createdAt: p.created_at,
  updatedAt: p.updated_at,
});

const CreatePriceSchema = z.object({
  productId: z.string().min(1),
  amountBaseUnits: z.coerce.bigint().refine((v) => v > 0n, 'must be > 0'),
  interval: z.enum(['month', 'year']),
  tokenPolicyId: z.string().min(1),
  tokenAssetNameHex: z.string().min(1),
  tokenDecimals: z.number().int().min(0),
  taxInclusive: z.boolean().optional(),
  active: z.boolean().optional(),
  metadata: z.record(z.string(), z.any()).optional(),
});

pricesRouter.post('/v1/prices', apiKeyAuth, async (req: Request, res: Response) => {
  const parsed = CreatePriceSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  }
  const merchantId = (req as any).merchantId as string;
  const b = parsed.data;

  // Ensure product belongs to merchant
  const product = await prisma.product.findFirst({ where: { id: b.productId, merchantId } });
  if (!product) return res.status(404).json({ error: 'product_not_found' });

  const data: Prisma.PriceCreateInput = {
    product: { connect: { id: b.productId } },
    active: b.active ?? true,
    amount_base_units: b.amountBaseUnits,
    interval: b.interval as any,
    token_policy_id: b.tokenPolicyId,
    token_asset_name_hex: b.tokenAssetNameHex,
    token_decimals: b.tokenDecimals,
    ...(b.taxInclusive !== undefined ? { tax_inclusive: b.taxInclusive } : {}),
    ...(b.metadata !== undefined
      ? { metadata: b.metadata as unknown as Prisma.InputJsonValue }
      : {}),
  };

  try {
    const price = await prisma.price.create({ data });
    return res.status(200).json({ priceId: price.id });
  } catch (err) {
    return res.status(500).json({ error: 'internal_error' });
  }
});

const ListPricesQuerySchema = z.object({
  productId: z.string().optional(),
});

pricesRouter.get('/v1/prices', apiKeyAuth, async (req: Request, res: Response) => {
  const parsed = ListPricesQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  }
  const merchantId = (req as any).merchantId as string;
  const { productId } = parsed.data;

  const where: Prisma.PriceWhereInput = {
    product: { merchantId },
    ...(productId ? { productId } : {}),
  };

  const items = await prisma.price.findMany({ where, orderBy: { created_at: 'desc' } });
  const out = items.map(serializePrice);
  return res.status(200).json({ items: out });
});
