import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import http from 'node:http';

const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

function rawGet(pathname) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port: 3000, path: pathname, method: 'GET' }, (response) => {
      response.resume();
      resolve({ status: response.statusCode, headers: response.headers });
    });
    request.once('error', reject);
    request.end();
  });
}

async function settleAnimations(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
}

async function analyzeAccessibility(page) {
  const result = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  expect(result.violations).toEqual([]);
}

test.beforeEach(async ({ page }) => {
  void page;
  test.skip(test.info().project.name !== 'public-chromium', 'locale routing is verified on the public surface');
});

test('root redirects use safe localized paths with cache variance and no open redirect', async ({ page, request }) => {
  const root = await request.get('/', { maxRedirects: 0 });
  expect(root.status()).toBe(307);
  expect(root.headers().location).toBe('/en');
  expect(root.headers()['cache-control']).toContain('no-store');
  expect(root.headers().vary).toContain('Cookie');
  expect(root.headers().vary).toContain('Accept-Language');

  const turkish = await request.get('/', {
    headers: { 'Accept-Language': 'tr-TR,tr;q=0.9,en;q=0.5' },
    maxRedirects: 0,
  });
  expect(turkish.status()).toBe(307);
  expect(turkish.headers().location).toBe('/tr');

  const protocolRelative = await rawGet('//evil.example/');
  expect([200, 308, 400, 404]).toContain(protocolRelative.status);
  expect(protocolRelative.headers.location ?? '').not.toMatch(/^(?:https?:)?\/\/evil\.example/i);

  await page.goto('/en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Build better. Play with confidence.');
  await page.goto('/tr');
  await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Daha iyi kur. Güvenle oyna.');
});

test('the language switcher preserves the current page, stores consent-free preference and localizes the shell', async ({
  page,
}) => {
  await page.goto('/en#projects');
  const language = page.getByRole('navigation', { name: 'Language' });
  await expect(language.getByRole('link', { name: /English/ })).toHaveAttribute('aria-current', 'page');
  await language.getByRole('link', { name: /Switch language to Türkçe/ }).click();

  await expect(page).toHaveURL(/\/tr#projects$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
  await expect(page.getByRole('navigation', { name: 'Birincil gezinme' })).toBeVisible();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Orvynd ana sayfası' })).toHaveAttribute(
    'href',
    '/tr',
  );
  await expect(page.getByRole('button', { name: 'Açık temaya geç' })).toBeVisible();
  expect(await page.evaluate(() => document.cookie)).toContain('orvynd-locale=tr');

  await page.goto('/');
  await expect(page).toHaveURL(/\/tr$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Daha iyi kur. Güvenle oyna.');
});

test('localized metadata emits canonical and alternates only for published locales', async ({ page }) => {
  for (const locale of ['en', 'tr']) {
    await page.goto(`/${locale}`);
    const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
    expect(canonical).toBe(`https://orvynd.com/${locale}`);

    const alternates = await page.locator('link[rel="alternate"]').evaluateAll((links) =>
      links.map((link) => ({
        hreflang: link.getAttribute('hreflang'),
        href: link.getAttribute('href'),
      })),
    );
    expect(alternates).toEqual(
      expect.arrayContaining([
        { hreflang: 'en', href: 'https://orvynd.com/en' },
        { hreflang: 'tr', href: 'https://orvynd.com/tr' },
        { hreflang: 'x-default', href: 'https://orvynd.com/en' },
      ]),
    );
    expect(JSON.stringify(alternates)).not.toContain('/de');
    expect(JSON.stringify(alternates)).not.toContain('/tr/tr');
  }
});

test('unknown localized routes return a branded Turkish noindex 404 with axe coverage', async ({ page }) => {
  const response = await page.goto('/tr/this-page-does-not-exist');
  expect(response?.status()).toBe(404);
  await expect(page).toHaveURL(/\/tr\/this-page-does-not-exist$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
  await expect(page.getByRole('heading', { level: 1, name: 'Bu yol beklenmedik bir yere çıkıyor.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ana sayfaya dön' })).toHaveAttribute('href', '/tr');
  const robots = await page
    .locator('meta[name="robots"]')
    .evaluateAll((elements) => elements.map((element) => element.getAttribute('content') ?? '').join(','));
  expect(robots).toContain('noindex');
  expect(robots).toContain('nofollow');
  await settleAnimations(page);
  await analyzeAccessibility(page);
});

test('assets, utilities and future machine routes bypass locale redirects', async ({ request }) => {
  for (const path of [
    '/theme-bootstrap.js',
    '/ui-preview',
    '/diagnostics/client-ip',
    '/api/v1/health/live',
    '/robots.txt',
    '/sitemap.xml',
    '/rss.xml',
  ]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect([200, 404]).toContain(response.status());
    expect(response.headers().location ?? '').toBe('');
    expect(response.headers()['x-orvynd-locale']).toBeUndefined();
  }

  for (const locale of ['en', 'tr']) {
    const response = await request.get(`/${locale}`);
    expect(response.status()).toBe(200);
    expect(response.headers()['x-orvynd-locale']).toBeUndefined();
  }
});

test('axe reports no WCAG A/AA violations on the Turkish shell in both themes', async ({ page }) => {
  await page.goto('/tr');
  await settleAnimations(page);
  await analyzeAccessibility(page);

  await page.evaluate(() => {
    window.localStorage.setItem('orvynd-color-scheme', 'light');
    document.documentElement.setAttribute('data-theme', 'light');
  });
  await settleAnimations(page);
  await analyzeAccessibility(page);
});
