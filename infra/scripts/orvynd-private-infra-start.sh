#!/usr/bin/env bash
set -Eeuo pipefail

export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

readonly NETWORK_ENV=/etc/orvynd/network.env
# shellcheck disable=SC1090
source "${NETWORK_ENV}"

: "${ORVYND_TAILSCALE_IPV4:?}"

for _ in $(seq 1 60); do
  if tailscale status --json 2>/dev/null \
    | grep -Eq '"BackendState"[[:space:]]*:[[:space:]]*"Running"' \
    && ip -4 addr show dev tailscale0 2>/dev/null | grep -Fq "${ORVYND_TAILSCALE_IPV4}/"; then
    exec /usr/bin/docker compose \
      --project-name orvynd-infra \
      --file /opt/orvynd-infra/compose/compose.yaml \
      up -d --no-build private-dns caddy-admin
  fi
  sleep 2
done

printf '[orvynd-private-infra] Tailscale identity/address is not ready; private listener not started\n' >&2
exit 1