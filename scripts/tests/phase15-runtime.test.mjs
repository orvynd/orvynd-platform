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
const seo = await read('packages/core/src/seo.ts');
const seoTest = await read('packages/core/src/seo.test.ts');
const localeMetadata = await read('apps/web/app/locale-metadata.ts');
const home = await read('apps/web/app/[locale]/(site)/page.tsx');
const localeLayout = await read('apps/web/app/[locale]/layout.tsx');
const globalNotFound = await read('apps/web/app/global-not-found.tsx');
const utilityLayout = await read('apps/web/app/(utility)/layout.tsx');
const browserTests = await read('tests/ui/phase15.spec.mjs');
const integration = await read('scripts/tests/phase15-integration.test.mjs');
const dockerfile = await read('apps/web/Dockerfile');
const ci = await read('.github/workflows/ci.yml');
const ciVerifier = await read('scripts/verify-ci-config.mjs');
const ciConfig = YAML.parse(ci);

test('technical SEO policy is framework independent and fails closed', () => {
  for (const token of ['resolveRobotsPolicy', 'toXRobotsTag', 'toNextRobots', 'seoSurfaces']) {
    assert.ok(coreIndex.includes(token), `core SEO export missing ${token}`);
  }
  for (const token of ['indexingAllowed', 'localePublished', 'translationPublished', 'moduleAvailable']) {
    assert.ok(seo.includes(token), `SEO policy missing ${token}`);
  }
  assert.match(seo, /surface === 'private' \|\| input\.surface === 'utility'/);
  assert.match(seo, /surface === 'not-found'/);
  assert.match(seo, /surface === 'search'/);
  assert.match(seo, /surface === 'download'/);
  assert.doesNotMatch(seo, /from\s+['"](?:next|react)|process\.env|Date\.now|new Date/i);
  for (const token of [
    'indexingAllowed',
    'localePublished',
    'translationPublished',
    'moduleAvailable',
    'noindex, nofollow',
  ]) {
    assert.ok(seoTest.includes(token), `SEO unit test missing ${token}`);
  }
});

test('localized metadata composes self canonical, published alternates, robots and social cards', () => {
  assert.match(localeMetadata, /ORVYND_SITE_INDEXING === 'allow'/);
  assert.match(localeMetadata, /canonical: localizePath\(locale, pathname\)/);
  assert.match(localeMetadata, /languages: Object\.fromEntries/);
  assert.match(localeMetadata, /resolveRobotsPolicy\(/);
  for (const token of ["type: 'website'", 'openGraph', 'twitter', "card: 'summary'", 'en_US', 'tr_TR']) {
    assert.ok(localeMetadata.includes(token), `metadata composition missing ${token}`);
  }
  assert.match(home, /publicPageMetadata\(/);
  assert.match(home, /localeAlternates\(locale, '\/'\)/);
  assert.match(home, /siteName: t\.t\('metadata\.siteName'\)/);
  assert.doesNotMatch(localeLayout, /index:\s*true/);
});

test('404, utility and future machine surfaces remain non-indexable without sitemap or robots consumers', () => {
  assert.match(globalNotFound, /robots: \{ index: false, follow: false, nocache: true \}/);
  assert.doesNotMatch(globalNotFound, /alternates|canonical/);
  assert.match(utilityLayout, /robots: \{ index: false, follow: false, noarchive: true, nocache: true \}/);
  for (const route of ['sitemap.ts', 'sitemap.xml', 'robots.ts', 'robots.txt']) {
    assert.equal(existsSync(path.join(root, 'apps/web/app', route)), false, `${route} belongs to Faz 45`);
  }
});

test('SEO integration exercises indexing-disabled and explicit allow fixtures', () => {
  for (const token of [
    'ORVYND_SITE_INDEXING',
    'ORVYND_SEO_INDEXING_FIXTURE',
    '.next-seo-indexable',
    'index, follow',
    'noindex, nofollow',
    'canonical',
    'hrefLang',
    'x-default',
    'openGraph',
    'twitter',
    'AxeBuilder',
  ]) {
    assert.ok(
      integration.includes(token) || browserTests.includes(token) || localeMetadata.includes(token),
      `SEO verification missing ${token}`,
    );
  }
  assert.doesNotMatch(integration, /--update-snapshots=(?:all|missing|changed)/);
});

test('phase 15 commands and CI quality gates are registered in order', () => {
  assert.equal(
    packageJson.scripts['test:phase15'],
    'pnpm --filter @orvynd/core build && pnpm --filter @orvynd/i18n build && node --test scripts/tests/phase15-runtime.test.mjs',
  );
  assert.match(packageJson.scripts['test:phase15:integration'], /phase15-integration\.test\.mjs/);
  assert.match(packageJson.scripts['test:security'], /pnpm test:phase15/);
  const qualitySteps = ciConfig.jobs.quality.steps.map((step) => step.run).filter(Boolean);
  for (const command of ['pnpm test:phase15', 'pnpm test:phase15:integration']) {
    assert.ok(qualitySteps.includes(command), `CI missing ${command}`);
    assert.ok(ciVerifier.includes(`'${command}'`), `CI verifier missing ${command}`);
  }
  assert.ok(
    qualitySteps.indexOf('pnpm test:phase14:integration') < qualitySteps.indexOf('pnpm test:phase15'),
    'phase 15 must follow phase 14',
  );
  assert.match(dockerfile, /pnpm --filter @orvynd\/core build/);
  assert.ok(
    dockerfile.indexOf('pnpm --filter @orvynd/core build') < dockerfile.indexOf('pnpm --filter @orvynd/web build'),
  );
});
