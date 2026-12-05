#!/usr/bin/env bash
set -Eeuo pipefail

export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

readonly MODE="${1:-}"
readonly SOURCE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly INSTALL_ROOT=/opt/orvynd-infra
readonly CONFIG_ROOT=/etc/orvynd
readonly COMPOSE_FILE="${INSTALL_ROOT}/compose/compose.yaml"

log() {
  printf '[phase06] %s\n' "$*"
}

fail() {
  printf '[phase06] ERROR: %s\n' "$*" >&2
  exit 1
}

[[ "${EUID}" -eq 0 ]] || fail 'root is required'

install_file() {
  local source="$1"
  local target="$2"
  local mode="$3"
  install -D -o root -g root -m "${mode}" "${source}" "${target}"
}

copy_runtime_tree() {
  install -d -o root -g root -m 0755 "${INSTALL_ROOT}"

  local directory
  for directory in caddy coredns caddy-public caddy-admin private-dns compose scripts; do
    rm -rf "${INSTALL_ROOT:?}/${directory}"
    cp -a "${SOURCE_ROOT}/${directory}" "${INSTALL_ROOT}/${directory}"
  done

  chown -R root:root "${INSTALL_ROOT}"
  find "${INSTALL_ROOT}" -type d -exec chmod 0755 {} +
  find "${INSTALL_ROOT}" -type f -exec chmod 0644 {} +
  find "${INSTALL_ROOT}/scripts" -type f -name '*.sh' -exec chmod 0755 {} +
}

install_configuration() {
  install -d -o root -g root -m 0750 "${CONFIG_ROOT}"
  install -d -o root -g root -m 0750 \
    "${CONFIG_ROOT}/caddy-public" \
    "${CONFIG_ROOT}/caddy-admin" \
    "${CONFIG_ROOT}/private-dns"

  install_file "${SOURCE_ROOT}/compose/network.env" "${CONFIG_ROOT}/network.env" 0640
  install_file "${SOURCE_ROOT}/private-dns/Corefile" "${CONFIG_ROOT}/private-dns/Corefile" 0644

  if [[ ! -f "${CONFIG_ROOT}/caddy-public/Caddyfile" ]]; then
    install_file "${SOURCE_ROOT}/caddy-public/Caddyfile.bootstrap" \
      "${CONFIG_ROOT}/caddy-public/Caddyfile" 0644
  fi
  if [[ ! -f "${CONFIG_ROOT}/caddy-admin/Caddyfile" ]]; then
    install_file "${SOURCE_ROOT}/caddy-admin/Caddyfile.bootstrap" \
      "${CONFIG_ROOT}/caddy-admin/Caddyfile" 0644
  fi
  if [[ ! -f "${CONFIG_ROOT}/caddy-admin.env" ]]; then
    install -o root -g root -m 0600 /dev/null "${CONFIG_ROOT}/caddy-admin.env"
    printf '# Secret environment is owner-provisioned after the bootstrap gate.\n' \
      > "${CONFIG_ROOT}/caddy-admin.env"
  fi
  chmod 0600 "${CONFIG_ROOT}/caddy-admin.env"

  install_file "${SOURCE_ROOT}/scripts/orvynd-docker-firewall.sh" \
    "${INSTALL_ROOT}/scripts/orvynd-docker-firewall.sh" 0755
  install_file "${SOURCE_ROOT}/scripts/orvynd-private-infra-start.sh" \
    "${INSTALL_ROOT}/scripts/orvynd-private-infra-start.sh" 0755

  install_file "${SOURCE_ROOT}/systemd/orvynd-docker-firewall-pre.service" \
    /etc/systemd/system/orvynd-docker-firewall-pre.service 0644
  install_file "${SOURCE_ROOT}/systemd/orvynd-docker-firewall.service" \
    /etc/systemd/system/orvynd-docker-firewall.service 0644
  install_file "${SOURCE_ROOT}/systemd/orvynd-caddy-public.service" \
    /etc/systemd/system/orvynd-caddy-public.service 0644
  install_file "${SOURCE_ROOT}/systemd/orvynd-private-infra.service" \
    /etc/systemd/system/orvynd-private-infra.service 0644
  install_file "${SOURCE_ROOT}/systemd/docker.service.d/orvynd-pre-firewall.conf" \
    /etc/systemd/system/docker.service.d/orvynd-pre-firewall.conf 0644

  systemctl daemon-reload
  # The pre-Docker unit is pulled in by docker.service's Requires= drop-in.
  # Direct multi-user enablement would duplicate activation. Do not add a
  # Before=docker.socket ordering either: basic.target pulls sockets.target,
  # which creates a cycle with normal service default dependencies.
  systemctl disable orvynd-docker-firewall-pre.service >/dev/null 2>&1 || true
  rm -f -- /etc/systemd/system/multi-user.target.wants/orvynd-docker-firewall-pre.service
  systemctl enable orvynd-docker-firewall.service orvynd-caddy-public.service \
    orvynd-private-infra.service >/dev/null
}

compose() {
  /usr/bin/docker compose --project-name orvynd-infra --file "${COMPOSE_FILE}" "$@"
}

case "${MODE}" in
  install)
    copy_runtime_tree
    install_configuration
    tailscale set --accept-dns=false
    log 'runtime, configuration and systemd units installed; images not started'
    ;;

  build)
    tailscale set --accept-dns=false
    compose build --pull caddy-public private-dns
    log 'pinned Caddy/CoreDNS images built'
    ;;

  start-bootstrap)
    install_file "${SOURCE_ROOT}/caddy-public/Caddyfile.bootstrap" \
      "${CONFIG_ROOT}/caddy-public/Caddyfile" 0644
    install_file "${SOURCE_ROOT}/caddy-admin/Caddyfile.bootstrap" \
      "${CONFIG_ROOT}/caddy-admin/Caddyfile" 0644
    systemctl restart orvynd-docker-firewall.service
    systemctl restart orvynd-caddy-public.service
    systemctl restart orvynd-private-infra.service
    log 'bootstrap listeners started without a Cloudflare secret'
    ;;

  activate-production)
    [[ "${ORVYND_PHASE06_BOOTSTRAP_VERIFIED:-}" == 'yes' ]] \
      || fail 'bootstrap acceptance gate is not marked verified'
    [[ -s "${CONFIG_ROOT}/caddy-admin.env" ]] \
      || fail 'private Caddy secret environment is missing'
    grep -Eq '^CLOUDFLARE_API_TOKEN=.+$' "${CONFIG_ROOT}/caddy-admin.env" \
      || fail 'CLOUDFLARE_API_TOKEN is missing'
    grep -Eq '^ORVYND_ACME_EMAIL=.+$' "${CONFIG_ROOT}/caddy-admin.env" \
      || fail 'ORVYND_ACME_EMAIL is missing'
    [[ "$(stat -c '%a' "${CONFIG_ROOT}/caddy-admin.env")" == '600' ]] \
      || fail 'private Caddy secret environment must have mode 0600'

    install_file "${SOURCE_ROOT}/caddy-admin/Caddyfile.production" \
      "${CONFIG_ROOT}/caddy-admin/Caddyfile" 0644
    systemctl start orvynd-docker-firewall.service
    compose up -d --no-build --force-recreate caddy-admin
    log 'private Caddy DNS-01 production configuration activated'
    ;;

  status)
    systemctl --no-pager --full status orvynd-docker-firewall.service \
      orvynd-caddy-public.service orvynd-private-infra.service || true
    compose ps
    ;;

  *)
    fail 'usage: phase06-network.sh install|build|start-bootstrap|activate-production|status'
    ;;
esac