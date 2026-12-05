import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

function moduleRow(page, moduleId) {
  return page.locator(`tbody tr[data-module-id="${moduleId}"]`);
}

test('gated module fixture renders state, dependency and cache-key outcomes', async ({ page }) => {
  await page.goto('/ui-preview/modules');
  await expect(page.getByTestId('module-fixture')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Module kernel states' })).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(8);

  await expect(moduleRow(page, 'core')).toHaveAttribute('data-state', 'enabled');
  await expect(moduleRow(page, 'core')).toHaveAttribute('data-available', 'true');
  await expect(moduleRow(page, 'catalog')).toHaveAttribute('data-available', 'true');
  await expect(moduleRow(page, 'docs')).toHaveAttribute('data-state', 'maintenance');
  await expect(moduleRow(page, 'docs')).toHaveAttribute('data-available', 'false');
  await expect(moduleRow(page, 'search')).toHaveAttribute('data-available', 'false');

  await expect(moduleRow(page, 'status-page')).toHaveAttribute('data-configured-state', 'scheduled');
  await expect(moduleRow(page, 'status-page')).toHaveAttribute('data-state', 'enabled');
  await expect(moduleRow(page, 'status-page')).toHaveAttribute('data-available', 'true');

  await expect(moduleRow(page, 'future-launch')).toHaveAttribute('data-configured-state', 'scheduled');
  await expect(moduleRow(page, 'future-launch')).toHaveAttribute('data-state', 'disabled');
  await expect(moduleRow(page, 'future-launch')).toHaveAttribute('data-available', 'false');

  await expect(moduleRow(page, 'dependent-launch')).toHaveAttribute('data-state', 'enabled');
  await expect(moduleRow(page, 'dependent-launch')).toHaveAttribute('data-available', 'false');
  await expect(moduleRow(page, 'dependent-launch')).toHaveAttribute('data-blocked-by', 'search');

  await expect(moduleRow(page, 'legacy-search')).toHaveAttribute('data-state', 'disabled');
  await expect(moduleRow(page, 'legacy-search')).toHaveAttribute('data-available', 'false');

  await expect(page.getByTestId('module-cache-key')).toHaveText('orvynd:module:catalog:en:project-card:n7');
});

test('module fixture is noindex and adds no axe violations in dark or light theme', async ({ page, request }) => {
  const response = await request.get('/ui-preview/modules');
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(html).toMatch(/<meta name="robots" content="noindex, nofollow, noarchive, nocache"/);
  expect(html).not.toMatch(/<link rel="canonical"/);

  await page.goto('/ui-preview/modules');
  for (const theme of ['dark', 'light']) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  }
});
