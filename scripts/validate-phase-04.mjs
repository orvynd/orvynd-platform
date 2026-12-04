import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { scanWorkspace } from './check-secrets.mjs';
import { verifySecurityArchitecture } from './verify-security-architecture.mjs';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const evidenceDirectory = path.join(root, 'docs', 'phase-evidence', 'phase-04');
const outputPath = path.join(evidenceDirectory, 'phase-04-validation.json');
const windows = process.platform === 'win32';
const steps = [];
const failures = [];

await mkdir(evidenceDirectory, { recursive: true });
try {
  await writeFile(outputPath, '{"status":"IN_PROGRESS"}\n', { encoding: 'utf8', flag: 'wx' });
} catch {
  // The final result replaces the previous validation output below.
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
    step.stdoutTail = (result.stdout ?? '').split(/\r?\n/).slice(-40).join('\n');
    step.stderrTail = (result.stderr ?? '').split(/\r?\n/).slice(-40).join('\n');
    failures.push(`${name} failed with exit code ${result.status}`);
  }
  return step;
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

runPnpm('workspace boundaries', ['--silent', 'check:boundaries']);
runPnpm('security architecture and negative tests', ['--silent', 'test:security']);
runPnpm('CI configuration and security regression', ['--silent', 'test:ci']);
runPnpm('format check', ['--silent', 'format:check']);
runPnpm('lint', ['--silent', 'lint']);
runPnpm('typecheck', ['--silent', 'typecheck']);
runPnpm('all unit and boundary tests', ['--silent', 'test']);
runPnpm('production build', ['--silent', 'build']);

const security = await verifySecurityArchitecture(root);
if (security.status !== 'PASS') failures.push('security architecture validation failed');

const secretScan = await scanWorkspace(root);
if (secretScan.status !== 'PASS') failures.push('workspace secret scan failed');

const planValidationPath = path.join(evidenceDirectory, 'plan-baseline-validation.json');
run('plan and documentation regression', 'pwsh', [
  '-NoProfile',
  '-File',
  'scripts/validate-plan-baseline.ps1',
  '-JsonPath',
  planValidationPath,
]);
let planBaseline = null;
try {
  planBaseline = JSON.parse(await readFile(planValidationPath, 'utf8'));
  if (planBaseline.Status !== 'PASS') failures.push('plan baseline validation did not pass');
} catch {
  failures.push('plan baseline validation output is missing or invalid');
}

const requiredArtifacts = [
  'docs/security/threat-model.md',
  'docs/security/security-decisions.json',
  'docs/security/adr/README.md',
  'docs/security/adr/ADR-002-runtime-isolation.md',
  'docs/security/adr/ADR-004-private-admin-tls.md',
  'docs/security/adr/ADR-009-safe-runtime-content.md',
  'docs/security/adr/ADR-013-ephemeral-test-environments.md',
  'docs/security/adr/ADR-015-secret-lifecycle.md',
  'docs/security/adr/ADR-016-incident-response.md',
  'scripts/verify-security-architecture.mjs',
  'scripts/tests/security-architecture.test.mjs',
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
  status: failures.length === 0 ? 'PASS' : 'FAIL',
  timestampUtc: new Date().toISOString(),
  scope: 'Faz 04 threat model, security ADRs and architecture regression checks',
  productionImpact: 'none',
  steps,
  security: {
    status: security.status,
    counts: security.counts,
    checks: security.checks.length,
    violations: security.violations,
  },
  secretScan: {
    status: secretScan.status,
    filesScanned: secretScan.filesScanned,
    findings: secretScan.findings,
  },
  planBaseline,
  artifactChecks,
  failures,
};

await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
if (failures.length > 0) process.exitCode = 1;
