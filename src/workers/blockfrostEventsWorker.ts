import 'dotenv/config';
import { createRedisClient } from '../lib/redis';
import { handleBlockfrostEvent } from '../services/cardano';

async function runOnce() {
  const redis = await createRedisClient();
  const item = await redis.rpop('cardano:blockfrost:events');
  if (!item) {
    await redis.quit();
    return false;
  }
  const evt = JSON.parse(item);
  try {
    await handleBlockfrostEvent(evt);
  } finally {
    await redis.quit();
  }
  return true;
}

async function main() {
  // Simple loop with small sleep to avoid busy spin
  // In production, consider using BRPOP with a timeout
  // or a dedicated queueing library

  while (true) {
    const worked = await runOnce();
    if (!worked) {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

main().catch((err) => {
  console.error('blockfrostEventsWorker failed', err);
  process.exit(1);
});
