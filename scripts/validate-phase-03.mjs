import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { scanWorkspace } from './check-secrets.mjs';
import { verifyCiConfig } from './verify-ci-config.mjs';
import { verifyPnpmCache } from './verify-pnpm-cache.mjs';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const evidenceDirectory = path.join(root, 'docs', 'phase-evidence', 'phase-03');
const outputPath = path.join(evidenceDirectory, 'phase-03-validation.json');
const cleanInstall = process.argv.includes('--clean-install');
const windows = process.platform === 'win32';
const steps = [];
const failures = [];

await mkdir(evidenceDirectory, { recursive: true });

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

function run(name, command, args, options = {}) {
  const started = Date.now();
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, CI: '1', FORCE_COLOR: '0' },
    maxBuffer: 32 * 1024 * 1024,
    timeout: 900_000,
    ...options,
  });
  const step = {
    name,
    command: [command, ...args].join(' '),
    status: result.status === 0 ? 'PASS' : 'FAIL',
    exitCode: result.status ?? 1,
    durationMs: Date.now() - started,
  };
  steps.push(step);
  if (result.status !== 0) {
    step.stdoutTail = (result.stdout ?? '').split(/\r?\n/).slice(-35).join('\n');
    step.stderrTail = (result.stderr ?? '').split(/\r?\n/).slice(-35).join('\n');
    failures.push(`${name} failed with exit code ${result.status}`);
  }
  return { ...step, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

function runPnpm(name, args) {
  const pnpmScript = process.env.npm_execpath;
  if (pnpmScript && /pnpm/i.test(pnpmScript)) {
    return run(name, process.execPath, [pnpmScript, ...args]);
  }
  if (windows) {
    return run(name, process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', 'pnpm', ...args]);
  }
  return run(name, 'pnpm', args);
}

function parseJson(result, label) {
  try {
    return JSON.parse(result.stdout);
  } catch {
    failures.push(`${label} did not produce valid JSON`);
    return null;
  }
}

const lockfilePath = path.join(root, 'pnpm-lock.yaml');
const lockfileHashBefore = sha256(await readFile(lockfilePath, 'utf8'));

if (cleanInstall) {
  runPnpm('clean workspace', ['--silent', 'clean']);
  runPnpm('clean frozen-lockfile install', ['install', '--frozen-lockfile']);
}

const ciConfig = await verifyCiConfig(root);
if (ciConfig.status !== 'PASS') {
  failures.push('CI configuration contract failed');
}

const secretScan = await scanWorkspace(root);
if (secretScan.status !== 'PASS') {
  failures.push('workspace secret scan failed');
}

runPnpm('workspace boundaries', ['--silent', 'check:boundaries']);
runPnpm('CI configuration and negative gates', ['--silent', 'test:ci']);
runPnpm('format check', ['--silent', 'format:check']);
runPnpm('lint', ['--silent', 'lint']);
runPnpm('typecheck', ['--silent', 'typecheck']);
runPnpm('all unit and boundary tests', ['--silent', 'test']);
runPnpm('production build', ['--silent', 'build']);

const smokeDirectory = path.join(evidenceDirectory, 'smoke');
run('runtime smoke', windows ? 'pwsh' : 'pwsh', [
  '-NoProfile',
  '-File',
  'scripts/smoke-foundation.ps1',
  '-OutputDirectory',
  smokeDirectory,
]);

let smokeResult = null;
try {
  smokeResult = JSON.parse(await readFile(path.join(smokeDirectory, 'smoke-result.json'), 'utf8'));
  if (smokeResult.status !== 'PASS' || smokeResult.processesStopped !== true) {
    failures.push('runtime smoke did not pass with complete process cleanup');
  }
} catch {
  failures.push('runtime smoke evidence is missing or invalid');
}

const auditRun = runPnpm('dependency vulnerability audit', ['audit', '--audit-level', 'high', '--json']);
const audit = auditRun.status === 'PASS' ? parseJson(auditRun, 'dependency audit') : null;

const cache = await verifyPnpmCache();
if (cache.status !== 'PASS') {
  failures.push('isolated pnpm cache round-trip failed');
}

const actionlintImage = 'rhysd/actionlint@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667';
const actionlint = run('workflow syntax validation', 'docker', [
  'run',
  '--rm',
  '-v',
  `${root}:/repo`,
  '-w',
  '/repo',
  actionlintImage,
  '-color',
]);
const actionlintResult = {
  status: actionlint.status,
  image: actionlintImage,
  output: `${actionlint.stdout}${actionlint.stderr}`.trim(),
};
await writeFile(
  path.join(evidenceDirectory, 'actionlint.json'),
  `${JSON.stringify(actionlintResult, null, 2)}\n`,
  'utf8',
);

const planValidationPath = path.join(evidenceDirectory, 'plan-baseline-validation.json');
const planValidation = run('plan and documentation regression', windows ? 'pwsh' : 'pwsh', [
  '-NoProfile',
  '-File',
  'scripts/validate-plan-baseline.ps1',
  '-JsonPath',
  planValidationPath,
]);
let planResult = null;
try {
  planResult = JSON.parse(await readFile(planValidationPath, 'utf8'));
  if (planResult.Status !== 'PASS') {
    failures.push('plan baseline validation did not pass');
  }
} catch {
  if (planValidation.status !== 'PASS') {
    failures.push('plan baseline validation output is missing or invalid');
  }
}

const lockfileHashAfter = sha256(await readFile(lockfilePath, 'utf8'));
if (lockfileHashBefore !== lockfileHashAfter) {
  failures.push('pnpm-lock.yaml changed during validation');
}

const requiredArtifacts = [
  '.github/workflows/ci.yml',
  '.github/workflows/codeql.yml',
  '.github/branch-protection.json',
  '.github/dependabot.yml',
  '.prettierrc.json',
  '.prettierignore',
  'scripts/verify-ci-config.mjs',
  'scripts/check-secrets.mjs',
  'scripts/verify-pnpm-cache.mjs',
  'scripts/apply-branch-protection.ps1',
  'scripts/prove-github-ci-gates.ps1',
  'apps/web/.next/BUILD_ID',
  'apps/admin/.next/BUILD_ID',
  'apps/api/dist/public-main.js',
  'apps/api/dist/admin-main.js',
  'apps/worker/dist/main.js',
  'pnpm-lock.yaml',
];
const artifactChecks = [];
for (const relative of requiredArtifacts) {
  try {
    await readFile(path.join(root, relative));
    artifactChecks.push({ path: relative, exists: true });
  } catch {
    artifactChecks.push({ path: relative, exists: false });
    failures.push(`missing required artifact: ${relative}`);
  }
}

const result = {
  status: failures.length === 0 ? 'PASS_LOCAL' : 'FAIL',
  timestampUtc: new Date().toISOString(),
  cleanInstall,
  runtime: {
    node: process.version,
  },
  steps,
  ciConfiguration: ciConfig,
  secretScan,
  cache,
  actionlint: actionlintResult,
  smoke: smokeResult
    ? {
        status: smokeResult.status,
        processesStopped: smokeResult.processesStopped,
        webStatus: smokeResult.web?.status,
        adminStatus: smokeResult.admin?.status,
        workerRunning: smokeResult.worker?.running,
      }
    : null,
  planBaseline: planResult,
  audit,
  lockfile: {
    sha256Before: lockfileHashBefore,
    sha256After: lockfileHashAfter,
    unchanged: lockfileHashBefore === lockfileHashAfter,
  },
  artifactChecks,
  remoteVerification: {
    status: 'PENDING_MANUAL_GITHUB',
    reason: 'No GitHub remote or authenticated GitHub CLI is available in the local environment.',
    requiredAfterSetup: [
      'Run CI on a pull request with deliberate lint, type and test failures.',
      'Confirm all three failures block merge through required status checks.',
      'Confirm the quality job restores the exact lockfile-keyed pnpm cache and installs offline.',
      'Apply .github/branch-protection.json and verify administrator bypass is disabled.',
    ],
  },
  failures,
};

await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
if (failures.length > 0) {
  process.exitCode = 1;
}
