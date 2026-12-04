import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { scanFiles, scanWorkspace } from '../check-secrets.mjs';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

test('workspace secret scan passes without exposing matched values', async () => {
  const result = await scanWorkspace(root);
  assert.equal(result.status, 'PASS', JSON.stringify(result.findings, null, 2));
  assert.deepEqual(result.findings, []);
});

test('secret scanner detects a private key fixture without returning its contents', async () => {
  const fixtureRoot = await mkdtemp(path.join(tmpdir(), 'orvynd-secret-'));
  const marker = ['-----BEGIN ', 'OPENSSH PRIVATE', ' KEY-----'].join('');
  try {
    await writeFile(path.join(fixtureRoot, 'fixture.txt'), `${marker}\nnot-a-real-key\n`, 'utf8');
    const result = await scanFiles(fixtureRoot, ['fixture.txt']);
    assert.equal(result.status, 'FAIL');
    assert.deepEqual(result.findings, [{ file: 'fixture.txt', rule: 'private-key' }]);
    assert.equal(JSON.stringify(result).includes('not-a-real-key'), false);
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test('benign environment examples and binary files do not create findings', async () => {
  const fixtureRoot = await mkdtemp(path.join(tmpdir(), 'orvynd-secret-benign-'));
  try {
    await writeFile(path.join(fixtureRoot, '.env.example'), 'API_TOKEN=replace-me\n', 'utf8');
    await writeFile(path.join(fixtureRoot, 'binary.dat'), Buffer.from([0, 1, 2, 3]));
    const result = await scanFiles(fixtureRoot, ['.env.example', 'binary.dat']);
    assert.equal(result.status, 'PASS');
    assert.deepEqual(result.findings, []);
    assert.equal(
      result.skipped.some((entry) => entry.reason === 'binary'),
      true,
    );
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});
