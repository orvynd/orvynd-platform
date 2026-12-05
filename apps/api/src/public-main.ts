import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { readRuntimeDataConfig } from '@orvynd/config';

import { PublicAppModule } from './public/public-app.module.js';
import { readPort } from './runtime/port.js';

export async function bootstrapPublicApi(): Promise<void> {
  readRuntimeDataConfig('api-public');
  const host = process.env.ORVYND_API_HOST ?? '127.0.0.1';
  const port = readPort(process.env.ORVYND_PUBLIC_API_PORT, 3020);
  const app = await NestFactory.create(PublicAppModule);

  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();
  await app.listen(port, host);

  Logger.log(`Public API listening on http://${host}:${port}/api/v1`, 'Bootstrap');
}

void bootstrapPublicApi().catch((error: unknown) => {
  const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`Public API bootstrap failed: ${detail}\n`);
  process.exitCode = 1;
});
