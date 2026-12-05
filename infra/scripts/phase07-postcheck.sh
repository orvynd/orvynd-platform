#!/usr/bin/env bash
# Faz 07: read-only post-decommission acceptance check.
# Verifies exact target absence and infrastructure/default-resource integrity.
set -Eeuo pipefail

readonly -a CONTAINER_NAMES=(
    orvynd-staging-velocity-1
    orvynd-staging-minestom-1
    orvynd-staging-web-1
    orvynd-staging-backend-1
    orvynd-staging-postgres-1
)
readonly VOLUME_NAME='orvynd-staging_postgres-data'
readonly -a NETWORK_NAMES=(
    orvynd-staging_backend
    orvynd-staging_data
    orvynd-staging_edge
    orvynd-staging_runtime
)
readonly -a IMAGE_IDS=(
    sha256:dd364e6fd7d55c5486e8a3564783bdbe37130efc4912625ce6698698effe1d64
    sha256:b7b74cfd611aacbe2146afb0b688b1d59fc947eb73872d99b87321be07ca0d6f
    sha256:c8593c46588efc315b7a449b3bb5a3064d8f8eeed6bd13c9e79001e0dcbf9e2d
    sha256:ec8a7d8c8d3a81c10cee6dbd8dabb7a43426d57c821409ca898442e37a813707
    sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71
)
readonly -a INFRA_CONTAINERS=(
    orvynd-infra-caddy-public-1
    orvynd-infra-caddy-admin-1
    orvynd-infra-private-dns-1
)

failures=0
fail() {
    printf 'phase07-postcheck: FAIL: %s\n' "$*" >&2
    failures=$((failures + 1))
}

printf 'timestamp_utc=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
printf '\n## remaining-containers\n'
docker ps -a --no-trunc --format '{{.Names}}|{{.ID}}|{{.Image}}|{{.State}}|{{.Status}}'

printf '\n## target-absence\n'
for name in "${CONTAINER_NAMES[@]}"; do
    if docker inspect "${name}" >/dev/null 2>&1; then
        printf 'container_present=%s\n' "${name}"
        fail "container still exists: ${name}"
    else
        printf 'container_absent=%s\n' "${name}"
    fi
done
if docker volume inspect "${VOLUME_NAME}" >/dev/null 2>&1; then
    printf 'volume_present=%s\n' "${VOLUME_NAME}"
    fail 'old volume still exists'
else
    printf 'volume_absent=%s\n' "${VOLUME_NAME}"
fi
for name in "${NETWORK_NAMES[@]}"; do
    if docker network inspect "${name}" >/dev/null 2>&1; then
        printf 'network_present=%s\n' "${name}"
        fail "network still exists: ${name}"
    else
        printf 'network_absent=%s\n' "${name}"
    fi
done
for id in "${IMAGE_IDS[@]}"; do
    if docker image inspect "${id}" >/dev/null 2>&1; then
        printf 'image_present=%s\n' "${id}"
        fail "image still exists: ${id}"
    else
        printf 'image_absent=%s\n' "${id}"
    fi
done

printf '\n## default-and-infrastructure-integrity\n'
for name in bridge host none; do
    if docker network inspect "${name}" >/dev/null 2>&1; then
        printf 'default_network_present=%s\n' "${name}"
    else
        fail "default Docker network missing: ${name}"
    fi
done
for name in "${INFRA_CONTAINERS[@]}"; do
    state="$(docker inspect --format '{{.State.Status}}' "${name}" 2>/dev/null || true)"
    health="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "${name}" 2>/dev/null || true)"
    printf 'infra=%s|state=%s|health=%s\n' "${name}" "${state:-missing}" "${health:-missing}"
    if [[ "${state}" != 'running' || "${health}" != 'healthy' ]]; then
        fail "infrastructure not healthy: ${name}"
    fi
done

printf '\n## old-listener-absence\n'
if ss -ltn '( sport = :25577 or sport = :3000 )' | tail -n +2 | grep -q .; then
    ss -ltn '( sport = :25577 or sport = :3000 )'
    fail 'old loopback listener still exists'
else
    printf 'old_loopback_listeners=closed\n'
fi

printf '\n## listening-sockets\n'
ss -lntup
printf '\n## disk\n'
df -B1 --output=source,fstype,size,used,avail,pcent,target /
printf '\n## docker-disk-usage\n'
docker system df

if [[ "${failures}" -gt 0 ]]; then
    printf '\nphase07-postcheck: FAIL (%s)\n' "${failures}" >&2
    exit 1
fi
printf '\nphase07-postcheck: PASS\n'