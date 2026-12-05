import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const baseCompose = path.join(root, 'infra/runtime/compose.yaml');
const testCompose = path.join(root, 'infra/runtime/compose.test.yaml');
const project = 'orvynd-runtime-test';
const containers = {
  web: 'orvynd-runtime-test-web-1',
  'api-public': 'orvynd-runtime-test-api-public-1',
  admin: 'orvynd-runtime-test-admin-1',
  'api-admin': 'orvynd-runtime-test-api-admin-1',
  worker: 'orvynd-runtime-test-worker-1',
};
const images = {
  web: 'orvynd-runtime-test-web:phase09',
  'api-public': 'orvynd-runtime-test-api-public:phase09',
  admin: 'orvynd-runtime-test-admin-ui:phase09',
  'api-admin': 'orvynd-runtime-test-api-admin:phase09',
  worker: 'orvynd-runtime-test-worker:phase09',
};
const serviceNetworks = {
  web: 'orvynd-runtime-test-public-app',
  'api-public': 'orvynd-runtime-test-public-app',
  admin: 'orvynd-runtime-test-admin-app',
  'api-admin': 'orvynd-runtime-test-admin-app',
  worker: 'orvynd-runtime-test-worker-egress',
};
const networkNames = [
  'orvynd-runtime-test-public-app',
  'orvynd-runtime-test-admin-app',
  'orvynd-runtime-test-admin-ingress',
  'orvynd-runtime-test-worker-egress',
];
const dataNetwork = 'orvynd-runtime-test-data';
const dataNetworkSubnet = '172.31.40.0/24';
const backendDataServices = new Set(['api-public', 'api-admin', 'worker']);
const expectedSecretTargets = {
  web: [],
  'api-public': ['github_webhook_hmac', 'database_url', 'redis_url'],
  admin: [],
  'api-admin': ['admin_session', 'mfa_master_key', 'admin_setup_token', 'database_url', 'redis_url'],
  worker: ['github_app_private_key', 'mail_provider_key', 'database_url', 'redis_url'],
};
const secretValues = {
  github_webhook_hmac: 'phase09-public-webhook-hmac-sentinel-v1',
  admin_session: 'phase09-admin-session-sentinel-v1',
  mfa_master_key: 'phase09-admin-mfa-master-key-sentinel-v1',
  admin_setup_token: 'phase09-admin-setup-token-sentinel-v1',
  github_app_private_key: 'phase09-worker-github-app-key-sentinel-v1',
  mail_provider_key: 'phase09-worker-mail-provider-key-sentinel-v1',
};
const runtimeSecretValues = {
  'api-public': {
    database_url: 'postgresql://api_public:phase09-public-db@172.24.0.10:5432/orvynd',
    redis_url: 'redis://api_public:phase09-public-redis@172.24.0.20:6379/0',
  },
  'api-admin': {
    database_url: 'postgresql://api_admin:phase09-admin-db@172.24.0.10:5432/orvynd',
    redis_url: 'redis://api_admin:phase09-admin-redis@172.24.0.20:6379/0',
  },
  worker: {
    database_url: 'postgresql://worker:phase09-worker-db@172.24.0.10:5432/orvynd',
    redis_url: 'redis://worker:phase09-worker-redis@172.24.0.20:6379/0',
  },
};
const allSecretValues = [
  ...Object.values(secretValues),
  ...Object.values(runtimeSecretValues).flatMap((values) => Object.values(values)),
];
const allSecretTargets = [...new Set(Object.values(expectedSecretTargets).flat())];
function expectedSecretValue(service, target) {
  if (target === 'database_url' || target === 'redis_url') {
    return runtimeSecretValues[service][target];
  }
  return secretValues[target];
}
const forbiddenByService = {
  web: ['AdminAppModule', 'PublicAppModule', 'apps/admin/server.js', 'admin-main.js', 'public-main.js'],
  'api-public': [
    'AdminAppModule',
    'AdminHealthController',
    'admin-main',
    'dist/admin/',
    'github_app_private_key',
    'mfa_master_key',
  ],
  admin: ['AdminAppModule', 'PublicAppModule', 'apps/web/server.js', 'admin-main.js', 'public-main.js'],
  'api-admin': ['PublicAppModule', 'PublicHealthController', 'public-main', 'dist/public/', 'github_webhook_hmac'],
  worker: ['AdminAppModule', 'PublicAppModule', 'admin-main.js', 'public-main.js', 'mfa_master_key'],
};

function report(line) {
  process.stdout.write(`${line}\n`);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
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

function compose(secretRoot, args, options = {}) {
  return docker(['compose', '--project-name', project, '--file', baseCompose, '--file', testCompose, ...args], {
    ...options,
    env: { ...options.env, ORVYND_RUNTIME_SECRET_ROOT: secretRoot },
  });
}

function inspect(container, format) {
  return docker(['inspect', '--format', format, container]);
}

function containerRun(container, args, options = {}) {
  return run('docker', ['exec', container, ...args], options);
}

function containerSh(container, script, options = {}) {
  const result = containerRun(container, ['sh', '-c', script], options);
  if (result.status !== 0) {
    throw new Error(`docker exec ${container} failed:\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout.trim();
}

function containerNode(container, script, options = {}) {
  const result = containerRun(container, ['node', '-e', script], options);
  if (result.status !== 0) {
    throw new Error(`docker exec ${container} node failed:\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout.trim();
}

function waitForHealth() {
  for (let attempt = 0; attempt < 90; attempt += 1) {
    const ready = Object.values(containers).every((container) => {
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
  throw new Error('runtime test services did not become healthy within 180 seconds');
}

function containerIp(service) {
  return inspect(
    containers[service],
    `{{(index .NetworkSettings.Networks ${JSON.stringify(serviceNetworks[service])}).IPAddress}}`,
  );
}

function containerDataIp(service) {
  return inspect(containers[service], `{{(index .NetworkSettings.Networks ${JSON.stringify(dataNetwork)}).IPAddress}}`);
}

function fetchFrom(source, url) {
  const script = `let finished = false;
    const finish = (value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      process.stdout.write(value, () => process.exit(0));
    };
    const timer = setTimeout(() => finish('BLOCKED:probe-timeout'), 4000);
    fetch(${JSON.stringify(url)}, { signal: AbortSignal.timeout(2500) })
      .then(async (response) => {
        finish('REACHABLE:' + response.status + ':' + await response.text());
      })
      .catch((error) => {
        const code = error && error.cause && error.cause.code ? error.cause.code : error.name;
        finish('BLOCKED:' + code);
      });`;
  const result = containerRun(containers[source], ['node', '-e', script], { timeout: 10_000 });
  if (result.status !== 0) {
    throw new Error(`fetch probe from ${source} failed:\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout.trim();
}

const dockerInfo = run('docker', ['info', '--format', '{{.ServerVersion}}']);
const dockerAvailable = dockerInfo.status === 0;
const requireDocker = process.env.CI === 'true' || process.env.ORVYND_REQUIRE_PHASE09_DOCKER === '1';
if (!dockerAvailable && requireDocker) {
  process.stderr.write('Docker daemon is required for the Phase 09 integration test\n');
  process.exitCode = 1;
}
const skip =
  !dockerAvailable && !requireDocker
    ? 'Docker daemon unavailable; run with ORVYND_REQUIRE_PHASE09_DOCKER=1 to require it'
    : false;

test(
  'five runtime images enforce composition, env, filesystem, secret and network isolation',
  { skip, timeout: 900_000 },
  (t) => {
    for (const container of Object.values(containers)) {
      if (dockerOk(['container', 'inspect', container])) {
        throw new Error(`refusing to run alongside existing container ${container}`);
      }
    }
    for (const network of [...networkNames, dataNetwork]) {
      if (dockerOk(['network', 'inspect', network])) {
        throw new Error(`refusing to run alongside existing network ${network}`);
      }
    }

    const secretRoot = mkdtempSync(path.join(tmpdir(), 'orvynd-phase09-it-'));
    chmodSync(secretRoot, 0o755);
    for (const directory of ['api-public', 'api-admin', 'worker']) {
      const directoryPath = path.join(secretRoot, directory);
      mkdirSync(directoryPath, { recursive: true });
      chmodSync(directoryPath, 0o755);
    }
    for (const [directory, fileName, value] of [
      ['api-public', 'github-webhook-hmac', secretValues.github_webhook_hmac],
      ['api-public', 'database-url', runtimeSecretValues['api-public'].database_url],
      ['api-public', 'redis-url', runtimeSecretValues['api-public'].redis_url],
      ['api-admin', 'admin-session', secretValues.admin_session],
      ['api-admin', 'mfa-master-key', secretValues.mfa_master_key],
      ['api-admin', 'setup-token', secretValues.admin_setup_token],
      ['api-admin', 'database-url', runtimeSecretValues['api-admin'].database_url],
      ['api-admin', 'redis-url', runtimeSecretValues['api-admin'].redis_url],
      ['worker', 'github-app-private-key', secretValues.github_app_private_key],
      ['worker', 'mail-provider-key', secretValues.mail_provider_key],
      ['worker', 'database-url', runtimeSecretValues.worker.database_url],
      ['worker', 'redis-url', runtimeSecretValues.worker.redis_url],
    ]) {
      const file = path.join(secretRoot, directory, fileName);
      // Compose bind-mounts file-backed secrets, so the host owner/mode is
      // authoritative and service uid/gid/mode fields are ignored. CI is
      // unprivileged and uses only disposable synthetic values; production
      // provisioning must instead install these files as 1000:1000 mode 0400.
      writeFileSync(file, `${value}\n`, { encoding: 'ascii', mode: 0o444 });
      chmodSync(file, 0o444);
    }

    let resourcesCreated = false;
    t.after(() => {
      if (resourcesCreated) {
        for (const container of Object.values(containers)) {
          run('docker', ['rm', '--force', container]);
        }
        for (const network of [...networkNames, dataNetwork]) {
          run('docker', ['network', 'rm', network]);
        }
      }
      rmSync(secretRoot, { recursive: true, force: true });
    });

    resourcesCreated = true;
    compose(secretRoot, ['config', '--quiet'], { timeout: 60_000 });
    report(`phase09-integration: docker=${dockerInfo.stdout.trim()} skip=no`);
    docker(['network', 'create', '--driver', 'bridge', '--internal', '--subnet', dataNetworkSubnet, dataNetwork]);
    compose(secretRoot, ['build', '--pull'], { timeout: 900_000 });
    compose(secretRoot, ['up', '--detach', '--no-build'], { timeout: 120_000 });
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
    assert.deepEqual(actualContainers, Object.values(containers).sort());
    const actualNetworks = docker([
      'network',
      'ls',
      '--filter',
      `label=com.docker.compose.project=${project}`,
      '--format',
      '{{.Name}}',
    ])
      .split(/\r?\n/)
      .filter(Boolean)
      .sort();
    assert.deepEqual(actualNetworks, [...networkNames].sort());
    assert.equal(
      docker(['volume', 'ls', '--filter', `label=com.docker.compose.project=${project}`, '--format', '{{.Name}}']),
      '',
    );
    report('phase09-integration: images=5 containers=5 networks=4 volumes=0');

    for (const [service, container] of Object.entries(containers)) {
      assert.equal(inspect(container, '{{.Config.Image}}'), images[service]);
      assert.equal(inspect(container, '{{.Config.User}}'), '1000:1000');
      assert.equal(inspect(container, '{{.HostConfig.ReadonlyRootfs}}'), 'true');
      assert.equal(inspect(container, '{{json .HostConfig.CapDrop}}'), '["ALL"]');
      assert.equal(inspect(container, '{{json .HostConfig.SecurityOpt}}'), '["no-new-privileges:true"]');
      assert.equal(inspect(container, '{{.HostConfig.Init}}'), 'true');
      assert.equal(inspect(container, '{{.HostConfig.PidsLimit}}'), '128');
      assert.ok(Number(inspect(container, '{{.HostConfig.Memory}}')) > 0);
      const networkMode = inspect(container, '{{.HostConfig.NetworkMode}}');
      const expectedNetworkModes = backendDataServices.has(service)
        ? [serviceNetworks[service], dataNetwork]
        : [serviceNetworks[service]];
      assert.ok(expectedNetworkModes.includes(networkMode), `${service} has unexpected primary network ${networkMode}`);
      assert.equal(inspect(container, '{{.State.OOMKilled}}'), 'false');
      assert.equal(inspect(container, '{{.State.Health.Status}}'), 'healthy');
      assert.equal(inspect(container, '{{.HostConfig.LogConfig.Type}}'), 'json-file');
      assert.equal(inspect(container, '{{index .HostConfig.LogConfig.Config "max-size"}}'), '10m');
      assert.equal(inspect(container, '{{index .HostConfig.LogConfig.Config "max-file"}}'), '3');
      const bindings = inspect(container, '{{json .HostConfig.PortBindings}}');
      assert.ok(bindings === '{}' || bindings === 'null' || bindings === '', 'host ports must not be published');
      const networks = Object.keys(JSON.parse(inspect(container, '{{json .NetworkSettings.Networks}}')));
      const expectedContainerNetworks = backendDataServices.has(service)
        ? [serviceNetworks[service], dataNetwork]
        : [serviceNetworks[service]];
      if (service === 'admin' || service === 'api-admin') {
        expectedContainerNetworks.push('orvynd-runtime-test-admin-ingress');
      }
      assert.deepEqual(networks.sort(), expectedContainerNetworks.sort());

      const env = Object.fromEntries(
        JSON.parse(inspect(container, '{{json .Config.Env}}')).map((entry) => {
          const separator = entry.indexOf('=');
          return [entry.slice(0, separator), entry.slice(separator + 1)];
        }),
      );
      assert.equal(env.ORVYND_RUNTIME_IDENTITY, service);
      assert.equal(env.NODE_ENV, 'production');
      for (const key of Object.keys(env)) {
        assert.doesNotMatch(key, /PASSWORD|SECRET|TOKEN|PRIVATE|HMAC|MFA_MASTER/i);
      }
      for (const value of [...Object.values(env), inspect(container, '{{json .Config}}')]) {
        for (const sentinel of allSecretValues) {
          assert.ok(!value.includes(sentinel), `${service} env/image config contains a runtime secret value`);
        }
      }

      const mounts = JSON.parse(inspect(container, '{{json .Mounts}}'));
      const targets = mounts
        .map((mount) => mount.Destination)
        .filter((destination) => destination.startsWith('/run/secrets/'))
        .sort();
      assert.deepEqual(
        targets,
        expectedSecretTargets[service].map((target) => `/run/secrets/${target}`).sort(),
        `${service} secret mount set`,
      );
      const unexpectedMounts = mounts.filter(
        (mount) => !mount.Destination.startsWith('/run/secrets/') && mount.Destination !== '/tmp',
      );
      assert.deepEqual(unexpectedMounts, [], `${service} must not have data/host volume mounts`);
    }
    report('runtime-composition: separate entrypoints, images, env, networks and resource limits PASS');

    for (const [service, targets] of Object.entries(expectedSecretTargets)) {
      for (const target of targets) {
        assert.equal(
          containerSh(containers[service], `cat /run/secrets/${target}`),
          expectedSecretValue(service, target),
        );
      }
      const otherTargets = allSecretTargets.filter((target) => !targets.includes(target));
      for (const target of otherTargets) {
        assert.equal(
          containerRun(containers[service], ['sh', '-c', `test ! -e /run/secrets/${target}`]).status,
          0,
          `${service} can see ${target}`,
        );
      }
    }
    for (const container of Object.values(containers)) {
      const appScan = containerRun(container, [
        'sh',
        '-c',
        `if grep -R -I -F -l ${allSecretValues
          .map((value) => `-e ${JSON.stringify(value)}`)
          .join(' ')} /app 2>/dev/null; then exit 1; fi`,
      ]);
      assert.equal(appScan.status, 0, `${container} image filesystem contains a runtime secret sentinel`);
    }
    report('secrets: per-runtime mount sets, cross-mount absence and sentinel non-disclosure PASS');

    for (const [service, forbidden] of Object.entries(forbiddenByService)) {
      if (forbidden.length === 0) continue;
      const result = containerRun(containers[service], [
        'sh',
        '-c',
        `if grep -R -I -F -l ${forbidden.map((token) => `-e ${JSON.stringify(token)}`).join(' ')} /app 2>/dev/null; then exit 1; fi`,
      ]);
      assert.equal(result.status, 0, `${service} image contains a foreign runtime marker`);
    }
    for (const [service, paths] of Object.entries({
      web: ['/app/apps/admin', '/app/Dockerfile'],
      'api-public': ['/app/dist/admin', '/app/dist/admin-main.js', '/app/Dockerfile'],
      admin: ['/app/apps/web', '/app/Dockerfile'],
      'api-admin': ['/app/dist/public', '/app/dist/public-main.js', '/app/Dockerfile'],
      worker: ['/app/src', '/app/Dockerfile'],
    })) {
      for (const target of paths) {
        assert.equal(
          containerRun(containers[service], ['sh', '-c', `test ! -e ${JSON.stringify(target)}`]).status,
          0,
          `${service} contains ${target}`,
        );
      }
    }
    for (const [service, manifest, expectedName] of [
      ['api-public', '/app/package.json', '@orvynd/api-public-runtime'],
      ['api-admin', '/app/package.json', '@orvynd/api-admin-runtime'],
      ['worker', '/app/package.json', '@orvynd/worker-runtime'],
      ['web', '/app/apps/web/package.json', '@orvynd/web'],
      ['admin', '/app/apps/admin/package.json', '@orvynd/admin'],
    ]) {
      const parsed = JSON.parse(containerSh(containers[service], `cat ${manifest}`));
      assert.equal(parsed.name, expectedName);
      assert.equal(parsed.devDependencies, undefined);
      if (service === 'api-public' || service === 'api-admin' || service === 'worker') {
        assert.equal(parsed.scripts, undefined);
      }
    }
    for (const container of Object.values(containers)) {
      assert.notEqual(
        containerRun(container, ['sh', '-c', 'touch /app/phase09-readonly-probe']).status,
        0,
        `${container} root filesystem must be read-only`,
      );
      assert.equal(
        containerRun(container, ['sh', '-c', 'touch /tmp/phase09-tmp-probe && rm /tmp/phase09-tmp-probe']).status,
        0,
      );
    }
    report('runtime-composition: foreign module/entrypoint absence and read-only filesystems PASS');

    const publicHealth = fetchFrom('web', 'http://api-public:3020/api/v1/health/live');
    assert.match(publicHealth, /^REACHABLE:200:/);
    assert.match(publicHealth, /"runtime":"api-public"/);
    const adminHealth = fetchFrom('admin', 'http://api-admin:3021/api/v1/health/live');
    assert.match(adminHealth, /^REACHABLE:200:/);
    assert.match(adminHealth, /"runtime":"api-admin"/);
    assert.match(fetchFrom('web', 'http://127.0.0.1:3000/'), /^REACHABLE:200:.*Build better/);
    assert.match(fetchFrom('web', 'http://127.0.0.1:3000/tr'), /^REACHABLE:200:.*Daha iyi kur/);
    assert.match(fetchFrom('admin', 'http://127.0.0.1:3010/'), /^REACHABLE:200:/);
    for (const [service, port] of [
      ['web', 3000],
      ['admin', 3010],
    ]) {
      const response = fetchFrom(service, `http://127.0.0.1:${port}/theme-bootstrap.js`);
      assert.match(response, /^REACHABLE:200:/);
      assert.match(response, /orvynd-color-scheme/);
    }
    report('runtime assets: standalone public theme bootstrap is served by both web runtimes');

    const foreignTargets = [
      ['web', 'admin', 3010],
      ['web', 'api-admin', 3021],
      ['api-public', 'admin', 3010],
      ['api-public', 'api-admin', 3021],
      ['admin', 'web', 3000],
      ['admin', 'api-public', 3020],
      ['api-admin', 'web', 3000],
      ['api-admin', 'api-public', 3020],
      ['worker', 'web', 3000],
      ['worker', 'api-public', 3020],
      ['worker', 'admin', 3010],
      ['worker', 'api-admin', 3021],
    ];
    for (const [source, target, port] of foreignTargets) {
      assert.equal(serviceNetworks[source] === serviceNetworks[target], false);
      const url = `http://${containerIp(target)}:${port}/`;
      const result = fetchFrom(source, url);
      assert.match(result, /^BLOCKED:/, `${source} must not reach ${target}: ${result}`);
      assert.doesNotMatch(result, /REACHABLE:/);
    }
    for (const [source, target, port] of [
      ['api-public', 'api-admin', 3021],
      ['api-public', 'worker', 9],
      ['api-admin', 'api-public', 3020],
      ['api-admin', 'worker', 9],
      ['worker', 'api-public', 3020],
      ['worker', 'api-admin', 3021],
    ]) {
      const result = fetchFrom(source, `http://${containerDataIp(target)}:${port}/`);
      assert.match(
        result,
        /^BLOCKED:/,
        `${source} must not reach ${target} through the shared data network: ${result}`,
      );
      assert.doesNotMatch(result, /REACHABLE:/);
    }
    report('network: intra-runtime health paths reachable; all cross-runtime probes blocked');

    const workerSocketRecords = JSON.parse(
      containerNode(
        containers.worker,
        `const fs = require('node:fs');
         const listeners = [];
         for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
           if (!fs.existsSync(file)) continue;
           for (const line of fs.readFileSync(file, 'utf8').split(/\\r?\\n/).slice(1)) {
             const columns = line.trim().split(/\\s+/);
             if (columns[3] !== '0A') continue;
             const local = columns[1];
             const loopback = file === '/proc/net/tcp'
               ? local.split(':')[0].slice(6, 8) === '7F'
               : local.startsWith('00000000000000000000000001000000:');
             listeners.push({ file, local, uid: columns[7], loopback });
           }
         }
         process.stdout.write(JSON.stringify(listeners));`,
      ),
    );
    const workerRuntimeSockets = workerSocketRecords.filter(
      (listener) => listener.uid === '1000' || !listener.loopback,
    );
    assert.deepEqual(workerRuntimeSockets, [], 'worker must not expose a runtime-owned or non-loopback HTTP listener');
    report('worker: no runtime-owned or non-loopback HTTP listener and no public/admin network');
    report('phase09-integration: PASS');
  },
);
