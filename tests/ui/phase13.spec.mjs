import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function settleAnimations(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    for (const animation of document.getAnimations()) {
      try {
        animation.finish();
      } catch {
        // Infinite or cancelled animations do not need to block deterministic captures.
      }
    }
    await new Promise((resolve) => requestAnimationFrame(resolve));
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
  test.skip(test.info().project.name !== 'admin-chromium', 'private admin shell is verified on the admin surface');
});

test('admin home exposes the private shell, navigation, footer and skip link', async ({ page }) => {
  await page.goto('/');

  await expect(page).toHaveTitle(/Orvynd Admin/);
  const header = page.getByRole('banner');
  await expect(header).toBeVisible();
  await expect(header.getByRole('link', { name: 'Orvynd Admin', exact: true })).toHaveAttribute('href', '/');

  const primary = page.getByRole('navigation', { name: 'Admin navigation' });
  await expect(primary.getByRole('link', { name: 'Overview' })).toHaveAttribute('href', '/');
  await expect(primary.getByRole('link', { name: 'System status' })).toHaveAttribute('href', '/system');
  await expect(header.getByText('Tailscale-only')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Switch to light theme' })).toBeVisible();

  await expect(
    page.getByRole('heading', { level: 1, name: 'Orvynd administration, kept off the public internet.' }),
  ).toBeVisible();
  const footer = page.getByRole('contentinfo');
  await expect(footer).toBeVisible();
  await expect(footer.getByRole('navigation', { name: 'Admin footer navigation' })).toBeVisible();

  const skipLink = page.getByRole('link', { name: 'Skip to main content' });
  await page.keyboard.press('Tab');
  await expect(skipLink).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#main-content$/);
  await expect(page.locator('#main-content')).toBeFocused();
});

test('system navigation exposes the runtime contract without secret-like values', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Admin navigation' }).getByRole('link', { name: 'System status' }).click();
  await expect(page).toHaveURL(/\/system$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Runtime topology contract' })).toBeVisible();
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'No HTTP listener' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('/run/secrets');
});

test('mobile navigation is a keyboard-operable disclosure and preserves the theme control', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  await expect(page.getByRole('navigation', { name: 'Admin navigation' })).toBeHidden();
  const menu = page.locator('.orvynd-admin-mobile-nav');
  const summary = menu.locator('summary');
  await expect(summary).toBeVisible();
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveAttribute('open', '');

  const mobileNavigation = page.getByRole('navigation', { name: 'Mobile admin navigation' });
  await expect(mobileNavigation).toBeVisible();
  await mobileNavigation.getByRole('link', { name: 'System status' }).click();
  await expect(page).toHaveURL(/\/system$/);

  await page.goto('/');
  await summary.click();
  await expect(menu).toHaveAttribute('open', '');
  await expect(page.getByRole('button', { name: 'Switch to light theme' })).toBeVisible();
});

test('the real admin header persists the strict theme preference', async ({ page }) => {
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

test('an unknown private route returns the framed noindex 404 page', async ({ page }) => {
  const response = await page.goto('/this-private-route-does-not-exist');
  expect(response?.status()).toBe(404);

  await expect(page.getByRole('heading', { level: 1, name: 'This admin page does not exist.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Return to overview' })).toHaveAttribute('href', '/');
  await expect(page.getByRole('banner')).toBeVisible();
  await expect(page.getByRole('contentinfo')).toBeVisible();
  const robots = await page
    .locator('meta[name="robots"]')
    .evaluateAll((elements) => elements.map((element) => element.getAttribute('content') ?? '').join(','));
  expect(robots).toContain('noindex');
  expect(robots).toContain('nofollow');
  await analyzeAccessibility(page);
});

test('axe reports no WCAG A/AA violations in both admin shell themes', async ({ page }) => {
  await page.goto('/');
  await settleAnimations(page);
  await analyzeAccessibility(page);

  await selectTheme(page, 'light');
  await analyzeAccessibility(page);
});

test('visual baselines cover the admin shell, mobile disclosure and system page', async ({ page }) => {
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
  await page.locator('.orvynd-admin-mobile-nav summary').click();
  await expect(page.locator('.orvynd-admin-mobile-nav')).toHaveAttribute('open', '');
  await settleAnimations(page);
  await expect(page).toHaveScreenshot('mobile-menu-open-dark.png', {
    animations: 'disabled',
    fullPage: true,
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/system');
  await settleAnimations(page);
  await expect(page).toHaveScreenshot('system-dark-desktop.png', {
    animations: 'disabled',
    fullPage: true,
  });
});
