import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { validateSecurityModel, verifySecurityArchitecture } from '../verify-security-architecture.mjs';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const securityRoot = path.join(root, 'docs', 'security');
const baseline = JSON.parse(await readFile(path.join(securityRoot, 'security-decisions.json'), 'utf8'));
const adrs = {};
for (const adr of baseline.adrs) {
  adrs[adr.id] = await readFile(path.join(root, adr.path), 'utf8');
}
const documents = {
  adrs,
  threatModel: await readFile(path.join(securityRoot, 'threat-model.md'), 'utf8'),
};

function mutated(mutator) {
  const model = structuredClone(baseline);
  mutator(model);
  return validateSecurityModel(model, documents);
}

function expectViolation(result, pattern) {
  assert.equal(result.status, 'FAIL');
  assert.match(result.violations.join('\n'), pattern);
}

test('baseline security architecture is complete and internally consistent', async () => {
  const result = await verifySecurityArchitecture(root);
  assert.equal(result.status, 'PASS', result.violations.join('\n'));
  assert.equal(result.counts.adrs, 6);
  assert.equal(result.counts.trustBoundaries, 11);
  assert.equal(result.counts.threats, 15);
  assert.equal(result.counts.strideCategories, 6);
});

test('public runtime cannot load admin modules or network', () => {
  const result = mutated((model) => {
    model.runtime.public.adminModules = true;
    model.runtime.public.adminNetwork = true;
  });
  expectViolation(result, /public runtime isolation/i);
});

test('public runtime cannot receive admin secrets', () => {
  const result = mutated((model) => {
    model.runtime.public.secrets.push('github-app-private-key');
  });
  expectViolation(result, /public runtime isolation/i);
});

test('admin runtime cannot expose public listener or webhook secret', () => {
  const result = mutated((model) => {
    model.runtime.admin.publicListener = true;
    model.runtime.admin.publicWebhookSecret = true;
  });
  expectViolation(result, /admin runtime isolation/i);
});

test('worker cannot expose public HTTP', () => {
  const result = mutated((model) => {
    model.runtime.worker.publicHttp = true;
  });
  expectViolation(result, /worker job boundary/i);
});

test('runtime audit writes remain append-only', () => {
  const result = mutated((model) => {
    model.runtime.database.auditRuntimeDelete = true;
  });
  expectViolation(result, /database role and audit boundary/i);
});

test('admin wildcard bind and fallback are rejected', () => {
  const result = mutated((model) => {
    model.network.adminBinding.wildcard = true;
    model.network.adminBinding.missingAddressFallback = '0.0.0.0';
  });
  expectViolation(result, /explicit Caddy bindings/i);
});

test('public emergency admin HTTP fallback is rejected', () => {
  const result = mutated((model) => {
    model.network.publicEmergencyAdminHttp = true;
    model.incident.publicHttpFallback = true;
  });
  expectViolation(result, /public emergency fallback/i);
});

test('runtime MDX and raw HTML are rejected', () => {
  const result = mutated((model) => {
    model.content.runtimeMdx = true;
    model.content.rawHtml = true;
  });
  expectViolation(result, /safe runtime content/i);
});

test('persistent production staging and production test data are rejected', () => {
  const result = mutated((model) => {
    model.environments.persistentProductionStaging = true;
    model.environments.productionDataInTest = true;
    model.environments.destructiveTestsInProduction = true;
  });
  expectViolation(result, /test environment isolation/i);
});

test('VDS-held GitHub write credential is rejected', () => {
  const result = mutated((model) => {
    model.secrets.vdsGithubWriteCredential = true;
  });
  expectViolation(result, /secret and recovery credential boundary/i);
});

test('heartbeat receipt-time freshness is rejected', () => {
  const result = mutated((model) => {
    model.secrets.heartbeatFreshness = 'receipt_time + 26h';
  });
  expectViolation(result, /heartbeat creation-time freshness/i);
});

test('emergency CLI cannot lose audit or required commands', () => {
  const result = mutated((model) => {
    model.incident.emergencyCli.audit = false;
    model.incident.emergencyCli.commands = ['release yank'];
  });
  expectViolation(result, /emergency CLI boundary/i);
});

test('digest change cannot be treated as a locator-only rebind', () => {
  const result = mutated((model) => {
    model.incident.artifactDigestChange = 'owner-rebind-without-yank';
  });
  expectViolation(result, /incident fail-closed release decisions/i);
});

test('trust boundary cannot reference an unknown threat', () => {
  const result = mutated((model) => {
    model.trustBoundaries[0].threats = ['THR-UNKNOWN'];
  });
  expectViolation(result, /TB-01 has no threats or references an unknown threat/i);
});

test('orphan threats are rejected', () => {
  const result = mutated((model) => {
    model.threats.push({
      id: 'THR-99',
      title: 'Unmapped threat',
      stride: ['T'],
      controls: ['Unmapped control'],
      verification: ['phase-60'],
    });
  });
  expectViolation(result, /no orphan threats/i);
});

test('invalid STRIDE category is rejected', () => {
  const result = mutated((model) => {
    model.threats[0].stride = ['X'];
  });
  expectViolation(result, /STRIDE mapping/i);
});

test('High or Critical residual risk is rejected', () => {
  const result = mutated((model) => {
    model.risks[0].residual = { likelihood: 5, impact: 5 };
  });
  expectViolation(result, /RISK-01 residual risk/i);
});

test('missing ADR section is rejected', () => {
  const model = structuredClone(baseline);
  const invalidDocuments = {
    ...documents,
    adrs: { ...documents.adrs, 'ADR-002': '# ADR-002\n\n## Karar\n' },
  };
  const result = validateSecurityModel(model, invalidDocuments);
  expectViolation(result, /ADR-002 is missing required section/i);
});

test('missing required decision area is rejected', () => {
  const result = mutated((model) => {
    model.adrs = model.adrs.filter((adr) => adr.area !== 'incident-response');
  });
  expectViolation(result, /required decision areas/i);
});
