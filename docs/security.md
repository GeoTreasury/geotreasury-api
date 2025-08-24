# Security & Threat Modeling

## Assets
- API keys (merchant)
- Webhook secrets (global + per-endpoint)
- Customer/subscription data
- Redis queues (webhooks, blockfrost)
- Audit logs

## Entry Points
- REST API endpoints (with API key auth)
- Inbound Blockfrost webhook

## Controls Implemented
- API key auth with sha256 hashing (no plaintext storage)
- HMAC webhook signing (outbound) + canonical JSON; replay windows
- Inbound Blockfrost webhook verification (HMAC + replay)
- Redis idempotency keys for enqueue and delivery
- Retry with backoff and DLQ
- Rate limiting, helmet, CORS baseline
- Input size limits + basic sanitization
- Tamper-evident audit logs with chain verification

## Threats & Mitigations
- API key leakage: rotate endpoint; redact key in logs
- Replay attacks: timestamp windows; idempotency keys
- Signature forgery: HMAC with strong shared secrets
- Queue flooding: rate limiting + Redis backpressure
- Data tampering: audit chain validation
- SSRF via webhook URLs: consider egress allowlist in production

## Checklist (Dev)
- Run lint and tests: `npm run lint && npm run test`
- Verify webhook signature flows (unit tests present)
- Validate env: `src/lib/env.ts` (strong secrets, required vars)
- Run audit chain verification periodically in ops tools

## Next Steps
- Add IP allowlist for inbound Blockfrost webhook
- Expand tests for retry/DLQ and idempotency under network failures
- Integrate dependency scanning (npm audit, Snyk, etc.)
