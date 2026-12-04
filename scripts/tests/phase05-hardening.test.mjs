import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const script = await readFile(path.join(root, 'infra', 'scripts', 'phase05-hardening.sh'), 'utf8');

test('Tailscale repository and signing key are pinned', () => {
  assert.match(script, /noble\.noarmor\.gpg/);
  assert.match(script, /noble\.tailscale-keyring\.list/);
  assert.match(script, /2596A99EAAB33821893C0A79458CA832957F5868/);
  assert.match(script, /--proto '=https' --tlsv1\.2/);
});

test('bootstrap credential is stdin-only, tagged and short-lived by runbook contract', () => {
  assert.match(script, /IFS= read -r auth_key/);
  assert.match(script, /--advertise-tags='tag:orvynd-vds'/);
  assert.match(script, /--ssh=false/);
  assert.doesNotMatch(script, /tskey-[A-Za-z0-9]/);
  assert.doesNotMatch(script, /auth_key=.*(?:curl|wget)|(?:curl|wget).*auth_key/i);
});

test('non-root sudo user has key-only SSH and validated sudoers', () => {
  assert.match(script, /useradd --create-home --shell \/bin\/bash/);
  assert.match(script, /usermod --append --groups sudo/);
  assert.match(script, /visudo -cf/);
  assert.match(script, /NOPASSWD: ALL/);
  assert.match(script, /chmod 0600 "\/home\/\$\{ADMIN_USER\}\/\.ssh\/authorized_keys"/);
});

test('SSH hardening disables root, password and forwarding before reload', () => {
  for (const directive of [
    'PermitRootLogin no',
    'PasswordAuthentication no',
    'KbdInteractiveAuthentication no',
    'PubkeyAuthentication yes',
    'AuthenticationMethods publickey',
    'X11Forwarding no',
    'AllowAgentForwarding no',
    'AllowTcpForwarding no',
    'PermitTunnel no',
    'AllowUsers orvynd',
  ]) {
    assert.ok(script.includes(directive), `missing ${directive}`);
  }
  assert.ok(script.indexOf('sshd -t') < script.indexOf('systemctl reload ssh.service'));
  assert.match(script, /sshd -T/);
  assert.doesNotMatch(script, /^PermitRootLogin yes$/m);
  assert.doesNotMatch(script, /^PasswordAuthentication yes$/m);
});

test('host firewall defaults to deny and exposes SSH only on tailscale0', () => {
  assert.match(script, /ufw default deny incoming/);
  assert.match(script, /ufw default allow outgoing/);
  assert.match(script, /ufw allow in on tailscale0 to any port 22 proto tcp/);
  assert.doesNotMatch(script, /ufw allow (?:OpenSSH|ssh|\d+\/tcp)/i);
  assert.doesNotMatch(script, /ufw allow in on (?:ens|eth|docker|br-)/);
});

test('firewall cutover requires owner and provider-console proof', () => {
  assert.match(script, /ORVYND_OWNER_TAILSCALE_VERIFIED:-\} != 'yes'/);
  assert.match(script, /ORVYND_PROVIDER_CONSOLE_VERIFIED:-\} != 'yes'/);
  assert.ok(script.indexOf('ORVYND_PROVIDER_CONSOLE_VERIFIED') < script.indexOf('ufw --force enable'));
});

test('no wildcard listener or public admin fallback is introduced', () => {
  assert.doesNotMatch(script, /0\.0\.0\.0:(?:443|8443)|\[::\]:443|caddy-admin/);
  assert.doesNotMatch(script, /tailscale up[^\n]*--ssh=true/);
});
