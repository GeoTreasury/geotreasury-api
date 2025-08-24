import { BlockfrostProvider } from './blockfrost';
import { CardanoNetwork, CardanoProvider } from './types';

export function createCardanoProvider(
  network: CardanoNetwork,
  opts?: { blockfrostApiKey?: string },
): CardanoProvider {
  if (opts?.blockfrostApiKey) {
    return new BlockfrostProvider(network, opts.blockfrostApiKey);
  }
  throw new Error('No Cardano provider configured');
}

export * from './types';
export * from './blockfrost';
export * from './builder';

import { PrismaClient } from '../../generated/prisma';
import { emitWebhook } from '../webhooks';

// Minimal handler: when Blockfrost notifies of activity on a script address,
// mark related pending subscriptions as active and emit subscription.active
export async function handleBlockfrostEvent(event: any): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const payload = event?.payload || event;
    const address: string | undefined = payload?.address || payload?.script_address;
    if (!address) return;

    const subs = await prisma.subscription.findMany({
      where: { script_address: address, status: { in: ['pending', 'past_due', 'active'] as any } },
      select: {
        id: true,
        merchantId: true,
        customerId: true,
        productId: true,
        priceId: true,
        status: true,
        next_due_at: true,
        months_funded_cache: true,
        amount_base_units: true,
        token_unit: true,
        interval: true,
        metadata: true,
        entitlements: true,
      },
    });

    for (const s of subs) {
      // Transition pending -> active on first observed activity
      if (s.status === ('pending' as any)) {
        await prisma.subscription.update({
          where: { id: s.id },
          data: { status: 'active' as any },
        });
      }

      await emitWebhook(s.merchantId, 'subscription.active', {
        version: 'v1',
        subscriptionId: s.id,
        customerId: s.customerId,
        productId: s.productId,
        priceId: s.priceId,
        status: s.status === ('pending' as any) ? 'active' : (s.status as any),
        nextDue: s.next_due_at ? new Date(s.next_due_at).toISOString() : null,
        monthsFunded: s.months_funded_cache ?? 0,
        amountBaseUnits: String(s.amount_base_units),
        tokenUnit: s.token_unit,
        interval: s.interval as any,
        metadata: s.metadata,
        entitlements: s.entitlements,
        occurredAt: new Date().toISOString(),
      });
    }
  } finally {
    await prisma.$disconnect();
  }
}
