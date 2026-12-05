import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import YAML from 'yaml';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (relative) => readFile(path.join(root, relative), 'utf8');

const compose = YAML.parse(await read('infra/runtime/compose.yaml'));
const testCompose = YAML.parse(await read('infra/runtime/compose.test.yaml'));
const apiDockerfile = await read('apps/api/Dockerfile');
const webDockerfile = await read('apps/web/Dockerfile');
const adminDockerfile = await read('apps/admin/Dockerfile');
const workerDockerfile = await read('apps/worker/Dockerfile');
const integration = await read('scripts/tests/phase09-integration.test.mjs');
const nodeImage = 'node:24.18.0-alpine3.23@sha256:595398b0081eacda8e1c4c5b97b76cd1020e4d58a8ebcb4843b9bca1e79e7436';
const runtimeNames = ['web', 'api-public', 'admin', 'api-admin', 'worker'];

const expectedNetworks = {
  web: ['public-app'],
  'api-public': ['public-app', 'data'],
  admin: ['admin-app', 'admin-ingress'],
  'api-admin': ['admin-app', 'data', 'admin-ingress'],
  worker: ['worker-egress', 'data'],
};

const expectedSecrets = {
  web: [],
  'api-public': ['github_webhook_hmac', 'database_url', 'redis_url'],
  admin: [],
  'api-admin': ['admin_session', 'mfa_master_key', 'admin_setup_token', 'database_url', 'redis_url'],
  worker: ['github_app_private_key', 'mail_provider_key', 'database_url', 'redis_url'],
};

const expectedEnv = {
  web: {
    NODE_ENV: 'production',
    ORVYND_RUNTIME_IDENTITY: 'web',
    PORT: '3000',
    HOSTNAME: '0.0.0.0',
    ORVYND_PUBLIC_API_INTERNAL_ORIGIN: 'http://api-public:3020',
  },
  'api-public': {
    NODE_ENV: 'production',
    ORVYND_RUNTIME_IDENTITY: 'api-public',
    ORVYND_API_HOST: '172.31.10.20',
    ORVYND_PUBLIC_API_PORT: '3020',
    ORVYND_DATABASE_URL_FILE: '/run/secrets/database_url',
    ORVYND_REDIS_URL_FILE: '/run/secrets/redis_url',
  },
  admin: { NODE_ENV: 'production', ORVYND_RUNTIME_IDENTITY: 'admin', PORT: '3010', HOSTNAME: '0.0.0.0' },
  'api-admin': {
    NODE_ENV: 'production',
    ORVYND_RUNTIME_IDENTITY: 'api-admin',
    ORVYND_API_HOST: '172.31.20.20',
    ORVYND_ADMIN_API_PORT: '3021',
    ORVYND_DATABASE_URL_FILE: '/run/secrets/database_url',
    ORVYND_REDIS_URL_FILE: '/run/secrets/redis_url',
    ORVYND_ADMIN_SESSION_FILE: '/run/secrets/admin_session',
    ORVYND_MFA_KEY_FILE: '/run/secrets/mfa_master_key',
    ORVYND_ADMIN_SETUP_FILE: '/run/secrets/admin_setup_token',
  },
  worker: {
    NODE_ENV: 'production',
    ORVYND_RUNTIME_IDENTITY: 'worker',
    ORVYND_DATABASE_URL_FILE: '/run/secrets/database_url',
    ORVYND_REDIS_URL_FILE: '/run/secrets/redis_url',
  },
};

function parseEnv(text) {
  return Object.fromEntries(
    text
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => {
        const separator = line.indexOf('=');
        return [line.slice(0, separator), line.slice(separator + 1)];
      }),
  );
}

test('runtime Compose contains exactly the five isolated application services', () => {
  assert.equal(compose.name, 'orvynd-runtime');
  assert.deepEqual(Object.keys(compose.services).sort(), [...runtimeNames].sort());
  assert.deepEqual(Object.keys(testCompose.services).sort(), [...runtimeNames].sort());
  assert.equal(testCompose.name, 'orvynd-runtime-test');

  for (const [service, networks] of Object.entries(expectedNetworks)) {
    const configuredNetworks = compose.services[service].networks;
    const actualNetworks = Array.isArray(configuredNetworks) ? configuredNetworks : Object.keys(configuredNetworks);
    assert.deepEqual(actualNetworks.sort(), [...networks].sort());
    assert.equal(compose.services[service].ports, undefined);
    assert.equal(compose.services[service].network_mode, undefined);
    assert.equal(compose.services[service].privileged, undefined);
    assert.equal(compose.services[service].read_only, true);
    assert.equal(compose.services[service].user, '1000:1000');
    assert.equal(compose.services[service].init, true);
    assert.deepEqual(compose.services[service].cap_drop, ['ALL']);
    assert.deepEqual(compose.services[service].security_opt, ['no-new-privileges:true']);
    assert.equal(compose.services[service].logging.driver, 'json-file');
    assert.equal(compose.services[service].logging.options['max-size'], '10m');
    assert.equal(compose.services[service].logging.options['max-file'], '3');
    assert.ok(Number.isInteger(compose.services[service].pids_limit));
    assert.ok(compose.services[service].pids_limit > 0);
    assert.ok(compose.services[service].mem_limit);
    assert.ok(!JSON.stringify(compose.services[service]).includes('docker.sock'));
  }
});

test('only the worker egress network has outbound access and every network is IPv4-only', () => {
  assert.equal(compose.networks['public-app'].name, 'orvynd-runtime-public-app');
  assert.equal(compose.networks['admin-app'].name, 'orvynd-runtime-admin-app');
  assert.equal(compose.networks['worker-egress'].name, 'orvynd-runtime-worker-egress');
  for (const network of Object.values(compose.networks)) {
    assert.equal(network.driver, 'bridge');
    assert.equal(network.enable_ipv6, false);
  }
  assert.equal(compose.networks['public-app'].internal, true);
  assert.equal(compose.networks['admin-app'].internal, true);
  assert.equal(compose.networks['admin-ingress'].name, 'orvynd-infra-admin-ingress');
  assert.equal(compose.networks['admin-ingress'].external, true);
  assert.equal(compose.networks['worker-egress'].internal, false);
  assert.equal(compose.networks.data.name, 'orvynd-data-data');
  assert.equal(compose.networks.data.external, true);
  assert.equal(compose.networks.data.enable_ipv6, false);

  const testNames = Object.values(testCompose.networks).map((network) => network.name);
  assert.deepEqual(
    testNames.sort(),
    [
      'orvynd-runtime-test-admin-app',
      'orvynd-runtime-test-admin-ingress',
      'orvynd-runtime-test-public-app',
      'orvynd-runtime-test-worker-egress',
      '${ORVYND_RUNTIME_TEST_DATA_NETWORK:-orvynd-runtime-test-data}',
    ].sort(),
  );
});

test('secret distribution is least privilege and never inline', () => {
  const declared = Object.keys(compose.secrets).sort();
  assert.deepEqual(declared, [
    'api_admin_admin_session',
    'api_admin_database_url',
    'api_admin_mfa_master_key',
    'api_admin_redis_url',
    'api_admin_setup_token',
    'api_public_database_url',
    'api_public_github_webhook_hmac',
    'api_public_redis_url',
    'worker_database_url',
    'worker_github_app_private_key',
    'worker_mail_provider_key',
    'worker_redis_url',
  ]);

  for (const [service, expected] of Object.entries(expectedSecrets)) {
    const actual = (compose.services[service].secrets ?? []).map((secret) => secret.target).sort();
    assert.deepEqual(actual, [...expected].sort(), `${service} secret set`);
  }

  for (const [name, secret] of Object.entries(compose.secrets)) {
    assert.ok(name);
    assert.match(secret.file, /^\$\{ORVYND_RUNTIME_SECRET_ROOT:-\/etc\/orvynd\/runtime\}\//);
    assert.equal(secret.environment, undefined);
    assert.equal(secret.content, undefined);
  }
  assert.ok(!JSON.stringify(compose).includes('BEGIN PRIVATE KEY'));
});

test('runtime env files contain only identity, listener and non-secret routing settings', async () => {
  for (const [service, expected] of Object.entries(expectedEnv)) {
    const text = await read(`infra/runtime/env/${service}.env`);
    const actual = parseEnv(text);
    assert.deepEqual(actual, expected, `${service} environment`);
    for (const [name, value] of Object.entries(actual)) {
      if (!name.endsWith('_FILE')) {
        assert.doesNotMatch(name, /PASSWORD|SECRET|TOKEN|PRIVATE|MFA|HMAC/i);
      }
      if (/DATABASE_URL|REDIS_URL/i.test(name)) {
        assert.match(name, /^ORVYND_(?:DATABASE|REDIS)_URL_FILE$/);
        assert.match(value, /^\/run\/secrets\/(?:database_url|redis_url)$/);
      }
      if (/SESSION|MFA|SETUP/i.test(name)) {
        assert.match(name, /^ORVYND_[A-Z0-9_]+_FILE$/);
        assert.match(value, /^\/run\/secrets\/(?:admin_session|mfa_master_key|admin_setup_token)$/);
      }
    }
  }
});

test('API builds emit separate public and admin production filesystems', async () => {
  const publicBuild = JSON.parse(await read('apps/api/tsconfig.public.build.json'));
  const adminBuild = JSON.parse(await read('apps/api/tsconfig.admin.build.json'));
  assert.equal(publicBuild.compilerOptions.outDir, 'dist/public-runtime');
  assert.equal(adminBuild.compilerOptions.outDir, 'dist/admin-runtime');
  assert.deepEqual(publicBuild.include, ['src/public-main.ts', 'src/public/**/*.ts', 'src/runtime/**/*.ts']);
  assert.deepEqual(adminBuild.include, ['src/admin-main.ts', 'src/admin/**/*.ts', 'src/runtime/**/*.ts']);
  assert.ok(!JSON.stringify(publicBuild).includes('src/admin'));
  assert.ok(!JSON.stringify(adminBuild).includes('src/public'));

  const manifest = JSON.parse(await read('apps/api/package.json'));
  assert.equal(manifest.scripts['build:public'], 'tsc -p tsconfig.public.build.json');
  assert.equal(manifest.scripts['build:admin'], 'tsc -p tsconfig.admin.build.json');
  assert.equal(manifest.scripts['build:runtime'], 'pnpm build:public && pnpm build:admin');
  assert.equal(manifest.scripts['start:public'], 'node dist/public-main.js');
  assert.equal(manifest.scripts['start:admin'], 'node dist/admin-main.js');
});

test('each API composition owns only its own health surface', async () => {
  const publicEntry = await read('apps/api/src/public-main.ts');
  const adminEntry = await read('apps/api/src/admin-main.ts');
  const publicModule = await read('apps/api/src/public/public-app.module.ts');
  const adminModule = await read('apps/api/src/admin/admin-app.module.ts');
  const publicHealth = await read('apps/api/src/public/health.controller.ts');
  const adminHealth = await read('apps/api/src/admin/health.controller.ts');

  assert.match(publicEntry, /PublicAppModule/);
  assert.doesNotMatch(publicEntry, /AdminAppModule/);
  assert.match(adminEntry, /AdminAppModule/);
  assert.doesNotMatch(adminEntry, /PublicAppModule/);
  assert.match(publicModule, /PublicHealthController/);
  assert.doesNotMatch(publicModule, /AdminHealthController/);
  assert.match(adminModule, /AdminHealthController/);
  assert.doesNotMatch(adminModule, /PublicHealthController/);
  assert.match(publicHealth, /runtime: 'api-public'/);
  assert.match(adminHealth, /runtime: 'api-admin'/);
});

test('Docker targets are digest-pinned, non-root and copy only their runtime composition', () => {
  for (const dockerfile of [apiDockerfile, webDockerfile, adminDockerfile, workerDockerfile]) {
    const fromLines = dockerfile.split(/\r?\n/).filter((line) => line.startsWith('FROM '));
    const localAliases = new Set(
      fromLines.map((line) => /^FROM\s+\S+\s+AS\s+(\S+)$/.exec(line)?.[1]).filter((alias) => alias !== undefined),
    );
    assert.ok(fromLines.length >= 2);
    for (const line of fromLines) {
      const source = /^FROM\s+(\S+)/.exec(line)?.[1];
      if (localAliases.has(source)) continue;
      assert.equal(source, nodeImage, `unpinned or unexpected base image: ${line}`);
    }
    assert.match(dockerfile, /^USER node$/m);
    assert.doesNotMatch(dockerfile, /ORVYND_.*(?:SECRET|PASSWORD|TOKEN|PRIVATE|MFA|HMAC)/);
    assert.doesNotMatch(dockerfile, /COPY .*\.env/);
  }

  assert.match(apiDockerfile, /AS public\b/);
  assert.match(apiDockerfile, /AS admin\b/);
  assert.match(apiDockerfile, /dist\/public-runtime/);
  assert.match(apiDockerfile, /dist\/admin-runtime/);
  assert.match(apiDockerfile, /CMD \["node", "dist\/public-main\.js"\]/);
  assert.match(apiDockerfile, /CMD \["node", "dist\/admin-main\.js"\]/);
  assert.match(apiDockerfile, /runtime-package\.public\.json/);
  assert.match(apiDockerfile, /runtime-package\.admin\.json/);

  assert.match(webDockerfile, /apps\/web\/\.next\/standalone/);
  assert.doesNotMatch(webDockerfile, /apps\/admin\/\.next\/standalone/);
  assert.match(webDockerfile, /CMD \["node", "apps\/web\/server\.js"\]/);
  assert.match(adminDockerfile, /apps\/admin\/\.next\/standalone/);
  assert.doesNotMatch(adminDockerfile, /apps\/web\/\.next\/standalone/);
  assert.match(adminDockerfile, /CMD \["node", "apps\/admin\/server\.js"\]/);

  assert.match(workerDockerfile, /runtime-package\.json/);
  assert.match(workerDockerfile, /CMD \["node", "dist\/main\.js"\]/);
});

test('Next standalone output is isolated to the owning application', async () => {
  for (const [app, other] of [
    ['web', 'admin'],
    ['admin', 'web'],
  ]) {
    const config = await read(`apps/${app}/next.config.ts`);
    assert.match(config, /output: 'standalone'/);
    assert.match(config, /outputFileTracingRoot/);
    assert.doesNotMatch(config, new RegExp(`apps/${other}`));
  }
});

test('ephemeral integration harness exercises build, mount, env, filesystem and network negatives', () => {
  for (const token of [
    'orvynd-runtime-test',
    'compose',
    'build',
    'github_webhook_hmac',
    'admin_session',
    'mfa_master_key',
    'admin_setup_token',
    'github_app_private_key',
    'mail_provider_key',
    'admin-main.js',
    'public-main.js',
    'network',
    'HTTP listener',
    '/proc/net/tcp',
    'must not reach',
    'sentinel',
    'refusing to run alongside existing container',
  ]) {
    assert.ok(integration.includes(token), `integration harness missing ${token}`);
  }
  assert.doesNotMatch(integration, /\/etc\/orvynd\/data/);
  assert.doesNotMatch(integration, /docker\s+(system|volume|image|builder|container)\s+prune/);
});

test('phase 09 runtime artifacts contain no high-confidence secret', async () => {
  const patterns = [
    /-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/,
    /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
    /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
    /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
    /\bAGE-SECRET-KEY-1[0-9A-Z]+\b/,
    /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  ];
  const paths = [
    'infra/runtime/compose.yaml',
    'infra/runtime/compose.test.yaml',
    ...runtimeNames.map((name) => `infra/runtime/env/${name}.env`),
    'apps/api/Dockerfile',
    'apps/web/Dockerfile',
    'apps/admin/Dockerfile',
    'apps/worker/Dockerfile',
    'apps/api/runtime-package.public.json',
    'apps/api/runtime-package.admin.json',
    'apps/worker/runtime-package.json',
    'scripts/tests/phase09-integration.test.mjs',
  ];
  for (const relative of paths) {
    const text = await read(relative);
    for (const pattern of patterns) {
      assert.doesNotMatch(text, pattern, `${relative} contains a high-confidence secret`);
    }
  }
});
