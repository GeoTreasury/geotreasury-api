import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { PrismaClient, Prisma } from '../generated/prisma';
import { apiKeyAuth } from '../middleware/apiKey';

const prisma = new PrismaClient();
export const productsRouter = Router();

const CreateProductSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  active: z.boolean().optional(),
  metadata: z.record(z.string(), z.any()).optional(),
  entitlementsDefault: z.record(z.string(), z.any()).optional(),
});

productsRouter.post('/v1/products', apiKeyAuth, async (req: Request, res: Response) => {
  const parsed = CreateProductSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  }
  const merchantId = (req as any).merchantId as string;
  const b = parsed.data;

  try {
    const data: Prisma.ProductCreateInput = {
      merchant: { connect: { id: merchantId } },
      name: b.name,
      active: b.active ?? true,
      ...(b.description !== undefined ? { description: b.description } : {}),
      ...(b.metadata !== undefined
        ? { metadata: b.metadata as unknown as Prisma.InputJsonValue }
        : {}),
      ...(b.entitlementsDefault !== undefined
        ? { entitlements_default: b.entitlementsDefault as unknown as Prisma.InputJsonValue }
        : {}),
    };

    const product = await prisma.product.create({ data });
    return res.status(200).json({ productId: product.id });
  } catch (err: any) {
    if (err?.code === 'P2002') {
      return res.status(409).json({ error: 'duplicate_product_name' });
    }
    return res.status(500).json({ error: 'internal_error' });
  }
});

const ListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  active: z.coerce.boolean().optional(),
});

productsRouter.get('/v1/products', apiKeyAuth, async (req: Request, res: Response) => {
  const parsed = ListQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  }
  const { limit, offset, active } = parsed.data;
  const merchantId = (req as any).merchantId as string;

  const where: Prisma.ProductWhereInput = {
    merchantId,
    ...(active !== undefined ? { active } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.product.findMany({ where, skip: offset, take: limit, orderBy: { created_at: 'desc' } }),
    prisma.product.count({ where }),
  ]);

  return res.status(200).json({ items, total, limit, offset });
});

productsRouter.get('/v1/products/:id', apiKeyAuth, async (req: Request, res: Response) => {
  const merchantId = (req as any).merchantId as string;
  const id = req.params.id as string;
  const product = await prisma.product.findFirst({ where: { id, merchantId } });
  if (!product) return res.status(404).json({ error: 'not_found' });
  return res.status(200).json(product);
});
