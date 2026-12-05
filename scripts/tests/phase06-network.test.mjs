import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import YAML from 'yaml';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (relative) => readFile(path.join(root, relative), 'utf8');

const compose = YAML.parse(await read('infra/compose/compose.yaml'));
const dockerfile = await read('infra/caddy/Dockerfile');
const corednsDockerfile = await read('infra/coredns/Dockerfile');
const publicCaddy = await read('infra/caddy-public/Caddyfile.bootstrap');
const adminBootstrap = await read('infra/caddy-admin/Caddyfile.bootstrap');
const adminProduction = await read('infra/caddy-admin/Caddyfile.production');
const cloudflare = await read('infra/caddy-public/cloudflare-trusted-proxies.caddy');
const corefile = await read('infra/private-dns/Corefile');
const firewall = await read('infra/scripts/orvynd-docker-firewall.sh');
const installer = await read('infra/scripts/phase06-network.sh');
const privateStarter = await read('infra/scripts/orvynd-private-infra-start.sh');
const networkEnv = await read('infra/compose/network.env');
const preFirewallUnit = await read('infra/systemd/orvynd-docker-firewall-pre.service');
const dockerDropIn = await read('infra/systemd/docker.service.d/orvynd-pre-firewall.conf');
const publicUnit = await read('infra/systemd/orvynd-caddy-public.service');
const privateUnit = await read('infra/systemd/orvynd-private-infra.service');

const expectedPorts = {
  'caddy-public': ['31.57.187.104:80:8080/tcp', '31.57.187.104:443:8443/tcp'],
  'caddy-admin': ['100.77.39.120:443:8443/tcp'],
  'private-dns': ['100.77.39.120:53:5353/udp', '100.77.39.120:53:5353/tcp'],
};

test('Caddy and CoreDNS images are immutable and the Cloudflare module is pinned', () => {
  assert.match(dockerfile, /caddy:2\.11\.9-builder-alpine@sha256:[a-f0-9]{64}/);
  assert.match(dockerfile, /caddy:2\.11\.9-alpine@sha256:[a-f0-9]{64}/);
  assert.match(dockerfile, /CADDY_DNS_CLOUDFLARE_VERSION=v0\.2\.4/);
  assert.match(dockerfile, /ENV CADDY_DISABLE_INSTALL_ROOT_CERT=1/);
  assert.match(dockerfile, /USER 65532:65532/);
  assert.doesNotMatch(dockerfile, /:latest\b|--with github\.com\/caddy-dns\/cloudflare\s/);
  assert.match(corednsDockerfile, /coredns\/coredns:1\.12\.4@sha256:[a-f0-9]{64}/);
  assert.match(corednsDockerfile, /caddy:2\.11\.9-alpine@sha256:[a-f0-9]{64}/);
  assert.match(corednsDockerfile, /setcap -r \/coredns/);
  assert.match(corednsDockerfile, /USER 65532:65532/);
  assert.equal(compose.services['private-dns'].image, 'orvynd/coredns:1.12.4-capability-free');
  assert.deepEqual(compose.services['private-dns'].build, {
    context: '../coredns',
    dockerfile: 'Dockerfile',
  });
});

test('Compose publishes only explicit public and Tailscale addresses', () => {
  for (const [service, ports] of Object.entries(expectedPorts)) {
    assert.deepEqual(compose.services[service].ports, ports);
    assert.equal(compose.services[service].pull_policy, 'never');
    for (const port of compose.services[service].ports) {
      assert.ok(!port.startsWith(':'));
      assert.ok(!port.includes('0.0.0.0'));
      assert.ok(!port.includes('[::]'));
    }
  }
  assert.equal(compose.services['caddy-public'].networks['public-edge'].ipv4_address, '172.22.0.10');
  assert.equal(compose.services['caddy-admin'].networks['admin-edge'].ipv4_address, '172.23.0.10');
  assert.equal(compose.services['private-dns'].networks['admin-edge'].ipv4_address, '172.23.0.20');
});

test('every infrastructure container drops host and Linux privileges', () => {
  for (const service of Object.values(compose.services)) {
    assert.equal(service.read_only, true);
    assert.equal(service.user, '65532:65532');
    assert.deepEqual(service.cap_drop, ['ALL']);
    assert.ok(service.security_opt.includes('no-new-privileges:true'));
    assert.equal(service.init, true);
    assert.equal(service.logging.options['max-size'], '10m');
    assert.equal(service.logging.options['max-file'], '3');
    assert.ok(!JSON.stringify(service.volumes ?? []).includes('docker.sock'));
  }
  assert.deepEqual(compose.services['caddy-admin'].env_file, ['/etc/orvynd/caddy-admin.env']);
});

test('public Caddy uses explicit bind and Cloudflare-only trusted proxies', () => {
  assert.match(publicCaddy, /bind 172\.22\.0\.10/);
  assert.match(publicCaddy, /protocols h1 h2/);
  assert.match(publicCaddy, /import \/etc\/caddy\/cloudflare-trusted-proxies\.caddy/);
  assert.match(publicCaddy, /trusted_proxies_strict/);
  assert.match(publicCaddy, /client_ip_headers CF-Connecting-IP X-Forwarded-For/);
  assert.doesNotMatch(publicCaddy, /admin\.orvynd\.com|0\.0\.0\.0|\[::\]/);
  assert.doesNotMatch(publicCaddy, /^bind\s+\*:|^bind\s+$/m);
});

test('private Caddy is Tailscale-only and production uses DNS-01', () => {
  for (const config of [adminBootstrap, adminProduction]) {
    assert.ok(config.split(/\r?\n/).includes('https://admin.orvynd.com {'));
    assert.match(config, /bind 172\.23\.0\.10/);
    assert.match(config, /protocols h1 h2/);
    assert.doesNotMatch(config, /0\.0\.0\.0|\[::\]|http:\/\/admin\.orvynd\.com/);
  }
  assert.match(adminBootstrap, /tls internal/);
  assert.match(adminProduction, /dns cloudflare \{env\.CLOUDFLARE_API_TOKEN\}/);
  assert.match(adminProduction, /acme_ca https:\/\/acme-v02\.api\.letsencrypt\.org\/directory/);
  assert.doesNotMatch(adminProduction, /tls internal|CLOUDFLARE_API_TOKEN=[A-Za-z0-9]/);
});

test('Cloudflare range file is the single versioned source for proxy and firewall policy', () => {
  const cidrs = cloudflare
    .split(/\r?\n/)
    .filter((line) => line.startsWith('trusted_proxies static '))
    .flatMap((line) => line.split(/\s+/).slice(2));
  assert.equal(cidrs.filter((cidr) => !cidr.includes(':')).length, 15);
  assert.equal(cidrs.filter((cidr) => cidr.includes(':')).length, 7);
  assert.ok(
    cloudflare
      .split(/\r?\n/)
      .includes('# Sources: https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6'),
  );
  assert.match(firewall, /CLOUDFLARE_FILE=.*cloudflare-trusted-proxies\.caddy/);
});

test('private DNS is authoritative only and has no recursive forwarder', () => {
  assert.ok(corefile.split(/\r?\n/).includes('admin.orvynd.com:5353 {'));
  assert.match(corefile, /bind 172\.23\.0\.20/);
  assert.match(corefile, /100\.77\.39\.120 admin\.orvynd\.com/);
  assert.doesNotMatch(corefile, /forward\s|0\.0\.0\.0|\[::\]/);
});

test('DOCKER-USER is fail-closed for external traffic and keeps Docker isolation', () => {
  assert.match(firewall, /ORVYND-INGRESS-A/);
  assert.match(firewall, /ORVYND-INGRESS-B/);
  assert.match(firewall, /ESTABLISHED,RELATED -j RETURN/);
  assert.match(firewall, /-i "\$\{ORVYND_PUBLIC_INTERFACE\}" -j DROP/);
  assert.match(firewall, /-i tailscale0 -j DROP/);
  assert.match(firewall, /-d "\$\{ORVYND_PUBLIC_CONTAINER_IPV4\}" -p tcp --dport 8080 -j RETURN/);
  assert.match(firewall, /-d "\$\{ORVYND_PUBLIC_CONTAINER_IPV4\}" -p tcp --dport 8443 -j RETURN/);
  assert.match(firewall, /-d "\$\{ORVYND_ADMIN_CONTAINER_IPV4\}" -p tcp --dport 8443 -j RETURN/);
  assert.match(firewall, /-d "\$\{ORVYND_PRIVATE_DNS_CONTAINER_IPV4\}" -p udp --dport 5353 -j RETURN/);
  assert.match(firewall, /pre_docker_family\(\)/);
  assert.match(firewall, /pre-Docker fail-closed chain installed/);
  assert.match(firewall, /pgrep -x dockerd/);
  assert.match(firewall, /unmanaged DOCKER-USER rule in pre-docker mode/);
  assert.doesNotMatch(firewall, /-j ACCEPT/);
  assert.match(firewall, /wildcard public IPv4 is forbidden/);
});

test('Docker cannot start before the fail-closed pre-Docker firewall', () => {
  assert.match(preFirewallUnit, /Before=docker\.service/);
  assert.doesNotMatch(preFirewallUnit, /^Before=.*docker\.socket/m);
  assert.match(preFirewallUnit, /PartOf=docker\.service/);
  assert.match(preFirewallUnit, /orvynd-docker-firewall\.sh pre-docker/);
  assert.match(dockerDropIn, /Requires=orvynd-docker-firewall-pre\.service/);
  assert.match(dockerDropIn, /After=orvynd-docker-firewall-pre\.service/);
  assert.doesNotMatch(preFirewallUnit, /\[Install\]|WantedBy=multi-user\.target/);
  assert.doesNotMatch(installer, /systemctl enable orvynd-docker-firewall-pre\.service/);
  assert.match(installer, /systemctl disable orvynd-docker-firewall-pre\.service/);
  assert.match(installer, /multi-user\.target\.wants\/orvynd-docker-firewall-pre\.service/);
});

test('Tailscale private listener starts only after tailscaled and firewall', () => {
  assert.match(privateStarter, /ORVYND_TAILSCALE_IPV4/);
  assert.match(privateStarter, /BackendState/);
  assert.match(privateStarter, /\[\[:space:\]\]/);
  assert.match(privateStarter, /ip -4 addr show dev tailscale0/);
  assert.match(privateStarter, /private listener not started/);
  assert.doesNotMatch(privateStarter, /0\.0\.0\.0|tailscale up/);
  assert.match(installer, /tailscale set --accept-dns=false/);
  assert.match(networkEnv, /ORVYND_TAILSCALE_IPV4=100\.77\.39\.120/);
  assert.match(publicUnit, /Requires=docker\.service orvynd-docker-firewall\.service/);
  assert.match(privateUnit, /Requires=docker\.service orvynd-docker-firewall\.service tailscaled\.service/);
  assert.match(privateUnit, /After=docker\.service orvynd-docker-firewall\.service tailscaled\.service/);
});

test('production DNS-01 activation is gated by bootstrap acceptance and secret file checks', () => {
  assert.match(installer, /ORVYND_PHASE06_BOOTSTRAP_VERIFIED:-\}/);
  assert.match(installer, /\^CLOUDFLARE_API_TOKEN=\.\+\$/);
  assert.match(installer, /stat -c '%a'.*caddy-admin\.env.*'600'/);
  assert.ok(installer.indexOf('ORVYND_PHASE06_BOOTSTRAP_VERIFIED') < installer.indexOf('Caddyfile.production'));
});
