import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const image = 'caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0';
const containers = {
  trusted: { name: `orvynd-phase12-trusted-${process.pid}`, port: 31280 },
  direct: { name: `orvynd-phase12-direct-${process.pid}`, port: 31281 },
};

function docker(args, options = {}) {
  const result = spawnSync('docker', args, {
    encoding: 'utf8',
    timeout: options.timeout ?? 60_000,
  });
  if (result.status !== 0 && !options.allowFailure) {
    throw new Error(`docker ${args.join(' ')} failed:\n${result.stdout}\n${result.stderr}`);
  }
  return result;
}

const dockerInfo = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], {
  encoding: 'utf8',
  timeout: 15_000,
});
const dockerAvailable = dockerInfo.status === 0;
const requireProxy = process.env.ORVYND_REQUIRE_PHASE12_PROXY === '1';
if (requireProxy && !dockerAvailable) {
  throw new Error('Docker is required for the Phase 12 trusted proxy verification');
}

test.beforeEach(async ({ page }) => {
  void page;
  test.skip(test.info().project.name !== 'public-chromium', 'proxy verification uses the public web runtime');
  test.skip(!dockerAvailable && !requireProxy, 'Docker is unavailable');
});

test.beforeAll(async () => {
  test.skip(!dockerAvailable && !requireProxy, 'Docker is unavailable');
  for (const container of Object.values(containers)) {
    docker(['rm', '-f', container.name], { allowFailure: true });
  }

  for (const [kind, container] of Object.entries(containers)) {
    docker(
      [
        'run',
        '--detach',
        '--rm',
        '--name',
        container.name,
        '--add-host',
        'host.docker.internal:host-gateway',
        '--publish',
        `127.0.0.1:${container.port}:8080`,
        '--volume',
        `${path.join(process.cwd(), 'tests/fixtures/phase12-caddy', `${kind}.Caddyfile`)}:/etc/caddy/Caddyfile:ro`,
        '--volume',
        `${path.join(process.cwd(), 'infra/caddy-public/orvynd-client-ip.caddy')}:/etc/caddy/orvynd-client-ip.caddy:ro`,
        image,
      ],
      { timeout: 120_000 },
    );
  }

  for (const container of Object.values(containers)) {
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      try {
        const response = await fetch(`http://127.0.0.1:${container.port}/diagnostics/client-ip`);
        if (response.status === 200) {
          ready = true;
          break;
        }
      } catch {
        // Caddy is still starting.
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (!ready) throw new Error(`Caddy ${container.name} did not become ready`);
  }
});

test.afterAll(async () => {
  for (const container of Object.values(containers)) {
    docker(['rm', '-f', container.name], { allowFailure: true });
  }
});

test('Caddy derives the canonical client IP from trusted forwarding headers and overwrites spoofed values', async ({
  request,
}) => {
  const response = await request.get(`http://127.0.0.1:${containers.trusted.port}/diagnostics/client-ip`, {
    headers: {
      'CF-Connecting-IP': '203.0.113.42',
      'X-Forwarded-For': '198.51.100.8',
      'X-Orvynd-Client-IP': '192.0.2.99',
    },
  });
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toContain('no-store');
  expect(response.headers()['x-robots-tag']).toContain('noindex');
  expect(await response.json()).toEqual({ clientIp: '203.0.113.42' });

  const forwarded = await request.get(`http://127.0.0.1:${containers.trusted.port}/diagnostics/client-ip`, {
    headers: { 'X-Forwarded-For': '2001:DB8::42' },
  });
  expect(await forwarded.json()).toEqual({ clientIp: '2001:db8::42' });
});

test('direct untrusted proxy headers are ignored instead of becoming the client identity', async ({ request }) => {
  const response = await request.get(`http://127.0.0.1:${containers.direct.port}/diagnostics/client-ip`, {
    headers: {
      'CF-Connecting-IP': '203.0.113.42',
      'X-Forwarded-For': '198.51.100.8',
      'X-Orvynd-Client-IP': '192.0.2.99',
    },
  });
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body.clientIp).not.toBe('203.0.113.42');
  expect(body.clientIp).not.toBe('198.51.100.8');
  expect(body.clientIp).not.toBe('192.0.2.99');
  expect(body.clientIp).toMatch(/^(?:\d{1,3}\.){3}\d{1,3}$|^[a-f0-9:]+$/i);
});
