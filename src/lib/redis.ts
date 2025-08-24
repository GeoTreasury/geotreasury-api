import Redis, { RedisOptions } from 'ioredis';

export async function createRedisClient(): Promise<Redis> {
  const url = process.env.REDIS_URL as string;
  const options: RedisOptions = {};
  const client = new Redis(url, options);

  await client.ping();

  const close = async () => {
    try {
      await client.quit();
    } catch {
      client.disconnect();
    }
    process.exit(0);
  };

  process.on('SIGINT', close);
  process.on('SIGTERM', close);

  return client;
}
