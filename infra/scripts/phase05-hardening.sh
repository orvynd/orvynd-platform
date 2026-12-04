#!/usr/bin/env bash
set -Eeuo pipefail

export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export DEBIAN_FRONTEND=noninteractive

readonly ADMIN_USER='orvynd'
readonly TAILSCALE_KEY_FINGERPRINT='2596A99EAAB33821893C0A79458CA832957F5868'
readonly TAILSCALE_KEYRING='/usr/share/keyrings/tailscale-archive-keyring.gpg'
readonly TAILSCALE_SOURCE='/etc/apt/sources.list.d/tailscale.list'
readonly SSHD_DROP_IN='/etc/ssh/sshd_config.d/00-orvynd-hardening.conf'

log() {
  printf '[phase05] %s\n' "$*" >&2
}

require_root() {
  if [[ ${EUID} -ne 0 ]]; then
    log 'root is required'
    exit 1
  fi
}

install_tailscale() {
  require_root
  # shellcheck disable=SC1091
  . /etc/os-release
  [[ ${ID:-} == 'ubuntu' && ${VERSION_CODENAME:-} == 'noble' ]]

  local work
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' RETURN

  curl -fsSL --proto '=https' --tlsv1.2 \
    https://pkgs.tailscale.com/stable/ubuntu/noble.noarmor.gpg \
    -o "${work}/tailscale.gpg"
  curl -fsSL --proto '=https' --tlsv1.2 \
    https://pkgs.tailscale.com/stable/ubuntu/noble.tailscale-keyring.list \
    -o "${work}/tailscale.list"

  local actual_fingerprint
  actual_fingerprint="$(gpg --show-keys --with-colons "${work}/tailscale.gpg" 2>/dev/null |
    awk -F: '$1 == "fpr" { print $10; exit }')"
  if [[ ${actual_fingerprint} != "${TAILSCALE_KEY_FINGERPRINT}" ]]; then
    log "unexpected Tailscale signing key fingerprint: ${actual_fingerprint}"
    exit 1
  fi

  install -m 0644 "${work}/tailscale.gpg" "${TAILSCALE_KEYRING}"
  install -m 0644 "${work}/tailscale.list" "${TAILSCALE_SOURCE}"
  apt-get update
  apt-get install -y --no-install-recommends tailscale
  systemctl enable tailscaled.service
  systemctl start tailscaled.service
  tailscale version
  systemctl is-active tailscaled.service
}

create_admin() {
  require_root
  local public_key="${1:-}"
  if [[ ! ${public_key} =~ ^ssh-ed25519[[:space:]]+[A-Za-z0-9+/=]+([[:space:]].*)?$ ]]; then
    log 'a single ssh-ed25519 public key is required'
    exit 2
  fi
  if [[ ${public_key} == *$'\n'* || ${public_key} == *$'\r'* ]]; then
    log 'multiline public keys are not accepted'
    exit 2
  fi

  if ! id "${ADMIN_USER}" >/dev/null 2>&1; then
    useradd --create-home --shell /bin/bash --comment 'Orvynd non-root administrator' "${ADMIN_USER}"
  fi
  usermod --append --groups sudo "${ADMIN_USER}"
  # '*' disables password authentication without marking the account as locked.
  usermod --password '*' "${ADMIN_USER}"

  install -d -m 0700 -o "${ADMIN_USER}" -g "${ADMIN_USER}" "/home/${ADMIN_USER}/.ssh"
  printf '%s\n' "${public_key}" >"/home/${ADMIN_USER}/.ssh/authorized_keys"
  chown "${ADMIN_USER}:${ADMIN_USER}" "/home/${ADMIN_USER}/.ssh/authorized_keys"
  chmod 0600 "/home/${ADMIN_USER}/.ssh/authorized_keys"

  local sudoers_tmp
  sudoers_tmp="$(mktemp)"
  printf '%s ALL=(ALL:ALL) NOPASSWD: ALL\n' "${ADMIN_USER}" >"${sudoers_tmp}"
  visudo -cf "${sudoers_tmp}"
  install -m 0440 -o root -g root "${sudoers_tmp}" /etc/sudoers.d/90-orvynd-admin
  rm -f "${sudoers_tmp}"

  sshd -t
  id "${ADMIN_USER}"
  sudo -u "${ADMIN_USER}" sudo -n true
  log 'non-root sudo key bootstrap complete'
}

authenticate_tailscale() {
  require_root
  local auth_key=''
  IFS= read -r auth_key
  if [[ -z ${auth_key} ]]; then
    log 'a short-lived bootstrap credential must be provided on stdin'
    exit 2
  fi

  tailscale up \
    --auth-key="${auth_key}" \
    --hostname='orvynd-vds' \
    --advertise-tags='tag:orvynd-vds' \
    --ssh=false \
    --accept-routes=false \
    --reset
  unset auth_key

  local ipv4
  ipv4="$(tailscale ip -4)"
  [[ ${ipv4} =~ ^100\.[0-9]+\.[0-9]+\.[0-9]+$ ]]
  printf 'tailscale_ipv4=%s\n' "${ipv4}"
  tailscale status --json
}

harden_ssh_firewall() {
  require_root
  local tailscale_ipv4="${1:-}"
  if [[ ${tailscale_ipv4} != "$(tailscale ip -4 2>/dev/null)" ]]; then
    log 'the expected Tailscale IPv4 does not match this host'
    exit 1
  fi
  if [[ ${ORVYND_OWNER_TAILSCALE_VERIFIED:-} != 'yes' ]]; then
    log 'owner Tailscale SSH/sudo verification is required before firewall cutover'
    exit 2
  fi
  if [[ ${ORVYND_PROVIDER_CONSOLE_VERIFIED:-} != 'yes' ]]; then
    log 'provider console verification is required before firewall cutover'
    exit 2
  fi
  [[ -s /home/${ADMIN_USER}/.ssh/authorized_keys ]]

  cat >"${SSHD_DROP_IN}" <<'EOF'
# Orvynd Faz 05 baseline hardening. Loaded before cloud-init defaults.
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AuthenticationMethods publickey
X11Forwarding no
AllowAgentForwarding no
AllowTcpForwarding no
PermitTunnel no
MaxAuthTries 3
LoginGraceTime 30
AllowUsers orvynd
EOF
  chmod 0600 "${SSHD_DROP_IN}"
  sshd -t
  systemctl enable ssh.socket >/dev/null
  systemctl reload ssh.service

  local effective
  effective="$(sshd -T | grep -E '^(permitrootlogin|passwordauthentication|kbdinteractiveauthentication|pubkeyauthentication|x11forwarding|allowagentforwarding|allowtcpforwarding|permittunnel|maxauthtries|logingracetime|allowusers) ')"
  printf '%s\n' "${effective}"
  ! grep -Eq '^permitrootlogin yes$|^passwordauthentication yes$' <<<"${effective}"

  ufw default deny incoming
  ufw default allow outgoing
  ufw allow in on tailscale0 to any port 22 proto tcp comment 'Orvynd owner SSH over Tailscale'
  ufw allow 41641/udp comment 'Tailscale WireGuard direct path'
  ufw logging low
  ufw --force enable
  systemctl enable tailscaled.service >/dev/null

  ufw status verbose
  log 'SSH and host firewall cutover complete'
}

verify() {
  require_root
  printf '%s\n' '--- ssh-effective ---'
  sshd -T | grep -E '^(permitrootlogin|passwordauthentication|kbdinteractiveauthentication|pubkeyauthentication|x11forwarding|allowagentforwarding|allowtcpforwarding|permittunnel|maxauthtries|logingracetime|allowusers) '
  printf '%s\n' '--- tailscale ---'
  tailscale ip -4
  tailscale status --json
  printf '%s\n' '--- firewall ---'
  ufw status verbose
  printf '%s\n' '--- listeners ---'
  ss -ltnup
  printf '%s\n' '--- services ---'
  systemctl is-active ssh tailscaled
  systemctl is-enabled ssh.socket tailscaled
  printf '%s\n' '--- containers ---'
  docker ps --format '{{.Names}}|{{.Status}}|{{.Ports}}'
  printf '%s\n' '--- admin ---'
  id "${ADMIN_USER}"
  sudo -u "${ADMIN_USER}" sudo -n true
  stat -c '%a %U:%G %n' "/home/${ADMIN_USER}/.ssh" "/home/${ADMIN_USER}/.ssh/authorized_keys" /etc/sudoers.d/90-orvynd-admin "${SSHD_DROP_IN}"
}

case "${1:-}" in
  install-tailscale) install_tailscale ;;
  create-admin) shift; create_admin "${1:-}" ;;
  authenticate-tailscale) authenticate_tailscale ;;
  harden-ssh-firewall) shift; harden_ssh_firewall "${1:-}" ;;
  verify) verify ;;
  *) printf 'Usage: %s {install-tailscale|create-admin <public-key>|authenticate-tailscale|harden-ssh-firewall <tailscale-ip>|verify}\n' "$0" >&2; exit 2 ;;
esac