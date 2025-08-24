import express from 'express';
import request from 'supertest';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Bypass API key middleware in tests
vi.mock('../middleware/apiKey', () => ({
  apiKeyAuth: (_req: any, _res: any, next: any) => {
    (_req as any).merchantId = 'm_1';
    next();
  },
}));

// Mock Prisma client used by the router
vi.mock('../generated/prisma', () => {
  class MockPrismaClient {
    customer = {
      findFirst: vi.fn().mockResolvedValue({ id: 'c_1' }),
    };
    price = {
      findFirst: vi.fn().mockResolvedValue({
        id: 'price_1',
        amount_base_units: BigInt(1000),
        token_policy_id: 'policy',
        token_asset_name_hex: 'asset',
        token_decimals: 6,
        interval: 'month',
        product: { id: 'prod_1' },
      }),
    };
    subscription = {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'sub_1' }),
      findUnique: vi.fn().mockResolvedValue({ id: 'sub_1', subscription_nft: 'nft_abc' }),
    };
  }
  return { PrismaClient: MockPrismaClient as any, Prisma: {} as any };
});

// Mock Redis client
vi.mock('../lib/redis', () => ({
  createRedisClient: vi.fn(async () => ({
    set: vi.fn(async () => 'OK'),
    quit: vi.fn(async () => undefined),
  })),
}));

// Mock webhooks emitter
vi.mock('../services/webhooks', () => ({
  emitWebhook: vi.fn(() => undefined),
}));

// Mock mint service to avoid external calls
vi.mock('../services/mint', () => ({
  mintSubscriptionNft: vi.fn(async () => ({ ok: true })),
}));

// Import router under test AFTER mocks
import { subscriptionsRouter } from './subscriptions';

describe('POST /v1/subscriptions (integration)', () => {
  beforeEach(() => {
    // Ensure deterministic env for tests
    process.env.NFT_MINTING_MODE = '';
    process.env.CARDANO_NETWORK = 'preprod';
  });

  it('creates a subscription and returns onchain hints', async () => {
    const app = express();
    app.use(express.json());
    app.use(subscriptionsRouter);

    const res = await request(app)
      .post('/v1/subscriptions')
      .set('x-gt-api-key', 'test-key')
      .send({ customerId: 'c_1', priceId: 'price_1' });

    if (res.status !== 200) {
      console.error('Response:', res.status, res.text);
    }
    expect(res.status).toBe(200);

    expect(res.body).toHaveProperty('subscriptionId', 'sub_1');
    expect(res.body).toHaveProperty('onchain');
    expect(res.body.onchain).toMatchObject({
      tokenUnit: expect.stringContaining('policy.'),
      amountPerInterval: '1000',
    });
  });
});
