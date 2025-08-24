# Subscription Creation Flow

1. Merchant -> API: POST `/v1/subscriptions`
2. API -> DB: Validate ownership (customer, price)
3. API -> DB: Idempotency check (merchant, customer, price)
4. API: Derive script address; compute `next_due_at`
5. API -> DB: Insert pending subscription (`script_address`, `next_due_at`)
6. If `NFT_MINTING_MODE=external`:
   - API -> Mint Service: `mintSubscriptionNft(subscriptionId, metadata)`
   - Mint -> API: `policyId.assetNameHex`, `txHash`
   - API -> DB: Update `subscription_nft`; insert event `subscription.nft_minted`
7. API -> DB: Insert event `subscription.created`
8. API -> Merchant: Return `{subscriptionId, onchain: {scriptAddress, tokenUnit, amountPerInterval, nextDue}}`

Mermaid diagram (for environments with Mermaid support)

```mermaid
sequenceDiagram
  participant M as Merchant
  participant A as API
  participant D as DB
  participant X as Mint Service

  M->>A: POST /v1/subscriptions
  A->>D: Validate ownership and idempotency
  A->>A: Derive script address; compute next_due_at
  A->>D: Insert pending subscription
  A->>X: mintSubscriptionNft (optional)
  X-->>A: policyId.assetNameHex, txHash
  A->>D: Update subscription_nft; insert event nft_minted
  A->>D: Insert event subscription.created
  A-->>M: Return subscription + onchain hints
```

Notes
- Idempotency suppresses duplicate creations for 60s and returns the latest subscription if repeated.
- Minting is optional and controlled by `NFT_MINTING_MODE`.
- Actual on-chain funding/activation happens via the claimer/monitor workers.
