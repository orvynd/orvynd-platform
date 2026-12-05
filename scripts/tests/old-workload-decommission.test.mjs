import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (relative) => readFile(path.join(root, relative), 'utf8');

const script = await read('infra/scripts/phase07-decommission.sh');
const postcheckScript = await read('infra/scripts/phase07-postcheck.sh');
const runbook = await read('docs/runbooks/old-workload-decommission.md');
const inventory = await read('docs/phase-evidence/phase-07/pre-decommission-inventory.txt');
const postcheck = await read('docs/phase-evidence/phase-07/post-decommission-check.txt');
const executionLog = await read('docs/phase-evidence/phase-07/decommission-execution.txt');

const containers = {
  'orvynd-staging-velocity-1': 'fb7c8129c1be5829208406c02a30b60f97c19fbfc1345357fc8551e2e97a402b',
  'orvynd-staging-minestom-1': '8c33a24e75d7d82a18327ba767286e8c4c26eb5545950e33f5d34be799a0334e',
  'orvynd-staging-web-1': '2f77ca1ecc36eac43b8824b16f94b93e1a608e6512612b2e3e9ebec7d6bfe32f',
  'orvynd-staging-backend-1': 'b1b8220a0d83367b0e6f6776ea0eb49f53e372532f837b1da9cd5952181c7d67',
  'orvynd-staging-postgres-1': '29ac682372fd730aa1f6db29144ecdecef8ebeef6319029432590f2b7a395154',
};
const networks = {
  'orvynd-staging_backend': 'e9e62135dc19c1a0622e471d05d8fca689e350177ce92b0387b6169fa1b14a45',
  'orvynd-staging_data': '4f0d32993c32c4e69866b814fa5f98160906005292c5db42859fcfa94e2bb4a0',
  'orvynd-staging_edge': 'c795634f2c04c75a94d3668f499cc10be865a3de5238449feea82ad17f4be100',
  'orvynd-staging_runtime': 'd92c89f9d48690d79c7022b96242039e0c3413548302be5f8f7b5e80c4963ea6',
};
const images = [
  'sha256:dd364e6fd7d55c5486e8a3564783bdbe37130efc4912625ce6698698effe1d64',
  'sha256:b7b74cfd611aacbe2146afb0b688b1d59fc947eb73872d99b87321be07ca0d6f',
  'sha256:c8593c46588efc315b7a449b3bb5a3064d8f8eeed6bd13c9e79001e0dcbf9e2d',
  'sha256:ec8a7d8c8d3a81c10cee6dbd8dabb7a43426d57c821409ca898442e37a813707',
  'sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71',
];
const volume = 'orvynd-staging_postgres-data';

test('decommission script pins the exact owner-approved resource allowlist', () => {
  for (const [name, id] of Object.entries(containers)) {
    assert.ok(script.includes(name), `missing container ${name}`);
    assert.ok(script.includes(id), `missing full container ID ${name}`);
  }
  for (const [name, id] of Object.entries(networks)) {
    assert.ok(script.includes(name), `missing network ${name}`);
    assert.ok(script.includes(id), `missing full network ID ${name}`);
  }
  for (const id of images) {
    assert.ok(script.includes(id), `missing image ${id}`);
  }
  assert.ok(script.includes(volume));
  assert.match(script, /VOLUME_BYTES='65839104'/);
  assert.match(script, /VOLUME_MOUNT='\/var\/lib\/docker\/volumes\/orvynd-staging_postgres-data\/_data'/);
});

test('decommission script refuses wildcard, prune and compose-down removal', () => {
  assert.doesNotMatch(script, /docker\s+system\s+prune/);
  assert.doesNotMatch(script, /docker\s+volume\s+prune/);
  assert.doesNotMatch(script, /docker\s+image\s+prune/);
  assert.doesNotMatch(script, /docker\s+builder\s+prune/);
  assert.doesNotMatch(script, /docker\s+container\s+prune/);
  assert.doesNotMatch(script, /docker\s+compose\s+down/);
  assert.doesNotMatch(script, /--all\b/);

  const removalLines = script
    .split(/\r?\n/)
    .filter((line) => /^\s*docker\s+(rm|rmi|stop|volume\s+rm|network\s+rm|image\s+rm)\b/.test(line));
  assert.ok(removalLines.length >= 5, 'expected explicit removal commands');
  for (const line of removalLines) {
    assert.doesNotMatch(line, /[*`?]|\$\(/, `unsafe removal expansion: ${line.trim()}`);
    assert.doesNotMatch(line, /\bprune\b/);
    assert.match(
      line,
      /"\$\{(?:name|id|VOLUME_NAME)\}"|"\$\{CONTAINER_NAMES\[@\]\}"/,
      `removal must use a single explicit allowlisted name: ${line.trim()}`,
    );
  }
});

test('destructive execution is gated by owner confirmation and exact scope', () => {
  assert.match(script, /ORVYND_PHASE07_OWNER_CONFIRMED/);
  assert.match(script, /ORVYND_PHASE07_DATA_DECISION/);
  assert.match(script, /ORVYND_PHASE07_SCOPE/);
  assert.match(script, /no-data-to-retain/);
  assert.match(script, /5c-1v-4n-5i/);
  const executeBody = script.slice(script.indexOf('execute_decommission()'));
  assert.ok(executeBody.indexOf('require_execution_confirmation') >= 0);
  assert.ok(
    executeBody.indexOf('require_execution_confirmation') < executeBody.indexOf('docker stop'),
    'owner gate must run before any stop/removal',
  );
  assert.ok(
    executeBody.indexOf('verify_all') < executeBody.indexOf('docker stop'),
    'fresh exact inventory verification must run before any stop/removal',
  );
});

test('new platform and default Docker resources are never removal targets', () => {
  const removalAllowlist = [
    /readonly -a CONTAINER_NAMES=\(([\s\S]*?)\)/,
    /readonly -A CONTAINER_IDS=\(([\s\S]*?)\)/,
    /readonly -a NETWORK_NAMES=\(([\s\S]*?)\)/,
    /readonly -A NETWORK_IDS=\(([\s\S]*?)\)/,
    /readonly -a IMAGE_IDS=\(([\s\S]*?)\)/,
    /readonly -a IMAGE_TAGS=\(([\s\S]*?)\)/,
    /readonly VOLUME_NAME='([^']+)'/,
  ]
    .map((pattern) => script.match(pattern)?.[1] ?? '')
    .join('\n');
  assert.ok(removalAllowlist.length > 0, 'removal allowlist blocks must be present');
  for (const forbidden of ['orvynd-infra', 'caddy', 'coredns', 'bridge', 'host', 'none']) {
    assert.ok(!removalAllowlist.includes(forbidden), `removal allowlist must not contain ${forbidden}`);
  }
  assert.match(script, /INFRA_CONTAINERS=\(/);
  assert.match(script, /orvynd-infra-caddy-public-1/);
  assert.match(script, /orvynd-infra-caddy-admin-1/);
  assert.match(script, /orvynd-infra-private-dns-1/);
});

test('runbook records owner decision, scope, preconditions and rollback limits', () => {
  assert.match(runbook, /Owner kararı: \*\*“Saklanacak veri yok\.”\*\*/);
  assert.match(runbook, /Çalıştırıldı \(2026-12-05\) — \*\*PASS\*\*/);
  assert.match(runbook, /docker system prune/);
  assert.match(runbook, /Faz 07 ön koşulları/);
  assert.match(runbook, /Windows path/);
  assert.match(runbook, /65\.84 MB/);
  assert.match(runbook, /16\.95 GB/);
  for (const name of [...Object.keys(containers), ...Object.keys(networks), volume]) {
    assert.ok(runbook.includes(name), `runbook missing ${name}`);
  }
  assert.match(runbook, /PostgreSQL volume'ü silindikten sonra veri rollback'i yoktur/);
});

test('fresh read-only inventory matches baseline identity and size', () => {
  assert.match(inventory, /## inventory-complete/);
  for (const [name, id] of Object.entries(containers)) {
    assert.ok(inventory.includes(id), `fresh inventory missing ${name} full ID`);
  }
  for (const id of Object.values(networks)) {
    assert.ok(inventory.includes(id), `fresh inventory missing network ID ${id}`);
  }
  for (const id of images) {
    assert.ok(inventory.includes(id.replace('sha256:', '')), `fresh inventory missing image ${id}`);
  }
  assert.match(inventory, /orvynd-staging_postgres-data\|bytes=65839104/);
  assert.match(
    inventory,
    /orvynd-staging-postgres-1\|id=29ac682372fd[a-f0-9]+\|image=postgres:18-alpine@sha256:0115267ab5a5/,
  );
});

test('web container image drift is documented and not silently added to scope', () => {
  assert.match(
    inventory,
    /"Image":"sha256:e516934e77e415f41f3ddceb5066b16d020709241cf7682ca44f034b9bcdae79"[^\n]*"Names":"orvynd-staging-web-1"/,
  );
  assert.match(runbook, /e516934e/);
  assert.match(runbook, /ec8a7d8c/);
  assert.ok(!script.includes('e516934e77e415f41f3ddceb5066b16d020709241cf7682ca44f034b9bcdae79'));
});

test('post-decommission evidence proves exact target absence and infrastructure integrity', () => {
  assert.match(postcheck, /phase07-postcheck: PASS/);
  assert.match(postcheck, /old_loopback_listeners=closed/);
  for (const name of Object.keys(containers)) {
    assert.ok(postcheck.includes(`container_absent=${name}`), `missing absence proof for ${name}`);
  }
  for (const name of Object.keys(networks)) {
    assert.ok(postcheck.includes(`network_absent=${name}`), `missing absence proof for ${name}`);
  }
  for (const id of images) {
    assert.ok(postcheck.includes(`image_absent=${id}`), `missing absence proof for ${id}`);
  }
  assert.ok(postcheck.includes(`volume_absent=${volume}`));
  for (const name of ['bridge', 'host', 'none']) {
    assert.ok(postcheck.includes(`default_network_present=${name}`));
  }
  for (const name of ['orvynd-infra-caddy-public-1', 'orvynd-infra-caddy-admin-1', 'orvynd-infra-private-dns-1']) {
    assert.ok(postcheck.includes(`infra=${name}|state=running|health=healthy`));
  }
  assert.match(postcheck, /Build Cache\s+156\s+0\s+19\.83GB/);
});

test('execution log records owner gate, explicit removals and no prune', () => {
  assert.match(executionLog, /owner confirmation and exact scope verified/);
  assert.match(executionLog, /post-removal verification PASS/);
  assert.match(executionLog, /decommission complete/);
  for (const name of Object.keys(containers)) {
    assert.ok(executionLog.includes(`removed container ${name}`));
  }
  for (const name of Object.keys(networks)) {
    assert.ok(executionLog.includes(`removed network ${name}`));
  }
  for (const id of images) {
    assert.ok(executionLog.includes(`removed image ${id}`));
  }
  assert.ok(executionLog.includes(`removed volume ${volume}`));
  assert.doesNotMatch(executionLog, /\bprune\b/i);
  assert.doesNotMatch(executionLog, /\bFAIL\b|error/i);
});

test('post-check script is read-only', () => {
  assert.doesNotMatch(
    postcheckScript,
    /docker\s+(rm|rmi|stop|kill|volume\s+rm|network\s+rm|image\s+rm|system\s+prune)/,
  );
  assert.doesNotMatch(postcheckScript, /\bprune\b/);
});

test('phase 07 evidence and script contain no high-confidence secret', () => {
  const patterns = [
    /-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/,
    /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
    /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
    /\bAKIA[0-9A-Z]{16}\b/,
    /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  ];
  for (const [label, text] of [
    ['script', script],
    ['postcheck script', postcheckScript],
    ['runbook', runbook],
    ['inventory', inventory],
    ['postcheck', postcheck],
    ['execution log', executionLog],
  ]) {
    for (const pattern of patterns) {
      assert.doesNotMatch(text, pattern, `${label} contains a high-confidence secret`);
    }
  }
});
