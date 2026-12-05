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
const i18nPackage = JSON.parse(await read('packages/i18n/package.json'));
const webPackage = JSON.parse(await read('apps/web/package.json'));
const i18nIndex = await read('packages/i18n/src/index.ts');
const locale = await read('packages/i18n/src/locale.ts');
const routing = await read('packages/i18n/src/routing.ts');
const messages = await read('packages/i18n/src/messages.ts');
const publication = await read('packages/i18n/src/publication.ts');
const unitTests = await read('packages/i18n/src/index.test.ts');
const copyMessages = await read('packages/i18n/scripts/copy-messages.mjs');
const proxy = await read('apps/web/proxy.ts');
const webPublication = await read('apps/web/app/locale-publication.ts');
const webLayout = await read('apps/web/app/[locale]/layout.tsx');
const home = await read('apps/web/app/[locale]/(site)/page.tsx');
const localeMetadata = await read('apps/web/app/locale-metadata.ts');
const globalNotFound = await read('apps/web/app/global-not-found.tsx');
const browserTests = await read('tests/ui/phase14.spec.mjs');
const integration = await read('scripts/tests/phase14-integration.test.mjs');
const dockerfile = await read('apps/web/Dockerfile');
const runtimeRegression = await read('scripts/tests/phase09-integration.test.mjs');
const ci = await read('.github/workflows/ci.yml');
const ciVerifier = await read('scripts/verify-ci-config.mjs');
const ciConfig = YAML.parse(ci);

test('Git-based ICU i18n package has strict catalogs, routing-safe exports and emitted JSON assets', () => {
  assert.equal(i18nPackage.dependencies['intl-messageformat'], '12.2.1');
  assert.equal(i18nPackage.devDependencies.vitest, '5.1.2');
  assert.equal(i18nPackage.scripts.test, 'vitest run');
  assert.match(i18nPackage.scripts.build, /copy-messages\.mjs/);
  assert.equal(i18nPackage.exports['./routing'].import, './dist/routing-entry.js');
  for (const symbol of [
    'createTranslator',
    'createTranslatorForCatalogs',
    'validateMessageCatalogs',
    'MissingMessageError',
    'MessageFormatError',
  ]) {
    assert.ok(messages.includes(symbol), `i18n message module missing ${symbol}`);
  }
  assert.match(i18nIndex, /export \* from '\.\/messages\.js'/);
  assert.match(locale, /locales = \['en', 'tr'\] as const/);
  assert.match(locale, /localePreferenceCookie = 'orvynd-locale'/);
  assert.match(messages, /from '\.\/messages\/en\.json' with \{ type: 'json' \}/);
  assert.match(messages, /from '\.\/messages\/tr\.json' with \{ type: 'json' \}/);
  assert.match(messages, /strict/);
  assert.match(copyMessages, /dist', 'messages/);
  assert.ok(existsSync(path.join(root, 'packages/i18n/dist/messages/en.json')));
  assert.ok(existsSync(path.join(root, 'packages/i18n/dist/messages/tr.json')));
  assert.ok(existsSync(path.join(root, 'packages/i18n/dist/routing-entry.js')));
});

test('locale negotiation, fallback, plurals and missing-key behavior are unit tested', () => {
  for (const token of [
    'validateMessageCatalogs()',
    'No example releases',
    '1 example release',
    '2 example releases',
    '1 örnek sürüm',
    'MissingMessageError',
    'MessageFormatError',
    'missing-key',
    'extra-key',
    'invalid-icu',
    'onMissing',
    'strict: true',
    'negotiateLocale',
    'resolveRequestLocale',
    'buildLocaleAlternates',
    'published',
  ]) {
    assert.ok(unitTests.includes(token), `i18n tests missing ${token}`);
  }
  assert.match(routing, /header\.split\(','\)\.slice\(0, 64\)/);
  assert.match(routing, /rawTag === '\*'/);
  assert.match(routing, /quality > 0/);
  assert.match(routing, /pathname\.startsWith\('\/'\).*pathname\.startsWith\('\/\/'\)/s);
  assert.match(messages, /requestedMessage === undefined/);
  assert.match(messages, /fallbackLocale/);
  assert.match(publication, /publishedLocales/);
  assert.match(publication, /hreflang: 'x-default'/);
});

test('proxy localizes only safe public paths and never cached-negotiates across visitors', () => {
  for (const token of [
    "request.method !== 'GET' && request.method !== 'HEAD'",
    'localePreferenceCookie',
    "headers.get('accept-language')",
    'redirectUrl.pathname = localizePath(locale, localized.pathname)',
    "Cache-Control', 'private, no-store'",
    "Vary', 'Cookie, Accept-Language'",
    'Locale-shaped paths',
    'x-orvynd-locale',
    'resolvePublishedLocale',
    "requestHeaders.delete('x-orvynd-locale')",
  ]) {
    assert.ok(proxy.includes(token), `proxy missing ${token}`);
  }
  assert.match(proxy, /matcher: \[\s*'\/\(\(\?!api\|_next\|diagnostics\|ui-preview\|robots\|sitemap\|rss/);
  assert.ok(proxy.includes('|.*\\\\..*).*)'));
  assert.doesNotMatch(
    proxy,
    /x-forwarded-host|request\.headers\.get\('host'\)|NextResponse\.redirect\([^\n]*request\.headers/i,
  );
  assert.match(routing, /assertSafePathname/);
  assert.match(routing, /pathname\.includes\('\?'\) \|\| pathname\.includes\('#'\)/);
});

test('publication, localized layouts and alternates exclude unpublished locales', () => {
  assert.match(webPublication, /ORVYND_I18N_PUBLICATION_FIXTURE === 'en-only'/);
  assert.match(webPublication, /createLocalePublication\(\['en'\]\)/);
  assert.match(webPublication, /createLocalePublication\(\['en', 'tr'\]\)/);
  assert.match(webLayout, /export const dynamicParams = false/);
  assert.match(webLayout, /generateStaticParams/);
  assert.match(webLayout, /<html lang=\{locale\}/);
  assert.match(home, /export const dynamicParams = false/);
  assert.match(home, /generateStaticParams/);
  assert.match(home, /localeAlternates\(locale, '\/'\)/);
  assert.match(localeMetadata, /canonical: localizePath\(locale, pathname\)/);
  assert.match(localeMetadata, /languages: Object\.fromEntries/);
  assert.match(publication, /if \(published\.includes\(selectedDefault\)\)/);
  assert.equal(existsSync(path.join(root, 'apps/web/app/sitemap.ts')), false);
  assert.equal(existsSync(path.join(root, 'apps/web/app/sitemap.xml')), false);
});

test('localized 404 handling is branded, noindex and does not turn unknown routes into soft redirects', () => {
  assert.match(globalNotFound, /x-orvynd-locale/);
  assert.match(globalNotFound, /isLocale/);
  assert.match(globalNotFound, /robots: \{ index: false, follow: false, nocache: true \}/);
  assert.match(globalNotFound, /<html lang=\{locale\}/);
  assert.match(globalNotFound, /<SiteFrame locale=\{locale\}>/);
  assert.match(globalNotFound, /<NotFoundContent locale=\{locale\} \/>/);
  for (const token of [
    'Accept-Language',
    'orvynd-locale=tr',
    'hreflang',
    'x-default',
    'Bu yol beklenmedik bir yere çıkıyor.',
    'AxeBuilder',
    '/robots.txt',
    '/sitemap.xml',
    'not.toContain',
  ]) {
    assert.ok(browserTests.includes(token), `browser suite missing ${token}`);
  }
  assert.match(integration, /\.next-i18n-en-only/);
  assert.match(integration, /unpublished locale must not render a route/);
  assert.match(integration, /assert\.doesNotMatch\(turkish, \/rel="alternate"\/\)/);
});

test('standalone runtime builds and verifies the localized route and emitted catalogs', () => {
  assert.match(dockerfile, /pnpm --filter @orvynd\/i18n build/);
  assert.ok(
    dockerfile.indexOf('pnpm --filter @orvynd/i18n build') < dockerfile.indexOf('pnpm --filter @orvynd/web build'),
    'web image must build i18n before the Next.js bundle',
  );
  for (const token of ['/tr', 'Daha iyi kur', 'standalone public theme bootstrap']) {
    assert.ok(runtimeRegression.includes(token), `Phase 09 runtime regression missing ${token}`);
  }
});

test('phase 14 commands and CI quality gates are registered', () => {
  assert.equal(
    packageJson.scripts['test:phase14'],
    'pnpm --filter @orvynd/i18n build && node --test scripts/tests/phase14-runtime.test.mjs',
  );
  assert.match(packageJson.scripts['test:phase14:integration'], /phase14-integration\.test\.mjs/);
  assert.match(packageJson.scripts['test:phase14:integration'], /@orvynd\/i18n build/);
  assert.match(packageJson.scripts['test:security'], /pnpm test:phase14/);
  assert.equal(webPackage.dependencies['@orvynd/i18n'], 'workspace:*');
  for (const command of ['pnpm test:phase14', 'pnpm test:phase14:integration']) {
    assert.ok(ci.includes(command), `CI missing ${command}`);
    assert.ok(ciVerifier.includes(`'${command}'`), `CI verifier missing ${command}`);
    const qualitySteps = ciConfig.jobs.quality.steps.map((step) => step.run).filter(Boolean);
    assert.ok(qualitySteps.includes(command), `CI quality steps missing ${command}`);
  }
});
