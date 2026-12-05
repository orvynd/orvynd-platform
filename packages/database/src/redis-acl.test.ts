import { describe, expect, it } from 'vitest';

import { DATABASE_ROLES, REDIS_RUNTIME_KEY_PATTERNS } from './roles.js';
import { renderRedisAcl, sha256Verifier } from './redis-acl.js';

const verifiers = {
  bootstrap: sha256Verifier('synthetic-bootstrap'),
  apiPublic: sha256Verifier('synthetic-public'),
  apiAdmin: sha256Verifier('synthetic-admin'),
  worker: sha256Verifier('synthetic-worker'),
};

describe('runtime role and Redis ACL contract', () => {
  it('separates migration, runtime and future backup roles', () => {
    expect(DATABASE_ROLES).toEqual({
      migration: 'orvynd_migration',
      public: 'api_public',
      admin: 'api_admin',
      worker: 'worker',
      backup: 'orvynd_backup',
    });
  });

  it('renders verifier-only ACL users with no default/superuser fallback', () => {
    const acl = renderRedisAcl(verifiers);
    expect(acl).toContain('user default off\n');
    expect(acl).toContain('user orvynd_bootstrap on #');
    expect(acl).not.toMatch(/\s>[^\s]/);
    expect(acl).toContain('user api_public on #');
    expect(acl).toContain('user api_admin on #');
    expect(acl).toContain('user worker on #');
    for (const verifier of Object.values(verifiers)) {
      expect(acl).toContain(`#${verifier}`);
    }
  });

  it('does not give public or admin access to worker/admin queue key spaces', () => {
    const acl = renderRedisAcl(verifiers);
    const publicLine = acl.split('\n').find((line) => line.startsWith('user api_public '));
    const adminLine = acl.split('\n').find((line) => line.startsWith('user api_admin '));
    expect(publicLine).toContain('~orvynd:public:*');
    expect(publicLine).toContain('~orvynd:download:*');
    expect(publicLine).not.toContain('~orvynd:queue:*');
    expect(publicLine).not.toContain('~orvynd:jobs:*');
    expect(adminLine).toContain('~orvynd:queue:*');
    expect(adminLine).toContain('~orvynd:public:modules:*');
    expect(adminLine).not.toContain('~orvynd:public:*');
    expect(adminLine).not.toContain('~orvynd:download:*');
  });

  it('blocks dangerous Redis administration commands for runtime users', () => {
    const acl = renderRedisAcl(verifiers);
    for (const role of ['api_public', 'api_admin', 'worker']) {
      const line = acl.split('\n').find((entry) => entry.startsWith(`user ${role} `));
      expect(line).toContain('+@all -@dangerous');
    }
  });

  it('uses the declared per-runtime key patterns', () => {
    const acl = renderRedisAcl(verifiers);
    const workerLine = acl.split('\n').find((entry) => entry.startsWith('user worker '));
    expect(REDIS_RUNTIME_KEY_PATTERNS.api_public).toEqual(['orvynd:public:*', 'orvynd:download:*']);
    expect(REDIS_RUNTIME_KEY_PATTERNS.api_admin).not.toContain('orvynd:public:*');
    expect(REDIS_RUNTIME_KEY_PATTERNS.api_admin).toContain('orvynd:public:modules:*');
    expect(REDIS_RUNTIME_KEY_PATTERNS.worker).toContain('orvynd:queue:*');
    expect(REDIS_RUNTIME_KEY_PATTERNS.worker).toContain('orvynd:public:modules:state:v1');
    expect(REDIS_RUNTIME_KEY_PATTERNS.worker).not.toContain('orvynd:public:modules:*');
    expect(REDIS_RUNTIME_KEY_PATTERNS.worker).not.toContain('orvynd:module:*');
    expect(workerLine).toContain('~orvynd:public:modules:state:v1');
    expect(workerLine).not.toContain('~orvynd:public:modules:*');
  });

  it('rejects malformed verifiers rather than rendering an insecure ACL', () => {
    expect(() => renderRedisAcl({ ...verifiers, worker: 'not-a-hash' })).toThrow(
      'worker verifier must be a lowercase SHA-256 verifier',
    );
  });
});
