import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Redis } from 'ioredis';
import { Pool } from 'pg';

import { readAdminAuthConfig, type AdminAuthConfig } from './auth.config.js';

export const ADMIN_AUTH_CONFIG = Symbol('ADMIN_AUTH_CONFIG');
export const ADMIN_DATABASE = Symbol('ADMIN_DATABASE');
export const ADMIN_REDIS = Symbol('ADMIN_REDIS');

export type AdminDatabase = NodePgDatabase<Record<string, never>>;

@Injectable()
export class AdminRedisService implements OnModuleDestroy {
  private readonly client: Redis;

  constructor(@Inject(ADMIN_AUTH_CONFIG) config: AdminAuthConfig) {
    this.client = new Redis(config.redisUrl, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 5_000,
    });
    this.client.on('error', () => {
      // Commands surface failures to the caller without logging credentials.
    });
  }

  private async connection(): Promise<Redis> {
    if (this.client.status === 'wait') await this.client.connect();
    return this.client;
  }

  async set(key: string, value: string, ttlMilliseconds: number): Promise<void> {
    const client = await this.connection();
    await client.set(key, value, 'PX', ttlMilliseconds);
  }

  async consume(key: string): Promise<string | null> {
    const client = await this.connection();
    return client.getdel(key);
  }

  async get(key: string): Promise<string | null> {
    const client = await this.connection();
    return client.get(key);
  }

  async incrementWithExpiry(key: string, ttlSeconds: number): Promise<number> {
    const client = await this.connection();
    const count = await client.incr(key);
    if (count === 1) await client.expire(key, ttlSeconds);
    return count;
  }

  async delete(key: string): Promise<void> {
    const client = await this.connection();
    await client.del(key);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status === 'ready' || this.client.status === 'connect') {
      await this.client.quit();
    }
  }
}

export const adminDataProviders = [
  {
    provide: ADMIN_AUTH_CONFIG,
    useFactory: (): AdminAuthConfig => readAdminAuthConfig(),
  },
  {
    provide: ADMIN_DATABASE,
    inject: [ADMIN_AUTH_CONFIG],
    useFactory: (config: AdminAuthConfig): AdminDatabase => {
      const pool = new Pool({
        connectionString: config.databaseUrl,
        max: 5,
        connectionTimeoutMillis: 5_000,
        idleTimeoutMillis: 10_000,
        application_name: 'orvynd-api-admin',
      });
      return drizzle(pool);
    },
  },
  {
    provide: ADMIN_REDIS,
    useExisting: AdminRedisService,
  },
  AdminRedisService,
];
