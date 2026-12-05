import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';

import { readRuntimeDataConfig } from '@orvynd/config';

import { AdminAppModule } from './admin/admin-app.module.js';
import { readAdminAuthConfig } from './admin/auth/auth.config.js';
import { readPort } from './runtime/port.js';

export async function bootstrapAdminApi(): Promise<void> {
  readRuntimeDataConfig('api-admin');
  readAdminAuthConfig();
  const host = process.env.ORVYND_API_HOST ?? '127.0.0.1';
  const port = readPort(process.env.ORVYND_ADMIN_API_PORT, 3021);
  const app = await NestFactory.create<NestExpressApplication>(AdminAppModule, { bodyParser: false });

  app.useBodyParser('json', { limit: '16kb' });
  app.use((_request: unknown, response: { setHeader(name: string, value: string): void }, next: () => void) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(), payment=(), usb=()');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    if (process.env.NODE_ENV === 'production') {
      response.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });
  const http = app.getHttpAdapter().getInstance() as {
    disable?: (name: string) => void;
  };
  http.disable?.('x-powered-by');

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
