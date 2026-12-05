import { createHash } from 'node:crypto';

import { DATABASE_ROLES, REDIS_RUNTIME_KEY_PATTERNS } from './roles.js';

export interface RedisAclVerifiers {
  readonly bootstrap: string;
  readonly apiPublic: string;
  readonly apiAdmin: string;
  readonly worker: string;
}

export function sha256Verifier(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function assertSha256Verifier(value: string, label: string): void {
  if (!/^[a-f0-9]{64}$/.test(value)) {
    throw new Error(`${label} must be a lowercase SHA-256 verifier`);
  }
}

function userLine(
  username: string,
  verifier: string,
  keyPatterns: readonly string[],
  channelPatterns: readonly string[],
  additionalCommands: readonly string[] = [],
): string {
  return [
    `user ${username} on #${verifier}`,
    ...keyPatterns.map((pattern) => `~${pattern}`),
    ...channelPatterns.map((pattern) => `&${pattern}`),
    '+@all',
    '-@dangerous',
    ...additionalCommands,
  ].join(' ');
}

/**
 * Redis ACL state is rendered from verifiers only. Plaintext passwords must
 * stay in the provisioning process and are never written to the ACL file.
 */
export function renderRedisAcl(verifiers: RedisAclVerifiers): string {
  assertSha256Verifier(verifiers.bootstrap, 'bootstrap verifier');
  assertSha256Verifier(verifiers.apiPublic, 'api_public verifier');
  assertSha256Verifier(verifiers.apiAdmin, 'api_admin verifier');
  assertSha256Verifier(verifiers.worker, 'worker verifier');

  return `${[
    'user default off',
    `user ${DATABASE_ROLES.migration} off`,
    `user ${DATABASE_ROLES.backup} off`,
    `user orvynd_bootstrap on #${verifiers.bootstrap} ~* &* +@all`,
    userLine('api_public', verifiers.apiPublic, REDIS_RUNTIME_KEY_PATTERNS.api_public, [
      'orvynd:public:*',
      'orvynd:download:*',
    ]),
    userLine('api_admin', verifiers.apiAdmin, REDIS_RUNTIME_KEY_PATTERNS.api_admin, [
      'orvynd:queue:*',
      'orvynd:jobs:*',
      'orvynd:cache:*',
    ]),
    userLine(
      'worker',
      verifiers.worker,
      REDIS_RUNTIME_KEY_PATTERNS.worker,
      ['orvynd:queue:*', 'orvynd:jobs:*', 'orvynd:cache:*', 'orvynd:download:*'],
      // BullMQ performs a one-time server capability check with INFO.
      ['+info'],
    ),
  ].join('\n')}\n`;
}
