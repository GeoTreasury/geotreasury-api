import { Request, Response, NextFunction } from 'express';

// Minimal sanitization: strips dangerous characters from string fields
// without altering object shapes. Extend as needed per threat model.
export function basicSanitizer(req: Request, _res: Response, next: NextFunction) {
  function sanitizeValue(v: unknown): unknown {
    if (typeof v === 'string') {
      // Remove null bytes and control chars; trim extremes
      return v.replace(/[\u0000-\u001F\u007F]/g, '').trim();
    }
    if (Array.isArray(v)) return v.map(sanitizeValue);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        out[k] = sanitizeValue(val);
      }
      return out;
    }
    return v;
  }

  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeValue(req.body) as any;
  }
  if (req.query && typeof req.query === 'object') {
    req.query = sanitizeValue(req.query) as any;
  }
  if (req.params && typeof req.params === 'object') {
    req.params = sanitizeValue(req.params) as any;
  }
  next();
}
