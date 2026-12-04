import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

function runPnpm(args, cwd = root) {
  const pnpmScript = process.env.npm_execpath;
  const env = { ...process.env, CI: '1', FORCE_COLOR: '0' };
  if (pnpmScript && /pnpm/i.test(pnpmScript)) {
    return spawnSync(process.execPath, [pnpmScript, ...args], {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 180_000,
    });
  }

  if (process.platform === 'win32') {
    return spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', 'pnpm', ...args], {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 180_000,
    });
  }

  return spawnSync('pnpm', args, { cwd, env, encoding: 'utf8', timeout: 180_000 });
}

function outputOf(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

test('format gate rejects a deliberate formatting defect', async () => {
  const fixture = path.join(root, 'scripts', 'ci-negative-format.mjs');
  await writeFile(fixture, 'export const value={alpha:1,beta:2}\n', 'utf8');
  try {
    const result = runPnpm(['exec', 'prettier', '--check', 'scripts/ci-negative-format.mjs']);
    assert.notEqual(result.status, 0, outputOf(result));
    assert.match(outputOf(result), /ci-negative-format\.mjs/);
  } finally {
    await rm(fixture, { force: true });
  }
});

test('lint gate rejects a deliberate lint defect', async () => {
  const fixture = path.join(root, 'scripts', 'ci-negative-lint.mjs');
  await writeFile(fixture, 'const unusedValue = 1;\n', 'utf8');
  try {
    const result = runPnpm(['exec', 'eslint', 'scripts/ci-negative-lint.mjs', '--max-warnings=0']);
    assert.notEqual(result.status, 0, outputOf(result));
    assert.match(outputOf(result), /no-unused-vars/);
  } finally {
    await rm(fixture, { force: true });
  }
});

test('typecheck gate rejects a deliberate type defect', async () => {
  const fixture = path.join(root, 'packages', 'core', 'src', 'ci-negative-type.ts');
  await writeFile(fixture, 'export const deliberatelyWrong: string = 123;\n', 'utf8');
  try {
    const result = runPnpm(['--filter', '@orvynd/core', 'typecheck']);
    assert.notEqual(result.status, 0, outputOf(result));
    assert.match(outputOf(result), /TS2322/);
  } finally {
    await rm(fixture, { force: true });
  }
});

test('unit test gate rejects a deliberate failing test', async () => {
  const fixture = path.join(root, 'packages', 'core', 'src', 'ci-negative.test.ts');
  await writeFile(
    fixture,
    "import { expect, test } from 'vitest';\n\ntest('deliberate CI failure', () => {\n  expect('actual').toBe('expected');\n});\n",
    'utf8',
  );
  try {
    const result = runPnpm(['--filter', '@orvynd/core', 'exec', 'vitest', 'run', 'src/ci-negative.test.ts']);
    assert.notEqual(result.status, 0, outputOf(result));
    assert.match(outputOf(result), /deliberate CI failure/);
  } finally {
    await rm(fixture, { force: true });
  }
});

test('frozen-lockfile install rejects manifest and lockfile drift', async () => {
  const fixtureRoot = await mkdtemp(path.join(tmpdir(), 'orvynd-lockfile-'));
  try {
    for (const group of ['apps', 'packages']) {
      const entries = await readdir(path.join(root, group), { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const source = path.join(root, group, entry.name, 'package.json');
        const targetDirectory = path.join(fixtureRoot, group, entry.name);
        try {
          const manifest = await readFile(source, 'utf8');
          await mkdir(targetDirectory, { recursive: true });
          await writeFile(path.join(targetDirectory, 'package.json'), manifest, 'utf8');
        } catch (error) {
          if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
            throw error;
          }
        }
      }
    }

    for (const file of ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', '.npmrc']) {
      await writeFile(path.join(fixtureRoot, file), await readFile(path.join(root, file)), 'utf8');
    }

    const manifestPath = path.join(fixtureRoot, 'package.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.devDependencies.yaml = '2.9.0';
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

    const result = runPnpm(['install', '--frozen-lockfile', '--offline', '--ignore-scripts'], fixtureRoot);
    assert.notEqual(result.status, 0, outputOf(result));
    assert.match(outputOf(result), /ERR_PNPM_OUTDATED_LOCKFILE|outdated|broken lockfile/i);
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});
