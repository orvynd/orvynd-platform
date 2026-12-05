import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import YAML from 'yaml';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (relative) => readFile(path.join(root, relative), 'utf8');
const packageJson = JSON.parse(await read('package.json'));
const webPackage = JSON.parse(await read('apps/web/package.json'));
const coreIndex = await read('packages/core/src/index.ts');
const clientIp = await read('packages/core/src/client-ip.ts');
const clientIpTest = await read('packages/core/src/client-ip.test.ts');
const webLayout = await read('apps/web/app/layout.tsx');
const webDockerfile = await read('apps/web/Dockerfile');
const siteLayout = await read('apps/web/app/(site)/layout.tsx');
const siteShell = await read('apps/web/app/site-shell.tsx');
const siteCss = await read('apps/web/app/site.css');
const home = await read('apps/web/app/(site)/page.tsx');
const notFound = await read('apps/web/app/not-found.tsx');
const notFoundContent = await read('apps/web/app/not-found-content.tsx');
const siteNotFound = await read('apps/web/app/(site)/not-found.tsx');
const diagnostics = await read('apps/web/app/diagnostics/client-ip/route.ts');
const caddyProduction = await read('infra/caddy-public/Caddyfile.production');
const caddySnippet = await read('infra/caddy-public/orvynd-client-ip.caddy');
const trustedFixture = await read('tests/fixtures/phase12-caddy/trusted.Caddyfile');
const directFixture = await read('tests/fixtures/phase12-caddy/direct.Caddyfile');
const browserTests = await read('tests/ui/phase12.spec.mjs');
const proxyTests = await read('tests/ui/phase12-proxy.spec.mjs');
const playwright = await read('playwright.config.mjs');
const ci = await read('.github/workflows/ci.yml');
const ciVerifier = await read('scripts/verify-ci-config.mjs');
const ciConfig = YAML.parse(ci);

test('public layout composes a branded responsive header, navigation and footer', () => {
  assert.match(webLayout, /import '@orvynd\/ui\/styles\.css'/);
  assert.match(webLayout, /import '\.\/site\.css'/);
  assert.match(siteLayout, /SiteFrame/);
  for (const token of [
    'aria-label="Orvynd home"',
    'aria-label="Primary navigation"',
    'aria-label="Mobile navigation"',
    'aria-label="Footer navigation"',
    'href="#main-content"',
    'Skip to main content',
    '<ThemeToggle />',
    '<details className="orvynd-mobile-nav">',
    '<summary className="orvynd-mobile-nav__summary">',
    'aria-label="Footer navigation"',
    '© 2026 Orvynd',
  ]) {
    assert.ok(siteShell.includes(token), `site shell missing ${token}`);
  }
  for (const section of ['projects', 'documentation', 'changelog']) {
    assert.ok(siteShell.includes(`/#${section}`), `missing ${section} navigation target`);
    assert.ok(home.includes(`id="${section}"`), `missing ${section} section`);
  }
});

test('responsive CSS covers desktop, mobile, visible focus, motion and 44px targets', () => {
  for (const token of [
    '@media (max-width: 52rem)',
    '@media (max-width: 30rem)',
    '.orvynd-mobile-nav',
    '.orvynd-skip-link:focus',
    'min-height: 2.75rem',
    'position: sticky',
    'scroll-margin-block-start',
  ]) {
    assert.ok(siteCss.includes(token), `responsive style missing ${token}`);
  }
  assert.match(siteCss, /@media \(max-width: 52rem\)[\s\S]*?\.orvynd-site-nav \{\n\s*display: none;/);
  assert.match(siteCss, /@media \(max-width: 52rem\)[\s\S]*?\.orvynd-mobile-nav \{\n\s*display: block;/);
});

test('home is a real public landing surface rather than a preview placeholder', () => {
  assert.match(home, /id="main-content"/);
  assert.match(home, /Build better\. Play with confidence\./);
  assert.match(home, /Example project/);
  assert.match(home, /role="group" aria-label="Example compatibility"/);
  assert.doesNotMatch(home, /Platform foundation is ready|ui-preview/);
});

test('404 is branded, noindex and reachable through the site frame', () => {
  assert.match(notFound, /Page not found \| Orvynd/);
  assert.match(notFound, /robots: \{ index: false, follow: false, nocache: true \}/);
  assert.match(notFound, /<SiteFrame>/);
  assert.doesNotMatch(notFound, /id="main-content"/);
  assert.match(siteNotFound, /<NotFoundContent \/>/);
  assert.doesNotMatch(siteNotFound, /<SiteFrame>/);
  assert.match(notFoundContent, /id="main-content"/);
  assert.match(notFoundContent, /Return home/);
  assert.match(notFoundContent, /This path leads somewhere unexpected\./);
});

test('canonical client IP parsing is strict, framework-free and ignores browser forwarding headers', () => {
  for (const token of [
    "CANONICAL_CLIENT_IP_HEADER = 'x-orvynd-client-ip'",
    'parseCanonicalClientIp',
    'resolveCanonicalClientIp',
    'isIpv4',
    'isIpv6',
    "candidate.includes('%')",
  ]) {
    assert.ok(clientIp.includes(token), `client IP contract missing ${token}`);
  }
  assert.doesNotMatch(clientIp, /node:net|cf-connecting-ip|x-forwarded-for|x-real-ip/i);
  assert.match(coreIndex, /resolveCanonicalClientIp/);
  assert.ok(
    webDockerfile.indexOf('pnpm --filter @orvynd/core build') < webDockerfile.indexOf('pnpm --filter @orvynd/ui build'),
    'web image must build the core package before the web bundle',
  );
  for (const token of ['1:2:3:4:5:6:7', '1::2::3', '::ffff:192.0.2.1', 'zone-index']) {
    assert.ok(clientIpTest.includes(token), `client IP test missing ${token}`);
  }
});

test('Caddy overwrites forwarding headers with its trusted canonical client IP', () => {
  for (const token of [
    'trusted_proxies_strict',
    'client_ip_headers CF-Connecting-IP X-Forwarded-For',
    'import /etc/caddy/cloudflare-trusted-proxies.caddy',
    'bind 172.22.0.10',
  ]) {
    assert.ok(caddyProduction.includes(token), `production Caddy missing ${token}`);
  }
  assert.doesNotMatch(caddyProduction, /0\.0\.0\.0|\[::\]|bind\s+\*/);
  for (const token of [
    'header_up X-Orvynd-Client-IP {client_ip}',
    'header_up X-Forwarded-For {client_ip}',
    'header_up -CF-Connecting-IP',
  ]) {
    assert.ok(caddySnippet.includes(token), `Caddy client IP snippet missing ${token}`);
  }
  assert.match(trustedFixture, /trusted_proxies static .*172\.16\.0\.0\/12/);
  assert.match(directFixture, /trusted_proxies static 192\.0\.2\.0\/24/);
  for (const fixture of [trustedFixture, directFixture]) {
    assert.match(fixture, /trusted_proxies_strict/);
    assert.match(fixture, /client_ip_headers CF-Connecting-IP X-Forwarded-For/);
    assert.match(fixture, /import public_client_ip/);
  }
});

test('diagnostics are gated, no-store, noindex and only consume the canonical header', () => {
  assert.match(diagnostics, /export const dynamic = 'force-dynamic'/);
  assert.match(diagnostics, /process\.env\.ORVYND_CLIENT_IP_DIAGNOSTICS !== '1'/);
  assert.match(diagnostics, /status: 404/);
  assert.match(diagnostics, /'Cache-Control': 'no-store'/);
  assert.match(diagnostics, /'X-Robots-Tag': 'noindex, nofollow, noarchive'/);
  assert.match(diagnostics, /resolveCanonicalClientIp\(request\.headers\)/);
  assert.doesNotMatch(diagnostics, /cf-connecting-ip|x-forwarded-for|x-real-ip/i);
});

test('browser and proxy suites cover shell, 404, visual, axe and spoofing behavior', () => {
  for (const token of [
    'Skip to main content',
    'toBeFocused',
    'Mobile navigation',
    "page.keyboard.press('Enter')",
    'response?.status()).toBe(404)',
    'noindex',
    'AxeBuilder',
    'wcag22aa',
    'toHaveScreenshot',
    'mobile-menu-open-dark',
    'not-found-dark-desktop',
  ]) {
    assert.ok(browserTests.includes(token), `browser suite missing ${token}`);
  }
  for (const token of [
    'CF-Connecting-IP',
    'X-Forwarded-For',
    'X-Orvynd-Client-IP',
    '203.0.113.42',
    'direct untrusted proxy',
    'trusted forwarding headers',
    'overwrites spoofed values',
  ]) {
    assert.ok(proxyTests.includes(token), `proxy suite missing ${token}`);
  }
  assert.match(playwright, /ORVYND_CLIENT_IP_DIAGNOSTICS: '1'/);
  assert.match(playwright, /ORVYND_PLAYWRIGHT_REPORT/);
});

test('phase 12 commands and CI quality gates are registered', () => {
  assert.equal(packageJson.scripts['test:phase12'], 'node --test scripts/tests/phase12-runtime.test.mjs');
  assert.match(packageJson.scripts['test:phase12:integration'], /phase12-integration\.test\.mjs/);
  assert.match(packageJson.scripts['test:security'], /pnpm test:phase12/);
  assert.equal(webPackage.dependencies['@orvynd/core'], 'workspace:*');
  assert.match(packageJson.scripts['test:phase12:integration'], /@orvynd\/web build/);
  for (const command of ['pnpm test:phase12', 'pnpm test:phase12:integration']) {
    assert.ok(ci.includes(command), `CI missing ${command}`);
    assert.ok(ciVerifier.includes(`'${command}'`), `CI verifier missing ${command}`);
    const qualitySteps = ciConfig.jobs.quality.steps.map((step) => step.run).filter(Boolean);
    assert.ok(qualitySteps.includes(command), `CI quality steps missing ${command}`);
  }
});
