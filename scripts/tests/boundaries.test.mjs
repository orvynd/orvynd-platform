import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { runBoundaryCheck } from '../check-boundaries.mjs';
import {
  isEntryImportAllowed,
  isExternalDependencyForbidden,
  isInternalDependencyAllowed,
  requiredWorkspaces,
} from '../lib/boundary-rules.mjs';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

test('workspace boundary graph is valid', async () => {
  const result = await runBoundaryCheck(root);
  assert.equal(result.status, 'PASS', JSON.stringify(result.violations, null, 2));
  assert.equal(result.workspaceCount, requiredWorkspaces.length);
  assert.deepEqual(result.violations, []);
});

test('public and admin applications cannot acquire database or Nest runtime dependencies', () => {
  for (const app of ['@orvynd/web', '@orvynd/admin']) {
    assert.equal(isInternalDependencyAllowed(app, '@orvynd/database'), false);
    assert.equal(isExternalDependencyForbidden(app, '@nestjs/core'), true);
    assert.equal(isExternalDependencyForbidden(app, 'bullmq'), true);
  }
});

test('worker cannot acquire public UI or HTTP server dependencies', () => {
  assert.equal(isInternalDependencyAllowed('@orvynd/worker', '@orvynd/ui'), false);
  assert.equal(isExternalDependencyForbidden('@orvynd/worker', 'next'), true);
  assert.equal(isExternalDependencyForbidden('@orvynd/worker', '@nestjs/platform-express'), true);
});

test('api cannot acquire Next.js UI dependencies', () => {
  assert.equal(isInternalDependencyAllowed('@orvynd/api', '@orvynd/ui'), false);
  assert.equal(isExternalDependencyForbidden('@orvynd/api', 'next'), true);
  assert.equal(isExternalDependencyForbidden('@orvynd/api', 'react'), true);
});

test('public and admin entrypoints reject cross-entry imports', () => {
  assert.equal(isEntryImportAllowed('public', '../admin/admin-app.module.js'), false);
  assert.equal(isEntryImportAllowed('admin', '../public/public-app.module.js'), false);
  assert.equal(isEntryImportAllowed('public', './public/public-app.module.js'), true);
  assert.equal(isEntryImportAllowed('admin', './admin/admin-app.module.js'), true);
});

test('scanner rejects undeclared, forbidden and cross-entry imports in a fixture', async () => {
  const fixtureRoot = await mkdtemp(path.join(root, '.tmp-boundary-'));
  const directoryFor = (name) => {
    if (name === '@orvynd/web') return path.join(fixtureRoot, 'apps', 'web');
    if (name === '@orvynd/admin') return path.join(fixtureRoot, 'apps', 'admin');
    if (name === '@orvynd/api') return path.join(fixtureRoot, 'apps', 'api');
    if (name === '@orvynd/worker') return path.join(fixtureRoot, 'apps', 'worker');
    return path.join(fixtureRoot, 'packages', name.slice('@orvynd/'.length));
  };

  try {
    for (const name of requiredWorkspaces) {
      const directory = directoryFor(name);
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, 'package.json'), JSON.stringify({ name, version: '0.0.0', private: true }));
    }

    const webDirectory = directoryFor('@orvynd/web');
    await mkdir(path.join(webDirectory, 'app'), { recursive: true });
    await writeFile(path.join(webDirectory, 'app', 'page.ts'), "import '@orvynd/database';\n");
    await writeFile(
      path.join(webDirectory, 'package.json'),
      JSON.stringify({
        name: '@orvynd/web',
        version: '0.0.0',
        private: true,
        dependencies: { '@orvynd/database': 'workspace:*' },
      }),
    );

    const apiDirectory = directoryFor('@orvynd/api');
    await mkdir(path.join(apiDirectory, 'src', 'public'), { recursive: true });
    await mkdir(path.join(apiDirectory, 'src', 'admin'), { recursive: true });
    await writeFile(
      path.join(apiDirectory, 'src', 'public', 'public-app.module.ts'),
      'export class PublicAppModule {}\n',
    );
    await writeFile(path.join(apiDirectory, 'src', 'admin', 'admin-app.module.ts'), 'export class AdminAppModule {}\n');
    await writeFile(
      path.join(apiDirectory, 'src', 'public-main.ts'),
      "import { AdminAppModule } from '../admin/admin-app.module.js';\nexport { AdminAppModule };\n",
    );
    await writeFile(
      path.join(apiDirectory, 'src', 'admin-main.ts'),
      "import { PublicAppModule } from '../public/public-app.module.js';\nexport { PublicAppModule };\n",
    );

    const workerDirectory = directoryFor('@orvynd/worker');
    await mkdir(path.join(workerDirectory, 'src'), { recursive: true });
    await writeFile(path.join(workerDirectory, 'src', 'main.ts'), "import 'next';\nimport '@orvynd/ui';\n");

    const result = await runBoundaryCheck(fixtureRoot);
    const codes = new Set(result.violations.map((violation) => violation.code));

    assert.equal(result.status, 'FAIL');
    assert.equal(codes.has('forbidden-internal-dependency'), true);
    assert.equal(codes.has('undeclared-runtime-dependency'), true);
    assert.equal(codes.has('forbidden-source-dependency'), true);
    assert.equal(codes.has('runtime-entry-cross-import'), true);
    assert.equal(codes.has('invalid-public-entry-composition'), true);
    assert.equal(codes.has('invalid-admin-entry-composition'), true);
    assert.equal(codes.has('forbidden-external-dependency'), true);
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});
