import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const image = 'caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0';
const publicNetwork = `orvynd-phase13-public-${process.pid}`;
const privateEdgeNetwork = `orvynd-phase13-private-edge-${process.pid}`;
const privateNetwork = `orvynd-phase13-private-${process.pid}`;
const publicCaddy = `orvynd-phase13-caddy-${process.pid}`;
const privateCaddy = `orvynd-phase13-private-caddy-${process.pid}`;
const publicWeb = `orvynd-phase13-web-${process.pid}`;
const privateAdmin = `orvynd-phase13-admin-${process.pid}`;
const privateApi = `orvynd-phase13-api-admin-${process.pid}`;
const publicHttpsPort = 31443;
const privateHttpsPort = 31543;
const privateEdgeSubnet = '172.27.0.0/24';
const privateEdgeCaddyIp = '172.27.0.10';
const privateSubnet = '172.28.0.0/24';
const privateCaddyIp = '172.28.0.10';

test.describe.configure({ timeout: 120_000 });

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
const requireProxy = process.env.ORVYND_REQUIRE_PHASE13_PROXY === '1';
if (requireProxy && !dockerAvailable) {
  throw new Error('Docker is required for the Phase 13 private route verification');
}

function requestTls({ port, servername, host, certificateAuthority, requestPath = '/' }) {
  return new Promise((resolve, reject) => {
    const request = https.request(
      {
        host: '127.0.0.1',
        port,
        path: requestPath,
        method: 'GET',
        servername,
        ca: certificateAuthority,
        rejectUnauthorized: true,
        headers: { Host: host },
      },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body, headers: response.headers }));
      },
    );
    request.on('error', reject);
    request.setTimeout(10_000, () => request.destroy(new Error('Caddy request timed out')));
    request.end();
  });
}

function requestPublic(host, requestPath = '/') {
  return requestTls({
    port: publicHttpsPort,
    servername: 'orvynd.com',
    host,
    certificateAuthority: publicCertificateAuthority,
    requestPath,
  });
}

function requestPrivate(host, requestPath = '/') {
  return requestTls({
    port: privateHttpsPort,
    servername: 'admin.orvynd.com',
    host,
    certificateAuthority: privateCertificateAuthority,
    requestPath,
  });
}

async function waitForCaddy(container) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const health = docker(['exec', container, 'wget', '-q', '-O', '-', 'http://127.0.0.1:9080/health'], {
      allowFailure: true,
      timeout: 10_000,
    });
    const body = health.stdout.trim();
    if (health.status === 0 && body.replace(/\\n$/, '') === 'ok') return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const logs = docker(['logs', container], { allowFailure: true });
  throw new Error(`${container} did not become ready:\n${logs.stdout}\n${logs.stderr}`);
}

function privateLocalCaddyfile() {
  const production = readFileSync(path.join(process.cwd(), 'infra/caddy-admin/Caddyfile.production'), 'utf8');
  const local = production
    .replace('bind 172.23.0.10', `bind ${privateEdgeCaddyIp}`)
    .replace(
      /tls \{\n\t\tdns cloudflare \{env\.CLOUDFLARE_API_TOKEN\}\n\t\tresolvers 1\.1\.1\.1 1\.0\.0\.1\n\t\}/,
      'tls internal',
    );
  if (
    local.includes('dns cloudflare') ||
    !local.includes(`bind ${privateEdgeCaddyIp}`) ||
    !local.includes('tls internal')
  ) {
    throw new Error('Failed to derive the local private Caddy test configuration');
  }
  return local;
}

let privateConfigDirectory;
let publicCertificateAuthority;
let privateCertificateAuthority;

test.beforeEach(async ({ page }) => {
  void page;
  test.skip(test.info().project.name !== 'admin-chromium', 'private route verification uses the admin surface project');
  test.skip(!dockerAvailable && !requireProxy, 'Docker is unavailable');
});

test.beforeAll(async () => {
  test.skip(!dockerAvailable && !requireProxy, 'Docker is unavailable');
  for (const container of [publicCaddy, privateCaddy, publicWeb, privateAdmin, privateApi]) {
    docker(['rm', '-f', container], { allowFailure: true });
  }
  for (const network of [publicNetwork, privateEdgeNetwork, privateNetwork]) {
    docker(['network', 'rm', network], { allowFailure: true });
  }
  docker(['network', 'create', '--driver', 'bridge', '--subnet', '172.22.0.0/24', publicNetwork]);
  docker(['network', 'create', '--driver', 'bridge', '--subnet', privateEdgeSubnet, privateEdgeNetwork]);
  docker(['network', 'create', '--driver', 'bridge', '--internal', '--subnet', privateSubnet, privateNetwork]);

  docker([
    'run',
    '--detach',
    '--name',
    publicWeb,
    '--network',
    publicNetwork,
    '--network-alias',
    'web',
    image,
    'caddy',
    'respond',
    '--listen',
    ':3000',
    '--body',
    'orvynd-public-runtime',
  ]);
  docker([
    'run',
    '--detach',
    '--name',
    publicCaddy,
    '--network',
    publicNetwork,
    '--ip',
    '172.22.0.10',
    '--publish',
    `127.0.0.1:${publicHttpsPort}:8443`,
    '--volume',
    `${path.join(process.cwd(), 'infra/caddy-public/Caddyfile.production')}:/etc/caddy/Caddyfile:ro`,
    '--volume',
    `${path.join(process.cwd(), 'infra/caddy-public/cloudflare-trusted-proxies.caddy')}:/etc/caddy/cloudflare-trusted-proxies.caddy:ro`,
    '--volume',
    `${path.join(process.cwd(), 'infra/caddy-public/orvynd-client-ip.caddy')}:/etc/caddy/orvynd-client-ip.caddy:ro`,
    image,
  ]);

  privateConfigDirectory = mkdtempSync(path.join(tmpdir(), 'orvynd-phase13-caddy-'));
  const localCaddyfile = path.join(privateConfigDirectory, 'Caddyfile');
  writeFileSync(localCaddyfile, privateLocalCaddyfile(), 'utf8');
  docker([
    'run',
    '--detach',
    '--name',
    privateAdmin,
    '--network',
    privateNetwork,
    '--network-alias',
    'admin',
    image,
    'caddy',
    'respond',
    '--listen',
    ':3010',
    '--body',
    'orvynd-private-admin-runtime',
  ]);
  docker([
    'run',
    '--detach',
    '--name',
    privateApi,
    '--network',
    privateNetwork,
    '--network-alias',
    'api-admin',
    image,
    'caddy',
    'respond',
    '--listen',
    ':3021',
    '--body',
    '{"status":"ok","runtime":"api-admin"}',
  ]);
  docker([
    'run',
    '--detach',
    '--name',
    privateCaddy,
    '--network',
    privateEdgeNetwork,
    '--ip',
    privateEdgeCaddyIp,
    '--publish',
    `127.0.0.1:${privateHttpsPort}:8443`,
    '--env',
    'ORVYND_ACME_EMAIL=phase13@example.test',
    '--volume',
    `${localCaddyfile}:/etc/caddy/Caddyfile:ro`,
    '--volume',
    `${path.join(process.cwd(), 'infra/caddy-admin/orvynd-admin-client-ip.caddy')}:/etc/caddy/orvynd-admin-client-ip.caddy:ro`,
    image,
  ]);

  docker(['network', 'connect', '--ip', privateCaddyIp, privateNetwork, privateCaddy]);
  await waitForCaddy(publicCaddy);
  await waitForCaddy(privateCaddy);
  publicCertificateAuthority = docker([
    'exec',
    publicCaddy,
    'cat',
    '/data/caddy/pki/authorities/local/root.crt',
  ]).stdout;
  privateCertificateAuthority = docker([
    'exec',
    privateCaddy,
    'cat',
    '/data/caddy/pki/authorities/local/root.crt',
  ]).stdout;
  expect(publicCertificateAuthority).toContain('BEGIN CERTIFICATE');
  expect(privateCertificateAuthority).toContain('BEGIN CERTIFICATE');
});

test.afterAll(async () => {
  for (const container of [publicCaddy, privateCaddy, publicWeb, privateAdmin, privateApi]) {
    docker(['rm', '-f', container], { allowFailure: true });
  }
  for (const network of [publicNetwork, privateEdgeNetwork, privateNetwork]) {
    docker(['network', 'rm', network], { allowFailure: true });
  }
  if (privateConfigDirectory) {
    rmSync(privateConfigDirectory, { recursive: true, force: true });
  }
});

test('the public Caddy listener rejects an admin Host header with no private admin content', async () => {
  for (const requestPath of ['/', '/api/v1/health/live', '/system']) {
    const response = await requestPublic('admin.orvynd.com', requestPath);
    expect([200, 404]).toContain(response.status);
    expect(response.body).toBe('');
    expect(response.body).not.toContain('orvynd-private-admin');
    expect(response.body).not.toContain('orvynd-public-runtime');
    expect(response.body).not.toContain('Private control plane');
  }
});

test('the public listener cannot resolve admin upstreams or expose a direct private port', async () => {
  const publicResponse = await requestPublic('orvynd.com', '/system');
  expect(publicResponse.status).toBe(200);
  expect(publicResponse.body).toContain('orvynd-public-runtime');
  expect(publicResponse.body).not.toContain('Private control plane');

  const networks = JSON.parse(
    docker(['inspect', publicCaddy, '--format', '{{json .NetworkSettings.Networks}}']).stdout,
  );
  expect(Object.keys(networks)).toEqual([publicNetwork]);
  expect(JSON.stringify(networks)).not.toContain('admin');
  // The public proxy has no admin network route, even when names are inspected.

  const adminLookup = docker(['exec', publicCaddy, 'getent', 'hosts', 'admin'], { allowFailure: true });
  expect(adminLookup.status).not.toBe(0);

  for (const upstream of ['admin:3010', 'api-admin:3021']) {
    expect(publicResponse.body).not.toContain(upstream);
    const directPort = docker(['exec', publicCaddy, 'wget', '-q', '-T', '2', '-O', '-', `http://${upstream}/`], {
      allowFailure: true,
      timeout: 10_000,
    });
    expect(directPort.status).not.toBe(0);
  }
});

test('the private Caddy listener serves the admin shell only on the private hostname', async () => {
  const response = await requestPrivate('admin.orvynd.com');
  expect(response.status).toBe(200);
  expect(response.body).toContain('orvynd-private-admin-runtime');
  expect(response.headers['x-frame-options']).toBe('DENY');
  expect(response.headers['x-content-type-options']).toBe('nosniff');
  expect(response.headers['referrer-policy']).toBe('no-referrer');
  expect(response.headers['x-robots-tag']).toBe('noindex, nofollow, noarchive');
  expect(response.headers['cache-control']).toBe('private, no-store');
  expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(response.headers['permissions-policy']).toContain('camera=()');

  const networks = JSON.parse(
    docker(['inspect', privateCaddy, '--format', '{{json .NetworkSettings.Networks}}']).stdout,
  );
  expect(Object.keys(networks).sort()).toEqual([privateEdgeNetwork, privateNetwork].sort());
  expect(networks[privateNetwork].IPAddress).toBe(privateCaddyIp);

  for (const upstream of [privateAdmin, privateApi]) {
    const bindings = docker(['inspect', upstream, '--format', '{{json .HostConfig.PortBindings}}']).stdout.trim();
    expect(bindings === '{}' || bindings === 'null' || bindings === '').toBe(true);
  }

  const wrongHost = await requestPrivate('public.example');
  expect([200, 404]).toContain(wrongHost.status);
  expect(wrongHost.body).toBe('');
  expect(wrongHost.body).not.toContain('orvynd-private-admin-runtime');
});

test('the private Caddy listener routes only the admin API path to api-admin', async () => {
  const apiResponse = await requestPrivate('admin.orvynd.com', '/api/v1/health/live');
  expect(apiResponse.status).toBe(200);
  expect(JSON.parse(apiResponse.body)).toEqual({ status: 'ok', runtime: 'api-admin' });

  const wrongApi = await requestPrivate('public.example', '/api/v1/health/live');
  expect([200, 404]).toContain(wrongApi.status);
  expect(wrongApi.body).toBe('');
  expect(wrongApi.body).not.toContain('api-admin');
});
