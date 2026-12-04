import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

function digest(text) {
  return createHash('sha256').update(text).digest('hex');
}

function runPnpm(args, cwd) {
  const env = { ...process.env, CI: '1', FORCE_COLOR: '0' };
  const pnpmScript = process.env.npm_execpath;
  if (pnpmScript && /pnpm/i.test(pnpmScript)) {
    return spawnSync(process.execPath, [pnpmScript, ...args], {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 300_000,
      maxBuffer: 16 * 1024 * 1024,
    });
  }

  if (process.platform === 'win32') {
    return spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', 'pnpm', ...args], {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 300_000,
      maxBuffer: 16 * 1024 * 1024,
    });
  }

  return spawnSync('pnpm', args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 300_000,
    maxBuffer: 16 * 1024 * 1024,
  });
}

function tail(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`.split(/\r?\n/).slice(-25).join('\n');
}

async function removeNodeModules(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return;
    throw error;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.name === 'node_modules') {
      await rm(fullPath, { recursive: true, force: true });
    } else {
      await removeNodeModules(fullPath);
    }
  }
}

async function copyWorkspaceManifests(fixtureRoot) {
  for (const group of ['apps', 'packages']) {
    const entries = await readdir(path.join(root, group), { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      try {
        const manifest = await readFile(path.join(root, group, entry.name, 'package.json'));
        const targetDirectory = path.join(fixtureRoot, group, entry.name);
        await mkdir(targetDirectory, { recursive: true });
        await writeFile(path.join(targetDirectory, 'package.json'), manifest);
      } catch (error) {
        if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
          throw error;
        }
      }
    }
  }

  for (const file of ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', '.npmrc']) {
    await writeFile(path.join(fixtureRoot, file), await readFile(path.join(root, file)));
  }
}

export async function verifyPnpmCache() {
  const fixtureRoot = await mkdtemp(path.join(tmpdir(), 'orvynd-pnpm-cache-'));
  const storeDirectory = path.join(fixtureRoot, '.pnpm-store');
  const result = {
    status: 'FAIL',
    cacheScope: 'pnpm content-addressable store only; node_modules is rebuilt',
  };

  try {
    await copyWorkspaceManifests(fixtureRoot);
    const lockfilePath = path.join(fixtureRoot, 'pnpm-lock.yaml');
    const lockfileHashBefore = digest(await readFile(lockfilePath, 'utf8'));
    const installArguments = ['install', '--frozen-lockfile', '--ignore-scripts', '--store-dir', storeDirectory];

    const cold = runPnpm([...installArguments, '--prefer-offline'], fixtureRoot);
    result.coldInstall = {
      status: cold.status === 0 ? 'PASS' : 'FAIL',
      exitCode: cold.status,
      purpose: 'populate an empty lockfile-keyed store',
    };
    if (cold.status !== 0) {
      result.coldInstall.outputTail = tail(cold);
      return result;
    }

    await removeNodeModules(fixtureRoot);
    result.nodeModulesRemovedBeforeWarmInstall = true;

    const warm = runPnpm([...installArguments, '--offline'], fixtureRoot);
    result.warmOfflineInstall = {
      status: warm.status === 0 ? 'PASS' : 'FAIL',
      exitCode: warm.status,
      purpose: 'rebuild node_modules using only the saved store and lockfile',
    };
    if (warm.status !== 0) {
      result.warmOfflineInstall.outputTail = tail(warm);
      return result;
    }

    const lockfileHashAfter = digest(await readFile(lockfilePath, 'utf8'));
    result.lockfile = {
      sha256Before: lockfileHashBefore,
      sha256After: lockfileHashAfter,
      unchanged: lockfileHashBefore === lockfileHashAfter,
    };
    result.status = result.lockfile.unchanged ? 'PASS' : 'FAIL';
    return result;
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : null;
if (invokedPath === import.meta.url) {
  const result = await verifyPnpmCache();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.status !== 'PASS') {
    process.exitCode = 1;
  }
}
