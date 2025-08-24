export type GeoTreasuryClientOptions = {
  baseUrl?: string;
  apiKey: string;
};

export class GeoTreasuryClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(options: GeoTreasuryClientOptions) {
    this.baseUrl = options.baseUrl ?? 'http://localhost:3000';
    this.apiKey = options.apiKey;
  }

  private async request(path: string, init: RequestInit = {}): Promise<any> {
    const url = `${this.baseUrl}${path}`;
    const headers: Record<string, string> = {
      'x-gt-api-key': this.apiKey,
      ...(init.headers as Record<string, string> | undefined),
    };
    const res = await fetch(url, { ...init, headers });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${text}`);
    }
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) return res.json();
    return res.text();
  }

  async createProduct(input: {
    name: string;
    description?: string;
    active?: boolean;
    metadata?: Record<string, unknown>;
    entitlementsDefault?: Record<string, unknown>;
  }) {
    return this.request('/v1/products', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
  }

  async listProducts(params?: { limit?: number; offset?: number; active?: boolean }) {
    const q = new URLSearchParams();
    if (params?.limit !== undefined) q.set('limit', String(params.limit));
    if (params?.offset !== undefined) q.set('offset', String(params.offset));
    if (params?.active !== undefined) q.set('active', String(params.active));
    const qs = q.toString();
    return this.request(`/v1/products${qs ? `?${qs}` : ''}`);
  }

  async createPrice(input: {
    productId: string;
    amountBaseUnits: number;
    interval: 'month' | 'year';
    tokenPolicyId: string;
    tokenAssetNameHex: string;
    tokenDecimals: number;
    taxInclusive?: boolean;
    metadata?: Record<string, unknown>;
    active?: boolean;
  }) {
    return this.request('/v1/prices', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
  }

  async listPrices(params?: { productId?: string }) {
    const q = new URLSearchParams();
    if (params?.productId) q.set('productId', params.productId);
    const qs = q.toString();
    return this.request(`/v1/prices${qs ? `?${qs}` : ''}`);
  }

  async createCustomer(input: {
    email: string;
    externalRef?: string;
    metadata?: Record<string, unknown>;
  }) {
    return this.request('/v1/customers', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
  }

  async createSubscription(input: {
    customerId: string;
    priceId: string;
    returnUrl?: string;
    metadata?: Record<string, unknown>;
    entitlements?: Record<string, unknown>;
  }) {
    return this.request('/v1/subscriptions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
  }

  async getSubscription(id: string) {
    return this.request(`/v1/subscriptions/${encodeURIComponent(id)}`);
  }

  async patchSubscriptionMetadata(
    id: string,
    input: { metadata?: Record<string, unknown>; entitlements?: Record<string, unknown> },
  ) {
    return this.request(`/v1/subscriptions/${encodeURIComponent(id)}/metadata`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
  }

  async changeSubscriptionPrice(id: string, input: { priceId: string }) {
    return this.request(`/v1/subscriptions/${encodeURIComponent(id)}/change-price`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
  }

  async cancelSubscription(id: string) {
    return this.request(`/v1/subscriptions/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
  }

  async rotateApiKey() {
    return this.request('/v1/merchants/api-keys/rotate', { method: 'POST' });
  }
}
