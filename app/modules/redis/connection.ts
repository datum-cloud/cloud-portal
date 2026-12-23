import { redisConfig } from './config';
import { relayRetryDelay } from './retry';
import { logger } from '@/modules/logger';
import Redis, { type RedisOptions } from 'ioredis';

// Log Redis configuration on startup
if (redisConfig.enabled) {
  logger.info('[redis] Initializing connection', {
    url: redisConfig.url?.replace(/:[^:@]+@/, ':****@'), // Hide password
    keyPrefix: redisConfig.keyPrefix,
  });
} else {
  logger.info('[redis] Disabled, using in-memory rate limiting', {
    reason: 'REDIS_URL not configured',
  });
}

export const redisClient: Redis | null = redisConfig.enabled
  ? new Redis(redisConfig.url!, {
      maxRetriesPerRequest: redisConfig.maxRetries,
      connectTimeout: redisConfig.connectTimeout,
      commandTimeout: redisConfig.commandTimeout,
      keyPrefix: redisConfig.keyPrefix,
      lazyConnect: true, // Won't connect until first command
      // Reject commands at once while disconnected, so callers use their fallback
      // instead of holding a request until Redis returns.
      enableOfflineQueue: false,
      enableReadyCheck: true, // Wait for Redis to be ready

      retryStrategy(times) {
        const delayMs = Math.min(times * 50, 2000);
        if (times === 1) logger.warn('[redis] Connection lost, reconnecting', { delayMs });
        else logger.debug('[redis] Retrying connection', { attempt: times, delayMs });
        return delayMs;
      },
    })
  : null;

/** Logs the first error of an outage as an error and the repeats as debug. */
function logConnectionErrors(connection: Redis, message: string): Redis {
  let reported = false;
  connection.on('ready', () => {
    reported = false;
  });
  connection.on('error', (err: NodeJS.ErrnoException) => {
    // Skip the empty errors ioredis emits while it retries.
    const error = err.message || err.toString();
    if (!error || error === 'Connection is closed.') return;
    const data = { error, code: err.code, syscall: err.syscall };
    if (reported) logger.debug(message, data);
    else logger.error(message, data);
    reported = true;
  });
  return connection;
}

// Setup event listeners for observability
if (redisClient) {
  redisClient.on('connect', () => {
    logger.info('[redis] Connected');
  });

  redisClient.on('ready', () => {
    logger.info('[redis] Ready to accept commands');
  });

  logConnectionErrors(redisClient, '[redis] Connection error');

  redisClient.on('close', () => {
    logger.debug('[redis] Connection closed');
  });

  redisClient.on('reconnecting', () => {
    logger.debug('[redis] Reconnecting');
  });

  redisClient.on('end', () => {
    logger.warn('[redis] Connection ended');
  });
}

/**
 * Relay command connection, separate from the shared client because it connects
 * eagerly and queues commands while disconnected.
 */
export function createRelayClient(): Redis | null {
  if (!redisClient) return null;
  const client: Redis = redisClient.duplicate<Partial<RedisOptions>>({
    retryStrategy: relayRetryDelay,
    maxRetriesPerRequest: 1,
    // The relay waits for `ready` before sending, so it must connect eagerly.
    lazyConnect: false,
    enableOfflineQueue: true,
  });
  return logConnectionErrors(client, '[redis] Relay connection error');
}

/** Pub/sub connection: ioredis subscriber mode cannot run other commands. */
export function createSubscriber(): Redis | null {
  if (!redisClient) return null;
  const subscriber: Redis = redisClient.duplicate<Partial<RedisOptions>>({
    retryStrategy: relayRetryDelay,
    maxRetriesPerRequest: null,
    commandTimeout: undefined,
    lazyConnect: false,
    enableOfflineQueue: true,
  });
  return logConnectionErrors(subscriber, '[redis] Subscriber connection error');
}

/**
 * Check Redis connection health
 */
export async function checkRedisHealth(): Promise<{
  available: boolean;
  latency?: number;
  error?: string;
}> {
  if (!redisClient) {
    return { available: false, error: 'Redis not configured' };
  }

  // Check if connection is in a valid state
  if (redisClient.status === 'end' || redisClient.status === 'close') {
    return {
      available: false,
      error: `Redis connection is ${redisClient.status}. Check REDIS_URL and ensure Redis is running.`,
    };
  }

  try {
    const start = Date.now();
    await Promise.race([
      // The first command would be rejected while the lazy client is unconnected.
      (redisClient.status === 'wait' ? redisClient.connect() : Promise.resolve()).then(() =>
        redisClient.ping()
      ),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Health check timeout')), 3000)),
    ]);
    const latency = Date.now() - start;

    logger.info('[redis] Health check passed', { latencyMs: latency });
    return { available: true, latency };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';

    // Only log health check failures if it's not just "connection closed" during startup
    if (errorMessage !== 'Connection is closed.') {
      logger.error('[redis] Health check failed', { error: errorMessage });
    }

    return { available: false, error: errorMessage };
  }
}

export async function closeRedis(): Promise<void> {
  if (redisClient) {
    logger.info('[redis] Closing connection');
    await redisClient.quit();
    logger.info('[redis] Connection closed');
  }
}
