import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const baseCompose = path.join(root, 'infra/data/compose.yaml');
const testCompose = path.join(root, 'infra/data/compose.test.yaml');
const project = 'orvynd-data-test';
const network = 'orvynd-data-test-data';
const postgres = 'orvynd-data-test-postgres-1';
const redis = 'orvynd-data-test-redis-1';
const volumes = ['orvynd-data-test-postgres', 'orvynd-data-test-redis'];
const containers = [postgres, redis];
const expectedPostgresImage =
  'postgres:18.7-alpine3.23@sha256:339a86bf416979bb4d3d2e30a1f9e096e7302564faff4151b804cf53463059d5';
const expectedRedisImage =
  'redis:8.8.5-alpine3.23@sha256:83d8462d991ddfb50e6d9602c6b04392599574d3a7c29285b8e39736b1c59d75';
const expectedModules = '[{"name":"vectorset","ver":1,"path":"","args":[]}]';
const marker = 'phase08-integration-v1';

function report(line) {
  process.stdout.write(`${line}\n`);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: options.timeout ?? 30_000,
    input: options.input,
    env: options.env ? { ...process.env, ...options.env } : process.env,
  });
  if (result.error) throw result.error;
  return result;
}

function docker(args, options = {}) {
  const result = run('docker', args, options);
  if (result.status !== 0) {
    throw new Error(`docker ${args.join(' ')} failed:\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout.trim();
}

function dockerOk(args) {
  return run('docker', args).status === 0;
}

function compose(args, options = {}) {
  return docker(['compose', '--project-name', project, '--file', baseCompose, '--file', testCompose, ...args], options);
}

function inspect(container, format) {
  return docker(['inspect', '--format', format, container]);
}

function containerSh(container, script, options = {}) {
  return docker(['exec', container, 'sh', '-c', script], options);
}

function redisCli(command, options = {}) {
  return containerSh(
    redis,
    `export REDISCLI_AUTH="$(cat /run/secrets/redis_password)"
     exec redis-cli --no-auth-warning --user orvynd_bootstrap -h 172.24.0.20 ${command}`,
    options,
  );
}

function waitForHealth() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const ready = containers.every((container) => {
      const result = run('docker', [
        'inspect',
        '--format',
        '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}',
        container,
      ]);
      return result.status === 0 && result.stdout.trim() === 'running|healthy';
    });
    if (ready) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
  }
  throw new Error('test data services did not become healthy within 120 seconds');
}

const dockerInfo = run('docker', ['info', '--format', '{{.ServerVersion}}']);
const dockerAvailable = dockerInfo.status === 0;
const requireDocker = process.env.CI === 'true' || process.env.ORVYND_REQUIRE_PHASE08_DOCKER === '1';
if (!dockerAvailable && requireDocker) {
  process.stderr.write('Docker daemon is required for the Phase 08 integration test\n');
  process.exitCode = 1;
}
const skip =
  !dockerAvailable && !requireDocker
    ? 'Docker daemon unavailable; run with ORVYND_REQUIRE_PHASE08_DOCKER=1 to require it'
    : false;

test(
  'isolated PostgreSQL/Redis test stack enforces auth, network boundaries and restart persistence',
  { skip, timeout: 300_000 },
  (t) => {
    for (const container of [...containers, 'orvynd-data-postgres-1', 'orvynd-data-redis-1']) {
      if (dockerOk(['container', 'inspect', container])) {
        throw new Error(`refusing to run alongside existing container ${container}`);
      }
    }
    const networkNames = docker(['network', 'ls', '--format', '{{.Name}}']).split(/\r?\n/).filter(Boolean);
    for (const name of networkNames) {
      const ipam = docker(['network', 'inspect', '--format', '{{json .IPAM.Config}}', name]);
      if (ipam.includes('"Subnet":"172.24.0.0/24"')) {
        throw new Error(`refusing to overlap data subnet already used by ${name}`);
      }
    }
    for (const volume of volumes) {
      if (dockerOk(['volume', 'inspect', volume])) {
        throw new Error(`test volume already exists: ${volume}`);
      }
    }

    const secretDir = mkdtempSync(path.join(tmpdir(), 'orvynd-phase08-it-'));
    const postgresPassword = randomBytes(48).toString('hex');
    // Public fixed credentials for throwaway containers only; production secrets
    // are owner-provisioned and never used by this harness. The ACL verifier is
    // precomputed so the test does not perform password hashing itself.
    const redisPassword = '42'.repeat(48);
    const redisAclVerifier = 'f02447f4dcb030f43dee02553f4cdcd4f67f0f663c10b9750fb314982c089a6c';
    chmodSync(secretDir, 0o755);
    for (const [name, value] of [
      ['postgres_password', `${postgresPassword}\n`],
      ['redis_password', `${redisPassword}\n`],
      ['redis.acl', `user default off\nuser orvynd_bootstrap on #${redisAclVerifier} ~* &* +@all\n`],
    ]) {
      const file = path.join(secretDir, name);
      writeFileSync(file, value, { encoding: 'ascii', mode: 0o444 });
      chmodSync(file, 0o444);
    }

    let resourcesCreated = false;
    t.after(() => {
      if (resourcesCreated) {
        for (const container of containers) {
          run('docker', ['rm', '--force', container]);
        }
        for (const volume of volumes) {
          run('docker', ['volume', 'rm', volume]);
        }
        run('docker', ['network', 'rm', network]);
      }
      rmSync(secretDir, { recursive: true, force: true });
    });

    resourcesCreated = true;
    compose(['config', '--quiet'], { env: { ORVYND_DATA_SECRET_DIR: secretDir } });
    compose(['up', '--detach', '--pull', 'always'], {
      env: { ORVYND_DATA_SECRET_DIR: secretDir },
      timeout: 240_000,
    });
    waitForHealth();

    const actualContainers = docker([
      'ps',
      '-a',
      '--filter',
      `label=com.docker.compose.project=${project}`,
      '--format',
      '{{.Names}}',
    ])
      .split(/\r?\n/)
      .filter(Boolean)
      .sort();
    assert.deepEqual(actualContainers, [...containers].sort());
    const actualVolumes = docker([
      'volume',
      'ls',
      '--filter',
      `label=com.docker.compose.project=${project}`,
      '--format',
      '{{.Name}}',
    ])
      .split(/\r?\n/)
      .filter(Boolean)
      .sort();
    assert.deepEqual(actualVolumes, [...volumes].sort());
    assert.equal(
      docker(['network', 'ls', '--filter', `label=com.docker.compose.project=${project}`, '--format', '{{.Name}}']),
      network,
    );
    assert.equal(docker(['network', 'inspect', '--format', '{{.Internal}}', network]), 'true');
    assert.equal(docker(['network', 'inspect', '--format', '{{.EnableIPv6}}', network]), 'false');
    assert.equal(
      docker(['network', 'inspect', '--format', '{{range .IPAM.Config}}[{{.Subnet}} {{.Gateway}}]{{end}}', network]),
      '[172.24.0.0/24 172.24.0.1]',
    );

    for (const [container, image, user, memory, pids] of [
      [postgres, expectedPostgresImage, '70:70', '1073741824', '256'],
      [redis, expectedRedisImage, '999:1000', '268435456', '128'],
    ]) {
      assert.equal(inspect(container, '{{.Config.Image}}'), image);
      assert.equal(inspect(container, '{{.Config.User}}'), user);
      assert.equal(inspect(container, '{{.HostConfig.ReadonlyRootfs}}'), 'true');
      assert.equal(inspect(container, '{{json .HostConfig.CapDrop}}'), '["ALL"]');
      assert.equal(inspect(container, '{{json .HostConfig.SecurityOpt}}'), '["no-new-privileges:true"]');
      assert.equal(inspect(container, '{{.HostConfig.Init}}'), 'true');
      assert.equal(inspect(container, '{{.HostConfig.Memory}}'), memory);
      assert.equal(inspect(container, '{{.HostConfig.PidsLimit}}'), pids);
      assert.equal(inspect(container, '{{.HostConfig.NetworkMode}}'), network);
      assert.equal(inspect(container, '{{.State.OOMKilled}}'), 'false');
      const bindings = inspect(container, '{{json .HostConfig.PortBindings}}');
      assert.ok(bindings === '{}' || bindings === 'null' || bindings === '', 'host ports must not be published');
      assert.equal(inspect(container, '{{.HostConfig.LogConfig.Type}}'), 'json-file');
      assert.equal(inspect(container, '{{index .HostConfig.LogConfig.Config "max-size"}}'), '10m');
      assert.equal(inspect(container, '{{index .HostConfig.LogConfig.Config "max-file"}}'), '3');
      assert.equal(inspect(container, '{{.State.Health.Status}}'), 'healthy');
    }

    const postgresSettings = containerSh(
      postgres,
      `PGPASSWORD="$(cat /run/secrets/postgres_password)"; export PGPASSWORD
       exec psql -X -A -t -v ON_ERROR_STOP=1 -h 172.24.0.10 -U orvynd_bootstrap -d orvynd -c "SELECT 'server_version=' || current_setting('server_version') || ',shared_buffers=' || current_setting('shared_buffers') || ',max_connections=' || current_setting('max_connections') || ',password_encryption=' || current_setting('password_encryption')"`,
    );
    assert.equal(
      postgresSettings,
      'server_version=18.7,shared_buffers=256MB,max_connections=50,password_encryption=scram-sha-256',
    );
    const trustRules = containerSh(
      postgres,
      `PGPASSWORD="$(cat /run/secrets/postgres_password)"; export PGPASSWORD
       exec psql -X -A -t -v ON_ERROR_STOP=1 -h 172.24.0.10 -U orvynd_bootstrap -d orvynd -c "SELECT count(*) FROM pg_hba_file_rules WHERE error IS NULL AND auth_method = 'trust'"`,
    );
    assert.equal(trustRules, '0');
    const wrongPostgres = run('docker', [
      'exec',
      '-e',
      'PGPASSWORD=phase08-invalid',
      postgres,
      'psql',
      '-X',
      '-q',
      '-v',
      'ON_ERROR_STOP=1',
      '-h',
      '172.24.0.10',
      '-U',
      'orvynd_bootstrap',
      '-d',
      'orvynd',
      '-c',
      'SELECT 1',
    ]);
    assert.notEqual(wrongPostgres.status, 0, 'PostgreSQL must reject an invalid password');

    assert.equal(redisCli('CONFIG GET maxmemory | tail -n 1'), '8388608');
    assert.equal(redisCli('CONFIG GET maxmemory-policy | tail -n 1'), 'noeviction');
    assert.equal(redisCli('CONFIG GET appendonly | tail -n 1'), 'yes');
    assert.equal(redisCli('CONFIG GET appendfsync | tail -n 1'), 'everysec');
    assert.equal(redisCli('CONFIG GET protected-mode | tail -n 1'), 'yes');
    assert.equal(redisCli('CONFIG GET enable-debug-command | tail -n 1'), 'no');
    assert.equal(redisCli('CONFIG GET enable-module-command | tail -n 1'), 'no');
    assert.equal(redisCli('CONFIG GET enable-protected-configs | tail -n 1'), 'no');
    assert.equal(redisCli('--json MODULE LIST'), expectedModules);
    const wrongRedis = run('docker', [
      'exec',
      '-e',
      'REDISCLI_AUTH=phase08-invalid',
      redis,
      'redis-cli',
      '--no-auth-warning',
      '--user',
      'orvynd_bootstrap',
      '-h',
      '172.24.0.20',
      'PING',
    ]);
    assert.ok(!(wrongRedis.stdout + wrongRedis.stderr).includes('PONG'));
    const unauthenticated = run('docker', [
      'exec',
      redis,
      'redis-cli',
      '--no-auth-warning',
      '-h',
      '172.24.0.20',
      'PING',
    ]);
    assert.ok(!(unauthenticated.stdout + unauthenticated.stderr).includes('PONG'));

    assert.equal(
      containerSh(postgres, 'nc -z -w 3 172.24.0.20 6379 >/dev/null 2>&1; printf "%s" "$?"'),
      '0',
      'PostgreSQL must reach Redis on the data network',
    );
    assert.equal(
      containerSh(redis, 'nc -z -w 3 172.24.0.10 5432 >/dev/null 2>&1; printf "%s" "$?"'),
      '0',
      'Redis must reach PostgreSQL on the data network',
    );
    for (const container of containers) {
      for (const target of ['1.1.1.1 443', '172.22.0.10 8080', '172.23.0.10 8443']) {
        const probe = run('docker', ['exec', container, 'sh', '-c', `nc -z -w 3 ${target} >/dev/null 2>&1`]);
        assert.notEqual(probe.status, 0, `${container} must not reach ${target}`);
      }
    }

    docker(
      [
        'exec',
        '-i',
        postgres,
        'sh',
        '-c',
        'PGPASSWORD="$(cat /run/secrets/postgres_password)"; export PGPASSWORD; exec psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U orvynd_bootstrap -d orvynd',
      ],
      {
        input: `CREATE TABLE public.orvynd_phase08_persistence_probe (id integer PRIMARY KEY, value text NOT NULL);
INSERT INTO public.orvynd_phase08_persistence_probe (id, value) VALUES (1, '${marker}');
`,
      },
    );
    redisCli(`SET orvynd:phase08:persistence-probe ${marker}`);
    redisCli('SAVE');
    docker(['restart', postgres, redis], { timeout: 120_000 });
    waitForHealth();

    const persistedPostgres = containerSh(
      postgres,
      `PGPASSWORD="$(cat /run/secrets/postgres_password)"; export PGPASSWORD
       exec psql -X -A -t -v ON_ERROR_STOP=1 -h 172.24.0.10 -U orvynd_bootstrap -d orvynd -c "SELECT value FROM public.orvynd_phase08_persistence_probe WHERE id = 1"`,
    );
    const persistedRedis = redisCli('GET orvynd:phase08:persistence-probe');
    assert.equal(persistedPostgres, marker);
    assert.equal(persistedRedis, marker);

    containerSh(
      postgres,
      `PGPASSWORD="$(cat /run/secrets/postgres_password)"; export PGPASSWORD
       exec psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U orvynd_bootstrap -d orvynd -c "DROP TABLE public.orvynd_phase08_persistence_probe"`,
    );
    redisCli('DEL orvynd:phase08:persistence-probe');
    redisCli('SAVE');
    const remainingTable = containerSh(
      postgres,
      `PGPASSWORD="$(cat /run/secrets/postgres_password)"; export PGPASSWORD
       exec psql -X -A -t -v ON_ERROR_STOP=1 -h 127.0.0.1 -U orvynd_bootstrap -d orvynd -c "SELECT to_regclass('public.orvynd_phase08_persistence_probe') IS NOT NULL"`,
    );
    assert.equal(remainingTable, 'f');
    assert.equal(redisCli('EXISTS orvynd:phase08:persistence-probe'), '0');

    for (const container of containers) {
      const inspectText = docker(['inspect', container]);
      const logs = run('docker', ['logs', '--tail', '200', container]);
      const logText = logs.stdout + logs.stderr;
      for (const secret of [postgresPassword, redisPassword, redisAclVerifier]) {
        assert.ok(!inspectText.includes(secret), `${container} inspect exposes a test secret`);
        assert.ok(!logText.includes(secret), `${container} logs expose a test secret`);
      }
    }

    report('phase08-integration: PASS');
    report('postgres: SCRAM-only, invalid password denied, runtime settings verified');
    report('redis: ACL enforced, invalid/unauthenticated access denied, no loadable modules');
    report('network: data path reachable; internet/public/admin targets blocked');
    report('persistence: PostgreSQL/Redis markers survived docker restart and were removed');
    report('host ports: none');
  },
);

for (const file of [baseCompose, testCompose]) {
  assert.ok(readFileSync(file, 'utf8').length > 0);
}

report(
  `phase08-integration: docker=${dockerAvailable ? dockerInfo.stdout.trim() : 'unavailable'} skip=${skip ? 'yes' : 'no'}`,
);
