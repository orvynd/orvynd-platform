import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function settleAnimations(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
}

async function selectTheme(page, theme) {
  await page.evaluate((nextTheme) => {
    window.localStorage.setItem('orvynd-color-scheme', nextTheme);
    document.documentElement.setAttribute('data-theme', nextTheme);
  }, theme);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await settleAnimations(page);
}

async function analyzeAccessibility(page) {
  const result = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  expect(result.violations).toEqual([]);
}

test.beforeEach(async ({ page }) => {
  void page;
  test.skip(test.info().project.name !== 'public-chromium', 'public web shell is verified on the public surface');
});

test('home exposes the branded shell, primary navigation, footer and skip link', async ({ page }) => {
  await page.goto('/');

  await expect(page).toHaveTitle(/Orvynd/);
  const header = page.getByRole('banner');
  await expect(header).toBeVisible();
  await expect(header.getByRole('link', { name: 'Orvynd home' })).toHaveAttribute('href', '/en');

  const primary = page.getByRole('navigation', { name: 'Primary navigation' });
  await expect(primary.getByRole('link', { name: 'Projects' })).toHaveAttribute('href', '/en#projects');
  await expect(primary.getByRole('link', { name: 'Documentation' })).toHaveAttribute('href', '/en#documentation');
  await expect(primary.getByRole('link', { name: 'Changelog' })).toHaveAttribute('href', '/en#changelog');
  await expect(page.getByRole('button', { name: 'Switch to light theme' })).toBeVisible();

  await expect(page.getByRole('heading', { level: 1, name: 'Build better. Play with confidence.' })).toBeVisible();
  const footer = page.getByRole('contentinfo');
  await expect(footer).toBeVisible();
  await expect(footer.getByRole('navigation', { name: 'Footer navigation' })).toBeVisible();

  const skipLink = page.getByRole('link', { name: 'Skip to main content' });
  await page.keyboard.press('Tab');
  await expect(skipLink).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#main-content$/);
  await expect(page.locator('#main-content')).toBeFocused();
});

test('desktop navigation moves to public sections without full-page reloads', async ({ page }) => {
  await page.goto('/');
  const primary = page.getByRole('navigation', { name: 'Primary navigation' });

  for (const item of [
    { name: 'Projects', hash: '#projects' },
    { name: 'Documentation', hash: '#documentation' },
    { name: 'Changelog', hash: '#changelog' },
  ]) {
    await primary.getByRole('link', { name: item.name }).click();
    await expect(page).toHaveURL(new RegExp(`${item.hash}$`));
    await expect(page.locator(item.hash)).toBeInViewport();
  }
});

test('mobile navigation is a keyboard-operable disclosure and preserves the theme control', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeHidden();
  const menu = page.locator('.orvynd-mobile-nav');
  const summary = menu.locator('summary');
  await expect(summary).toBeVisible();
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveAttribute('open', '');

  const mobileNavigation = page.getByRole('navigation', { name: 'Mobile navigation' });
  await expect(mobileNavigation).toBeVisible();
  await mobileNavigation.getByRole('link', { name: 'Projects' }).click();
  await expect(page).toHaveURL(/#projects$/);

  await expect(page.getByRole('button', { name: 'Switch to light theme' })).toBeVisible();
  await summary.click();
  await expect(menu).not.toHaveAttribute('open', '');
});

test('the real public header persists the strict theme preference', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.localStorage.removeItem('orvynd-color-scheme'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => window.localStorage.getItem('orvynd-color-scheme'))).toBe('light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('an unknown route returns the branded noindex 404 page', async ({ page }) => {
  const response = await page.goto('/this-route-does-not-exist');
  expect(response?.status()).toBe(404);

  await expect(page.getByRole('heading', { level: 1, name: 'This path leads somewhere unexpected.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Return home' })).toHaveAttribute('href', '/en');
  await expect(page.getByRole('banner')).toBeVisible();
  await expect(page.getByRole('contentinfo')).toBeVisible();
  const robots = await page
    .locator('meta[name="robots"]')
    .evaluateAll((elements) => elements.map((element) => element.getAttribute('content') ?? '').join(','));
  expect(robots).toContain('noindex');
  expect(robots).toContain('nofollow');
  await analyzeAccessibility(page);
});

test('axe reports no WCAG A/AA violations in both public shell themes', async ({ page }) => {
  await page.goto('/');
  await settleAnimations(page);
  await analyzeAccessibility(page);

  await selectTheme(page, 'light');
  await analyzeAccessibility(page);
});

test('visual baselines cover the shell, mobile disclosure and not-found states', async ({ page }) => {
  await page.goto('/');
  for (const viewport of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const theme of ['dark', 'light']) {
      await selectTheme(page, theme);
      await expect(page).toHaveScreenshot(`shell-${theme}-${viewport.name}.png`, {
        animations: 'disabled',
        fullPage: true,
      });
    }
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await selectTheme(page, 'dark');
  await page.locator('.orvynd-mobile-nav summary').click();
  await expect(page.locator('.orvynd-mobile-nav')).toHaveAttribute('open', '');
  await settleAnimations(page);
  await expect(page).toHaveScreenshot('mobile-menu-open-dark.png', {
    animations: 'disabled',
    fullPage: true,
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/visual-baseline-not-found');
  await settleAnimations(page);
  await expect(page).toHaveScreenshot('not-found-dark-desktop.png', {
    animations: 'disabled',
    fullPage: true,
  });
});
