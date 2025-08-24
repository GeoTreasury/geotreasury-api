### GeoTreasury API PRD (Cardano-only, Stablecoin Subscriptions with Product Catalog)

## Overview
- **Mission**: Provide an app-agnostic, Cardano-only subscription platform that:
  - Bills in Cardano stablecoins (e.g., USDM/DJED).
  - Supports a product catalog (products/prices) with variable pricing and intervals.
  - Enforces non-custodial subscriptions via smart-contract escrow with monthly pull-claims.
  - Automatically allocates 2–10% to a UBI treasury per claim.
  - Delivers outbound webhooks and embeds rich `metadata` and `entitlements` for downstream apps.

## Scope (MVP)
- **Stablecoin-only** payments on Cardano; no fiat/other chains.
- **Product catalog**: products and prices (monthly/annual tiers, variable pricing).
- **Subscriptions**: created against a `priceId`; users can prepay multiple months.
- **UBI allocation**: configurable per merchant (0.02–0.10).
- **Non-custodial**: smart contract escrow; no user private keys held.
- **Webhooks**: lifecycle + low-funds alerts with entitlements snapshots.
- Dashboard/UI deferred; API-first.

## Smart Contract Model (Non-Custodial)
- A subscription UTXO locked at a script address with datum:
  - `merchant_pkh`, `user_pkh`, `token_unit`, `amount_per_interval` (from price), `interval_secs` (e.g., 30d), `next_due`, `subscription_nft`.
- Paths:
  - **Claim** (merchant): allowed when `now ≥ next_due`; tx pays:
    - Merchant: `(1 - ubiPercent) * amount_per_interval`
    - UBI treasury: `ubiPercent * amount_per_interval`
    - Re-locks remainder with `next_due += interval`, preserves `subscription_nft`.
  - **Top-up**: add funds; `next_due` unchanged.
  - **Cancel** (user): withdraw remainder anytime.
- Use a unique NFT per subscription to avoid contention.

## Stablecoin & Tax Handling
- All prices defined in stablecoin base units using `token_decimals` (e.g., 6).
- Price carries stablecoin info: `token_policy_id`, `token_asset_name_hex`, `token_decimals`.
- Optional `tax_inclusive` on price (documentation field). GeoTreasury does not compute/remit taxes; merchants use payloads for reporting.

## Data Model (Postgres)
- **merchants**(id, name, api_key_hash, webhook_url, ubi_percent, token_policy_id, token_asset_name_hex, token_decimals, merchant_payout_address, ubi_treasury_address, metadata JSONB, created_at, updated_at)
- **products**(id, merchant_id, name, description, active, metadata JSONB, entitlements_default JSONB, created_at, updated_at)
- **prices**(id, product_id, active, amount_base_units, interval enum('month','year'), token_policy_id, token_asset_name_hex, token_decimals, tax_inclusive boolean, metadata JSONB, created_at, updated_at)
- **customers**(id, merchant_id, email, external_ref, metadata JSONB, created_at, updated_at)
- **subscriptions**(id, merchant_id, customer_id, product_id, price_id, provider 'cardano', provider_subscription_id, amount_base_units, token_unit, interval, status enum('pending','active','past_due','canceled'), next_due_at, months_funded_cache int, script_address, subscription_nft, metadata JSONB, entitlements JSONB, created_at, updated_at)
- **events**(id, merchant_id, type, payload_json, created_at)

Notes:
- `metadata` is arbitrary key/value.
- `entitlements` is the effective entitlement map for the subscription (merged from product default, price override, and subscription override).

## API (Merchant-Facing)
- **POST /v1/merchants/settings**
  - Body: { ubiPercent: 0.02..0.10, tokenPolicyId, tokenAssetNameHex, tokenDecimals, merchantPayoutAddress, ubiTreasuryAddress, metadata? }
  - 200: { ok: true }
- **POST /v1/products**
  - Body: { name, description?, active?, metadata?, entitlementsDefault? }
  - 200: { productId }
- **POST /v1/prices**
  - Body: { productId, amountBaseUnits, interval: 'month'|'year', tokenPolicyId, tokenAssetNameHex, tokenDecimals, taxInclusive?, active?, metadata? }
  - 200: { priceId }
- **GET /v1/products/:id**, **GET /v1/products**
- **GET /v1/prices?productId=...**
- **POST /v1/customers**
  - Body: { email, externalRef?, metadata? }
  - 200: { customerId }
- **POST /v1/subscriptions**
  - Body: { customerId, priceId, returnUrl, metadata?, entitlements? }
  - 200:
    ```
    {
      subscriptionId,
      onchain: {
        scriptAddress,
        tokenUnit,
        tokenDecimals,
        amountPerInterval,
        nextDue
      }
    }
    ```
- **GET /v1/subscriptions/:id**
  - 200: { status, nextDue?, monthsFunded, productId, priceId, metadata, entitlements }
- **PATCH /v1/subscriptions/:id/metadata**
  - Body: { metadata?, entitlements? }  // partial merge
  - 200: { subscriptionId, metadata, entitlements }
- **POST /v1/subscriptions/:id/change-price**
  - Body: { priceId }  // schedules change at next cycle
  - 200: { subscriptionId, productId, priceId, effectiveOn: 'next_cycle' }
- **POST /v1/subscriptions/:id/cancel**
  - 200: { status: 'canceled' }

## Webhooks (Outbound → Merchant App)
- Events: `subscription.created`, `subscription.active`, `subscription.past_due`, `subscription.canceled`, `topup_needed`
- Payload:
  ```
  {
    subscriptionId,
    customerId,
    productId,
    priceId,
    status,
    nextDue,
    monthsFunded,
    amountBaseUnits,
    tokenUnit,
    interval,
    metadata,       // snapshot
    entitlements,   // snapshot
    occurredAt
  }
  ```
- Security: `x-gt-signature` (HMAC SHA-256 over raw body + timestamp), `x-gt-timestamp`, 5‑minute replay window, retries with backoff.

## Workers
- **Claimer**: selects due subscriptions, builds claim tx splitting outputs per ubiPercent, submits, updates `next_due_at` and status, emits webhook.
- **Monitor**: computes `monthsFunded` and sends `topup_needed` when <1 month or within X days of `nextDue`.

## Status Model
- **pending**: created but unfunded
- **active**: funded; claims on schedule
- **past_due**: `nextDue` passed and insufficient funds
- **canceled**: merchant canceled or user withdrew remainder

## Architecture (informed by modern backend patterns)
API: Node/Express with middleware and structured logging.

## Security & Compliance
- Non-custodial design; no user private keys; no pooled funds.
- Rate limiting; request validation; CORS allowlist; Helmet header hardening.
- Webhook HMAC + replay protection; idempotency via Redis.
- Stablecoin-only for price determinism; no price oracles required.

## Observability & Ops
- `/healthz`, `/metrics` (Prometheus).
- Structured logs with Request-ID; error tracking.
- Idempotent processing keys in Redis with TTL.

## Environment (Server-Only)
- `DATABASE_URL`, `REDIS_URL`
- `CARDANO_NETWORK=preprod|mainnet`
- Cardano provider key(s) (e.g., `BLOCKFROST_API_KEY_MAINNET`)
- `APP_BASE_URL`
- `GEOTREASURY_WEBHOOK_SECRET`
- `LOG_LEVEL`

## Out of Scope (MVP)
- Identity/KYC, oracles/randomness, Layer-2/Hydra, fiat ramps, admin UI dashboard.