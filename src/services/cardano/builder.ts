import { CardanoProvider } from './types';

export type TxInputRef = { txHash: string; index: number };
export type TxAmount = { unit: string; quantity: string };
export type TxOutput = { address: string; amount: TxAmount[] };

export type BuildTransactionRequest = {
  inputs: TxInputRef[];
  outputs: TxOutput[];
  metadata?: Record<string, unknown>;
};

export type BuildTransactionResult = {
  unsignedCborHex: string;
  feeEstimate: string;
};

export interface TransactionBuilder {
  buildUnsigned(req: BuildTransactionRequest): Promise<BuildTransactionResult>;
}

export function createTransactionBuilder(_provider: CardanoProvider): TransactionBuilder {
  return {
    async buildUnsigned(req: BuildTransactionRequest): Promise<BuildTransactionResult> {
      // Placeholder: real Cardano tx assembly requires CIP libraries; this returns a deterministic
      // pseudo-CBOR hex from the JSON payload for integration scaffolding only.
      const json = JSON.stringify({
        inputs: req.inputs,
        outputs: req.outputs,
        metadata: req.metadata ?? {},
      });
      const buf = Buffer.from(json, 'utf8');
      const unsignedCborHex = buf.toString('hex');
      // Naive fee placeholder
      const feeEstimate = '0';
      return { unsignedCborHex, feeEstimate };
    },
  };
}
