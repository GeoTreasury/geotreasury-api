# GeoTreasury API Runbook

Operational guidance for running and managing the GeoTreasury API in development and production-like environments.

## Documentation
- API guide: `docs/merchant-api.md`
- OpenAPI spec: `docs/openapi.yaml`
- Integration guide: `docs/integration-guide.md`
- Maintenance workflow: `docs/docs-workflow.md`
- Flow: `docs/flows/subscription-create.md`

## Prerequisites
- Node.js 18+ (recommended 20+)
- PostgreSQL 17 (local cluster or managed instance)
- Redis (local or managed)
- PowerShell (commands below assume Windows/PowerShell)

## Environment Variables (.env)
Required (server-only):
- DATABASE_URL=postgres://<user>:<pass>@<host>:<port>/<db>
- REDIS_URL=redis://<host>:<port>
- CARDANO_NETWORK=preprod|mainnet
- APP_BASE_URL=http://localhost:3000
- GEOTREASURY_WEBHOOK_SECRET=<strong-random>
- LOG_LEVEL=info
Optional:
- SENTRY_DSN=<dsn>
Cardano providers (optional for now):
- BLOCKFROST_API_KEY_PREPROD=<key>
- BLOCKFROST_API_KEY_MAINNET=<key>
- BLOCKFROST_WEBHOOK_SECRET=<shared-secret>

## Install & Build
```powershell
npm ci
npm run build
```

## Start (Development)
```powershell
npm run dev
```
- API: http://localhost:3000
- Health: http://localhost:3000/healthz (liveness)
- Readiness: http://localhost:3000/readyz (checks Postgres & Redis)
- Metrics: http://localhost:3000/metrics (Prometheus format)

## Local Postgres (built-in cluster example)
Start:
```powershell
pg_ctl -D "$env:LOCALAPPDATA\geotreasury\pg17\data" -o "-p 5433" -l "$env:LOCALAPPDATA\geotreasury\pg17\postgres.log" start
```
Stop:
```powershell
pg_ctl -D "$env:LOCALAPPDATA\geotreasury\pg17\data" stop
```
Connectivity check:
```powershell
psql "postgres://geotreasury:postgres@127.0.0.1:5433/geotreasury" -c "SELECT 1;"
```

## Database Migrations & Seeding (Prisma)
Create/apply migrations:
```powershell
$env:DATABASE_URL = "postgres://geotreasury:postgres@127.0.0.1:5433/geotreasury"
npx prisma migrate dev --name <change_name>
```
Generate client only:
```powershell
npx prisma generate
```
Seed sample data:
```powershell
npx prisma db seed
```

### Audit Logs
- Tamper-evident audit log chain stored in table `audit_log`.
- Each entry includes `prev_hash` and `hash` (SHA-256 over entry contents), building a linked chain per merchant.
- Append entries via internal service `appendAuditLog` (e.g., on merchant settings updates).
- Verify integrity with `verifyAuditChain(merchantId)`.
- To generate the migration for audit logs locally:
```powershell
$env:DATABASE_URL = "postgres://geotreasury:postgres@127.0.0.1:5433/geotreasury"
npx prisma migrate dev --name add_audit_log
```

## Logs & Tracing
- Structured logging (pino) with request-id correlation.
- Sensitive headers are redacted: Authorization, x-gt-api-key, x-gt-signature, Cookie.
- The response echoes `x-request-id` for cross-service tracing.

## Error Tracking (optional)
Enable Sentry:
```powershell
# .env
SENTRY_DSN=<your-dsn>
```
Restart the app. Errors are captured automatically.

## Webhooks
- Configure per-merchant webhook URL via `POST /v1/merchants/settings`.
- Deliveries include HMAC headers:
  - x-gt-signature: HMAC-SHA256 of `timestamp + '.' + rawBody`
  - x-gt-timestamp: unix ms
  - x-gt-event: event type
  - x-gt-version: payload version
- Replay protection: reject if `abs(now - x-gt-timestamp) > 5 minutes`.
- Test receivers: https://webhook.site

Verification (Node.js example):
```js
const crypto = require('crypto');
function verify(rawBody, signature, timestamp, secret) {
  const h = crypto.createHmac('sha256', secret).update(timestamp + '.' + rawBody).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(signature, 'hex'));
}
```

## Rate Limiting & CORS
- Global rate limit: 120 req/min (HTTP 429 when exceeded)
- CORS: open by default in dev; restrict origins in production deployment

## Operational Checks
- Liveness: `/healthz` returns `{ ok: true }`
- Readiness: `/readyz` returns `{ ready: true }` when Postgres & Redis are reachable; otherwise 503
- Metrics: scrape `/metrics` with Prometheus; build dashboards in Grafana (common panels: request rate, error rate, latency percentiles, event loop lag)

### Monitoring Setup (Prometheus & Grafana)

Prometheus scrape config (example):
```yaml
scrape_configs:
  - job_name: geotreasury-api
    metrics_path: /metrics
    static_configs:
      - targets: ['localhost:3000']
```

Alerting rules:
Use `docs/monitoring/prometheus-alerts.yml` in your Prometheus `rule_files`.

Grafana dashboard:
Import `docs/monitoring/grafana-dashboard.json` and point it at your Prometheus data source.

## Running in Production (example)
- Build once: `npm run build`
- Start with a process manager (e.g., PM2, systemd) using `node dist/index.js`
- Ensure environment variables are provided securely (Key Vault/SM)
- Point load balancer/ingress to exposed port 3000
 - For Cardano access via Blockfrost, set `CARDANO_NETWORK` and the matching `BLOCKFROST_API_KEY_*`. Provider is made available as `app.locals.cardano`.

## Backups & Restore
- Use native Postgres tooling or managed backups
- Example dump:
```powershell
pg_dump -Fc --no-acl --no-owner "postgres://<user>:<pass>@<host>:<port>/<db>" > backup.dump
```
- Restore:
```powershell
pg_restore -d "postgres://<user>:<pass>@<host>:<port>/<db>" backup.dump
```

## Troubleshooting
- `ECONNREFUSED 127.0.0.1:5433`: Ensure Postgres is running on 5433.
- `P1001`: Prisma cannot reach DB – verify DATABASE_URL/port.
- Migration shadow DB error: grant CREATEDB to DB user or use admin for `migrate dev`.
- BigInt JSON error: use provided endpoints (they serialize BigInt to string).
- 403 invalid_api_key: verify `x-gt-api-key` matches merchant.

## Useful Commands (PowerShell)
```powershell
# Start dev
npm run dev
# Build
npm run build
# Run Blockfrost events worker (consumes cardano:blockfrost:events)
npm run worker:blockfrost
# Run Subscription Claimer worker
npm run worker:claimer
# Run Subscription Monitor worker
npm run worker:monitor
# Security checks
npm run audit:deps
npm run audit:lint
# Start local Postgres
pg_ctl -D "$env:LOCALAPPDATA\geotreasury\pg17\data" -o "-p 5433" -l "$env:LOCALAPPDATA\geotreasury\pg17\postgres.log" start
# Stop Postgres
pg_ctl -D "$env:LOCALAPPDATA\geotreasury\pg17\data" stop
# Check readiness
irm http://localhost:3000/readyz | Select-Object -Expand Content
# Scrape metrics (preview)
irm http://localhost:3000/metrics | Select-Object -Expand Content
```

## Postman Collection
- Import `docs/postman/geotreasury-api.postman_collection.json`
- Import environment `docs/postman/geotreasury-api.postman_environment.json`
- Set `apiKey` and other variables (productId, priceId, etc.)
- For Cardano endpoints, ensure `CARDANO_NETWORK` and matching `BLOCKFROST_API_KEY_*` are set in your `.env` (see `docs/env.example`).
