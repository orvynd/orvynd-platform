#!/usr/bin/env bash
set -Eeuo pipefail

export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

readonly NETWORK_ENV="${ORVYND_NETWORK_ENV:-/etc/orvynd/network.env}"
readonly CLOUDFLARE_FILE="${ORVYND_CLOUDFLARE_FILE:-/opt/orvynd-infra/caddy-public/cloudflare-trusted-proxies.caddy}"
readonly MANAGED_COMMENT='orvynd-managed'
readonly MODE="${1:-post-docker}"

log() {
  printf '[orvynd-docker-firewall] %s\n' "$*"
}

fail() {
  printf '[orvynd-docker-firewall] ERROR: %s\n' "$*" >&2
  exit 1
}

[[ "${MODE}" == 'post-docker' || "${MODE}" == 'pre-docker' ]] \
  || fail 'usage: orvynd-docker-firewall.sh [pre-docker|post-docker]'
[[ "${EUID}" -eq 0 ]] || fail 'root is required'
[[ -r "${NETWORK_ENV}" ]] || fail "missing network environment: ${NETWORK_ENV}"
[[ -r "${CLOUDFLARE_FILE}" ]] || fail "missing Cloudflare ranges: ${CLOUDFLARE_FILE}"

set -a
# shellcheck disable=SC1090
source "${NETWORK_ENV}"
set +a

: "${ORVYND_PUBLIC_INTERFACE:?}"
: "${ORVYND_PUBLIC_IPV4:?}"
: "${ORVYND_TAILSCALE_IPV4:?}"
: "${ORVYND_PUBLIC_CONTAINER_IPV4:?}"
: "${ORVYND_ADMIN_CONTAINER_IPV4:?}"
: "${ORVYND_PRIVATE_DNS_CONTAINER_IPV4:?}"

[[ "${ORVYND_PUBLIC_INTERFACE}" =~ ^[A-Za-z0-9_.-]+$ ]] || fail 'invalid public interface'
[[ "${ORVYND_PUBLIC_IPV4}" =~ ^[0-9.]+$ ]] || fail 'invalid public IPv4'
[[ "${ORVYND_PUBLIC_IPV4}" != '0.0.0.0' ]] || fail 'wildcard public IPv4 is forbidden'
[[ "${ORVYND_TAILSCALE_IPV4}" == 100.* ]] || fail 'Tailscale IPv4 must use the CGNAT range'

if [[ "${MODE}" == 'pre-docker' ]]; then
  for _ in $(seq 1 60); do
    if ip link show dev "${ORVYND_PUBLIC_INTERFACE}" >/dev/null 2>&1 \
      && ip -4 addr show dev "${ORVYND_PUBLIC_INTERFACE}" \
        | grep -Fq "${ORVYND_PUBLIC_IPV4}/"; then
      break
    fi
    sleep 2
  done
fi

ip link show dev "${ORVYND_PUBLIC_INTERFACE}" >/dev/null 2>&1 || fail 'public interface is missing'
ip -4 addr show dev "${ORVYND_PUBLIC_INTERFACE}" | grep -Fq "${ORVYND_PUBLIC_IPV4}/" || fail 'public IPv4 is not on the public interface'

mapfile -t cloudflare_cidrs < <(
  awk '$1 == "trusted_proxies" && $2 == "static" { for (i = 3; i <= NF; i++) print $i }' \
    "${CLOUDFLARE_FILE}"
)
(( ${#cloudflare_cidrs[@]} > 0 )) || fail 'Cloudflare range list is empty'

cloudflare_v4=()
cloudflare_v6=()
for cidr in "${cloudflare_cidrs[@]}"; do
  if [[ "${cidr}" == *:* ]]; then
    [[ "${cidr}" =~ ^[0-9A-Fa-f:]+/[0-9]{1,3}$ ]] || fail "invalid Cloudflare IPv6 range: ${cidr}"
    cloudflare_v6+=("${cidr}")
  else
    [[ "${cidr}" =~ ^[0-9./]+$ ]] || fail "invalid Cloudflare IPv4 range: ${cidr}"
    cloudflare_v4+=("${cidr}")
  fi
done
(( ${#cloudflare_v4[@]} > 0 )) || fail 'Cloudflare IPv4 range list is empty'

current_managed_chain() {
  local command="$1"
  "${command}" -w 10 -S DOCKER-USER 2>/dev/null \
    | sed -n 's/.*-j \(ORVYND-INGRESS-[AB]\)$/\1/p' \
    | head -n 1
}

build_chain() {
  local command="$1"
  local family="$2"
  local chain="$3"

  "${command}" -w 10 -F "${chain}"
  "${command}" -w 10 -A "${chain}" -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
  "${command}" -w 10 -A "${chain}" -i lo -j RETURN

  if [[ "${family}" == 'ipv4' ]]; then
    local cidr
    for cidr in "${cloudflare_v4[@]}"; do
      "${command}" -w 10 -A "${chain}" \
        -i "${ORVYND_PUBLIC_INTERFACE}" -s "${cidr}" \
        -d "${ORVYND_PUBLIC_CONTAINER_IPV4}" -p tcp --dport 8080 -j RETURN
      "${command}" -w 10 -A "${chain}" \
        -i "${ORVYND_PUBLIC_INTERFACE}" -s "${cidr}" \
        -d "${ORVYND_PUBLIC_CONTAINER_IPV4}" -p tcp --dport 8443 -j RETURN
    done

    "${command}" -w 10 -A "${chain}" \
      -i tailscale0 -d "${ORVYND_PRIVATE_DNS_CONTAINER_IPV4}" -p udp --dport 5353 -j RETURN
    "${command}" -w 10 -A "${chain}" \
      -i tailscale0 -d "${ORVYND_PRIVATE_DNS_CONTAINER_IPV4}" -p tcp --dport 5353 -j RETURN
    "${command}" -w 10 -A "${chain}" \
      -i tailscale0 -d "${ORVYND_ADMIN_CONTAINER_IPV4}" -p tcp --dport 8443 -j RETURN
  else
    # No public or private container IPv6 listener is published. Drop all new
    # external IPv6 traffic that could otherwise reach a future Docker listener.
    :
  fi

  "${command}" -w 10 -A "${chain}" -i "${ORVYND_PUBLIC_INTERFACE}" -j DROP
  "${command}" -w 10 -A "${chain}" -i tailscale0 -j DROP
  "${command}" -w 10 -A "${chain}" -j RETURN
}

ensure_managed_chains() {
  local command="$1"
  local -a iptables_chains
  mapfile -t iptables_chains < <(
    "${command}" -w 10 -S | sed -n 's/^-N \(ORVYND-INGRESS-[AB]\)$/\1/p'
  )

  local candidate
  local existing_chain
  local found
  for candidate in ORVYND-INGRESS-A ORVYND-INGRESS-B; do
    found=false
    for existing_chain in "${iptables_chains[@]}"; do
      if [[ "${existing_chain}" == "${candidate}" ]]; then
        found=true
        break
      fi
    done
    if [[ "${found}" == false ]]; then
      "${command}" -w 10 -N "${candidate}"
    fi
  done
}

validate_pre_docker_user_chain() {
  local command="$1"
  local family="$2"

  if ! "${command}" -w 10 -S DOCKER-USER >/dev/null 2>&1; then
    "${command}" -w 10 -N DOCKER-USER
    return
  fi

  local rule
  while IFS= read -r rule; do
    case "${rule}" in
      "-A DOCKER-USER -m comment --comment ${MANAGED_COMMENT} -j ORVYND-INGRESS-A"|\
      "-A DOCKER-USER -m comment --comment ${MANAGED_COMMENT} -j ORVYND-INGRESS-B"|\
      "-A DOCKER-USER -j RETURN")
        ;;
      *)
        fail "${family}: unmanaged DOCKER-USER rule in pre-docker mode: ${rule}"
        ;;
    esac
  done < <("${command}" -w 10 -S DOCKER-USER | tail -n +2)
}

pre_docker_family() {
  local command="$1"
  local family="$2"

  validate_pre_docker_user_chain "${command}" "${family}"
  ensure_managed_chains "${command}"
  build_chain "${command}" "${family}" ORVYND-INGRESS-A
  "${command}" -w 10 -F DOCKER-USER
  "${command}" -w 10 -A DOCKER-USER \
    -m comment --comment "${MANAGED_COMMENT}" -j ORVYND-INGRESS-A
  "${command}" -w 10 -A DOCKER-USER -j RETURN

  log "${family}: pre-Docker fail-closed chain installed"
}

install_family() {
  local command="$1"
  local family="$2"

  "${command}" -w 10 -S DOCKER-USER >/dev/null 2>&1 \
    || fail "${family}: Docker did not create DOCKER-USER"

  ensure_managed_chains "${command}"

  local current
  current="$(current_managed_chain "${command}")"
  local next='ORVYND-INGRESS-A'

  if [[ -z "${current}" ]]; then
    local existing_rules
    existing_rules="$("${command}" -w 10 -S DOCKER-USER | tail -n +2)"
    [[ -z "${existing_rules}" ]] || fail "${family}: unmanaged DOCKER-USER rules are present"

    build_chain "${command}" "${family}" "${next}"
    "${command}" -w 10 -A DOCKER-USER -m comment --comment "${MANAGED_COMMENT}" -j "${next}"
    "${command}" -w 10 -A DOCKER-USER -j RETURN
  else
    if [[ "${current}" == 'ORVYND-INGRESS-A' ]]; then
      next='ORVYND-INGRESS-B'
    fi

    build_chain "${command}" "${family}" "${next}"
    "${command}" -w 10 -I DOCKER-USER 1 -m comment --comment "${MANAGED_COMMENT}" -j "${next}"
    "${command}" -w 10 -D DOCKER-USER -m comment --comment "${MANAGED_COMMENT}" -j "${current}"
    "${command}" -w 10 -F "${current}"
  fi

  log "${family}: active chain ${next}; Cloudflare IPv4 ranges=${#cloudflare_v4[@]}"
}

if [[ "${MODE}" == 'pre-docker' ]]; then
  if pgrep -x dockerd >/dev/null 2>&1; then
    fail 'pre-docker mode requires dockerd to be stopped'
  fi
  pre_docker_family iptables ipv4
  pre_docker_family ip6tables ipv6
  log 'pre-Docker forwarded-ingress policy applied; Docker may start'
else
  install_family iptables ipv4
  install_family ip6tables ipv6
  log 'Docker forwarded-ingress policy applied'
fi