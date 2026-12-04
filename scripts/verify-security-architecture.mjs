import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REQUIRED_SECTIONS = [
  '## Bağlam',
  '## Karar',
  '## Değerlendirilen alternatifler',
  '## Güvenlik invariants',
  '## Doğrulama',
  '## Sonuç ve rollback',
];
const STRIDE = new Set(['S', 'T', 'R', 'I', 'D', 'E']);
const REQUIRED_BOUNDARIES = Array.from({ length: 11 }, (_, index) => `TB-${String(index + 1).padStart(2, '0')}`);

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function hasEvery(values, expected) {
  const set = new Set(asArray(values));
  return expected.every((value) => set.has(value));
}

export function validateSecurityModel(model, documents) {
  const checks = [];
  const violations = [];

  function check(name, condition, failure) {
    checks.push({ name, status: condition ? 'PASS' : 'FAIL' });
    if (!condition) violations.push(`${name}: ${failure}`);
  }

  check(
    'schema and review status',
    model?.schemaVersion === 1 && model?.status === 'reviewed',
    'security decision model must be schemaVersion 1 and reviewed',
  );

  const adrs = asArray(model?.adrs);
  const adrIds = adrs.map((adr) => adr.id);
  const adrAreas = adrs.map((adr) => adr.area);
  check(
    'unique ADR identifiers and areas',
    new Set(adrIds).size === adrIds.length && new Set(adrAreas).size === adrAreas.length,
    'ADR identifiers and decision areas must be unique',
  );
  check(
    'all required decision areas have an ADR',
    hasEvery(adrAreas, model?.requiredDecisionAreas),
    'one or more required decision areas have no ADR',
  );

  for (const adr of adrs) {
    const document = documents?.adrs?.[adr.id];
    check(
      `${adr.id} document exists`,
      typeof document === 'string' && document.includes(`# ${adr.id}`),
      `${adr.id} document is missing or has the wrong title`,
    );
    for (const section of REQUIRED_SECTIONS) {
      check(
        `${adr.id} contains ${section}`,
        typeof document === 'string' && document.includes(section),
        `${adr.id} is missing required section ${section}`,
      );
    }
  }

  check(
    'public runtime isolation',
    model?.runtime?.public?.adminModules === false &&
      model?.runtime?.public?.adminNetwork === false &&
      !asArray(model?.runtime?.public?.secrets).some((secret) =>
        ['mfa-master-key', 'github-app-private-key', 'admin-session'].includes(secret),
      ),
    'public runtime must not load admin modules/network or admin secrets',
  );
  check(
    'admin runtime isolation',
    model?.runtime?.admin?.publicListener === false &&
      model?.runtime?.admin?.publicCaddyNetwork === false &&
      model?.runtime?.admin?.publicWebhookSecret === false &&
      model?.runtime?.admin?.githubAppPrivateKey === false,
    'admin runtime must not expose a public listener or hold public webhook/GitHub App secrets',
  );
  check(
    'worker job boundary',
    model?.runtime?.worker?.publicHttp === false &&
      model?.runtime?.worker?.jobPayloadSchemaValidation === true &&
      model?.runtime?.worker?.jobPayloadAllowlist === true,
    'worker must be private and validate job payload schema and allowlist',
  );
  check(
    'database role and audit boundary',
    hasEvery(model?.runtime?.database?.roles, ['migration', 'api_public', 'api_admin', 'worker', 'backup']) &&
      model?.runtime?.database?.auditRuntimeUpdate === false &&
      model?.runtime?.database?.auditRuntimeDelete === false,
    'database roles are incomplete or runtime audit UPDATE/DELETE is allowed',
  );

  check(
    'explicit Caddy bindings',
    model?.network?.publicBinding?.wildcard === false &&
      model?.network?.adminBinding?.wildcard === false &&
      model?.network?.adminBinding?.address === '<tailscale-ip>' &&
      model?.network?.adminBinding?.port === 443 &&
      model?.network?.adminBinding?.missingAddressFallback === 'none',
    'public/admin Caddy wildcard bind or missing-address fallback is not fail-closed',
  );
  check(
    'private admin URL and WebAuthn origin',
    model?.network?.adminUrl === 'https://admin.orvynd.com' &&
      model?.network?.webauthnRpId === 'admin.orvynd.com' &&
      model?.network?.dnsChallenge === 'dns-01',
    'private admin URL, WebAuthn RP ID or DNS-01 decision is invalid',
  );
  check(
    'no Tailscale SSH or public emergency fallback',
    model?.network?.tailscaleSsh === false &&
      model?.network?.publicEmergencyAdminHttp === false &&
      model?.incident?.publicHttpFallback === false,
    'Tailscale SSH or public emergency admin HTTP fallback is enabled',
  );
  check(
    'Cloudflare token hardening gate',
    hasEvery(model?.network?.cloudflareTokenGate, [
      'phase-05-baseline-hardening',
      'phase-06-docker-private-bind',
      'phase-06-old-workload-isolation',
    ]),
    'Cloudflare DNS token can be introduced before hardening gates',
  );
  check(
    'dual Caddy boot test required',
    model?.network?.simultaneousCaddyBootTest === true,
    'simultaneous/reboot Caddy boot verification is missing',
  );

  check(
    'safe runtime content',
    model?.content?.runtimeMdx === false &&
      model?.content?.rawHtml === false &&
      model?.content?.allowlistedDirectives === true &&
      model?.content?.sanitizer === 'strict' &&
      model?.content?.executableCodeBlocks === false,
    'runtime MDX/raw HTML/executable content is enabled or sanitizer is not strict',
  );
  check(
    'test environment isolation',
    model?.environments?.persistentProductionStaging === false &&
      model?.environments?.productionSecretsInTest === false &&
      model?.environments?.productionDataInTest === false &&
      model?.environments?.destructiveTestsInProduction === false &&
      hasEvery(model?.environments?.testEnvironments, ['local', 'ephemeral-ci']),
    'persistent production staging, production secret/data or destructive production tests are allowed',
  );
  check(
    'secret and recovery credential boundary',
    model?.secrets?.repositorySecrets === false &&
      model?.secrets?.vdsGithubWriteCredential === false &&
      model?.secrets?.offlineOwnerDecryption === true &&
      model?.secrets?.outOfBandOwnerUpload === true &&
      model?.secrets?.backupHeartbeatEscrowCredentialsSeparated === true,
    'repository/VDS GitHub write/decryption boundary or separated credentials are invalid',
  );
  check(
    'heartbeat creation-time freshness',
    model?.secrets?.heartbeatFreshness === 'creation_time + 26h',
    'heartbeat freshness must use creation_time + 26h rather than receipt time',
  );

  const emergencyCommands = asArray(model?.incident?.emergencyCli?.commands);
  check(
    'emergency CLI boundary',
    model?.incident?.emergencyCli?.localOnly === true &&
      model?.incident?.emergencyCli?.audit === true &&
      model?.incident?.emergencyCli?.offlineJournal === true &&
      hasEvery(emergencyCommands, ['release yank', 'module maintenance', 'session revoke', 'source disable']),
    'emergency CLI must be local, audited, journal-backed and support all required commands',
  );
  check(
    'incident fail-closed release decisions',
    model?.incident?.criticalFindingLaunchAccepted === false &&
      model?.incident?.artifactDigestChange === 'disable-yank-review' &&
      model?.incident?.locatorOnlySameDigest === 'disable-owner-recovery-rebind',
    'Critical acceptance or artifact/locator incident behavior is not fail-closed',
  );

  const threats = asArray(model?.threats);
  const threatIds = threats.map((threat) => threat.id);
  check(
    'unique threat identifiers',
    new Set(threatIds).size === threatIds.length && threatIds.length >= 10,
    'threat identifiers must be unique and cover the attack surface',
  );
  const coveredStride = new Set();
  for (const threat of threats) {
    const stride = asArray(threat.stride);
    for (const category of stride) coveredStride.add(category);
    check(
      `${threat.id} STRIDE mapping`,
      stride.length > 0 && stride.every((category) => STRIDE.has(category)),
      `${threat.id} has an invalid or empty STRIDE mapping`,
    );
    check(
      `${threat.id} controls and verification`,
      asArray(threat.controls).length > 0 && asArray(threat.verification).length > 0,
      `${threat.id} must have controls and verification phases`,
    );
  }
  check(
    'all STRIDE categories covered',
    hasEvery([...coveredStride], [...STRIDE]),
    'one or more STRIDE categories are not covered',
  );

  const boundaries = asArray(model?.trustBoundaries);
  const boundaryIds = boundaries.map((boundary) => boundary.id);
  check(
    'all required trust boundaries present',
    hasEvery(boundaryIds, REQUIRED_BOUNDARIES) && new Set(boundaryIds).size === boundaryIds.length,
    'one or more required trust boundaries are missing or duplicated',
  );
  const referencedThreats = new Set();
  for (const boundary of boundaries) {
    const boundaryThreats = asArray(boundary.threats);
    boundaryThreats.forEach((threat) => referencedThreats.add(threat));
    check(
      `${boundary.id} threats`,
      boundaryThreats.length > 0 && boundaryThreats.every((threat) => threatIds.includes(threat)),
      `${boundary.id} has no threats or references an unknown threat`,
    );
  }
  check(
    'no orphan threats',
    threatIds.every((threat) => referencedThreats.has(threat)),
    'one or more threats are not mapped to a trust boundary',
  );

  const risks = asArray(model?.risks);
  check(
    'risk register present',
    risks.length >= 5 && new Set(risks.map((risk) => risk.id)).size === risks.length,
    'risk register is missing or contains duplicate identifiers',
  );
  for (const risk of risks) {
    const likelihood = risk?.residual?.likelihood;
    const impact = risk?.residual?.impact;
    const residualScore = Number.isInteger(likelihood) && Number.isInteger(impact) ? likelihood * impact : 99;
    check(
      `${risk.id} residual risk`,
      residualScore <= 9 &&
        ['controlled', 'accepted-detection-window'].includes(risk?.status) &&
        asArray(risk?.controls).length > 0 &&
        asArray(risk?.controls).every((control) => adrIds.includes(control)),
      `${risk.id} has High/Critical residual risk, invalid status or unknown controls`,
    );
  }

  const threatModel = documents?.threatModel ?? '';
  for (const id of [...adrIds, ...threatIds, ...boundaryIds, ...risks.map((risk) => risk.id)]) {
    check(`threat model references ${id}`, threatModel.includes(id), `threat model does not reference ${id}`);
  }
  check(
    'threat model declares residual implementation boundary',
    threatModel.includes('implemented') && /detection window/i.test(threatModel),
    'threat model must distinguish design from implementation and document the detection window',
  );

  const violationsUnique = [...new Set(violations)];
  return {
    status: violationsUnique.length === 0 ? 'PASS' : 'FAIL',
    checks,
    counts: {
      adrs: adrs.length,
      trustBoundaries: boundaries.length,
      threats: threats.length,
      risks: risks.length,
      strideCategories: coveredStride.size,
    },
    violations: violationsUnique,
  };
}

async function markdownFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await markdownFiles(fullPath)));
    else if (entry.isFile() && entry.name.endsWith('.md')) files.push(fullPath);
  }
  return files;
}

export async function findBrokenSecurityLinks(root) {
  const securityRoot = path.join(root, 'docs', 'security');
  const files = await markdownFiles(securityRoot);
  const failures = [];
  for (const file of files) {
    const markdown = await readFile(file, 'utf8');
    for (const match of markdown.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
      const rawTarget = match[1].trim().replace(/^<|>$/g, '');
      if (!rawTarget || rawTarget.startsWith('#') || /^[a-z]+:/i.test(rawTarget)) continue;
      const pathname = decodeURIComponent(rawTarget.split('#')[0]);
      if (!pathname) continue;
      const target = path.resolve(path.dirname(file), pathname);
      try {
        await stat(target);
      } catch {
        failures.push(`${path.relative(root, file)} -> ${rawTarget}`);
      }
    }
  }
  return failures;
}

export async function verifySecurityArchitecture(root) {
  const securityRoot = path.join(root, 'docs', 'security');
  const model = JSON.parse(await readFile(path.join(securityRoot, 'security-decisions.json'), 'utf8'));
  const adrs = {};
  for (const adr of asArray(model.adrs)) {
    try {
      adrs[adr.id] = await readFile(path.join(root, adr.path), 'utf8');
    } catch {
      adrs[adr.id] = null;
    }
  }
  let threatModel = '';
  try {
    threatModel = await readFile(path.join(securityRoot, 'threat-model.md'), 'utf8');
  } catch {
    // The model validator reports missing references below.
  }
  const result = validateSecurityModel(model, { adrs, threatModel });
  const brokenLinks = await findBrokenSecurityLinks(root);
  result.checks.push({
    name: 'security documentation internal links',
    status: brokenLinks.length === 0 ? 'PASS' : 'FAIL',
  });
  if (brokenLinks.length > 0) {
    result.violations.push(...brokenLinks.map((link) => `broken internal link: ${link}`));
  }
  result.status = result.violations.length === 0 ? 'PASS' : 'FAIL';
  return result;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
  const result = await verifySecurityArchitecture(root);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.status !== 'PASS') process.exitCode = 1;
}
