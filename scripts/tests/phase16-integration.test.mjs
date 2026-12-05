import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const cli = path.join(root, 'node_modules', '@playwright', 'test', 'cli.js');
const reportPath = path.join(root, 'test-results', 'phase16-results.json');
const standaloneServer = path.join(root, 'apps', 'web', '.next', 'standalone', 'apps', 'web', 'server.js');

function collectTests(suites = []) {
  const tests = [];
  for (const suite of suites) {
    for (const spec of suite.specs ?? []) tests.push(...(spec.tests ?? []));
    tests.push(...collectTests(suite.suites));
  }
  return tests;
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const { port } = address;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function waitForStatus(url, child, expectedStatus) {
  let lastError;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`standalone server exited early with ${child.exitCode}`);
    try {
      const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(1000) });
      if (response.status === expectedStatus) return;
      lastError = new Error(`unexpected readiness status ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw lastError ?? new Error('standalone server did not become ready');
}

async function probeStandalone(t, fixtureEnabled) {
  const port = await freePort();
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    HOSTNAME: '127.0.0.1',
    PORT: String(port),
  };
  if (fixtureEnabled) env.ORVYND_MODULE_FIXTURE = '1';
  else delete env.ORVYND_MODULE_FIXTURE;
  const child = spawn(process.execPath, [standaloneServer], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk;
  });
  child.stderr.on('data', (chunk) => {
    output += chunk;
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((resolve) => child.once('exit', resolve));
    }
  });
  const url = `http://127.0.0.1:${port}/ui-preview/modules`;
  try {
    await waitForStatus(url, child, fixtureEnabled ? 200 : 404);
    const response = await fetch(url);
    const html = await response.text();
    assert.equal(response.status, fixtureEnabled ? 200 : 404);
    if (fixtureEnabled) {
      assert.match(html, /Module kernel states/);
      assert.match(html, /orvynd:module:catalog:en:project-card:n7/);
      assert.match(html, /<meta name="robots" content="noindex, nofollow, noarchive, nocache"/);
      assert.doesNotMatch(html, /<link rel="canonical"/);
    } else {
      assert.doesNotMatch(html, /Module kernel states/);
      assert.doesNotMatch(html, /orvynd:module:catalog/);
    }
    process.stdout.write(`standalone module fixture env=${fixtureEnabled ? '1' : 'unset'}: ${response.status} PASS\n`);
  } catch (error) {
    process.stderr.write(output);
    throw error;
  }
}

test('real Chromium and standalone gating verify the module kernel fixture', { timeout: 420_000 }, async (t) => {
  assert.deepEqual(
    process.argv.filter((argument) => argument.startsWith('--update-snapshots')),
    [],
    'Phase 16 integration must not update snapshots',
  );
  const config = await readFile(path.join(root, 'playwright.config.mjs'), 'utf8');
  assert.doesNotMatch(config, /updateSnapshots\s*:/);

  const playwright = spawnSync(
    process.execPath,
    [
      cli,
      'test',
      'tests/ui/phase16.spec.mjs',
      '--project=public-chromium',
      '--config',
      path.join(root, 'playwright.config.mjs'),
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        CI: '1',
        ORVYND_PLAYWRIGHT_REPORT: 'test-results/phase16-results.json',
        FORCE_COLOR: '0',
      },
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      timeout: 300_000,
    },
  );
  process.stdout.write(playwright.stdout ?? '');
  process.stderr.write(playwright.stderr ?? '');
  assert.equal(playwright.status, 0, `Playwright exited with ${playwright.status ?? playwright.error}`);
  assert.equal(playwright.error, undefined);

  const report = JSON.parse(await readFile(reportPath, 'utf8'));
  const tests = collectTests(report.suites);
  const failed = tests.filter((entry) => entry.status === 'unexpected' || entry.status === 'flaky');
  const passed = tests.filter((entry) => entry.status === 'expected');
  assert.equal(failed.length, 0, 'Playwright reported failed/flaky tests');
  assert.equal(passed.length, 2);
  assert.equal(report.stats.unexpected, 0);
  assert.equal(report.stats.flaky, 0);
  process.stdout.write(`Playwright tests=${passed.length}\n`);
  process.stdout.write('axe violations=0\n');

  await probeStandalone(t, true);
  await probeStandalone(t, false);
  process.stdout.write('phase16-integration: PASS\n');
});
