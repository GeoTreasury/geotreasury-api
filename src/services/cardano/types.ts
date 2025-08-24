export type CardanoNetwork = 'preprod' | 'mainnet';

export type TransactionStatus = 'pending' | 'confirmed' | 'failed';

export interface Utxo {
  txHash: string;
  index: number;
  amount: Array<{ unit: string; quantity: string }>;
}

export interface CardanoProvider {
  validateAddress(address: string): Promise<boolean>;
  getUtxos(address: string): Promise<Utxo[]>;
  submitTransaction(cborHex: string): Promise<string>; // returns tx hash
  getTransactionStatus(txHash: string): Promise<TransactionStatus>;

  // Token unit helpers
  toBaseUnits(amount: string, decimals: number): bigint;
  fromBaseUnits(amountBaseUnits: bigint, decimals: number): string;
}

export function toBaseUnits(amount: string, decimals: number): bigint {
  const [whole, frac = ''] = amount.split('.');
  const fracPadded = (frac + '0'.repeat(decimals)).slice(0, decimals);
  const normalized = `${whole}${fracPadded}`.replace(/^0+/, '') || '0';
  return BigInt(normalized);
}

export function fromBaseUnits(amountBaseUnits: bigint, decimals: number): string {
  const s = amountBaseUnits.toString();
  if (decimals === 0) return s;
  const pad = s.padStart(decimals + 1, '0');
  const whole = pad.slice(0, -decimals);
  const frac = pad.slice(-decimals).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}
