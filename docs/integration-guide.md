# Integration Guide

## Prerequisites
- Obtain your API key (rotate via `POST /v1/merchants/api-keys/rotate`)
- Configure merchant settings
- Optional: set up a webhook endpoint to receive events

## Quick Start (Node.js)

### Create a Product
```js
await fetch('http://localhost:3000/v1/products', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-gt-api-key': process.env.GT_API_KEY },
  body: JSON.stringify({ name: 'Pro', active: true })
});
```

### Create a Price
```js
await fetch('http://localhost:3000/v1/prices', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'x-gt-api-key': process.env.GT_API_KEY },
  body: JSON.stringify({ productId: '<PRODUCT_ID>', amountBaseUnits: 1000000, interval: 'month', tokenPolicyId: 'policy', tokenAssetNameHex: '5553444d', tokenDecimals: 6 })
});
```

### Create a Customer
```js
await fetch('http://localhost:3000/v1/customers', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'x-gt-api-key': process.env.GT_API_KEY },
  body: JSON.stringify({ email: 'user@example.com', externalRef: 'ext-001' })
});
```

### Create a Subscription
```js
await fetch('http://localhost:3000/v1/subscriptions', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'x-gt-api-key': process.env.GT_API_KEY },
  body: JSON.stringify({ customerId: '<CUST_ID>', priceId: '<PRICE_ID>', metadata: { orderId: '123' } })
});
```

## Webhook Verification (Node.js)
```js
const crypto = require('crypto');
function canonicalStringify(value) {
  return JSON.stringify(value, (k, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const o = {}; Object.keys(v).sort().forEach((key) => (o[key] = v[key])); return o;
    }
    return v;
  });
}
function verify(payloadObj, signature, timestamp, secret) {
  const raw = canonicalStringify(payloadObj);
  const h = crypto.createHmac('sha256', secret).update(timestamp + '.' + raw).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(signature, 'hex'));
}
```

## Testing Tools
- Postman collection at `docs/postman/`
- Webhook test endpoint `POST /v1/webhooks/endpoints/test`
- Blockfrost inbound webhook for Cardano indexing
