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

async function readJsonEvidence(relativePath) {
  try {
    return JSON.parse(await readFile(path.join(root, relativePath), 'utf8'));
  } catch {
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
  'docs/phase-evidence/phase-03/remote-pr-negative.json',
  'docs/phase-evidence/phase-03/remote-main-acceptance.json',
  'docs/phase-evidence/phase-03/branch-protection.json',
  'docs/phase-evidence/phase-03/repository-settings.json',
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

const remoteNegative = await readJsonEvidence('docs/phase-evidence/phase-03/remote-pr-negative.json');
const remoteMain = await readJsonEvidence('docs/phase-evidence/phase-03/remote-main-acceptance.json');
const branchProtection = await readJsonEvidence('docs/phase-evidence/phase-03/branch-protection.json');
const repositorySettings = await readJsonEvidence('docs/phase-evidence/phase-03/repository-settings.json');
const remoteFailures = [];
const requiredChecks = ['Lockfile and pnpm store', 'Quality gates', 'Dependency review', 'CodeQL SAST'];
const actualChecks = branchProtection?.required_status_checks?.contexts;
const missingChecks = requiredChecks.filter((check) => !Array.isArray(actualChecks) || !actualChecks.includes(check));
const branchProtectionPass =
  missingChecks.length === 0 &&
  branchProtection?.required_status_checks?.strict === true &&
  branchProtection?.enforce_admins?.enabled === true &&
  branchProtection?.allow_force_pushes?.enabled === false &&
  branchProtection?.allow_deletions?.enabled === false &&
  branchProtection?.required_linear_history?.enabled === true &&
  branchProtection?.required_conversation_resolution?.enabled === true;
if (!branchProtectionPass) {
  remoteFailures.push(`branch protection evidence is invalid or missing checks: ${missingChecks.join(', ') || 'none'}`);
}

const expectedNegativeCases = [
  { defect: 'lint', expectedStep: 'Lint' },
  { defect: 'type', expectedStep: 'Typecheck' },
  { defect: 'test', expectedStep: 'Unit and boundary tests' },
];
const negativeCases = expectedNegativeCases.map(({ defect, expectedStep }) => {
  const evidence = Array.isArray(remoteNegative?.cases)
    ? remoteNegative.cases.find((candidate) => candidate.defect === defect)
    : null;
  const pass =
    evidence?.status === 'PASS' &&
    evidence?.mergeStateStatus === 'BLOCKED' &&
    evidence?.qualityConclusion === 'failure' &&
    evidence?.expectedFailedStep === expectedStep &&
    evidence?.exactCacheHit === true &&
    evidence?.offlineCacheInstall === 'success' &&
    typeof evidence?.runUrl === 'string' &&
    evidence.runUrl.startsWith('https://github.com/orvynd/orvynd-platform/actions/runs/');
  if (!pass) {
    remoteFailures.push(`${defect} negative PR did not prove its merge block`);
  }
  return {
    defect,
    status: pass ? 'PASS' : 'FAIL',
    mergeStateStatus: evidence?.mergeStateStatus ?? null,
    expectedFailedStep: expectedStep,
    exactCacheHit: evidence?.exactCacheHit === true,
    offlineCacheInstall: evidence?.offlineCacheInstall ?? null,
    runUrl: evidence?.runUrl ?? null,
  };
});
if (
  remoteNegative?.status !== 'PASS' ||
  !Array.isArray(remoteNegative?.failures) ||
  remoteNegative.failures.length !== 0
) {
  remoteFailures.push('remote negative PR evidence is not PASS');
}

const mainCiJobs = remoteMain?.mergedMain?.ci?.jobs;
const mainQuality = Array.isArray(mainCiJobs) ? mainCiJobs.find((job) => job.name === 'Quality gates') : null;
const mainCacheGate = mainQuality?.steps?.find((step) => step.name === 'Require an exact lockfile cache hit');
const mainOfflineInstall = mainQuality?.steps?.find((step) => step.name === 'Install offline from the verified cache');
const mainSmoke = mainQuality?.steps?.find((step) => step.name === 'Runtime smoke');
const mainAcceptancePass =
  remoteMain?.status === 'PASS' &&
  remoteMain?.forwardFixPullRequest?.state === 'MERGED' &&
  remoteMain?.forwardFixPullRequest?.mergeCommit?.oid === remoteMain?.mergedMain?.headSha &&
  remoteMain?.pullRequestChecks?.ci?.conclusion === 'success' &&
  remoteMain?.pullRequestChecks?.codeql?.conclusion === 'success' &&
  remoteMain?.mergedMain?.ci?.conclusion === 'success' &&
  remoteMain?.mergedMain?.codeql?.conclusion === 'success' &&
  mainQuality?.conclusion === 'success' &&
  mainCacheGate?.conclusion === 'skipped' &&
  mainOfflineInstall?.conclusion === 'success' &&
  mainSmoke?.conclusion === 'success';
if (!mainAcceptancePass) {
  remoteFailures.push('merged main CI/CodeQL or runtime smoke evidence is not PASS');
}

const nativeSecurityPass =
  repositorySettings?.visibility === 'public' &&
  repositorySettings?.default_branch === 'main' &&
  repositorySettings?.security_and_analysis?.secret_scanning?.status === 'enabled' &&
  repositorySettings?.security_and_analysis?.secret_scanning_push_protection?.status === 'enabled' &&
  repositorySettings?.security_and_analysis?.dependabot_security_updates?.status === 'enabled';
if (!nativeSecurityPass) {
  remoteFailures.push('GitHub native secret scanning/push protection settings are not enabled');
}
failures.push(...remoteFailures);

const remoteVerification = {
  status: remoteFailures.length === 0 ? 'PASS' : 'FAIL',
  repository: 'orvynd/orvynd-platform',
  forwardFixPullRequest: remoteMain?.forwardFixPullRequest ?? null,
  branchProtection: {
    status: branchProtectionPass ? 'PASS' : 'FAIL',
    requiredChecks: actualChecks ?? [],
    upToDateRequired: branchProtection?.required_status_checks?.strict === true,
    enforceAdmins: branchProtection?.enforce_admins?.enabled === true,
    forcePushesAllowed: branchProtection?.allow_force_pushes?.enabled === true,
    deletionsAllowed: branchProtection?.allow_deletions?.enabled === true,
  },
  negativePullRequests: {
    status: negativeCases.every((testCase) => testCase.status === 'PASS') ? 'PASS' : 'FAIL',
    cases: negativeCases,
  },
  mergedMain: {
    status: mainAcceptancePass ? 'PASS' : 'FAIL',
    headSha: remoteMain?.mergedMain?.headSha ?? null,
    ciRunUrl: remoteMain?.mergedMain?.ci?.url ?? null,
    codeqlRunUrl: remoteMain?.mergedMain?.codeql?.url ?? null,
    exactCacheHit: mainCacheGate?.conclusion === 'skipped',
    offlineCacheInstall: mainOfflineInstall?.conclusion ?? null,
    runtimeSmoke: mainSmoke?.conclusion ?? null,
  },
  nativeSecurity: {
    status: nativeSecurityPass ? 'PASS' : 'FAIL',
    secretScanning: repositorySettings?.security_and_analysis?.secret_scanning?.status ?? null,
    pushProtection: repositorySettings?.security_and_analysis?.secret_scanning_push_protection?.status ?? null,
    dependabotSecurityUpdates: repositorySettings?.security_and_analysis?.dependabot_security_updates?.status ?? null,
  },
  failures: remoteFailures,
};

const result = {
  status: failures.length === 0 ? 'PASS' : 'FAIL',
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
  remoteVerification,
  failures,
};

await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
if (failures.length > 0) {
  process.exitCode = 1;
}
