import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function openPreview(page) {
  await page.goto('/ui-preview');
  await expect(page.getByTestId('ui-preview')).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

async function settleAnimations(page) {
  await page.evaluate(async () => {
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

test('dark is the default and the theme toggle persists a strict light/dark preference', async ({ page }) => {
  await page.goto('/ui-preview');
  await page.evaluate(() => window.localStorage.removeItem('orvynd-color-scheme'));
  await page.reload();
  await expect(page.getByTestId('ui-preview')).toBeVisible();

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  const toggle = page.getByRole('button', { name: 'Switch to light theme' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  await expect(page.getByRole('button', { name: 'Switch to dark theme' })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.localStorage.getItem('orvynd-color-scheme'))).toBe('light');

  await page.reload();
  await expect(page.getByTestId('ui-preview')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByRole('button', { name: 'Switch to dark theme' })).toBeVisible();

  await page.evaluate(() => window.localStorage.setItem('orvynd-color-scheme', 'sepia'));
  await page.reload();
  await expect(page.getByTestId('ui-preview')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('form fields expose labels, hints, required state and errors programmatically', async ({ page }) => {
  await openPreview(page);
  const projectName = page.getByLabel('Project name');
  await expect(projectName).toHaveAccessibleDescription('Use the public project title.');
  await expect(projectName).toHaveValue('Example project');
  await expect(projectName).not.toHaveAttribute('aria-invalid', 'true');

  const version = page.getByLabel(/Release version/);
  await expect(version).toHaveAccessibleDescription(/Use a semantic version/);
  await expect(version).toHaveAccessibleErrorMessage('Release version is required.');
  await expect(version).toHaveAttribute('aria-invalid', 'true');
  await expect(version).toHaveAttribute('required', '');
});

test('dialog traps keyboard focus, closes with Escape and restores the invoker', async ({ page }) => {
  await openPreview(page);
  const openButton = page.getByTestId('open-dialog');
  await openButton.click();

  const dialog = page.getByRole('dialog', { name: 'Publish project' });
  const closeButton = dialog.getByRole('button', { name: 'Close dialog' });
  const cancelButton = dialog.getByRole('button', { name: 'Cancel' });
  const confirmButton = dialog.getByRole('button', { name: 'Confirm publish' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleDescription(/Review the project/);
  await expect(closeButton).toBeFocused();

  await page.keyboard.press('Tab');
  await expect(cancelButton).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(confirmButton).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(closeButton).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(confirmButton).toBeFocused();
  await page.keyboard.press('Escape');

  await expect(dialog).not.toBeVisible();
  await expect(openButton).toBeFocused();
});

test('reduced motion disables dialog animation and transitions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openPreview(page);
  await page.getByTestId('open-dialog').click();
  const dialog = page.getByRole('dialog', { name: 'Publish project' });
  await expect(dialog).toBeVisible();

  const animationDuration = await dialog.evaluate((element) => getComputedStyle(element).animationDuration);
  const transitionDuration = await page
    .getByRole('button', { name: 'Primary action' })
    .evaluate((element) => getComputedStyle(element).transitionDuration);
  expect(Number.parseFloat(animationDuration)).toBeLessThanOrEqual(0.00001);
  expect(Number.parseFloat(transitionDuration)).toBeLessThanOrEqual(0.00001);
});

test('axe reports no WCAG A/AA violations in dark, light and dialog states', async ({ page }) => {
  await openPreview(page);
  await analyzeAccessibility(page);

  await selectTheme(page, 'light');
  await analyzeAccessibility(page);

  await page.getByTestId('open-dialog').click();
  await expect(page.getByRole('dialog', { name: 'Publish project' })).toBeVisible();
  await settleAnimations(page);
  await analyzeAccessibility(page);
});

test('visual baselines cover both themes, desktop/mobile density and form states', async ({ page }) => {
  await openPreview(page);

  for (const viewport of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const theme of ['dark', 'light']) {
      await selectTheme(page, theme);
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      await expect(page).toHaveScreenshot(`primitives-${theme}-${viewport.name}.png`, {
        animations: 'disabled',
        fullPage: true,
      });
    }
  }
});

test('open dialog has a stable visual baseline', async ({ page }) => {
  await openPreview(page);
  await page.getByTestId('open-dialog').click();
  await expect(page.getByRole('dialog', { name: 'Publish project' })).toBeVisible();
  await expect(page).toHaveScreenshot('dialog-open-dark.png', {
    animations: 'disabled',
  });
});
