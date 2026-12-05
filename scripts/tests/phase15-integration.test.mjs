import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const cli = path.join(root, 'node_modules', '@playwright', 'test', 'cli.js');
const reportPath = path.join(root, 'test-results', 'phase15-results.json');
const fixtureDist = path.join(root, 'apps', 'web', '.next-seo-indexable');

function collectTests(suites = []) {
  const tests = [];
  for (const suite of suites) {
    for (const spec of suite.specs ?? []) tests.push(...(spec.tests ?? []));
    tests.push(...collectTests(suite.suites));
  }
  return tests;
}

function parseElements(html, tagName) {
  return [...html.matchAll(new RegExp(`<${tagName}\\s+([^>]+)>`, 'g'))].map((match) =>
    Object.fromEntries(
      [...match[1].matchAll(/([a-zA-Z:]+)="([^"]*)"/g)].map((attribute) => [attribute[1], attribute[2]]),
    ),
  );
}

function exactUrl(value, pathname) {
  if (!value || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.origin === 'https://orvynd.com' && url.pathname === pathname;
}

function runPnpm(args, env) {
  const pnpmScript = process.env.npm_execpath;
  const options = {
    cwd: root,
    env,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: 300_000,
  };
  if (pnpmScript && /pnpm/i.test(pnpmScript)) {
    return spawnSync(process.execPath, [pnpmScript, ...args], options);
  }
  if (process.platform === 'win32') {
    return spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', 'pnpm', ...args], options);
  }
  return spawnSync('pnpm', args, options);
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

async function waitForServer(url, child) {
  let lastError;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`standalone server exited early with ${child.exitCode}`);
    try {
      const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(1000) });
      if (response.status === 200) return;
      lastError = new Error(`unexpected readiness status ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw lastError ?? new Error('standalone server did not become ready');
}

test(
  'real Chromium and standalone fixtures verify indexability, canonical and social metadata',
  { timeout: 600_000 },
  async (t) => {
    assert.deepEqual(
      process.argv.filter((argument) => argument.startsWith('--update-snapshots')),
      [],
      'Phase 15 integration must not update snapshots',
    );
    const config = await readFile(path.join(root, 'playwright.config.mjs'), 'utf8');
    assert.doesNotMatch(config, /updateSnapshots\s*:/);

    const playwright = spawnSync(
      process.execPath,
      [
        cli,
        'test',
        'tests/ui/phase15.spec.mjs',
        '--project=public-chromium',
        '--config',
        path.join(root, 'playwright.config.mjs'),
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          CI: '1',
          ORVYND_SITE_INDEXING: 'deny',
          ORVYND_PLAYWRIGHT_REPORT: 'test-results/phase15-results.json',
          ORVYND_UI_PREVIEW: '1',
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
    assert.equal(passed.length, 3);
    assert.equal(report.stats.unexpected, 0);
    assert.equal(report.stats.flaky, 0);
    process.stdout.write(`Playwright tests=${passed.length}\n`);
    process.stdout.write('axe violations=0\n');

    await rm(fixtureDist, { recursive: true, force: true });
    const nextEnvPath = path.join(root, 'apps', 'web', 'next-env.d.ts');
    const originalNextEnv = await readFile(nextEnvPath, 'utf8');
    t.after(async () => {
      await writeFile(nextEnvPath, originalNextEnv);
    });
    const fixtureBuild = runPnpm(['--filter', '@orvynd/web', 'build'], {
      ...process.env,
      CI: '1',
      ORVYND_SITE_INDEXING: 'allow',
      ORVYND_SEO_INDEXING_FIXTURE: 'allow',
    });
    process.stdout.write(fixtureBuild.stdout ?? '');
    process.stderr.write(fixtureBuild.stderr ?? '');
    assert.equal(
      fixtureBuild.status,
      0,
      `indexing fixture build exited with ${fixtureBuild.status ?? fixtureBuild.error}`,
    );

    const port = await freePort();
    const moduleStatePort = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const moduleStateStub = spawn(process.execPath, ['scripts/tests/fixtures/module-state-stub.mjs'], {
      cwd: root,
      env: {
        ...process.env,
        ORVYND_MODULE_STATE_STUB_PORT: String(moduleStatePort),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const server = spawn(process.execPath, [path.join(fixtureDist, 'standalone', 'apps', 'web', 'server.js')], {
      cwd: root,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOSTNAME: '127.0.0.1',
        PORT: String(port),
        ORVYND_SITE_INDEXING: 'allow',
        ORVYND_SEO_INDEXING_FIXTURE: 'allow',
        ORVYND_PUBLIC_API_INTERNAL_ORIGIN: `http://127.0.0.1:${moduleStatePort}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let serverOutput = '';
    server.stdout.on('data', (chunk) => {
      serverOutput += chunk;
    });
    server.stderr.on('data', (chunk) => {
      serverOutput += chunk;
    });
    t.after(async () => {
      if (server.exitCode === null) {
        server.kill();
        await new Promise((resolve) => server.once('exit', resolve));
      }
      if (moduleStateStub.exitCode === null) {
        moduleStateStub.kill();
        await new Promise((resolve) => moduleStateStub.once('exit', resolve));
      }
      await rm(fixtureDist, { recursive: true, force: true });
    });

    try {
      await waitForServer(`http://127.0.0.1:${moduleStatePort}/health`, moduleStateStub);
      await waitForServer(`${origin}/en`, server);
      for (const locale of ['en', 'tr']) {
        const response = await fetch(`${origin}/${locale}`);
        const html = await response.text();
        assert.equal(response.status, 200);
        const links = parseElements(html, 'link');
        const meta = parseElements(html, 'meta');
        assert.ok(meta.some((entry) => entry.name === 'robots' && entry.content === 'index, follow'));
        assert.ok(links.some((link) => link.rel === 'canonical' && exactUrl(link.href, `/${locale}`)));
        assert.ok(
          links.some(
            (link) => link.rel === 'alternate' && link.hrefLang === locale && exactUrl(link.href, `/${locale}`),
          ),
        );
        assert.ok(
          links.some((link) => link.rel === 'alternate' && link.hrefLang === 'x-default' && exactUrl(link.href, '/en')),
        );
        assert.ok(meta.some((entry) => entry.property === 'og:url' && exactUrl(entry.content, `/${locale}`)));
        assert.ok(meta.some((entry) => entry.name === 'twitter:card' && entry.content === 'summary'));
      }
      process.stdout.write('indexable fixture: robots=index, follow; self canonical and published alternates PASS\n');
      process.stdout.write('social metadata: Open Graph and Twitter summary PASS\n');
      process.stdout.write('phase15-integration: PASS\n');
    } catch (error) {
      process.stderr.write(serverOutput);
      throw error;
    }
  },
);
