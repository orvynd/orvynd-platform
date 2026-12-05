import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { scanWorkspace } from './check-secrets.mjs';
import { verifySecurityArchitecture } from './verify-security-architecture.mjs';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const evidenceDirectory = path.join(root, 'docs', 'phase-evidence', 'phase-06');
const outputPath = path.join(evidenceDirectory, 'phase-06-validation.json');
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

const planValidationRelativePath = 'docs/phase-evidence/phase-06/plan-baseline-validation.json';
run('plan and documentation regression', 'pwsh', [
  '-NoProfile',
  '-File',
  'scripts/validate-plan-baseline.ps1',
  '-JsonPath',
  planValidationRelativePath,
]);
let planBaseline = null;
try {
  planBaseline = JSON.parse(await readFile(path.join(root, planValidationRelativePath), 'utf8'));
  if (planBaseline.Status !== 'PASS') failures.push('plan baseline validation did not pass');
} catch {
  failures.push('plan baseline validation output is missing or invalid');
}

const requiredArtifacts = [
  'infra/scripts/phase06-network.sh',
  'infra/scripts/orvynd-docker-firewall.sh',
  'infra/scripts/orvynd-private-infra-start.sh',
  'infra/caddy-admin/Caddyfile.production',
  'infra/caddy-public/Caddyfile.bootstrap',
  'infra/private-dns/Corefile',
  'infra/systemd/orvynd-docker-firewall-pre.service',
  'infra/systemd/docker.service.d/orvynd-pre-firewall.conf',
  'scripts/tests/phase06-network.test.mjs',
  'docs/runbooks/phase06-docker-private-admin.md',
  'docs/phase-evidence/phase-06/bootstrap-acceptance.json',
  'docs/phase-evidence/phase-06/remote-acceptance.json',
  'docs/phase-evidence/phase-06/phase-06.md',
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

async function readEvidence(name) {
  try {
    return JSON.parse(await readFile(path.join(evidenceDirectory, name), 'utf8'));
  } catch {
    failures.push(`${name} evidence is missing or invalid`);
    return null;
  }
}

const bootstrap = await readEvidence('bootstrap-acceptance.json');
const remote = await readEvidence('remote-acceptance.json');

function requireEvidence(name, condition) {
  if (!condition) failures.push(`remote acceptance: ${name}`);
}

if (bootstrap) {
  requireEvidence('bootstrap overall PASS', bootstrap.status === 'PASS');
  requireEvidence(
    'bootstrap has no recorded failures',
    Array.isArray(bootstrap.failures) && bootstrap.failures.length === 0,
  );
  requireEvidence(
    'pre-Docker firewall survived Docker restart',
    bootstrap.firewall?.preChainSurvivedDockerRestart === true &&
      bootstrap.firewall?.publicDirectOriginDuringPreFirewallTest === 'BLOCKED',
  );
  requireEvidence('bootstrap had no Cloudflare token', bootstrap.secrets?.cloudflareDnsTokenAdded === false);
}

if (remote) {
  requireEvidence('overall PASS', remote.status === 'PASS');
  requireEvidence('no recorded failures', Array.isArray(remote.failures) && remote.failures.length === 0);
  requireEvidence(
    'VDS keeps Tailscale DNS and SSH disabled',
    remote.host?.tailscaleAcceptDns === false && remote.host?.tailscaleRunSsh === false,
  );
  requireEvidence(
    'owner split DNS resolves only the private admin address',
    remote.tailscale?.splitDns?.domain === 'admin.orvynd.com' &&
      remote.tailscale?.splitDns?.resolver === '100.77.39.120' &&
      remote.tailscale?.splitDns?.ownerClientResolution === '100.77.39.120',
  );
  requireEvidence(
    'public and private listeners are explicit and non-wildcard',
    remote.firewall?.wildcardPublish === false && remote.firewall?.wildcardCaddyBind === false,
  );
  requireEvidence(
    'pre-Docker fail-closed boot ordering',
    remote.firewall?.preDockerService === 'active' &&
      remote.firewall?.postDockerService === 'active' &&
      remote.firewall?.dockerStartRequiresPreFirewall === true &&
      remote.reboot?.preFirewallStartedBeforeDocker === true,
  );
  requireEvidence(
    'private DNS is authoritative-only',
    remote.privateDns?.adminOrvyndCom === '100.77.39.120' &&
      remote.privateDns?.recursiveExampleCom === 'REFUSED' &&
      remote.privateDns?.forwarderConfigured === false,
  );
  requireEvidence(
    'real public certificate has exact SAN',
    remote.adminTls?.certificateAuthority === "Let's Encrypt" &&
      remote.adminTls?.subject === 'CN = admin.orvynd.com' &&
      remote.adminTls?.subjectAlternativeNames?.length === 1 &&
      remote.adminTls?.subjectAlternativeNames?.[0] === 'admin.orvynd.com',
  );
  requireEvidence(
    'TLS chain and hostname validation without insecure mode',
    remote.adminTls?.chainVerification === 'PASS' &&
      remote.adminTls?.hostnameVerification === 'PASS' &&
      remote.adminTls?.httpsWithoutInsecureFlag === 'PASS' &&
      remote.adminTls?.httpStatus === 200,
  );
  requireEvidence(
    'no public admin fallback or wrong-host content',
    remote.routing?.publicAdminHttpFallback === false &&
      remote.routing?.privateWrongHost === 'empty response' &&
      remote.routing?.privateUnknownSni === 'TLS handshake rejected',
  );
  requireEvidence(
    'all public and Tailscale negative tests',
    remote.negativeTests?.publicTcp22 === 'BLOCKED' &&
      remote.negativeTests?.publicTcp80 === 'BLOCKED' &&
      remote.negativeTests?.publicTcp443 === 'BLOCKED' &&
      remote.negativeTests?.publicTcp25577 === 'BLOCKED' &&
      remote.negativeTests?.tailscaleTcp22 === 'OPEN' &&
      remote.negativeTests?.tailscaleTcp443 === 'OPEN' &&
      remote.negativeTests?.tailscaleTcp53 === 'OPEN' &&
      remote.negativeTests?.tailscaleTcp3000 === 'BLOCKED' &&
      remote.negativeTests?.tailscaleTcp25577 === 'BLOCKED',
  );
  requireEvidence(
    'production reboot and certificate persistence',
    remote.reboot?.performed === true &&
      remote.reboot?.productionConfiguration === true &&
      remote.reboot?.tailscaleSshAfterReboot === 'PASS' &&
      remote.reboot?.sudoAfterReboot === 'PASS' &&
      remote.reboot?.certificatePreserved === true,
  );
  const containers = Array.isArray(remote.reboot?.oldWorkloadContainers) ? remote.reboot.oldWorkloadContainers : [];
  requireEvidence(
    'all old workload containers healthy after production reboot',
    containers.length === 5 &&
      containers.every((container) => container.restartPolicy === 'unless-stopped' && container.health === 'healthy'),
  );
  requireEvidence(
    'old workload not mutated or decommissioned',
    remote.oldWorkload?.mutated === false &&
      remote.oldWorkload?.decommissioned === false &&
      remote.oldWorkload?.dockerSystemPruneUsed === false,
  );
  requireEvidence(
    'Cloudflare token exists only in root-only runtime configuration',
    remote.secrets?.cloudflareDnsTokenAdded === true &&
      remote.secrets?.cloudflareDnsTokenRecorded === false &&
      remote.secrets?.adminEnvMode === '600' &&
      remote.secrets?.adminEnvOwner === 'root:root' &&
      remote.adminTls?.tokenInContainerLogs === false,
  );
  requireEvidence(
    'WebAuthn RP ID and origin remain private',
    remote.webauthnContract?.rpId === 'admin.orvynd.com' &&
      remote.webauthnContract?.origin === 'https://admin.orvynd.com',
  );
  const serialized = JSON.stringify(remote);
  requireEvidence(
    'remote evidence contains no token, auth URL or private key material',
    !/CLOUDFLARE_API_TOKEN=.+|cfat_[A-Za-z0-9]+|BEGIN [A-Z ]*PRIVATE KEY/.test(serialized),
  );
}

const result = {
  status: failures.length === 0 ? 'PASS' : 'FAIL',
  timestampUtc: new Date().toISOString(),
  scope: 'Faz 06 Docker/private-bind/firewall/private-DNS/admin-TLS acceptance',
  productionImpact: 'controlled network and private admin ingress hardening; old workload preserved',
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
        splitDns: remote.tailscale?.splitDns?.ownerClientResolution,
        certificateAuthority: remote.adminTls?.certificateAuthority,
        subjectAlternativeNames: remote.adminTls?.subjectAlternativeNames,
        hostnameVerification: remote.adminTls?.hostnameVerification,
        preFirewallStartedBeforeDocker: remote.reboot?.preFirewallStartedBeforeDocker,
        oldWorkloadContainers: remote.reboot?.oldWorkloadContainers?.length,
      }
    : null,
  artifactChecks,
  failures,
};

await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
if (failures.length > 0) process.exitCode = 1;
