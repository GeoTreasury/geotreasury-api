import { z } from 'zod';

const EnvSchema = z.object({
  APP_BASE_URL: z.string().url(),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  CARDANO_NETWORK: z.enum(['preprod', 'mainnet']),
  BLOCKFROST_API_KEY_MAINNET: z.string().optional(),
  BLOCKFROST_API_KEY_PREPROD: z.string().optional(),
  BLOCKFROST_WEBHOOK_SECRET: z.string().optional(),
  BLOCKFROST_IP_ALLOWLIST: z.string().optional(),
  GEOTREASURY_WEBHOOK_SECRET: z.string().min(16),
  PORT: z.string().optional(),
});

export type Env = z.infer<typeof EnvSchema>;

export function validateEnv(): Env {
  const result = EnvSchema.safeParse(process.env);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return result.data;
}
