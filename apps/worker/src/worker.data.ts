import { readRuntimeDataConfig } from '@orvynd/config';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Redis } from 'ioredis';
import { Pool } from 'pg';

export type WorkerDatabase = NodePgDatabase<Record<string, never>>;

export interface WorkerResources {
  readonly db: WorkerDatabase;
  readonly pool: Pool;
  readonly queueConnection: Redis;
  readonly workerConnection: Redis;
  readonly cache: Redis;
  close(): Promise<void>;
}

export function createWorkerResources(): WorkerResources {
  const config = readRuntimeDataConfig('worker');
  const pool = new Pool({
    connectionString: config.database.url,
    max: 8,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 10_000,
    application_name: 'orvynd-worker',
  });
  const queueConnection = new Redis(config.redis.url, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: null,
    connectTimeout: 5_000,
  });
  const workerConnection = new Redis(config.redis.url, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: null,
    connectTimeout: 5_000,
  });
  const cache = new Redis(config.redis.url, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
  });
  for (const client of [queueConnection, workerConnection, cache]) {
    client.on('error', () => {
      // Durable state is in PostgreSQL; callers retry bounded Redis work.
    });
  }
  return {
    db: drizzle(pool),
    pool,
    queueConnection,
    workerConnection,
    cache,
    async close() {
      await Promise.allSettled([queueConnection.quit(), workerConnection.quit(), cache.quit()]);
      await pool.end();
    },
  };
}
