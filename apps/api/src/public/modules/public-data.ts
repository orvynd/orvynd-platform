import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { readRuntimeDataConfig } from '@orvynd/config';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Redis } from 'ioredis';
import { Pool } from 'pg';

export const PUBLIC_DATABASE = Symbol('PUBLIC_DATABASE');
export const PUBLIC_REDIS = Symbol('PUBLIC_REDIS');

export type PublicDatabase = NodePgDatabase<Record<string, never>>;

@Injectable()
export class PublicRedisService implements OnModuleDestroy {
  private readonly client: Redis;

  constructor() {
    const config = readRuntimeDataConfig('api-public');
    this.client = new Redis(config.redis.url, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 5_000,
    });
    this.client.on('error', () => {
      // Callers decide whether a cache failure can safely fall back to PostgreSQL.
    });
  }

  private async connection(): Promise<Redis> {
    if (this.client.status === 'wait') await this.client.connect();
    return this.client;
  }

  async get(key: string): Promise<string | null> {
    const client = await this.connection();
    return client.get(key);
  }

  async set(key: string, value: string, ttlMilliseconds: number): Promise<void> {
    const client = await this.connection();
    await client.set(key, value, 'PX', Math.max(1, ttlMilliseconds));
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status === 'ready' || this.client.status === 'connect') {
      await this.client.quit();
    }
  }
}

export const publicDataProviders = [
  {
    provide: PUBLIC_DATABASE,
    useFactory: (): PublicDatabase => {
      const config = readRuntimeDataConfig('api-public');
      const pool = new Pool({
        connectionString: config.database.url,
        max: 5,
        connectionTimeoutMillis: 5_000,
        idleTimeoutMillis: 10_000,
        application_name: 'orvynd-api-public',
      });
      return drizzle(pool);
    },
  },
  { provide: PUBLIC_REDIS, useExisting: PublicRedisService },
  PublicRedisService,
];

export const InjectPublicDatabase = () => Inject(PUBLIC_DATABASE);
export const InjectPublicRedis = () => Inject(PUBLIC_REDIS);
