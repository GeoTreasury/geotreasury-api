# GeoTreasury Merchant API Guide

This guide documents the current GeoTreasury REST API for merchants.

## Base URL
- Local development: `http://localhost:3000`

OpenAPI spec: `docs/openapi.yaml`

Integration guide: `docs/integration-guide.md`

### Node SDK stub
Use the minimal client in `src/sdk/client.ts`:
```ts
import { GeoTreasuryClient } from '../src/sdk/client';

const gt = new GeoTreasuryClient({ apiKey: process.env.GT_API_KEY! });
const product = await gt.createProduct({ name: 'Pro Subscription', active: true });
```

## Authentication
- Use an API key via request header:
  - `x-gt-api-key: <your-api-key>`
- Get/set the webhook URL and merchant defaults via `POST /v1/merchants/settings`.

## Headers
- `Content-Type: application/json` for requests with a body
- `x-gt-api-key: <your-api-key>` for all endpoints

## Rate Limits
- Global rate limit: 120 requests per minute (429 returned when exceeded)

## Errors
- 400: `validation_error` (payload schema invalid)
- 401: `missing_api_key`
- 403: `invalid_api_key`
- 404: `not_found|product_not_found|price_not_found|customer_not_found`
- 409: `duplicate_*` (unique constraint conflicts)
- 500: `internal_error`

---

## Merchant Settings

### POST /v1/merchants/settings
Update merchant settings and webhook URL.

Request
```json
{
  "ubiPercent": 0.02,
  "tokenPolicyId": "policy123",
  "tokenAssetNameHex": "5553444d",
  "tokenDecimals": 6,
  "merchantPayoutAddress": "addr_test1qpayout",
  "ubiTreasuryAddress": "addr_test1qubi",
  "metadata": { "env": "dev" }
}
```
Response
```json
{ "ok": true }
```

### POST /v1/merchants/api-keys/rotate
Rotate the API key. Returns the new key once.

Response
```json
{ "apiKey": "<new-key>" }
```
Notes:
- Store the key securely; it cannot be retrieved later.
- All future requests must use the new `x-gt-api-key` header.

---

## Products

### POST /v1/products
Create a product.

Request
```json
{ "name": "Pro Subscription", "description": "Monthly tier", "active": true,
  "metadata": { "category": "subs" },
  "entitlementsDefault": { "features": ["feature:a","feature:b"] }
}
```
Response
```json
{ "productId": "..." }
```

### GET /v1/products?limit=20&offset=0&active=true
List products for your merchant.

Response
```json
{ "items": [ { "id": "...", "name": "Pro Subscription", "active": true, ... } ],
  "total": 1, "limit": 20, "offset": 0 }
```

### GET /v1/products/:id
Fetch a product by id.

Response
```json
{ "id": "...", "name": "Pro Subscription", "active": true, ... }
```

---

## Prices

### POST /v1/prices
Create a price for an existing product.

Request
```json
{
  "productId": "<product-id>",
  "amountBaseUnits": 1000000,
  "interval": "month",
  "tokenPolicyId": "policy123",
  "tokenAssetNameHex": "5553444d",
  "tokenDecimals": 6,
  "taxInclusive": false,
  "active": true,
  "metadata": { "note": "intro price" }
}
```
Response
```json
{ "priceId": "..." }
```

### GET /v1/prices?productId=<productId>
List prices. If `productId` is omitted, lists all prices for your merchant.

Note: `amountBaseUnits` is returned as a string to avoid BigInt JSON issues.

Response
```json
{ "items": [
  {
    "id": "...",
    "productId": "...",
    "active": true,
    "amountBaseUnits": "1000000",
    "interval": "month",
    "tokenPolicyId": "policy123",
    "tokenAssetNameHex": "5553444d",
    "tokenDecimals": 6,
    "taxInclusive": false,
    "metadata": null,
    "createdAt": "2025-08-22T18:37:56.000Z",
    "updatedAt": "2025-08-22T18:37:56.000Z"
  }
]}
```

---

## Customers

### POST /v1/customers
Create or upsert a customer. Idempotent on `(merchantId, externalRef)` if provided; otherwise on `(merchantId, email)`.

Request
```json
{ "email": "user@example.com", "externalRef": "ext-001", "metadata": { "plan": "pro" } }
```
Response
```json
{ "customerId": "..." }
```

---

## Subscriptions

### POST /v1/subscriptions
Create a subscription for a customer and price. Returns on-chain hints for wallet UI.

If NFT minting is enabled (`NFT_MINTING_MODE=external`), the API will call the configured minting service to issue a subscription NFT and persist its `policyId.assetNameHex`.

Request
```json
{
  "customerId": "<customer-id>",
  "priceId": "<price-id>",
  "returnUrl": "http://localhost:3000/return",
  "metadata": { "orderId": "123" },
  "entitlements": { "feature:a": true }
}
```
Response
```json
{
  "subscriptionId": "...",
  "onchain": {
    "scriptAddress": "addr_script_...",
    "tokenUnit": "<policyId>.<assetHex>",
    "tokenDecimals": 6,
    "amountPerInterval": "1000000",
    "nextDue": "2025-09-21T00:00:00.000Z"
  }
}
```

### GET /v1/subscriptions/:id
Fetch subscription info.

Response
```json
{
  "status": "pending",
  "nextDue": null,
  "monthsFunded": 0,
  "productId": "...",
  "priceId": "...",
  "metadata": null,
  "entitlements": null
}
```

### PATCH /v1/subscriptions/:id/metadata
Partially merge `metadata` and/or `entitlements`.

Request
```json
{ "metadata": { "tag": "vip" }, "entitlements": { "feature:b": true } }
```
Response
```json
{ "subscriptionId": "...", "metadata": { "tag": "vip" }, "entitlements": { "feature:b": true } }
```

### POST /v1/subscriptions/:id/change-price
Schedule a price change (MVP: immediate update, returns `effectiveOn: next_cycle`)

Request
```json
{ "priceId": "<new-price-id>" }
```
Response
```json
{ "subscriptionId": "...", "productId": "...", "priceId": "...", "effectiveOn": "next_cycle" }
```

### POST /v1/subscriptions/:id/cancel
Cancel a subscription.

Response
```json
{ "status": "canceled" }
```

---

## Webhooks

When events occur, GeoTreasury delivers JSON webhooks to your configured endpoint. You can manage endpoints and secrets per merchant.

Headers
- `x-gt-signature`: hex-encoded HMAC-SHA256 of `timestamp + '.' + rawBody` using your secret
- `x-gt-timestamp`: unix ms timestamp
- `x-gt-event`: event type (e.g., `subscription.created`)
- `x-gt-event-id`: unique id per delivery (use for idempotency)
- `x-gt-version`: payload version (e.g., `v1`)
- `x-gt-replay-window-ms`: max allowed age difference for replay protection (e.g., `300000`)

Example payload
```json
{
  "version": "v1",
  "subscriptionId": "...",
  "customerId": "...",
  "productId": "...",
  "priceId": "...",
  "status": "pending",
  "nextDue": null,
  "monthsFunded": 0,
  "amountBaseUnits": "1000000",
  "tokenUnit": "<policy>.<assetHex>",
  "interval": "month",
  "metadata": null,
  "entitlements": null,
  "occurredAt": "2025-08-22T18:40:00.000Z"
}
```

Events
- `subscription.created`
- `subscription.active`
- `subscription.canceled`
- `subscription.past_due`
- `topup_needed`

### Manage Webhook Endpoints & Secrets

Create endpoint (returns secret once):
```
POST /v1/webhooks/endpoints
Headers: x-gt-api-key, Content-Type: application/json
Body: { "url": "https://yourapp.example/webhooks/geotreasury", "replayWindowMs": 300000 }
200: { "endpoint": { id, url, last_four, status, replay_window_ms }, "secret": "<show-once>" }
```

Notes:
- Secrets are encrypted at rest using AES-256-GCM and an application encryption key derived from the environment variable `GEOTREASURY_WEBHOOK_SECRET`.
- You must store the plain secret securely on your side at creation/rotation time; it cannot be retrieved later.
- The `last_four` helps identify which secret you hold when rotating or troubleshooting.

List endpoints:
```
GET /v1/webhooks/endpoints
Headers: x-gt-api-key
200: { items: [ { id, url, last_four, status, replay_window_ms, created_at, last_used_at } ] }
```

Rotate secret:
```
POST /v1/webhooks/endpoints/:id/rotate
Headers: x-gt-api-key
200: { secret, lastFour }
```

Decryption/Signing used by GeoTreasury:
- When delivering webhooks to a managed endpoint, the platform decrypts the endpoint's secret and signs payloads with HMAC-SHA256.
- If no managed endpoint exists, it falls back to the global `GEOTREASURY_WEBHOOK_SECRET`.

Test delivery:
```
POST /v1/webhooks/endpoints/test
Headers: x-gt-api-key
200: { delivered: true }
502: { delivered: false }
```

Revoke endpoint:
```
POST /v1/webhooks/endpoints/:id/revoke
Headers: x-gt-api-key
200: { ok: true }
```

### Verification (Node.js example)
```js
const crypto = require('crypto');
// Canonical JSON: keys sorted ascending, no whitespace
function canonicalStringify(value) {
  return JSON.stringify(value, (k, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const o = {};
      Object.keys(v).sort().forEach((key) => (o[key] = v[key]));
      return o;
    }
    return v;
  });
}

function verify(payloadObj, signature, timestamp, secret) {
  const rawBody = canonicalStringify(payloadObj);
  const h = crypto.createHmac('sha256', secret).update(timestamp + '.' + rawBody).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(signature, 'hex'));
}

// Replay protection (~5 minutes)
function isFresh(tsHeader, windowMs = 5 * 60 * 1000) {
  const now = Date.now();
  const ts = Number(tsHeader);
  return Math.abs(now - ts) <= windowMs;
}
```

### Verification (Python example)
```python
import hmac, hashlib, json, time

def canonical_stringify(obj):
    def sort_obj(o):
        if isinstance(o, dict):
            return {k: sort_obj(o[k]) for k in sorted(o.keys())}
        if isinstance(o, list):
            return [sort_obj(i) for i in o]
        return o
    return json.dumps(sort_obj(obj), separators=(",", ":"))

def verify(payload_obj, signature_hex, timestamp, secret):
    raw = canonical_stringify(payload_obj)
    msg = f"{timestamp}.{raw}".encode()
    mac = hmac.new(secret.encode(), msg, hashlib.sha256).hexdigest()
    return hmac.compare_digest(mac, signature_hex)

def is_fresh(ts_header: str, window_ms: int = 5 * 60 * 1000) -> bool:
    now = int(time.time() * 1000)
    ts = int(ts_header)
    return abs(now - ts) <= window_ms
```

### Verification (curl + openssl shell snippet)
```bash
# Given environment variables:
# SECRET=your_webhook_secret
# BODY='{"version":"v1","subscriptionId":"..."}' # raw body as sent
# TS=$(date +%s%3N) # or the received x-gt-timestamp

SIG=$(printf "%s.%s" "$TS" "$BODY" \
  | openssl dgst -sha256 -hmac "$SECRET" -hex | awk '{print $2}')

echo "Computed: $SIG"
echo "Received: $X_GT_SIGNATURE"
```

### Inbound Webhooks: Blockfrost (Cardano)

- Endpoint: `POST /v1/cardano/blockfrost/webhook`
- Headers expected from Blockfrost:
  - `x-bf-signature`: HMAC-SHA256 of `timestamp + '.' + rawBody` using `BLOCKFROST_WEBHOOK_SECRET`
  - `x-bf-timestamp`: unix ms timestamp
  - `x-bf-event-id`: optional idempotency key
- Configure Blockfrost to send webhooks to the above URL and set the shared secret in your environment.
- Optional IP allowlist: set `BLOCKFROST_IP_ALLOWLIST` with comma-separated IPs/CIDRs; requests outside are rejected with 403.
- Events are queued to Redis list `cardano:blockfrost:events` and processed by the Blockfrost worker.
- To run the worker:
  - PowerShell: `npm run worker:blockfrost`

Replay protection
- Reject if `abs(now - x-gt-timestamp) > 5 minutes`.
- Use idempotency on your side per event id (or request signature) if desired.
 - Optionally honor `x-gt-replay-window-ms` sent by GeoTreasury for the configured endpoint window.

Idempotency
- Use `x-gt-event-id` as an idempotency key on your side to dedupe deliveries.
- GeoTreasury suppresses duplicate enqueues and marks successful deliveries to avoid re-sending within a 24h window.

Canonicalization
- GeoTreasury signs the canonical JSON form: object keys sorted ascending, arrays preserved order, no whitespace.
- To verify, rebuild canonical JSON from the parsed object before computing the HMAC.

---

## Cardano Utilities (testing)

Validate address
```
POST /v1/cardano/validate
Headers: x-gt-api-key, Content-Type: application/json
Body: { "address": "addr_test1..." }
200: { valid: true|false }
```

List UTXOs for address
```
POST /v1/cardano/utxos
Headers: x-gt-api-key, Content-Type: application/json
Body: { "address": "addr_test1..." }
200: { items: [ { txHash, index, amount: [{ unit, quantity }] } ] }
```

---

## Quick cURL Examples

Create product
```bash
curl -X POST http://localhost:3000/v1/products \
  -H "x-gt-api-key: <API_KEY>" -H "Content-Type: application/json" \
  -d '{"name":"Pro Subscription","description":"Monthly","active":true}'
```

Create price
```bash
curl -X POST http://localhost:3000/v1/prices \
  -H "x-gt-api-key: <API_KEY>" -H "Content-Type: application/json" \
  -d '{"productId":"<PRODUCT_ID>","amountBaseUnits":1000000,"interval":"month","tokenPolicyId":"policy123","tokenAssetNameHex":"5553444d","tokenDecimals":6}'
```

Create customer
```bash
curl -X POST http://localhost:3000/v1/customers \
  -H "x-gt-api-key: <API_KEY>" -H "Content-Type: application/json" \
  -d '{"email":"user@example.com","externalRef":"ext-001"}'
```

Create subscription
```bash
curl -X POST http://localhost:3000/v1/subscriptions \
  -H "x-gt-api-key: <API_KEY>" -H "Content-Type: application/json" \
  -d '{"customerId":"<CUST_ID>","priceId":"<PRICE_ID>","metadata":{"orderId":"123"}}'
```
