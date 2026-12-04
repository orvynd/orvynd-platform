import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { scanWorkspace } from './check-secrets.mjs';
import { verifySecurityArchitecture } from './verify-security-architecture.mjs';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const evidenceDirectory = path.join(root, 'docs', 'phase-evidence', 'phase-05');
const outputPath = path.join(evidenceDirectory, 'phase-05-validation.json');
const windows = process.platform === 'win32';
const steps = [];
const failures = [];

await mkdir(evidenceDirectory, { recursive: true });
try {
  await writeFile(outputPath, '{"status":"IN_PROGRESS"}\n', {
    encoding: 'utf8',
    flag: 'wx',
  });
} catch {
  // The final result replaces the previous validation output below.
}

function run(name, command, args, options = {}) {
  const started = Date.now();
  // Run from the repository root; avoid passing an import-derived absolute path
  // through process-spawn options (CodeQL treats it as shell-controlled input).
  const result = spawnSync(command, args, {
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
  if (windows) {
    return run(name, 'cmd.exe', ['/d', '/s', '/c', 'pnpm', ...args]);
  }
  return run(name, 'pnpm', args);
}

runPnpm('workspace boundaries', ['--silent', 'check:boundaries']);
runPnpm('security architecture and host-hardening tests', ['--silent', 'test:security']);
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

const planValidationRelativePath = 'docs/phase-evidence/phase-05/plan-baseline-validation.json';
const planValidationPath = path.join(root, planValidationRelativePath);
run('plan and documentation regression', 'pwsh', [
  '-NoProfile',
  '-File',
  'scripts/validate-plan-baseline.ps1',
  '-JsonPath',
  planValidationRelativePath,
]);
let planBaseline = null;
try {
  planBaseline = JSON.parse(await readFile(planValidationPath, 'utf8'));
  if (planBaseline.Status !== 'PASS') failures.push('plan baseline validation did not pass');
} catch {
  failures.push('plan baseline validation output is missing or invalid');
}

const requiredArtifacts = [
  '.prettierignore',
  'infra/scripts/phase05-hardening.sh',
  'infra/scripts/vds-phase05-preflight.sh',
  'scripts/tests/phase05-hardening.test.mjs',
  'docs/runbooks/phase05-host-hardening.md',
  'docs/phase-evidence/phase-05/phase-05.md',
  'docs/phase-evidence/phase-05/remote-acceptance.json',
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

let remote = null;
try {
  remote = JSON.parse(await readFile(path.join(evidenceDirectory, 'remote-acceptance.json'), 'utf8'));
} catch {
  failures.push('remote acceptance evidence is missing or invalid');
}

function requireEvidence(name, condition) {
  if (!condition) failures.push(`remote acceptance: ${name}`);
}

if (remote) {
  requireEvidence('overall PASS', remote.status === 'PASS');
  requireEvidence('no recorded failures', Array.isArray(remote.failures) && remote.failures.length === 0);
  requireEvidence(
    'Tailscale running with expected identity and tag',
    remote.tailscale?.backendState === 'Running' &&
      remote.tailscale?.online === true &&
      remote.tailscale?.tags?.includes('tag:orvynd-vds') &&
      remote.host?.tailscaleIpv4 === '100.77.39.120',
  );
  requireEvidence(
    'Tailscale SSH and route acceptance disabled',
    remote.tailscale?.runSsh === false && remote.tailscale?.acceptRoutes === false,
  );
  requireEvidence('bootstrap credential not persisted', remote.tailscale?.bootstrap?.authKeyFileRemaining === false);
  requireEvidence(
    'non-root Tailscale SSH and sudo',
    remote.adminAccess?.tailscaleSsh === 'PASS' &&
      remote.adminAccess?.passwordlessSudo === 'PASS' &&
      remote.adminAccess?.publicSsh === 'BLOCKED',
  );
  requireEvidence(
    'sshd effective hardening',
    remote.sshEffective?.permitrootlogin === 'no' &&
      remote.sshEffective?.passwordauthentication === 'no' &&
      remote.sshEffective?.kbdinteractiveauthentication === 'no' &&
      remote.sshEffective?.pubkeyauthentication === 'yes' &&
      remote.sshEffective?.authenticationMethods === 'publickey' &&
      remote.sshEffective?.allowusers === 'orvynd',
  );
  requireEvidence(
    'firewall default deny and no public fallback',
    remote.firewall?.status === 'active' &&
      remote.firewall?.defaultIncoming === 'deny' &&
      remote.firewall?.publicAdminHttpFallback === false,
  );
  requireEvidence(
    'public and privileged negative tests',
    remote.negativeTests?.rootOverTailscale === 'BLOCKED' &&
      remote.negativeTests?.passwordOnlyAuthentication === 'BLOCKED' &&
      remote.negativeTests?.publicTcp22 === 'BLOCKED' &&
      remote.negativeTests?.publicTcp80 === 'BLOCKED' &&
      remote.negativeTests?.publicTcp443 === 'BLOCKED' &&
      remote.negativeTests?.publicTcp25577 === 'BLOCKED',
  );
  requireEvidence(
    'provider console verified without recorded credential',
    remote.providerConsole?.status === 'PASS' && remote.providerConsole?.credentialRecorded === false,
  );
  requireEvidence(
    'reboot acceptance',
    remote.reboot?.performed === true &&
      remote.reboot?.tailscaleSshAfterReboot === 'PASS' &&
      remote.reboot?.sudoAfterReboot === 'PASS' &&
      remote.reboot?.tailscaledEnabledAndActive === true &&
      remote.reboot?.sshSocketEnabledAndActive === true &&
      remote.reboot?.tailscaleIdentityPreserved === true &&
      remote.reboot?.ufwActiveAfterReboot === true &&
      remote.reboot?.publicPortsBlockedAfterReboot === true,
  );
  const containers = Array.isArray(remote.reboot?.oldWorkloadContainers) ? remote.reboot.oldWorkloadContainers : [];
  requireEvidence(
    'all old workload containers healthy after reboot',
    containers.length === 5 &&
      containers.every(
        (container) => container.restartPolicy === 'unless-stopped' && container.postRebootHealth === 'healthy',
      ),
  );
  requireEvidence(
    'old workload not mutated or decommissioned',
    remote.oldWorkload?.mutated === false &&
      remote.oldWorkload?.decommissioned === false &&
      remote.oldWorkload?.dockerSystemPruneUsed === false,
  );
  requireEvidence(
    'no persistent application secret or private material recorded',
    remote.secrets?.persistentApplicationSecretAdded === false &&
      remote.secrets?.cloudflareDnsTokenAdded === false &&
      remote.secrets?.privateKeyMaterialRecorded === false &&
      remote.secrets?.authKeyMaterialRecorded === false &&
      remote.secrets?.rootPasswordRecorded === false,
  );
  const serialized = JSON.stringify(remote);
  requireEvidence(
    'remote evidence contains no auth URL or private key material',
    !/tskey-|login\.tailscale\.com\/a\/|BEGIN [A-Z ]*PRIVATE KEY/.test(serialized),
  );
}

const result = {
  status: failures.length === 0 ? 'PASS' : 'FAIL',
  timestampUtc: new Date().toISOString(),
  scope: 'Faz 05 Tailscale, non-root SSH, baseline host firewall and reboot acceptance',
  productionImpact: 'controlled Tailscale/SSH/UFW hardening; old workload preserved',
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
  remoteAcceptance: remote
    ? {
        status: remote.status,
        tailscale: remote.tailscale?.backendState,
        tags: remote.tailscale?.tags,
        runSsh: remote.tailscale?.runSsh,
        publicSsh: remote.adminAccess?.publicSsh,
        firewall: remote.firewall?.status,
        providerConsole: remote.providerConsole?.status,
        reboot: remote.reboot?.performed,
        oldWorkloadContainers: remote.reboot?.oldWorkloadContainers?.length,
      }
    : null,
  artifactChecks,
  failures,
};

await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
if (failures.length > 0) process.exitCode = 1;
