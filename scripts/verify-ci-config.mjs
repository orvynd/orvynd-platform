import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { parse as parseYaml } from 'yaml';

const defaultRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const fullCommit = /^[0-9a-f]{40}$/;
const expectedChecks = ['Lockfile and pnpm store', 'Quality gates', 'Dependency review', 'CodeQL SAST'];
const requiredQualityCommands = [
  'pnpm check:boundaries',
  'pnpm test:ci',
  'pnpm test:phase08:integration',
  'pnpm test:phase09',
  'pnpm test:phase09:integration',
  'pnpm test:phase10',
  'pnpm test:phase10:integration',
  'pnpm check:secrets',
  'pnpm format:check',
  'pnpm lint',
  'pnpm typecheck',
  'pnpm test',
  'pnpm build',
  'pnpm test:phase11',
  'pnpm test:phase11:integration',
  'pnpm test:phase12',
  'pnpm test:phase12:integration',
  'pnpm test:phase13',
  'pnpm test:phase13:integration',
  'pnpm test:phase14',
  'pnpm test:phase14:integration',
  'pnpm test:phase15',
  'pnpm test:phase15:integration',
  'pnpm test:phase16',
  'pnpm test:phase16:integration',
  'pnpm test:phase17',
  'pnpm test:phase17:integration',
  'pnpm test:phase18',
  'pnpm test:phase18:integration',
  'pnpm test:phase19',
  'pnpm test:phase19:integration',
  'pnpm test:phase20',
  'pnpm test:phase20:integration',
  'pnpm test:phase21',
  'pnpm test:phase21:integration',
  'pnpm smoke:foundation',
  'pnpm audit --audit-level high',
];

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

function stepsOf(job) {
  return Array.isArray(job?.steps) ? job.steps : [];
}

function runCommands(job) {
  return stepsOf(job)
    .map((step) => (typeof step.run === 'string' ? step.run.trim() : ''))
    .filter(Boolean);
}

function usesOf(job) {
  return stepsOf(job)
    .map((step) => (typeof step.uses === 'string' ? step.uses : ''))
    .filter(Boolean);
}

function hasRun(job, expected) {
  return runCommands(job).includes(expected);
}

function validatePinnedActions(workflowName, jobs, violations) {
  for (const [jobName, job] of Object.entries(jobs)) {
    for (const step of stepsOf(job)) {
      if (typeof step.uses !== 'string') continue;
      if (step.uses.startsWith('./')) continue;
      const separator = step.uses.lastIndexOf('@');
      const reference = separator >= 0 ? step.uses.slice(separator + 1) : '';
      if (!fullCommit.test(reference)) {
        violations.push({
          code: 'unpinned-action',
          workflow: workflowName,
          job: jobName,
          step: step.name ?? step.uses,
          reference: step.uses,
        });
      }
      if (step.with && typeof step.with === 'object') {
        for (const [key, value] of Object.entries(step.with)) {
          if (key === 'path' && typeof value === 'string' && /(^|\n)\s*node_modules\s*(?:$|\n)/.test(value)) {
            violations.push({ code: 'node-modules-cache-path', workflow: workflowName, job: jobName, step: step.name });
          }
        }
      }
    }
  }
}

function validateSetupSteps(jobName, job, packageManagerVersion, violations) {
  const setupNode = stepsOf(job).filter(
    (step) => typeof step.uses === 'string' && step.uses.startsWith('actions/setup-node@'),
  );
  const setupPnpm = stepsOf(job).filter(
    (step) => typeof step.uses === 'string' && step.uses.startsWith('pnpm/action-setup@'),
  );

  if (setupNode.length !== 1 || setupPnpm.length !== 1) {
    violations.push({ code: 'missing-toolchain-setup', job: jobName });
    return;
  }

  const nodeWith = setupNode[0].with ?? {};
  if (nodeWith['node-version-file'] !== '.nvmrc') {
    violations.push({ code: 'node-version-file-not-used', job: jobName });
  }
  if (nodeWith.cache !== 'pnpm') {
    violations.push({ code: 'pnpm-cache-not-enabled', job: jobName });
  }
  if (nodeWith['cache-dependency-path'] !== 'pnpm-lock.yaml') {
    violations.push({ code: 'cache-not-keyed-by-root-lockfile', job: jobName });
  }
  if (setupPnpm[0].with?.version !== packageManagerVersion) {
    violations.push({ code: 'pnpm-version-drift', job: jobName, expected: packageManagerVersion });
  }
}

export function verifyCiConfiguration({ ci, codeql, dependabot, branchProtection, packageJson }) {
  const violations = [];
  const checks = [];
  const check = (condition, code, details = {}) => {
    if (!condition) violations.push({ code, ...details });
  };

  check(ci && typeof ci === 'object', 'missing-ci-workflow');
  check(codeql && typeof codeql === 'object', 'missing-codeql-workflow');
  check(packageJson?.packageManager === 'pnpm@11.15.0', 'unexpected-package-manager', {
    actual: packageJson?.packageManager,
  });

  const ciJobs = ci?.jobs ?? {};
  const dependencies = ciJobs.dependencies;
  const quality = ciJobs.quality;
  check(dependencies && quality, 'missing-ci-jobs');
  const expectedJobNames = {
    dependencies: 'Lockfile and pnpm store',
    quality: 'Quality gates',
    'dependency-review': 'Dependency review',
  };
  for (const [jobId, expectedName] of Object.entries(expectedJobNames)) {
    check(ciJobs[jobId]?.name === expectedName, 'job-status-check-name-drift', {
      job: jobId,
      expected: expectedName,
      actual: ciJobs[jobId]?.name,
    });
  }
  check(
    ci?.permissions?.contents === 'read' && Object.keys(ci.permissions).length === 1,
    'ci-permissions-not-read-only',
  );
  check(ci?.on?.pull_request?.branches?.includes('main'), 'pull-request-trigger-missing');
  check(ci?.on?.push?.branches?.includes('main'), 'main-push-trigger-missing');
  check(!('pull_request_target' in (ci?.on ?? {})), 'unsafe-pull-request-target');

  validatePinnedActions('CI', ciJobs, violations);
  check(!usesOf(quality).some((uses) => uses.startsWith('actions/cache@')), 'direct-cache-action-needs-review', {
    job: 'quality',
  });

  const packageManagerVersion = String(packageJson?.packageManager ?? '').split('@')[1];
  validateSetupSteps('dependencies', dependencies, packageManagerVersion, violations);
  validateSetupSteps('quality', quality, packageManagerVersion, violations);

  check(hasRun(dependencies, 'pnpm install --frozen-lockfile --prefer-offline'), 'frozen-lockfile-install-missing', {
    job: 'dependencies',
  });
  check(hasRun(dependencies, 'pnpm install --offline --frozen-lockfile'), 'offline-store-verification-missing', {
    job: 'dependencies',
  });
  check(hasRun(dependencies, 'git diff --exit-code -- pnpm-lock.yaml'), 'lockfile-mutation-check-missing', {
    job: 'dependencies',
  });
  check(hasRun(quality, 'pnpm install --offline --frozen-lockfile'), 'offline-cache-install-missing', {
    job: 'quality',
  });
  check(hasRun(quality, 'git diff --exit-code -- pnpm-lock.yaml'), 'lockfile-mutation-check-missing', {
    job: 'quality',
  });

  const cacheGate = stepsOf(quality).find(
    (step) =>
      String(step.if ?? '').includes("steps.pnpm-cache.outputs.cache-hit != 'true'") &&
      String(step.run ?? '').includes('exit 1'),
  );
  check(Boolean(cacheGate), 'exact-cache-hit-gate-missing', { job: 'quality' });
  check(
    Array.isArray(quality?.needs) ? quality.needs.includes('dependencies') : quality?.needs === 'dependencies',
    'quality-does-not-depend-on-cache-job',
  );

  const qualityRuns = runCommands(quality);
  for (const command of requiredQualityCommands) {
    check(qualityRuns.includes(command), 'required-quality-command-missing', { command });
  }
  const positions = requiredQualityCommands.map((command) => qualityRuns.indexOf(command));
  check(
    positions.every((position, index) => position >= 0 && (index === 0 || position > positions[index - 1])),
    'quality-command-order-invalid',
  );

  for (const [jobName, job] of Object.entries(ciJobs)) {
    check(
      Number.isInteger(job?.['timeout-minutes']) && job['timeout-minutes'] <= 30,
      'job-timeout-missing-or-excessive',
      { job: jobName },
    );
    check(job?.['runs-on'] === 'ubuntu-24.04', 'runner-not-pinned', { job: jobName });
    check(job?.['continue-on-error'] !== true, 'job-continues-on-error', { job: jobName });
    for (const step of stepsOf(job)) {
      check(step?.['continue-on-error'] !== true, 'step-continues-on-error', { job: jobName, step: step.name });
    }
  }

  const codeqlJobs = codeql?.jobs ?? {};
  const analyze = codeqlJobs.analyze;
  check(analyze?.name === 'CodeQL SAST', 'codeql-status-check-name-drift', { actual: analyze?.name });
  check(
    codeql?.permissions?.contents === 'read' && Object.keys(codeql.permissions).length === 1,
    'codeql-permissions-invalid',
  );
  check(codeql?.on?.pull_request?.branches?.includes('main'), 'codeql-pull-request-trigger-missing');
  check(codeql?.on?.push?.branches?.includes('main'), 'codeql-main-trigger-missing');
  check(Boolean(codeql?.on?.schedule), 'codeql-schedule-missing');
  check(!('pull_request_target' in (codeql?.on ?? {})), 'unsafe-codeql-trigger');
  check(analyze?.permissions?.['security-events'] === 'write', 'codeql-security-event-permission-missing');
  check(analyze?.permissions?.contents === 'read', 'codeql-content-read-missing');
  validatePinnedActions('CodeQL', codeqlJobs, violations);
  const codeqlUses = usesOf(analyze);
  check(
    codeqlUses.some((uses) => uses.startsWith('github/codeql-action/init@')),
    'codeql-init-missing',
  );
  check(
    codeqlUses.some((uses) => uses.startsWith('github/codeql-action/analyze@')),
    'codeql-analyze-missing',
  );
  const initStep = stepsOf(analyze).find((step) => String(step.uses ?? '').startsWith('github/codeql-action/init@'));
  check(initStep?.with?.languages === 'javascript-typescript', 'codeql-language-invalid');
  check(initStep?.with?.queries === 'security-extended', 'codeql-query-suite-invalid');

  const contexts = branchProtection?.required_status_checks?.contexts;
  for (const expected of expectedChecks) {
    check(Array.isArray(contexts) && contexts.includes(expected), 'required-status-check-missing', { expected });
  }
  check(branchProtection?.required_status_checks?.strict === true, 'branch-not-required-up-to-date');
  check(branchProtection?.enforce_admins === true, 'admin-bypass-allowed');
  check(branchProtection?.allow_force_pushes === false, 'force-push-allowed');
  check(branchProtection?.allow_deletions === false, 'branch-deletion-allowed');
  check(branchProtection?.required_conversation_resolution === true, 'conversation-resolution-not-required');

  const updates = Array.isArray(dependabot?.updates) ? dependabot.updates : [];
  for (const ecosystem of ['github-actions', 'npm']) {
    check(
      updates.some((update) => update['package-ecosystem'] === ecosystem && update.schedule?.interval === 'weekly'),
      'dependabot-ecosystem-missing',
      { ecosystem },
    );
  }

  const uniqueCodes = new Set(violations.map((violation) => `${violation.code}:${JSON.stringify(violation)}`));
  checks.push({
    name: 'CI configuration contract',
    status: uniqueCodes.size === 0 ? 'PASS' : 'FAIL',
    requiredQualityCommands: requiredQualityCommands.length,
    requiredStatusChecks: expectedChecks.length,
    pinnedActionReferences: Object.values(ciJobs).flatMap(usesOf).length + codeqlUses.length,
  });

  return {
    status: violations.length === 0 ? 'PASS' : 'FAIL',
    checks,
    violations,
  };
}

export async function verifyCiConfig(rootDir = defaultRoot) {
  const [ci, codeql, dependabot, branchProtection, packageJson] = await Promise.all([
    readFile(path.join(rootDir, '.github', 'workflows', 'ci.yml'), 'utf8').then((text) => parseYaml(text)),
    readFile(path.join(rootDir, '.github', 'workflows', 'codeql.yml'), 'utf8').then((text) => parseYaml(text)),
    readFile(path.join(rootDir, '.github', 'dependabot.yml'), 'utf8').then((text) => parseYaml(text)),
    readJson(path.join(rootDir, '.github', 'branch-protection.json')),
    readJson(path.join(rootDir, 'package.json')),
  ]);

  return verifyCiConfiguration({ ci, codeql, dependabot, branchProtection, packageJson });
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : null;
if (invokedPath === import.meta.url) {
  const result = await verifyCiConfig();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.status !== 'PASS') {
    process.exitCode = 1;
  }
}
