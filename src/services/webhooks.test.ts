import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import { verifyWebhookSignature, isWithinReplayWindow } from './webhooks';

function canonicalStringify(value: any): string {
  return JSON.stringify(value, (_key, val) => {
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const sorted: Record<string, any> = {};
      Object.keys(val)
        .sort()
        .forEach((k) => {
          sorted[k] = (val as any)[k];
        });
      return sorted;
    }
    return val;
  });
}

describe('webhooks signature', () => {
  it('verifies valid signature for canonical JSON', () => {
    const payload = { version: 'v1', b: 2, a: 1 };
    const ts = String(Date.now());
    const secret = 'testsecretkey0000';
    const raw = canonicalStringify(payload);
    const h = crypto
      .createHmac('sha256', secret)
      .update(ts + '.' + raw)
      .digest('hex');
    expect(verifyWebhookSignature(payload, h, ts, secret)).toBe(true);
  });

  it('rejects invalid signature', () => {
    const payload = { version: 'v1', b: 2, a: 1 };
    const ts = String(Date.now());
    const secret = 'testsecretkey0000';
    const wrong = '00'.repeat(32);
    expect(verifyWebhookSignature(payload, wrong, ts, secret)).toBe(false);
  });
});

describe('replay window', () => {
  it('accepts fresh timestamp', () => {
    const ts = String(Date.now());
    expect(isWithinReplayWindow(ts, 300000)).toBe(true);
  });

  it('rejects stale timestamp', () => {
    const fiveMinPlus = String(Date.now() - 301000);
    expect(isWithinReplayWindow(fiveMinPlus, 300000)).toBe(false);
  });
});
