import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const cli = path.join(root, 'node_modules', '@playwright', 'test', 'cli.js');
const reportPath = path.join(root, 'test-results', 'phase14-results.json');
const fixtureDist = path.join(root, 'apps', 'web', '.next-i18n-en-only');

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

function parseLinkElements(html) {
  return [...html.matchAll(/<link\s+([^>]+)>/g)].map((match) =>
    Object.fromEntries(
      [...match[1].matchAll(/([a-zA-Z]+)="([^"]*)"/g)].map((attribute) => [attribute[1], attribute[2]]),
    ),
  );
}

function hasExactUrl(link, pathname) {
  if (!link?.href || !URL.canParse(link.href)) return false;
  const url = new URL(link.href);
  return url.origin === 'https://orvynd.com' && url.pathname === pathname;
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
    if (child.exitCode !== null) {
      throw new Error(`standalone server exited early with ${child.exitCode}`);
    }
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
  'real Chromium verifies EN/TR routing, alternates, missing keys and locale-safe 404 behavior',
  { timeout: 600_000 },
  async (t) => {
    const updateArguments = process.argv.filter((argument) => argument.startsWith('--update-snapshots'));
    assert.deepEqual(updateArguments, [], 'Phase 14 integration must not update snapshots');

    const config = await readFile(path.join(root, 'playwright.config.mjs'), 'utf8');
    assert.doesNotMatch(config, /updateSnapshots\s*:/, 'snapshot updates must stay a manual operator action');

    const playwright = spawnSync(
      process.execPath,
      [
        cli,
        'test',
        'tests/ui/phase14.spec.mjs',
        '--project=public-chromium',
        '--config',
        path.join(root, 'playwright.config.mjs'),
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          CI: '1',
          ORVYND_REQUIRE_PHASE14_BROWSER: '1',
          ORVYND_PLAYWRIGHT_REPORT: 'test-results/phase14-results.json',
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
    assert.equal(passed.length, 6);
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
      ORVYND_I18N_PUBLICATION_FIXTURE: 'en-only',
      CI: '1',
    });
    process.stdout.write(fixtureBuild.stdout ?? '');
    process.stderr.write(fixtureBuild.stderr ?? '');
    assert.equal(
      fixtureBuild.status,
      0,
      `EN-only fixture build exited with ${fixtureBuild.status ?? fixtureBuild.error}`,
    );

    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const server = spawn(process.execPath, [path.join(fixtureDist, 'standalone', 'apps', 'web', 'server.js')], {
      cwd: root,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOSTNAME: '127.0.0.1',
        PORT: String(port),
        ORVYND_I18N_PUBLICATION_FIXTURE: 'en-only',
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
      await rm(fixtureDist, { recursive: true, force: true });
    });

    try {
      await waitForServer(`${origin}/en`, server);

      const englishResponse = await fetch(`${origin}/en`);
      const english = await englishResponse.text();
      assert.equal(englishResponse.status, 200);
      assert.match(english, /<html lang="en"/);
      const englishLinks = parseLinkElements(english);
      assert.ok(englishLinks.some((link) => link.rel === 'canonical' && hasExactUrl(link, '/en')));
      assert.ok(
        englishLinks.some((link) => link.rel === 'alternate' && link.hrefLang === 'en' && hasExactUrl(link, '/en')),
      );
      assert.ok(
        englishLinks.some(
          (link) => link.rel === 'alternate' && link.hrefLang === 'x-default' && hasExactUrl(link, '/en'),
        ),
      );
      assert.ok(!englishLinks.some((link) => link.hrefLang === 'tr'));
      assert.ok(!englishLinks.some((link) => hasExactUrl(link, '/tr')));

      const turkishResponse = await fetch(`${origin}/tr`, { redirect: 'manual' });
      const turkish = await turkishResponse.text();
      assert.equal(turkishResponse.status, 404, 'an unpublished locale must not render a route');
      assert.equal(turkishResponse.headers.get('location'), null);
      assert.match(turkish, /<html lang="en"/);
      assert.doesNotMatch(turkish, /Daha iyi kur\. Güvenle oyna\./);
      assert.doesNotMatch(turkish, /Bu yol beklenmedik bir yere çıkıyor\./);
      assert.doesNotMatch(turkish, /rel="alternate"/);
      const turkishLinks = parseLinkElements(turkish);
      assert.ok(!turkishLinks.some((link) => link.hrefLang === 'tr'));
      assert.ok(!turkishLinks.some((link) => hasExactUrl(link, '/tr')));
      assert.match(turkish, /noindex/);

      const spoofed = await fetch(`${origin}/tr`, {
        headers: { 'x-orvynd-locale': 'tr' },
      });
      const spoofedHtml = await spoofed.text();
      assert.equal(spoofed.status, 404);
      assert.match(spoofedHtml, /<html lang="en"/);
      assert.doesNotMatch(spoofedHtml, /Bu yol beklenmedik bir yere çıkıyor\./);

      process.stdout.write('locale header: spoofed x-orvynd-locale is ignored for unpublished TR\n');

      const negotiated = await fetch(`${origin}/`, {
        headers: { 'Accept-Language': 'tr-TR,tr;q=0.9' },
        redirect: 'manual',
      });
      assert.equal(negotiated.status, 307);
      assert.equal(negotiated.headers.get('location'), '/en');
      assert.equal(new URL(negotiated.headers.get('location'), origin).pathname, '/en');

      process.stdout.write('en-only publication: /tr=404, /en=200, no TR alternate/canonical\n');
      process.stdout.write('locale negotiation: unpublished TR falls back to EN redirect\n');
      process.stdout.write('phase14-integration: PASS\n');
    } catch (error) {
      process.stderr.write(serverOutput);
      throw error;
    }
  },
);
