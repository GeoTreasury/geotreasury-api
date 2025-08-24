export type SubscriptionDatumV1 = {
  merchant_pkh: string;
  user_pkh: string;
  token_unit: string; // policyId.assetNameHex
  amount_per_interval: string; // base units as string
  interval_secs: number;
  next_due: number; // epoch millis
  subscription_nft: string; // policyId.assetNameHex
  version: number;
};

export function buildSubscriptionDatum(params: {
  merchantPkh: string;
  userPkh: string;
  tokenUnit: string;
  amountPerInterval: string;
  intervalSecs: number;
  nextDueMs: number;
  subscriptionNft: string;
}): SubscriptionDatumV1 {
  return {
    merchant_pkh: params.merchantPkh,
    user_pkh: params.userPkh,
    token_unit: params.tokenUnit,
    amount_per_interval: params.amountPerInterval,
    interval_secs: params.intervalSecs,
    next_due: params.nextDueMs,
    subscription_nft: params.subscriptionNft,
    version: 1,
  };
}

// Placeholder script address derivation. In production, derive from validator hash/ref script.
export function deriveScriptAddress(
  network: 'preprod' | 'mainnet',
  merchantId: string,
  productId: string,
): string {
  const prefix = network === 'mainnet' ? 'addr1_script_' : 'addr_test1_script_';
  return `${prefix}${merchantId.slice(0, 6)}_${productId.slice(0, 6)}`;
}
