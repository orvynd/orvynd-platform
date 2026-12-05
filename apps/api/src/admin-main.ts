import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { readRuntimeDataConfig } from '@orvynd/config';

import { AdminAppModule } from './admin/admin-app.module.js';
import { readPort } from './runtime/port.js';

export async function bootstrapAdminApi(): Promise<void> {
  readRuntimeDataConfig('api-admin');
  const host = process.env.ORVYND_API_HOST ?? '127.0.0.1';
  const port = readPort(process.env.ORVYND_ADMIN_API_PORT, 3021);
  const app = await NestFactory.create(AdminAppModule);

  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();
  await app.listen(port, host);

  Logger.log(`Admin API listening on http://${host}:${port}/api/v1`, 'Bootstrap');
}

void bootstrapAdminApi().catch((error: unknown) => {
  const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`Admin API bootstrap failed: ${detail}\n`);
  process.exitCode = 1;
});
