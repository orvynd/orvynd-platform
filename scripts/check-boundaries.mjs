import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import ts from 'typescript';

import {
  isEntryImportAllowed,
  isExternalDependencyForbidden,
  isInternalDependencyAllowed,
  requiredWorkspaces,
  workspaceRules,
} from './lib/boundary-rules.mjs';

const sourceExtensions = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs']);

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

async function collectFiles(directory) {
  const result = [];
  let entries;

  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return result;
    }
    throw error;
  }

  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      result.push(...(await collectFiles(fullPath)));
    } else if (entry.isFile() && sourceExtensions.has(path.extname(entry.name))) {
      result.push(fullPath);
    }
  }

  return result;
}

function packageRootFor(packageName) {
  if (packageName === '@orvynd/web') return 'apps/web';
  if (packageName === '@orvynd/admin') return 'apps/admin';
  if (packageName === '@orvynd/api') return 'apps/api';
  if (packageName === '@orvynd/worker') return 'apps/worker';
  return `packages/${packageName.slice('@orvynd/'.length)}`;
}

function isInside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function importedSpecifiers(filePath, sourceText) {
  const scriptKind = filePath.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : filePath.endsWith('.js') || filePath.endsWith('.mjs')
      ? ts.ScriptKind.JS
      : ts.ScriptKind.TS;
  const source = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, scriptKind);
  const specifiers = [];

  function add(node) {
    if (node && ts.isStringLiteral(node)) {
      specifiers.push(node.text);
    }
  }

  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      add(node.moduleSpecifier);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(node.moduleReference.expression);
    } else if (ts.isCallExpression(node)) {
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if (isDynamicImport || isRequire) {
        add(node.arguments[0]);
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(source);
  return specifiers;
}

function entryFor(relativeFile) {
  const normalized = relativeFile.replaceAll('\\', '/');
  if (normalized === 'src/public-main.ts' || normalized.startsWith('src/public/')) return 'public';
  if (normalized === 'src/admin-main.ts' || normalized.startsWith('src/admin/')) return 'admin';
  return null;
}

function findCycles(graph) {
  const cycles = [];
  const visiting = new Set();
  const visited = new Set();
  const stack = [];

  function visit(node) {
    if (visiting.has(node)) {
      const start = stack.indexOf(node);
      cycles.push([...stack.slice(start), node].join(' -> '));
      return;
    }
    if (visited.has(node)) return;

    visiting.add(node);
    stack.push(node);
    for (const dependency of graph.get(node) ?? []) {
      visit(dependency);
    }
    stack.pop();
    visiting.delete(node);
    visited.add(node);
  }

  for (const node of graph.keys()) {
    visit(node);
  }

  return cycles;
}

export async function runBoundaryCheck(rootDir = path.resolve(fileURLToPath(new URL('..', import.meta.url)))) {
  const violations = [];
  const workspacePackages = new Map();

  for (const group of ['apps', 'packages']) {
    const groupPath = path.join(rootDir, group);
    const entries = await readdir(groupPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const directory = path.join(groupPath, entry.name);
      const manifestPath = path.join(directory, 'package.json');
      try {
        const manifest = await readJson(manifestPath);
        workspacePackages.set(manifest.name, { directory, manifest });
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
          continue;
        }
        throw error;
      }
    }
  }

  for (const required of requiredWorkspaces) {
    if (!workspacePackages.has(required)) {
      violations.push({ code: 'missing-workspace', workspace: required });
    }
  }

  for (const workspaceName of workspacePackages.keys()) {
    if (!workspaceRules[workspaceName]) {
      violations.push({ code: 'unknown-workspace-rule', workspace: workspaceName });
    }
  }

  const graph = new Map();

  for (const [workspaceName, workspace] of workspacePackages) {
    const { directory, manifest } = workspace;
    const expectedDirectory = path.join(rootDir, packageRootFor(workspaceName));
    if (path.resolve(directory) !== path.resolve(expectedDirectory)) {
      violations.push({
        code: 'unexpected-workspace-location',
        workspace: workspaceName,
        actual: directory,
        expected: expectedDirectory,
      });
    }

    const dependencies = manifest.dependencies ?? {};
    const devDependencies = manifest.devDependencies ?? {};
    const allInternal = new Set();

    for (const [dependencyName, version] of Object.entries({ ...dependencies, ...devDependencies })) {
      if (!dependencyName.startsWith('@orvynd/')) continue;
      allInternal.add(dependencyName);

      if (!workspacePackages.has(dependencyName)) {
        violations.push({ code: 'missing-internal-package', workspace: workspaceName, dependency: dependencyName });
      }
      if (!isInternalDependencyAllowed(workspaceName, dependencyName)) {
        violations.push({
          code: 'forbidden-internal-dependency',
          workspace: workspaceName,
          dependency: dependencyName,
        });
      }
      if (typeof version !== 'string') {
        violations.push({ code: 'invalid-dependency-version', workspace: workspaceName, dependency: dependencyName });
      }
    }

    graph.set(workspaceName, [...allInternal]);

    const sourceRoots = ['src', 'app'].map((name) => path.join(directory, name));
    const sourceFiles = (await Promise.all(sourceRoots.map((sourceRoot) => collectFiles(sourceRoot)))).flat();

    for (const filePath of sourceFiles) {
      const relativeFile = path.relative(directory, filePath);
      const sourceText = await readFile(filePath, 'utf8');
      const entry = workspaceName === '@orvynd/api' ? entryFor(relativeFile) : null;

      for (const specifier of importedSpecifiers(filePath, sourceText)) {
        if (specifier.startsWith('.') || path.isAbsolute(specifier)) {
          const resolved = path.resolve(path.dirname(filePath), specifier);
          if (!isInside(directory, resolved)) {
            violations.push({
              code: 'relative-import-escapes-workspace',
              workspace: workspaceName,
              file: relativeFile,
              specifier,
            });
          }
        }

        if (entry && !isEntryImportAllowed(entry, specifier)) {
          violations.push({
            code: 'runtime-entry-cross-import',
            workspace: workspaceName,
            entry,
            file: relativeFile,
            specifier,
          });
        }

        if (specifier.startsWith('@orvynd/')) {
          const dependencyName = specifier.split('/').slice(0, 2).join('/');
          if (!dependencies[dependencyName]) {
            violations.push({
              code: 'undeclared-runtime-dependency',
              workspace: workspaceName,
              file: relativeFile,
              dependency: dependencyName,
            });
          }
          if (!isInternalDependencyAllowed(workspaceName, dependencyName)) {
            violations.push({
              code: 'forbidden-source-dependency',
              workspace: workspaceName,
              file: relativeFile,
              dependency: dependencyName,
            });
          }
        } else if (
          !specifier.startsWith('.') &&
          !path.isAbsolute(specifier) &&
          isExternalDependencyForbidden(workspaceName, specifier)
        ) {
          violations.push({
            code: 'forbidden-external-dependency',
            workspace: workspaceName,
            file: relativeFile,
            dependency: specifier,
          });
        }
      }
    }
  }

  for (const cycle of findCycles(graph)) {
    violations.push({ code: 'workspace-dependency-cycle', cycle });
  }

  const apiDirectory = workspacePackages.get('@orvynd/api')?.directory;
  if (apiDirectory) {
    const publicEntryPath = path.join(apiDirectory, 'src', 'public-main.ts');
    const adminEntryPath = path.join(apiDirectory, 'src', 'admin-main.ts');
    try {
      const [publicEntry, adminEntry] = await Promise.all([
        readFile(publicEntryPath, 'utf8'),
        readFile(adminEntryPath, 'utf8'),
      ]);
      if (!publicEntry.includes('PublicAppModule') || publicEntry.includes('AdminAppModule')) {
        violations.push({ code: 'invalid-public-entry-composition', workspace: '@orvynd/api' });
      }
      if (!adminEntry.includes('AdminAppModule') || adminEntry.includes('PublicAppModule')) {
        violations.push({ code: 'invalid-admin-entry-composition', workspace: '@orvynd/api' });
      }
    } catch {
      violations.push({ code: 'missing-api-entrypoints', workspace: '@orvynd/api' });
    }
  }

  const workerDirectory = workspacePackages.get('@orvynd/worker')?.directory;
  if (workerDirectory) {
    const workerSources = await collectFiles(path.join(workerDirectory, 'src'));
    for (const filePath of workerSources) {
      const text = await readFile(filePath, 'utf8');
      if (/\.listen\s*\(/.test(text)) {
        violations.push({
          code: 'worker-public-http-listener',
          workspace: '@orvynd/worker',
          file: path.relative(workerDirectory, filePath),
        });
      }
    }
  }

  return {
    status: violations.length === 0 ? 'PASS' : 'FAIL',
    workspaceCount: workspacePackages.size,
    workspaces: [...workspacePackages.keys()].sort(),
    violations,
  };
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : null;
if (invokedPath === import.meta.url) {
  const result = await runBoundaryCheck();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.status !== 'PASS') {
    process.exitCode = 1;
  }
}
