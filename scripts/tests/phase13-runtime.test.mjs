import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import YAML from 'yaml';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (relative) => readFile(path.join(root, relative), 'utf8');
const packageJson = JSON.parse(await read('package.json'));
const adminFrame = await read('apps/admin/app/admin-frame.tsx');
const adminStyles = await read('apps/admin/app/admin.css');
const adminLayout = await read('apps/admin/app/layout.tsx');
const adminHome = await read('apps/admin/app/(shell)/page.tsx');
const adminSystem = await read('apps/admin/app/(shell)/system/page.tsx');
const adminNotFound = await read('apps/admin/app/not-found.tsx');
const adminNotFoundContent = await read('apps/admin/app/not-found-content.tsx');
const adminSiteNotFound = await read('apps/admin/app/(shell)/not-found.tsx');
const publicCaddy = await read('infra/caddy-public/Caddyfile.production');
const adminCaddy = await read('infra/caddy-admin/Caddyfile.production');
const adminProxySnippet = await read('infra/caddy-admin/orvynd-admin-client-ip.caddy');
const runtimeCompose = YAML.parse(await read('infra/runtime/compose.yaml'));
const infrastructureCompose = YAML.parse(await read('infra/compose/compose.yaml'));
const browserTests = await read('tests/ui/phase13.spec.mjs');
const proxyTests = await read('tests/ui/phase13-proxy.spec.mjs');
const ci = await read('.github/workflows/ci.yml');
const ciVerifier = await read('scripts/verify-ci-config.mjs');

test('private admin shell exposes semantic navigation, skip link, theme and mobile disclosure', () => {
  for (const token of [
    'aria-label="Admin navigation"',
    'aria-label="Mobile admin navigation"',
    'aria-label="Admin footer navigation"',
    'href="#main-content"',
    'Skip to main content',
    '<details className="orvynd-admin-mobile-nav">',
    '<summary className="orvynd-admin-mobile-nav__summary">',
    '<ThemeToggle />',
    "href: '/system'",
  ]) {
    assert.ok(adminFrame.includes(token), `admin shell missing ${token}`);
  }
  assert.match(adminLayout, /import '@orvynd\/ui\/styles\.css'/);
  assert.match(adminLayout, /import '\.\/admin\.css'/);
  assert.match(adminLayout, /index: false/);
  assert.match(adminLayout, /follow: false/);
  for (const token of [
    '@media (max-width: 64rem)',
    '@media (max-width: 40rem)',
    '.orvynd-admin-mobile-nav',
    'min-height: 2.75rem',
  ]) {
    assert.ok(adminStyles.includes(token), `admin responsive style missing ${token}`);
  }
  assert.match(
    adminStyles,
    /@media \(max-width:\s*64rem\)[\s\S]*?\.orvynd-admin-nav,\n {2}\.orvynd-admin-header__actions \{\n {4}display: none;/,
  );
  assert.match(adminStyles, /@media \(max-width:\s*64rem\)[\s\S]*?\.orvynd-admin-mobile-nav \{\n {4}display: block;/);
});

test('admin pages describe private boundaries without fake authentication or telemetry', () => {
  assert.match(adminHome, /Orvynd administration, kept off the public internet\./);
  assert.match(adminHome, /does not simulate a signed-in user/);
  assert.match(adminSystem, /Runtime topology contract/);
  assert.match(adminSystem, /No HTTP listener/);
  assert.doesNotMatch(adminHome, /Signed in as|user@example|password/i);
  assert.doesNotMatch(adminSystem, /process\.env|secret\/|\/run\/secrets|SELECT|password/i);
});

test('admin not-found keeps the private shell and noindex metadata', () => {
  assert.match(adminNotFound, /Page not found \| Orvynd Admin/);
  assert.match(adminNotFound, /robots: \{ index: false, follow: false, nocache: true \}/);
  assert.match(adminNotFound, /<AdminFrame>/);
  assert.doesNotMatch(adminNotFound, /id="main-content"/);
  assert.match(adminSiteNotFound, /<NotFoundContent \/>/);
  assert.doesNotMatch(adminSiteNotFound, /<AdminFrame>/);
  assert.match(adminNotFoundContent, /id="main-content"/);
  assert.match(adminNotFoundContent, /Return to overview/);
});

test('private Caddy routes UI and admin API only through the Tailscale-bound listener', () => {
  for (const token of [
    'https://admin.orvynd.com {',
    'bind 172.23.0.10',
    'dns cloudflare {env.CLOUDFLARE_API_TOKEN}',
    'import /etc/caddy/orvynd-admin-client-ip.caddy',
    'handle /api/v1/* {',
    'reverse_proxy api-admin:3021',
    'reverse_proxy admin:3010',
    "frame-ancestors 'none'",
    'X-Frame-Options "DENY"',
    'Referrer-Policy "no-referrer"',
    'X-Robots-Tag "noindex, nofollow, noarchive"',
    'Cache-Control "private, no-store"',
  ]) {
    assert.ok(adminCaddy.includes(token), `private Caddy missing ${token}`);
  }
  assert.doesNotMatch(adminCaddy, /0\.0\.0\.0|\[::\]|http:\/\/admin\.orvynd\.com|respond\s+"orvynd-private-admin/);
  assert.doesNotMatch(adminCaddy, /tls\s+internal/);
  assert.ok(adminCaddy.indexOf('handle /api/v1/*') < adminCaddy.indexOf('reverse_proxy admin:3010'));
});

test('public Caddy and public application have no admin hostname, route or emergency fallback', () => {
  for (const token of ['admin.orvynd.com', 'api-admin', 'admin:3010', '/api/v1/admin', 'orvynd-private-admin']) {
    assert.ok(!publicCaddy.includes(token), `public Caddy contains ${token}`);
  }
  assert.match(publicCaddy, /bind 172\.22\.0\.10/);
  assert.doesNotMatch(publicCaddy, /0\.0\.0\.0|\[::\]|bind\s+\*/);
});

test('runtime and infrastructure compose files expose no public admin port or network', () => {
  assert.deepEqual(Object.keys(runtimeCompose.services.admin.networks).sort(), ['admin-app', 'admin-ingress']);
  assert.equal(runtimeCompose.services.admin.ports, undefined);
  assert.deepEqual(runtimeCompose.services['api-admin'].networks['admin-app'], { ipv4_address: '172.31.20.20' });
  assert.ok('admin-ingress' in runtimeCompose.services['api-admin'].networks);
  assert.equal(runtimeCompose.services['api-admin'].ports, undefined);
  assert.deepEqual(runtimeCompose.services['api-public'].networks['public-app'], { ipv4_address: '172.31.10.20' });
  for (const service of ['web', 'api-public', 'worker']) {
    assert.ok(!('admin-app' in runtimeCompose.services[service].networks));
    assert.ok(!('admin-ingress' in runtimeCompose.services[service].networks));
  }
  assert.deepEqual(infrastructureCompose.services['caddy-admin'].ports, ['100.77.39.120:443:8443/tcp']);
  assert.deepEqual(infrastructureCompose.services['caddy-public'].ports, [
    '31.57.187.104:80:8080/tcp',
    '31.57.187.104:443:8443/tcp',
  ]);
  const adminVolumes = infrastructureCompose.services['caddy-admin'].volumes.join('\n');
  const publicVolumes = infrastructureCompose.services['caddy-public'].volumes.join('\n');
  assert.match(adminVolumes, /orvynd-admin-client-ip\.caddy/);
  assert.match(publicVolumes, /orvynd-client-ip\.caddy/);
  assert.deepEqual(Object.keys(infrastructureCompose.services['caddy-admin'].networks).sort(), [
    'admin-edge',
    'admin-ingress',
  ]);
  assert.equal(infrastructureCompose.services['caddy-admin'].networks['admin-ingress'].ipv4_address, '172.24.0.10');
  assert.equal(infrastructureCompose.networks['admin-ingress'].name, 'orvynd-infra-admin-ingress');
  assert.equal(infrastructureCompose.networks['admin-ingress'].internal, true);
});

test('private proxy replaces every caller-supplied forwarding identity header', () => {
  for (const token of [
    'header_up X-Orvynd-Client-IP {client_ip}',
    'header_up X-Forwarded-For {client_ip}',
    'header_up -CF-Connecting-IP',
    'header_up -X-Real-IP',
  ]) {
    assert.ok(adminProxySnippet.includes(token), `admin proxy snippet missing ${token}`);
  }
});

test('browser and proxy suites cover the private shell, 404, axe, responsive and public-negative checks', () => {
  for (const token of [
    'AxeBuilder',
    'wcag22aa',
    'toHaveScreenshot',
    'mobile-menu-open-dark',
    'Skip to main content',
    'Runtime topology contract',
  ]) {
    assert.ok(browserTests.includes(token), `browser suite missing ${token}`);
  }
  for (const token of [
    'admin.orvynd.com',
    'orvynd-public-runtime',
    'no private admin content',
    'no admin network',
    'Caddyfile.production',
  ]) {
    assert.ok(proxyTests.includes(token), `proxy suite missing ${token}`);
  }
});

test('phase 13 commands and CI quality gates are registered', () => {
  assert.equal(packageJson.scripts['test:phase13'], 'node --test scripts/tests/phase13-runtime.test.mjs');
  assert.match(packageJson.scripts['test:phase13:integration'], /phase13-integration\.test\.mjs/);
  assert.match(ci, /pnpm test:phase13/);
  assert.match(ci, /pnpm test:phase13:integration/);
  assert.match(ciVerifier, /'pnpm test:phase13'/);
  assert.match(ciVerifier, /'pnpm test:phase13:integration'/);
});
