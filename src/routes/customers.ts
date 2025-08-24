import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { PrismaClient, Prisma } from '../generated/prisma';
import { apiKeyAuth } from '../middleware/apiKey';

const prisma = new PrismaClient();
export const customersRouter = Router();

const CreateCustomerSchema = z.object({
  email: z.string().email(),
  externalRef: z.string().optional(),
  metadata: z.record(z.string(), z.any()).optional(),
});

customersRouter.post('/v1/customers', apiKeyAuth, async (req: Request, res: Response) => {
  const parsed = CreateCustomerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  }
  const merchantId = (req as any).merchantId as string;
  const b = parsed.data;

  try {
    let customerId: string;

    if (b.externalRef) {
      // Idempotent on (merchantId, external_ref)
      const upsert = await prisma.customer.upsert({
        where: { merchantId_external_ref: { merchantId, external_ref: b.externalRef } },
        create: {
          merchant: { connect: { id: merchantId } },
          email: b.email,
          external_ref: b.externalRef,
          ...(b.metadata !== undefined
            ? { metadata: b.metadata as unknown as Prisma.InputJsonValue }
            : {}),
        },
        update: {
          email: b.email,
          ...(b.metadata !== undefined
            ? { metadata: b.metadata as unknown as Prisma.InputJsonValue }
            : {}),
        },
        select: { id: true },
      });
      customerId = upsert.id;
    } else {
      // Idempotent on (merchantId, email)
      const existing = await prisma.customer.findUnique({
        where: { merchantId_email: { merchantId, email: b.email } },
        select: { id: true },
      });
      if (existing) {
        customerId = existing.id;
      } else {
        const created = await prisma.customer.create({
          data: {
            merchant: { connect: { id: merchantId } },
            email: b.email,
            ...(b.metadata !== undefined
              ? { metadata: b.metadata as unknown as Prisma.InputJsonValue }
              : {}),
          },
          select: { id: true },
        });
        customerId = created.id;
      }
    }

    return res.status(200).json({ customerId });
  } catch (err: any) {
    if (err?.code === 'P2002') {
      return res.status(409).json({ error: 'duplicate_customer' });
    }
    return res.status(500).json({ error: 'internal_error' });
  }
});
