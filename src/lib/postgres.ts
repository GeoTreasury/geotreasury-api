import { Pool } from 'pg';

export async function createPgPool(): Promise<Pool> {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });

  // Basic connectivity check
  await pool.query('SELECT 1');

  process.on('SIGINT', async () => {
    await pool.end();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    await pool.end();
    process.exit(0);
  });

  return pool;
}
