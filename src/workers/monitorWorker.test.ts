import { describe, it, expect, vi } from 'vitest';
import { computeBalanceForToken } from './monitorUtils';

describe('monitor utils', () => {
  it('computes balance with caching', async () => {
    const redis = {
      store: new Map<string, string>(),
      async get(k: string) {
        return this.store.get(k) || null;
      },
      async set(k: string, v: string) {
        this.store.set(k, v);
        return 'OK';
      },
    } as any;
    const provider = {
      async getUtxos(_addr: string) {
        return [
          {
            amount: [
              { unit: 'token', quantity: '100' },
              { unit: 'other', quantity: '1' },
            ],
          },
          { amount: [{ unit: 'token', quantity: '50' }] },
        ];
      },
    } as any;

    const a = await computeBalanceForToken(redis, provider, 'addr1', 'token');
    expect(a).toBe(150n);
    // Cached path
    const b = await computeBalanceForToken(redis, provider, 'addr1', 'token');
    expect(b).toBe(150n);
  });
});
