import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const cli = path.join(root, 'node_modules', '@playwright', 'test', 'cli.js');
const reportPath = path.join(root, 'test-results', 'phase13-results.json');

function collectTests(suites = []) {
  const tests = [];
  for (const suite of suites) {
    for (const spec of suite.specs ?? []) {
      tests.push(...(spec.tests ?? []));
    }
    tests.push(...collectTests(suite.suites));
  }
  return tests;
}

test(
  'real Chromium and Caddy verify the private shell and public-negative route contract',
  { timeout: 420_000 },
  async () => {
    const updateArguments = process.argv.filter((argument) => argument.startsWith('--update-snapshots'));
    assert.deepEqual(updateArguments, [], 'Phase 13 integration must not update snapshots');

    const config = await readFile(path.join(root, 'playwright.config.mjs'), 'utf8');
    assert.doesNotMatch(config, /updateSnapshots\s*:/, 'snapshot updates must stay a manual operator action');

    const result = spawnSync(
      process.execPath,
      [
        cli,
        'test',
        'tests/ui/phase13.spec.mjs',
        'tests/ui/phase13-proxy.spec.mjs',
        '--project=admin-chromium',
        '--config',
        path.join(root, 'playwright.config.mjs'),
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          CI: '1',
          ORVYND_REQUIRE_PHASE13_PROXY: '1',
          ORVYND_PLAYWRIGHT_REPORT: 'test-results/phase13-results.json',
          FORCE_COLOR: '0',
        },
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        timeout: 400_000,
      },
    );

    process.stdout.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    assert.equal(result.status, 0, `Playwright exited with ${result.status ?? result.error}`);
    assert.equal(result.error, undefined);

    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    const tests = collectTests(report.suites);
    const failed = tests.filter((entry) => entry.status === 'unexpected' || entry.status === 'flaky');
    const passed = tests.filter((entry) => entry.status === 'expected');
    assert.equal(failed.length, 0, 'Playwright reported failed/flaky tests');
    assert.equal(passed.length, 11);
    assert.equal(report.stats.unexpected, 0);
    assert.equal(report.stats.flaky, 0);

    const suffix = `admin-chromium-${process.platform}.png`;
    const snapshotRoot = path.join(root, 'tests', 'ui', '__screenshots__', 'phase13.spec.mjs');
    for (const name of [
      'shell-dark-desktop',
      'shell-light-desktop',
      'shell-dark-mobile',
      'shell-light-mobile',
      'mobile-menu-open-dark',
      'system-dark-desktop',
    ]) {
      await access(path.join(snapshotRoot, `${name}-${suffix}`));
    }

    process.stdout.write('visual snapshots=6\n');
    process.stdout.write('axe violations=0\n');
    process.stdout.write('private shell keyboard/404 checks=5\n');
    process.stdout.write('public Host/direct-port negative tests=2\n');
    process.stdout.write('private Caddy route/header tests=2\n');
    process.stdout.write(`Playwright tests=${passed.length}\n`);
    process.stdout.write('phase13-integration: PASS\n');
  },
);
