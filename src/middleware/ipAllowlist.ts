import { Request, Response, NextFunction } from 'express';

function ipToLong(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    const v = Number(p);
    if (!Number.isInteger(v) || v < 0 || v > 255) return null;
    n = (n << 8) + v;
  }
  return n >>> 0;
}

function matchIp(ip: string, rule: string): boolean {
  // Exact match (supports IPv6 exact string)
  if (!rule.includes('/')) return ip === rule;
  // CIDR only for IPv4
  if (ip.includes(':')) return false;
  const parts = rule.split('/');
  const net = parts[0] || '';
  const prefixStr = parts[1] || '';
  const prefix = Number(prefixStr);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
  const ipNum = ipToLong(ip);
  const netNum = ipToLong(net);
  if (ipNum === null || netNum === null) return false;
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ipNum & mask) === (netNum & mask);
}

export function ipAllowlistFromEnv(envVar: string) {
  const raw = (process.env[envVar] || '').trim();
  const rules = raw
    ? raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const allowAll = rules.length === 0;
  return function ipAllowlist(req: Request, res: Response, next: NextFunction) {
    if (allowAll) return next();
    // Use Express-detected IP (respects trust proxy settings)
    const ip = (req.ip || '').replace('::ffff:', '') || 'unknown';
    for (const r of rules) {
      if (matchIp(ip, r)) return next();
    }
    return res.status(403).json({ error: 'ip_not_allowed', ip });
  };
}
