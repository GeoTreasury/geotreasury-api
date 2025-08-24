# Backlog: Docs Polishing (Simulator & Visualization)

## Webhook Simulator (Future)
- CLI or small web UI to send signed test webhooks to merchant endpoints
- Features:
  - Select event type (subscription.created/active/past_due/canceled/topup_needed)
  - Generate canonical JSON payload and HMAC headers
  - Customize fields (ids, amounts, timestamps)
  - Replay protection toggles; resend with/without idempotency key
  - Logs panel showing request/response, latency
- Deliverable:
  - Tool in `tools/webhook-simulator/` or a script `npm run simulate:webhook` with flags

## Subscription Lifecycle Visualization (Future)
- Diagramming or small dashboard to visualize subscription states and transitions
- Inputs:
  - Subscription data from API
  - Events observed (webhooks or Blockfrost callbacks)
- Outputs:
  - State timeline: pending → active → past_due → canceled
  - Next due predictions; months_funded graph
- Deliverable:
  - Static docs page with sequence diagrams (Mermaid) and example traces
  - Optional minimal UI in `tools/visualizer/`

## Notes
- Keep tools optional and dev-only initially
- Document usage in `docs/merchant-api.md` once implemented

