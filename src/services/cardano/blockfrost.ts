import axios from 'axios';
import {
  CardanoNetwork,
  CardanoProvider,
  TransactionStatus,
  Utxo,
  toBaseUnits,
  fromBaseUnits,
} from './types';

export class BlockfrostProvider implements CardanoProvider {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly cache = new Map<string, { expireAt: number; value: any }>();

  constructor(network: CardanoNetwork, apiKey: string) {
    this.apiKey = apiKey;
    this.baseUrl =
      network === 'mainnet'
        ? 'https://cardano-mainnet.blockfrost.io/api/v0'
        : 'https://cardano-preprod.blockfrost.io/api/v0';
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: any,
    headers?: Record<string, string>,
    attempts = 0,
  ): Promise<T> {
    try {
      const url = `${this.baseUrl}${path}`;
      const h = { project_id: this.apiKey, ...(headers || {}) } as Record<string, string>;
      if (method === 'GET') {
        const { data } = await axios.get<T>(url, { headers: h, timeout: 10000 });
        return data;
      }
      const { data } = await axios.post<T>(url, body, { headers: h, timeout: 15000 });
      return data;
    } catch (err) {
      if (attempts < 3) {
        await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** attempts, 4000)));
        return this.request(method, path, body, headers, attempts + 1);
      }
      throw err;
    }
  }

  async validateAddress(address: string): Promise<boolean> {
    const key = `addr:${address}`;
    const hit = this.cache.get(key);
    const now = Date.now();
    if (hit && hit.expireAt > now) return Boolean(hit.value);
    try {
      await this.request('GET', `/addresses/${address}`);
      this.cache.set(key, { expireAt: now + 60_000, value: true });
      return true;
    } catch {
      this.cache.set(key, { expireAt: now + 60_000, value: false });
      return false;
    }
  }

  async getUtxos(address: string): Promise<Utxo[]> {
    const key = `utxos:${address}`;
    const hit = this.cache.get(key);
    const now = Date.now();
    if (hit && hit.expireAt > now) return hit.value as Utxo[];
    const data = await this.request<any[]>('GET', `/addresses/${address}/utxos`);
    const utxos = data.map((u) => ({ txHash: u.tx_hash, index: u.output_index, amount: u.amount }));
    this.cache.set(key, { expireAt: now + 30_000, value: utxos });
    return utxos;
  }

  async submitTransaction(cborHex: string): Promise<string> {
    const bytes = Buffer.from(cborHex, 'hex');
    const data = await this.request<{ hash: string }>('POST', '/tx/submit', bytes, {
      'Content-Type': 'application/cbor',
    });
    return (data as any).hash || (data as any);
  }

  async getTransactionStatus(_txHash: string): Promise<TransactionStatus> {
    try {
      const data = await this.request<any>('GET', `/txs/${_txHash}`);
      // Blockfrost returns data with block/time if confirmed
      if (data && data.block) return 'confirmed';
      return 'pending';
    } catch (e: any) {
      if (e?.response?.status === 404) return 'failed';
      throw e;
    }
  }

  toBaseUnits(amount: string, decimals: number) {
    return toBaseUnits(amount, decimals);
  }

  fromBaseUnits(amountBaseUnits: bigint, decimals: number) {
    return fromBaseUnits(amountBaseUnits, decimals);
  }
}
