export async function computeBalanceForToken(
  redis: { get: (k: string) => Promise<string | null>; set: (...args: any[]) => Promise<any> },
  provider: {
    getUtxos: (
      address: string,
    ) => Promise<Array<{ amount: Array<{ unit: string; quantity: string }> }>>;
  },
  address: string,
  tokenUnit: string,
): Promise<bigint> {
  const cacheTtlSec = Math.max(1, parseInt(process.env.MONITOR_BALANCE_TTL_SEC || '30', 10));
  const key = `monitor:bal:${address}:${tokenUnit}`;
  const cached = await redis.get(key);
  if (cached) return BigInt(cached);
  const utxos = await provider.getUtxos(address);
  let sum = 0n;
  for (const u of utxos) {
    const arr = u.amount as Array<{ unit: string; quantity: string }>;
    for (const a of arr) {
      if (a.unit === tokenUnit) sum += BigInt(a.quantity);
    }
  }
  await redis.set(key, sum.toString(), 'EX', cacheTtlSec);
  return sum;
}
