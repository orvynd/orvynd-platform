import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

function parseLinks(html) {
  return [...html.matchAll(/<link\s+([^>]+)>/g)].map((match) =>
    Object.fromEntries(
      [...match[1].matchAll(/([a-zA-Z]+)="([^"]*)"/g)].map((attribute) => [attribute[1], attribute[2]]),
    ),
  );
}

function parseMeta(html) {
  return [...html.matchAll(/<meta\s+([^>]+)>/g)].map((match) =>
    Object.fromEntries(
      [...match[1].matchAll(/([a-zA-Z:]+)="([^"]*)"/g)].map((attribute) => [attribute[1], attribute[2]]),
    ),
  );
}

function hasExactUrl(link, pathname) {
  if (!link?.href || !URL.canParse(link.href)) return false;
  const url = new URL(link.href);
  return url.origin === 'https://orvynd.com' && url.pathname === pathname;
}

test('localized home composes canonical, published alternates, robots and social metadata', async ({ request }) => {
  for (const locale of ['en', 'tr']) {
    const response = await request.get(`/${locale}`);
    expect(response.status()).toBe(200);
    const html = await response.text();
    const links = parseLinks(html);
    const meta = parseMeta(html);
    expect(links.some((link) => link.rel === 'canonical' && hasExactUrl(link, `/${locale}`))).toBe(true);
    expect(links.some((link) => link.rel === 'alternate' && link.hrefLang === 'en' && hasExactUrl(link, '/en'))).toBe(
      true,
    );
    expect(links.some((link) => link.rel === 'alternate' && link.hrefLang === 'tr' && hasExactUrl(link, '/tr'))).toBe(
      true,
    );
    expect(
      links.some((link) => link.rel === 'alternate' && link.hrefLang === 'x-default' && hasExactUrl(link, '/en')),
    ).toBe(true);
    expect(meta.some((entry) => entry.name === 'robots' && entry.content === 'noindex, nofollow, nocache')).toBe(true);
    expect(meta.some((entry) => entry.property === 'og:type' && entry.content === 'website')).toBe(true);
    expect(meta.some((entry) => entry.property === 'og:url' && entry.content === `https://orvynd.com/${locale}`)).toBe(
      true,
    );
    expect(meta.some((entry) => entry.name === 'twitter:card' && entry.content === 'summary')).toBe(true);
  }
});

test('localized 404 remains noindex and emits no canonical or locale alternates', async ({ request }) => {
  const response = await request.get('/tr/bu-yol-yok');
  expect(response.status()).toBe(404);
  const html = await response.text();
  const links = parseLinks(html);
  const meta = parseMeta(html);
  expect(meta.some((entry) => entry.name === 'robots' && entry.content === 'noindex, nofollow, nocache')).toBe(true);
  expect(links.some((link) => link.rel === 'canonical')).toBe(false);
  expect(links.some((link) => link.rel === 'alternate')).toBe(false);
});

test('utility surfaces are noindex and technical SEO adds no axe violations', async ({ page, request }) => {
  const response = await request.get('/ui-preview');
  expect(response.status()).toBe(200);
  const html = await response.text();
  const meta = parseMeta(html);
  expect(meta.some((entry) => entry.name === 'robots' && entry.content === 'noindex, nofollow, nocache')).toBe(true);

  await page.goto('/en');
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
});
