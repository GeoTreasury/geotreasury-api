import crypto from 'crypto';
import { PrismaClient } from '../generated/prisma';

const prisma = new PrismaClient();
const prismaAny = prisma as any;

export type AuditParams = {
  merchantId: string;
  actorKey?: string; // api key hash or system
  action: string;
  resourceType: string;
  resourceId: string;
  payload?: unknown;
};

export async function appendAuditLog(params: AuditParams): Promise<void> {
  const last = await prismaAny.auditLog.findFirst({
    where: { merchantId: params.merchantId },
    orderBy: { created_at: 'desc' },
    select: { hash: true },
  });
  const prevHash = last?.hash || null;
  const content = JSON.stringify({
    merchantId: params.merchantId,
    actorKey: params.actorKey || null,
    action: params.action,
    resourceType: params.resourceType,
    resourceId: params.resourceId,
    payload: params.payload ?? null,
    prevHash,
    ts: Date.now(),
  });
  const hash = crypto.createHash('sha256').update(content).digest('hex');
  await prismaAny.auditLog.create({
    data: {
      merchantId: params.merchantId,
      actor_key: params.actorKey || null,
      action: params.action,
      resource_type: params.resourceType,
      resource_id: params.resourceId,
      payload_json: params.payload as any,
      prev_hash: prevHash,
      hash,
    },
  });
}

export async function verifyAuditChain(
  merchantId: string,
): Promise<{ ok: boolean; breakAt?: string }> {
  const rows = await prismaAny.auditLog.findMany({
    where: { merchantId },
    orderBy: { created_at: 'asc' },
    select: {
      id: true,
      actor_key: true,
      action: true,
      resource_type: true,
      resource_id: true,
      payload_json: true,
      prev_hash: true,
      hash: true,
      created_at: true,
    },
  });
  let prev: string | null = null;
  for (const r of rows) {
    if ((r.prev_hash || null) !== (prev || null)) return { ok: false, breakAt: r.id };
    const content = JSON.stringify({
      merchantId,
      actorKey: r.actor_key || null,
      action: r.action,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      payload: r.payload_json ?? null,
      prevHash: r.prev_hash || null,
      ts: new Date(r.created_at).getTime(),
    });
    const h = crypto.createHash('sha256').update(content).digest('hex');
    if (h !== r.hash) return { ok: false, breakAt: r.id };
    prev = r.hash;
  }
  return { ok: true };
}
