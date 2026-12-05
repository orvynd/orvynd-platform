import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import YAML from 'yaml';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (relative) => readFile(path.join(root, relative), 'utf8');
const packageJson = JSON.parse(await read('package.json'));
const uiPackage = JSON.parse(await read('packages/ui/package.json'));
const webPackage = JSON.parse(await read('apps/web/package.json'));
const adminPackage = JSON.parse(await read('apps/admin/package.json'));
const uiSource = await read('packages/ui/src/index.ts');
const tokens = await read('packages/ui/src/tokens.ts');
const theme = await read('packages/ui/src/theme.tsx');
const form = await read('packages/ui/src/form.tsx');
const dialog = await read('packages/ui/src/dialog.tsx');
const styles = await read('packages/ui/styles.css');
const webLayout = await read('apps/web/app/[locale]/layout.tsx');
const adminLayout = await read('apps/admin/app/layout.tsx');
const webDockerfile = await read('apps/web/Dockerfile');
const adminDockerfile = await read('apps/admin/Dockerfile');
const webPreview = await read('apps/web/app/(utility)/ui-preview/page.tsx');
const adminPreview = await read('apps/admin/app/ui-preview/page.tsx');
const bootstrap = await read('apps/web/public/theme-bootstrap.js');
const playwright = await read('playwright.config.mjs');
const browserTests = await read('tests/ui/phase11.spec.mjs');
const integration = await read('scripts/tests/phase11-integration.test.mjs');
const ci = await read('.github/workflows/ci.yml');
const ciVerifier = await read('scripts/verify-ci-config.mjs');
const gitignore = await read('.gitignore');
const ciConfig = YAML.parse(ci);

test('UI package exports browser primitives and a static token stylesheet', () => {
  assert.equal(uiPackage.scripts.test, 'vitest run');
  assert.equal(uiPackage.exports['.'].import, './dist/index.js');
  assert.equal(uiPackage.exports['./styles.css'], './styles.css');
  assert.ok(uiPackage.files.includes('styles.css'));
  assert.ok(uiPackage.files.includes('fonts'));
  assert.equal(uiPackage.peerDependencies.react, '^19.0.0');
  assert.equal(uiPackage.devDependencies['@types/react'], '19.3.3');
  assert.equal(uiPackage.devDependencies.vitest, '5.1.2');
  for (const symbol of [
    'Button',
    'TextField',
    'Dialog',
    'ThemeToggle',
    'contrastRatio',
    'resolveColorScheme',
    'themeColors',
    'designTokens',
  ]) {
    assert.ok(uiSource.includes(symbol), `UI entrypoint missing ${symbol}`);
  }
});

test('dark/light semantic tokens cover color, typography, spacing, radius, shadow, motion and z-index', () => {
  for (const group of ['typography', 'spacing', 'radius', 'shadow', 'motion', 'zIndex']) {
    assert.ok(tokens.includes(group), `token group missing ${group}`);
  }
  for (const name of [
    'canvas',
    'surface',
    'surface-raised',
    'text',
    'text-muted',
    'border',
    'accent',
    'on-accent',
    'danger',
    'on-danger',
    'focus',
  ]) {
    assert.ok(tokens.includes(name), `semantic color missing ${name}`);
  }
  assert.match(styles, /:root\[data-theme='light'\]/);
  assert.match(styles, /color-scheme: dark/);
  assert.match(styles, /color-scheme: light/);
  assert.match(styles, /:focus-visible/);
  assert.match(styles, /outline: 3px solid/);
  assert.match(styles, /prefers-reduced-motion: reduce/);
  assert.match(styles, /@font-face/);
  assert.match(styles, /font-display: swap/);
});

test('theme persistence is external, strict and does not rely on inline runtime script', () => {
  assert.match(theme, /THEME_STORAGE_KEY = 'orvynd-color-scheme'/);
  assert.match(theme, /resolveColorScheme/);
  assert.match(bootstrap, /localStorage\.getItem\('orvynd-color-scheme'\)/);
  assert.match(bootstrap, /theme === 'dark' \|\| theme === 'light'/);
  assert.doesNotMatch(webLayout, /<script(?![^>]*\bsrc=)[^>]*>/);
  assert.match(webLayout, /<script src="\/theme-bootstrap\.js"/);
  assert.match(adminLayout, /<script src="\/theme-bootstrap\.js"/);
});

test('form and dialog primitives expose accessible semantics and keyboard containment', () => {
  for (const token of ['htmlFor={inputId}', 'aria-describedby', 'aria-invalid', 'aria-errormessage', 'role="alert"']) {
    assert.ok(form.includes(token), `form association missing ${token}`);
  }
  assert.match(form, /required \? <span aria-hidden="true"> \*<\/span>/);
  for (const token of [
    'showModal()',
    'aria-labelledby',
    'aria-describedby',
    "event.key !== 'Tab'",
    'onCancel',
    'document.activeElement === last',
    'last.focus()',
    'first.focus()',
  ]) {
    assert.ok(dialog.includes(token), `dialog keyboard/a11y contract missing ${token}`);
  }
});

test('both applications consume the shared UI without changing their runtime identity', () => {
  for (const [manifest, layout] of [
    [webPackage, webLayout],
    [adminPackage, adminLayout],
  ]) {
    assert.equal(manifest.dependencies['@orvynd/ui'], 'workspace:*');
    assert.equal(manifest.dependencies.react, '19.3.1');
    assert.equal(manifest.dependencies.next, '16.5.0');
    assert.match(layout, /import '@orvynd\/ui\/styles\.css'/);
    assert.match(layout, /theme-bootstrap\.js/);
  }
  assert.match(webLayout, /<html lang=\{locale\}/);
  assert.match(adminLayout, /<html lang="en" data-theme="dark"/);
  assert.match(adminLayout, /index: false/);
  assert.match(adminLayout, /follow: false/);
});

test('runtime images include the external theme bootstrap from public assets', () => {
  for (const [dockerfile, app] of [
    [webDockerfile, 'web'],
    [adminDockerfile, 'admin'],
  ]) {
    assert.match(dockerfile, new RegExp(`COPY --from=build /workspace/apps/${app}/public ./apps/${app}/public`));
  }
});

test('UI test surfaces are explicitly gated, dynamic and noindex', () => {
  for (const preview of [webPreview, adminPreview]) {
    assert.match(preview, /export const dynamic = 'force-dynamic'/);
    assert.match(preview, /process\.env\.ORVYND_UI_PREVIEW !== '1'/);
    assert.match(preview, /notFound\(\)/);
    assert.match(preview, /index: false, follow: false, nocache: true/);
  }
  assert.match(webPreview, /UiPreview surface="Public"/);
  assert.match(adminPreview, /AdminUiPreview/);
});

test('browser suite covers visual, axe, theme, form, dialog and reduced-motion checks', () => {
  for (const token of [
    'toHaveScreenshot',
    'AxeBuilder',
    'wcag22aa',
    'reducedMotion',
    "localStorage.getItem('orvynd-color-scheme')",
    'Switch to light theme',
    'toBeFocused',
    "page.keyboard.press('Escape')",
    'toHaveAccessibleErrorMessage',
    'desktop',
    'mobile',
  ]) {
    assert.ok(browserTests.includes(token), `browser suite missing ${token}`);
  }
  assert.match(playwright, /baseURL: 'http:\/\/127\.0\.0\.1:3000'/);
  assert.match(playwright, /baseURL: 'http:\/\/127\.0\.0\.1:3010'/);
  assert.match(playwright, /ORVYND_UI_PREVIEW: '1'/);
  assert.doesNotMatch(playwright, /updateSnapshots\s*:/);
  assert.doesNotMatch(playwright, /ignoreSnapshots\s*:\s*true/);
});

test('phase 11 commands, CI gates and generated artifacts are registered', () => {
  assert.equal(packageJson.scripts['test:phase11'], 'node --test scripts/tests/phase11-runtime.test.mjs');
  assert.match(packageJson.scripts['test:phase11:integration'], /phase11-integration\.test\.mjs/);
  assert.match(packageJson.devDependencies['@playwright/test'], /^1\./);
  assert.match(packageJson.devDependencies['@axe-core/playwright'], /^4\./);
  assert.match(packageJson.devDependencies['axe-core'], /^4\./);
  assert.match(gitignore, /^test-results\/$/m);
  assert.match(gitignore, /^playwright-report\/$/m);
  assert.match(ci, /playwright install --with-deps chromium/);
  assert.match(ci, /pnpm test:phase11/);
  assert.match(ci, /pnpm test:phase11:integration/);
  assert.match(ciVerifier, /'pnpm test:phase11'/);
  assert.match(ciVerifier, /'pnpm test:phase11:integration'/);
  const qualitySteps = ciConfig.jobs.quality.steps.map((step) => step.run).filter(Boolean);
  assert.ok(qualitySteps.includes('pnpm test:phase11'));
  assert.ok(qualitySteps.includes('pnpm test:phase11:integration'));
});

test('integration wrapper refuses silent snapshot updates and reports verified counts', () => {
  for (const token of [
    '--update-snapshots',
    'ORVYND_REQUIRE_PHASE11_BROWSER',
    'phase11-results.json',
    'phase11-integration: PASS',
    'axe violations=0',
    'visual snapshots=10',
    'updateSnapshots',
  ]) {
    assert.ok(integration.includes(token), `integration wrapper missing ${token}`);
  }
  assert.doesNotMatch(integration, /--update-snapshots=(all|missing|changed)/);
});
