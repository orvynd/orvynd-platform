import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { verifyCiConfig, verifyCiConfiguration } from '../verify-ci-config.mjs';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const base = await verifyCiConfig(root);

function clone(value) {
  return structuredClone(value);
}

async function loadInputs() {
  const { readFile } = await import('node:fs/promises');
  const { parse } = await import('yaml');
  const read = (relative) => readFile(path.join(root, relative), 'utf8');
  const [ci, codeql, dependabot, branchProtection, packageJson] = await Promise.all([
    read('.github/workflows/ci.yml').then((text) => parse(text)),
    read('.github/workflows/codeql.yml').then((text) => parse(text)),
    read('.github/dependabot.yml').then((text) => parse(text)),
    read('.github/branch-protection.json').then((text) => JSON.parse(text)),
    read('package.json').then((text) => JSON.parse(text)),
  ]);
  return { ci, codeql, dependabot, branchProtection, packageJson };
}

const validInputs = await loadInputs();

test('checked-in CI configuration satisfies the quality gate contract', () => {
  assert.equal(base.status, 'PASS', JSON.stringify(base.violations, null, 2));
  assert.deepEqual(base.violations, []);
});

test('mutable action references are rejected', () => {
  const input = clone(validInputs);
  input.ci.jobs.quality.steps.find((step) => String(step.uses).startsWith('actions/checkout@')).uses =
    'actions/checkout@main';
  const result = verifyCiConfiguration(input);
  assert.equal(result.status, 'FAIL');
  assert.equal(
    result.violations.some((violation) => violation.code === 'unpinned-action'),
    true,
  );
});

test('an exact cache hit gate cannot be removed without detection', () => {
  const input = clone(validInputs);
  input.ci.jobs.quality.steps = input.ci.jobs.quality.steps.filter(
    (step) => !String(step.if ?? '').includes('cache-hit'),
  );
  const result = verifyCiConfiguration(input);
  assert.equal(result.status, 'FAIL');
  assert.equal(
    result.violations.some((violation) => violation.code === 'exact-cache-hit-gate-missing'),
    true,
  );
});

test('offline cache verification and lockfile drift checks are mandatory', () => {
  const input = clone(validInputs);
  input.ci.jobs.quality.steps = input.ci.jobs.quality.steps.filter(
    (step) => step.run !== 'pnpm install --offline --frozen-lockfile',
  );
  input.ci.jobs.dependencies.steps = input.ci.jobs.dependencies.steps.filter(
    (step) => step.run !== 'git diff --exit-code -- pnpm-lock.yaml',
  );
  const result = verifyCiConfiguration(input);
  assert.equal(result.status, 'FAIL');
  assert.equal(
    result.violations.some((violation) => violation.code === 'offline-cache-install-missing'),
    true,
  );
  assert.equal(
    result.violations.some((violation) => violation.code === 'lockfile-mutation-check-missing'),
    true,
  );
});

test('a required quality command cannot be silently omitted', () => {
  const input = clone(validInputs);
  input.ci.jobs.quality.steps = input.ci.jobs.quality.steps.filter((step) => step.run !== 'pnpm typecheck');
  const result = verifyCiConfiguration(input);
  assert.equal(result.status, 'FAIL');
  assert.equal(
    result.violations.some(
      (violation) => violation.code === 'required-quality-command-missing' && violation.command === 'pnpm typecheck',
    ),
    true,
  );
});

test('admin bypass and mutable CodeQL references are rejected', () => {
  const input = clone(validInputs);
  input.branchProtection.enforce_admins = false;
  input.codeql.jobs.analyze.steps.find((step) => String(step.uses).includes('/init@')).uses =
    'github/codeql-action/init@v4';
  const result = verifyCiConfiguration(input);
  assert.equal(result.status, 'FAIL');
  assert.equal(
    result.violations.some((violation) => violation.code === 'admin-bypass-allowed'),
    true,
  );
  assert.equal(
    result.violations.some((violation) => violation.code === 'unpinned-action'),
    true,
  );
});

test('branch protection cannot drift from the actual job check names', () => {
  const input = clone(validInputs);
  input.ci.jobs.quality.name = 'CI / Quality gates';
  const result = verifyCiConfiguration(input);
  assert.equal(result.status, 'FAIL');
  assert.equal(
    result.violations.some(
      (violation) => violation.code === 'job-status-check-name-drift' && violation.job === 'quality',
    ),
    true,
  );
});
