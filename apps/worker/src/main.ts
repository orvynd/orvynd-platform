import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { readRuntimeDataConfig } from '@orvynd/config';

import { WorkerModule } from './worker.module.js';

export async function bootstrapWorker(): Promise<void> {
  readRuntimeDataConfig('worker');
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();

  const keepAliveTimer = setInterval(() => undefined, 60_000);
  const clearKeepAlive = (): void => {
    clearInterval(keepAliveTimer);
  };

  process.once('SIGINT', clearKeepAlive);
  process.once('SIGTERM', clearKeepAlive);

  Logger.log('Worker runtime ready; no public HTTP listener is configured.', 'Bootstrap');
}

void bootstrapWorker().catch((error: unknown) => {
  const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`Worker bootstrap failed: ${detail}\n`);
  process.exitCode = 1;
});
