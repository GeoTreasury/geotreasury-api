import 'dotenv/config';
import express, { Request, Response } from 'express';
import bodyParser from 'body-parser';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import pino from 'pino';
import { randomUUID } from 'crypto';
import * as Sentry from '@sentry/node';
import { nodeProfilingIntegration } from '@sentry/profiling-node';
import pinoHttp from 'pino-http';
import { validateEnv } from './lib/env';
import { merchantsRouter } from './routes/merchants';
import { productsRouter } from './routes/products';
import { pricesRouter } from './routes/prices';
import { customersRouter } from './routes/customers';
import { subscriptionsRouter } from './routes/subscriptions';
import { webhookEndpointsRouter } from './routes/webhook_endpoints';
import { cardanoRouter } from './routes/cardano';
import client from 'prom-client';
import { createPgPool } from './lib/postgres';
import { createRedisClient } from './lib/redis';
import { createCardanoProvider } from './services/cardano';
import { basicSanitizer } from './middleware/sanitize';

validateEnv();

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers["x-gt-api-key"]',
      'req.headers["x-gt-signature"]',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
    ],
    censor: '[REDACTED]',
  },
  messageKey: 'msg',
  timestamp: pino.stdTimeFunctions.isoTime,
});
const app = express();

// Sentry init (requires SENTRY_DSN in env to activate)
if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    integrations: [nodeProfilingIntegration()],
    tracesSampleRate: 0.1,
    profilesSampleRate: 0.1,
    environment: process.env.NODE_ENV || 'development',
  });
  // For newer Sentry SDKs, capture errors via a custom middleware below
}
app.use(helmet());
app.use(
  cors({
    origin: (_origin, cb) => cb(null, true),
    credentials: false,
  }),
);
app.use(
  rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
  }),
);
app.use(bodyParser.json({ limit: '1mb' }));
app.use(bodyParser.urlencoded({ extended: false, limit: '256kb' }));
app.use(
  pinoHttp({
    logger,
    genReqId: (req, res) => {
      const existing = (req.headers['x-request-id'] as string) || undefined;
      if (existing) {
        res.setHeader('x-request-id', existing);
        return existing;
      }
      const id = randomUUID();
      res.setHeader('x-request-id', id);
      return id;
    },
    serializers: {
      req(req) {
        return {
          id: (req as any).id,
          method: req.method,
          url: req.url,
          headers: {
            'content-type': req.headers['content-type'],
            'x-request-id': req.headers['x-request-id'],
          },
          remoteAddress: (req as any).remoteAddress,
          remotePort: (req as any).remotePort,
        };
      },
      res(res) {
        const anyRes = res as any;
        const getHeader: undefined | ((name: string) => unknown) =
          typeof anyRes.getHeader === 'function' ? anyRes.getHeader.bind(anyRes) : undefined;
        return {
          statusCode: anyRes.statusCode,
          headers: {
            'content-type': getHeader ? (getHeader('content-type') as any) : undefined,
            'x-request-id': getHeader ? (getHeader('x-request-id') as any) : undefined,
          },
        };
      },
    },
  }),
);
// Basic input sanitization after body parsing
app.use(basicSanitizer);

app.get('/healthz', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

// Readiness probe: checks DB and Redis
app.get('/readyz', async (_req: Request, res: Response) => {
  try {
    const pg = app.locals.pg as import('pg').Pool | undefined;
    const redis = app.locals.redis as import('ioredis').default | undefined;

    if (!pg) throw new Error('pg_not_initialized');
    if (!redis) throw new Error('redis_not_initialized');

    await pg.query('SELECT 1');
    const pong = await redis.ping();
    if (pong !== 'PONG') throw new Error('redis_ping_failed');

    return res.status(200).json({ ready: true });
  } catch (err: any) {
    return res.status(503).json({ ready: false, error: err?.message || 'unavailable' });
  }
});

// Metrics
client.collectDefaultMetrics();
const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
});
client.register.registerMetric(httpRequestDuration);
// Observe request durations
app.use((req, res, next) => {
  const start = process.hrtime();
  res.on('finish', () => {
    const diff = process.hrtime(start);
    const seconds = diff[0] + diff[1] / 1e9;
    const route = (req as any).route?.path || req.path || req.url || 'unknown';
    httpRequestDuration.observe(
      { method: req.method, route, status: String(res.statusCode) },
      seconds,
    );
  });
  next();
});
app.get('/metrics', async (_req: Request, res: Response) => {
  res.setHeader('Content-Type', client.register.contentType);
  res.end(await client.register.metrics());
});

// Error handler
if (process.env.SENTRY_DSN) {
  // Basic error capture middleware

  app.use((err: any, _req: Request, _res: Response, next: any) => {
    Sentry.captureException(err);
    next(err);
  });
}

app.use(merchantsRouter);
app.use(productsRouter);
app.use(pricesRouter);
app.use(customersRouter);
app.use(subscriptionsRouter);
app.use(webhookEndpointsRouter);
app.use(cardanoRouter);

const port = parseInt(process.env.PORT || '3000', 10);

async function start() {
  const pg = await createPgPool();
  const redis = await createRedisClient();
  const env = process.env;
  const blockfrostKey = (
    env.CARDANO_NETWORK === 'mainnet'
      ? env.BLOCKFROST_API_KEY_MAINNET
      : env.BLOCKFROST_API_KEY_PREPROD
  ) as string | undefined;
  const cardano = blockfrostKey
    ? createCardanoProvider(env.CARDANO_NETWORK as 'preprod' | 'mainnet', {
        blockfrostApiKey: blockfrostKey,
      })
    : undefined;

  app.locals.pg = pg;
  app.locals.redis = redis;
  if (cardano) app.locals.cardano = cardano;

  app.listen(port, () => {
    logger.info({ port }, 'GeoTreasury API listening');
  });
}

start().catch((err) => {
  logger.error({ err }, 'Failed to start server');
  process.exit(1);
});
