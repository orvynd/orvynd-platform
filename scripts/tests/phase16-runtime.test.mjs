import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import YAML from 'yaml';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (relative) => readFile(path.join(root, relative), 'utf8');
const packageJson = JSON.parse(await read('package.json'));
const coreIndex = await read('packages/core/src/index.ts');
const modules = await read('packages/core/src/modules.ts');
const moduleTests = await read('packages/core/src/modules.test.ts');
const fixture = await read('apps/web/app/(utility)/ui-preview/modules/fixture.ts');
const fixturePage = await read('apps/web/app/(utility)/ui-preview/modules/page.tsx');
const utilityLayout = await read('apps/web/app/(utility)/layout.tsx');
const playwright = await read('playwright.config.mjs');
const browserTests = await read('tests/ui/phase16.spec.mjs');
const integration = await read('scripts/tests/phase16-integration.test.mjs');
const databaseSchema = await read('packages/database/src/schema.ts');
const ci = await read('.github/workflows/ci.yml');
const ciVerifier = await read('scripts/verify-ci-config.mjs');
const ciConfig = YAML.parse(ci);

test('module kernel is framework independent and exports states, dependencies, schedules and cache keys', () => {
  for (const token of [
    'moduleStates',
    'schedulableModuleStates',
    'createModuleRegistry',
    'resolveModuleState',
    'resolveModuleAvailability',
    'listModuleAvailability',
    'isModuleAvailable',
    'buildModuleCacheKey',
    'moduleCachePrefix',
  ]) {
    assert.ok(coreIndex.includes(token), `core module export missing ${token}`);
  }
  for (const token of [
    "'enabled'",
    "'disabled'",
    "'maintenance'",
    "'scheduled'",
    'before',
    'dependency-unavailable',
    'dependency-cycle',
  ]) {
    assert.ok(modules.includes(token), `module kernel missing ${token}`);
  }
  assert.doesNotMatch(modules, /from\s+['"](?:next|react)|process\.env|Date\.now|new Date\(/i);
  for (const token of ['scheduled', 'dependency', 'cache key', 'before', 'blockedBy', '__proto__']) {
    assert.ok(moduleTests.toLowerCase().includes(token.toLowerCase()), `module unit coverage missing ${token}`);
  }
});

test('module fixture covers all states, schedule activation, dependencies and deterministic cache keys', () => {
  for (const moduleId of [
    'core',
    'catalog',
    'docs',
    'search',
    'status-page',
    'future-launch',
    'dependent-launch',
    'legacy-search',
  ]) {
    assert.ok(fixture.includes(`id: '${moduleId}'`), `fixture missing ${moduleId}`);
  }
  for (const token of [
    "state: 'enabled'",
    "state: 'disabled'",
    "state: 'maintenance'",
    "state: 'scheduled'",
    "before: 'enabled'",
    "dependencies: ['search']",
    '2026-12-05T13:00:00.000Z',
  ]) {
    assert.ok(fixture.includes(token), `fixture state missing ${token}`);
  }
  assert.match(fixturePage, /ORVYND_MODULE_FIXTURE !== '1'/);
  assert.match(fixturePage, /notFound\(\)/);
  assert.match(fixturePage, /dynamic = 'force-dynamic'/);
  assert.match(fixturePage, /robots: \{ index: false, follow: false, noarchive: true, nocache: true \}/);
  assert.match(fixturePage, /listModuleAvailability\(registry, moduleFixtureNow\)/);
  assert.match(fixturePage, /buildModuleCacheKey\(/);
  assert.match(fixturePage, /moduleCachePrefix\('catalog'\)/);
  assert.doesNotMatch(fixturePage, /@orvynd\/database|drizzle|api-admin|process\.env\.[A-Z_]*SECRET/);
  assert.doesNotMatch(fixture, /@orvynd\/database|drizzle|api-admin/);
  assert.match(utilityLayout, /robots: \{ index: false, follow: false, noarchive: true, nocache: true \}/);
  assert.match(databaseSchema, /pgTable\(\s*['"]modules['"]/);
  assert.match(modules, /export const moduleCatalog: readonly ModuleCatalogEntry\[\] = \[/);
  assert.equal(existsSync(path.join(root, 'apps/web/app/sitemap.ts')), false);
  assert.equal(existsSync(path.join(root, 'apps/web/app/robots.ts')), false);
});

test('browser and standalone fixtures verify env gating, noindex and axe coverage', () => {
  for (const token of [
    "ORVYND_MODULE_FIXTURE: '1'",
    'data-blocked-by',
    'orvynd:module:catalog:en:project-card:n7',
    'AxeBuilder',
    "'dark'",
    "'light'",
  ]) {
    assert.ok(playwright.includes(token) || browserTests.includes(token), `fixture verification missing ${token}`);
  }
  for (const token of [
    'ORVYND_MODULE_FIXTURE',
    'standalone module fixture',
    'fixtureEnabled ? 200 : 404',
    'Playwright tests=',
    'axe violations=0',
    'phase16-integration: PASS',
  ]) {
    assert.ok(integration.includes(token), `standalone integration missing ${token}`);
  }
  assert.doesNotMatch(integration, /--update-snapshots=(?:all|missing|changed)/);
  assert.doesNotMatch(ci, /ORVYND_MODULE_FIXTURE/);
});

test('phase 16 commands and CI quality gates are registered in order', () => {
  assert.equal(
    packageJson.scripts['test:phase16'],
    'pnpm --filter @orvynd/core build && pnpm --filter @orvynd/i18n build && node --test scripts/tests/phase16-runtime.test.mjs',
  );
  assert.match(packageJson.scripts['test:phase16:integration'], /phase16-integration\.test\.mjs/);
  assert.match(packageJson.scripts['test:security'], /pnpm test:phase16/);
  const qualitySteps = ciConfig.jobs.quality.steps.map((step) => step.run).filter(Boolean);
  for (const command of ['pnpm test:phase16', 'pnpm test:phase16:integration']) {
    assert.ok(qualitySteps.includes(command), `CI missing ${command}`);
    assert.ok(ciVerifier.includes(`'${command}'`), `CI verifier missing ${command}`);
  }
  assert.ok(
    qualitySteps.indexOf('pnpm test:phase15:integration') < qualitySteps.indexOf('pnpm test:phase16'),
    'phase 16 must follow phase 15',
  );
});
