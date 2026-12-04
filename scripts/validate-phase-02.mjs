import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const evidenceDirectory = path.join(root, 'docs', 'phase-evidence', 'phase-02');
const outputPath = path.join(evidenceDirectory, 'phase-02-validation.json');
const cleanInstall = process.argv.includes('--clean-install');
const windows = process.platform === 'win32';
const pnpm = windows ? 'pnpm.cmd' : 'pnpm';
const command = windows ? (process.env.ComSpec ?? 'cmd.exe') : pnpm;
const steps = [];
const failures = [];

function run(name, args, options = {}) {
  const started = Date.now();
  const commandArgs = windows ? ['/d', '/s', '/c', pnpm, ...args] : args;
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, FORCE_COLOR: '0' },
    maxBuffer: 32 * 1024 * 1024,
    timeout: 600_000,
    ...options,
  });
  const durationMs = Date.now() - started;
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  const exitCode = result.status ?? (result.error ? 1 : 0);
  const step = {
    name,
    command: `pnpm ${args.join(' ')}`,
    status: exitCode === 0 ? 'PASS' : 'FAIL',
    exitCode,
    durationMs,
    ...(result.error ? { spawnError: String(result.error) } : {}),
  };
  steps.push(step);

  if (exitCode !== 0) {
    step.stdoutTail = stdout.split(/\r?\n/).slice(-30).join('\n');
    step.stderrTail = stderr.split(/\r?\n/).slice(-30).join('\n');
    failures.push(`${name} failed with exit code ${exitCode}`);
  }

  return { ...step, stdout, stderr };
}

function parseJsonOutput(step, label) {
  try {
    return JSON.parse(step.stdout);
  } catch {
    failures.push(`${label} did not produce valid JSON`);
    return null;
  }
}

let boundaryResult = null;
let auditResult = null;

if (cleanInstall) {
  run('clean workspace', ['--silent', 'clean']);
  run('clean frozen-lockfile install', ['install', '--frozen-lockfile']);
}

const boundaries = run('workspace boundaries', ['--silent', 'check:boundaries']);
if (boundaries.status === 'PASS') {
  boundaryResult = parseJsonOutput(boundaries, 'boundary check');
  if (boundaryResult?.status !== 'PASS') {
    failures.push('workspace boundary check reported violations');
  }
}

run('production build', ['--silent', 'build']);
run('lint', ['--silent', 'lint']);
run('typecheck', ['--silent', 'typecheck']);
run('unit and boundary tests', ['--silent', 'test']);
const smoke = run('runtime smoke', ['--silent', 'smoke:foundation']);

const audit = run('dependency audit', ['audit', '--audit-level', 'high', '--json']);
if (audit.status === 'PASS') {
  auditResult = parseJsonOutput(audit, 'dependency audit');
}

const requiredArtifacts = [
  'apps/web/.next/BUILD_ID',
  'apps/admin/.next/BUILD_ID',
  'apps/api/dist/public-main.js',
  'apps/api/dist/admin-main.js',
  'apps/worker/dist/main.js',
  'packages/core/dist/index.js',
  'packages/database/dist/index.js',
  'packages/contracts/dist/index.js',
  'packages/ui/dist/index.js',
  'packages/content/dist/index.js',
  'packages/i18n/dist/index.js',
  'pnpm-lock.yaml',
];
const artifactChecks = [];
for (const relative of requiredArtifacts) {
  try {
    await readFile(path.join(root, relative));
    artifactChecks.push({ path: relative, exists: true });
  } catch {
    artifactChecks.push({ path: relative, exists: false });
    failures.push(`missing build artifact: ${relative}`);
  }
}

let smokeResult = null;
try {
  smokeResult = JSON.parse(await readFile(path.join(evidenceDirectory, 'smoke', 'smoke-result.json'), 'utf8'));
  if (smokeResult.status !== 'PASS' || smokeResult.processesStopped !== true) {
    failures.push('runtime smoke result is not PASS with all processes stopped');
  }
  if (smoke.stdout.trim() === '') {
    failures.push('runtime smoke produced no output');
  }
} catch {
  failures.push('runtime smoke result is missing or invalid');
}

const packageExpectations = {
  '@orvynd/web': { forbidden: ['@orvynd/database', '@orvynd/ui', '@nestjs/core', 'bullmq'] },
  '@orvynd/admin': { forbidden: ['@orvynd/database', '@orvynd/ui', '@nestjs/core', 'bullmq'] },
  '@orvynd/api': { forbidden: ['@orvynd/ui', 'next', 'react', 'react-dom'] },
  '@orvynd/worker': { forbidden: ['@orvynd/ui', '@nestjs/platform-express', 'next', 'react', 'react-dom'] },
};
const manifestChecks = [];
for (const [workspace, expectation] of Object.entries(packageExpectations)) {
  const directory =
    workspace === '@orvynd/web'
      ? 'apps/web'
      : workspace === '@orvynd/admin'
        ? 'apps/admin'
        : workspace === '@orvynd/api'
          ? 'apps/api'
          : 'apps/worker';
  const manifest = JSON.parse(await readFile(path.join(root, directory, 'package.json'), 'utf8'));
  const declared = new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
  ]);
  const found = expectation.forbidden.filter((dependency) => declared.has(dependency));
  manifestChecks.push({ workspace, forbiddenDependenciesFound: found });
  if (found.length > 0) {
    failures.push(`${workspace} declares forbidden dependencies: ${found.join(', ')}`);
  }
}

const result = {
  status: failures.length === 0 ? 'PASS' : 'FAIL',
  timestampUtc: new Date().toISOString(),
  cleanInstall,
  runtime: {
    node: process.version,
  },
  steps,
  workspaceBoundaries: boundaryResult,
  artifactChecks,
  manifestChecks,
  smoke: smokeResult
    ? {
        status: smokeResult.status,
        processesStopped: smokeResult.processesStopped,
        webStatus: smokeResult.web?.status,
        adminStatus: smokeResult.admin?.status,
        publicApiLog: smokeResult.publicApi?.log?.includes('Public API listening') === true,
        adminApiLog: smokeResult.adminApi?.log?.includes('Admin API listening') === true,
        workerRunning: smokeResult.worker?.running,
      }
    : null,
  audit: auditResult,
  failures,
};

await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
if (failures.length > 0) {
  process.exitCode = 1;
}
