import { defineConfig, devices } from '@playwright/test';

const ci = Boolean(process.env.CI);
const chromium = {
  ...devices['Desktop Chrome'],
  viewport: { width: 1280, height: 900 },
};

export default defineConfig({
  testDir: './tests/ui',
  outputDir: './test-results/artifacts',
  timeout: 120_000,
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFilePath}/{arg}-{projectName}-{platform}{ext}',
  fullyParallel: false,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  workers: 1,
  reporter: ci
    ? [['line'], ['json', { outputFile: process.env.ORVYND_PLAYWRIGHT_REPORT ?? 'test-results/phase11-results.json' }]]
    : [['list'], ['json', { outputFile: process.env.ORVYND_PLAYWRIGHT_REPORT ?? 'test-results/phase11-results.json' }]],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'public-chromium',
      use: { ...chromium, baseURL: 'http://127.0.0.1:3000' },
    },
    {
      name: 'admin-chromium',
      use: { ...chromium, baseURL: 'http://127.0.0.1:3010' },
    },
  ],
  webServer: [
    {
      command: 'node scripts/tests/fixtures/module-state-stub.mjs',
      url: 'http://127.0.0.1:3120/health',
      env: { ORVYND_MODULE_STATE_STUB_PORT: '3120' },
      reuseExistingServer: !ci,
      timeout: 30_000,
    },
    {
      command: 'pnpm --filter @orvynd/web start',
      url: 'http://127.0.0.1:3000',
      env: {
        ORVYND_UI_PREVIEW: '1',
        ORVYND_CLIENT_IP_DIAGNOSTICS: '1',
        ORVYND_MODULE_FIXTURE: '1',
        ORVYND_PUBLIC_API_INTERNAL_ORIGIN: 'http://127.0.0.1:3120',
      },
      reuseExistingServer: !ci,
      timeout: 120_000,
    },
    {
      command: 'pnpm --filter @orvynd/admin start',
      url: 'http://127.0.0.1:3010',
      env: { ORVYND_UI_PREVIEW: '1' },
      reuseExistingServer: !ci,
      timeout: 120_000,
    },
  ],
});
