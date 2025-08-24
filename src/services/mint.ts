import axios from 'axios';
import { PrismaClient } from '../generated/prisma';

const prisma = new PrismaClient();

export type MintResult = {
  policyId: string;
  assetNameHex: string;
  txHash: string;
};

export async function mintSubscriptionNft(
  subscriptionId: string,
  metadata: Record<string, unknown>,
): Promise<MintResult | null> {
  const mode = process.env.NFT_MINTING_MODE;
  if (mode !== 'external') return null;
  const url = process.env.NFT_MINT_SERVICE_URL as string | undefined;
  const apiKey = process.env.NFT_MINT_SERVICE_API_KEY as string | undefined;
  if (!url || !apiKey) return null;

  const sub = await prisma.subscription.findUnique({
    where: { id: subscriptionId },
    select: { subscription_nft: true },
  });
  if (!sub) throw new Error('subscription_not_found');
  if (sub.subscription_nft && sub.subscription_nft.includes('.')) return null; // already minted

  async function requestWithRetry(targetUrl: string): Promise<any> {
    const payload = { subscriptionId, metadata };
    const headers = { 'content-type': 'application/json', 'x-api-key': apiKey } as Record<
      string,
      string
    >;
    let attempt = 0;
    let delay = 300;
    // Simple retry/backoff for transient 5xx/network errors

    while (true) {
      try {
        const resp = await axios.post(targetUrl, payload, { headers, timeout: 15000 });
        return resp.data;
      } catch (err: any) {
        const status = err?.response?.status;
        // Do not retry on 4xx
        if (status && status >= 400 && status < 500) throw err;
        attempt += 1;
        if (attempt >= 5) throw err;
        await new Promise((r) => setTimeout(r, delay));
        delay = Math.min(delay * 2, 5000);
      }
    }
  }

  const data = await requestWithRetry(url);
  if (!data?.policyId || !data?.assetNameHex || !data?.txHash)
    throw new Error('mint_service_invalid_response');

  const fullUnit = `${data.policyId}.${data.assetNameHex}` as string;
  await prisma.subscription.update({
    where: { id: subscriptionId },
    data: { subscription_nft: fullUnit },
  });
  await prisma.event.create({
    data: {
      merchantId: (await prisma.subscription.findUnique({
        where: { id: subscriptionId },
        select: { merchantId: true },
      }))!.merchantId,
      type: 'subscription.nft_minted',
      payload_json: { subscriptionId, unit: fullUnit, txHash: data.txHash } as any,
    },
  });
  return data as MintResult;
}
