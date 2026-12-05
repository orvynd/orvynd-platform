#!/usr/bin/env bash
# Faz 08: install and execute the isolated PostgreSQL/Redis baseline.
# Target resources are explicit; no prune, wildcard removal or compose-down path exists.
set -Eeuo pipefail
umask 077
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

readonly PROJECT='orvynd-data'
readonly INSTALL_ROOT='/opt/orvynd-data'
readonly COMPOSE_FILE="${INSTALL_ROOT}/compose.yaml"
readonly SECRET_DIR='/etc/orvynd/data'
readonly NETWORK_NAME='orvynd-data-data'
readonly NETWORK_SUBNET='172.24.0.0/24'
readonly POSTGRES_IMAGE='postgres:18.7-alpine3.23@sha256:339a86bf416979bb4d3d2e30a1f9e096e7302564faff4151b804cf53463059d5'
readonly REDIS_IMAGE='redis:8.8.5-alpine3.23@sha256:83d8462d991ddfb50e6d9602c6b04392599574d3a7c29285b8e39736b1c59d75'
readonly POSTGRES_DIGEST='sha256:339a86bf416979bb4d3d2e30a1f9e096e7302564faff4151b804cf53463059d5'
readonly REDIS_DIGEST='sha256:83d8462d991ddfb50e6d9602c6b04392599574d3a7c29285b8e39736b1c59d75'
readonly SYNTHETIC_VALUE='phase08-synthetic-v1'
readonly -a TARGET_CONTAINERS=(
    orvynd-data-postgres-1
    orvynd-data-redis-1
)
readonly -a TARGET_VOLUMES=(
    orvynd-data-postgres
    orvynd-data-redis
)
readonly -a INFRA_CONTAINERS=(
    orvynd-infra-caddy-public-1
    orvynd-infra-caddy-admin-1
    orvynd-infra-private-dns-1
)

log() {
    printf '[phase08] %s\n' "$*"
}

fail() {
    printf '[phase08] FAIL: %s\n' "$*" >&2
    exit 1
}

require_root() {
    [[ "${EUID}" -eq 0 ]] || fail 'run with sudo/root'
}

source_root() {
    cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd
}

compose() {
    ORVYND_DATA_SECRET_DIR="${SECRET_DIR}" docker compose --project-name "${PROJECT}" --file "${COMPOSE_FILE}" "$@"
}

verify_infra() {
    local name state health
    for name in "${INFRA_CONTAINERS[@]}"; do
        state="$(docker inspect --format '{{.State.Status}}' "${name}" 2>/dev/null)" \
            || fail "missing infrastructure container ${name}"
        health="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "${name}")"
        [[ "${state}" == 'running' && "${health}" == 'healthy' ]] \
            || fail "infrastructure not healthy: ${name}"
    done
}

verify_target_absent() {
    local name
    for name in "${TARGET_CONTAINERS[@]}"; do
        ! docker inspect "${name}" >/dev/null 2>&1 || fail "target container already exists: ${name}"
    done
    for name in "${TARGET_VOLUMES[@]}"; do
        ! docker volume inspect "${name}" >/dev/null 2>&1 || fail "target volume already exists: ${name}"
    done
    ! docker network inspect "${NETWORK_NAME}" >/dev/null 2>&1 || fail 'target network already exists'
}

verify_network_capacity() {
    local name config
    while IFS= read -r name; do
        [[ -n "${name}" ]] || continue
        config="$(docker network inspect --format '{{json .IPAM.Config}}' "${name}")"
        [[ "${config}" != *"\"Subnet\":\"${NETWORK_SUBNET}\""* ]] \
            || fail "data subnet already used by ${name}"
    done < <(docker network ls --format '{{.Name}}')
}

verify_no_host_listener() {
    if ss -H -ltn '( sport = :5432 or sport = :6379 )' | grep -q .; then
        fail 'host port 5432 or 6379 is already listening'
    fi
}

verify_secret_file() {
    local path="$1"
    local group="$2"
    local minimum_bytes="$3"
    local metadata bytes
    [[ -f "${path}" && ! -L "${path}" ]] || fail "missing regular secret file: ${path}"
    metadata="$(stat -c '%u:%g:%a' "${path}")"
    [[ "${metadata}" == "0:${group}:440" ]] || fail "secret ownership/mode mismatch: ${path}"
    bytes="$(stat -c '%s' "${path}")"
    [[ "${bytes}" -ge "${minimum_bytes}" && "${bytes}" -le 4096 ]] \
        || fail "unexpected secret size: ${path}"
}

verify_secrets() {
    local postgres_password redis_password expected_hash
    [[ -d "${SECRET_DIR}" && ! -L "${SECRET_DIR}" ]] || fail "missing secret directory ${SECRET_DIR}"
    [[ "$(stat -c '%u:%g:%a' "${SECRET_DIR}")" == '0:0:750' ]] \
        || fail 'secret directory ownership/mode mismatch'
    verify_secret_file "${SECRET_DIR}/postgres_password" 70 64
    verify_secret_file "${SECRET_DIR}/redis_password" 1000 64
    verify_secret_file "${SECRET_DIR}/redis.acl" 1000 64
    postgres_password="$(tr -d '\r\n' < "${SECRET_DIR}/postgres_password")"
    redis_password="$(tr -d '\r\n' < "${SECRET_DIR}/redis_password")"
    [[ "${postgres_password}" =~ ^[0-9a-f]{96}$ ]] || fail 'PostgreSQL bootstrap password format is invalid'
    [[ "${redis_password}" =~ ^[0-9a-f]{96}$ ]] || fail 'Redis bootstrap password format is invalid'
    expected_hash="$(printf '%s' "${redis_password}" | openssl dgst -sha256 -r | awk 'NR == 1 {print $1}')"
    [[ "${expected_hash}" =~ ^[0-9a-f]{64}$ ]] || fail 'could not derive Redis ACL hash'
    grep -Fxq 'user default off' "${SECRET_DIR}/redis.acl" || fail 'Redis default user is not disabled'
    grep -Fxq "user orvynd_bootstrap on #${expected_hash} ~* &* +@all" "${SECRET_DIR}/redis.acl" \
        || fail 'Redis ACL does not match the protected bootstrap secret'
    if grep -Eq '(^|[[:space:]])>[^[:space:]]+' "${SECRET_DIR}/redis.acl"; then
        fail 'Redis ACL must not contain a plaintext password'
    fi
    unset postgres_password redis_password expected_hash
}

verify_configuration() {
    [[ -f "${COMPOSE_FILE}" && ! -L "${COMPOSE_FILE}" ]] || fail 'installed Compose file is missing'
    [[ -f "${INSTALL_ROOT}/redis.conf" && ! -L "${INSTALL_ROOT}/redis.conf" ]] \
        || fail 'installed Redis configuration is missing'
    grep -Fq "image: ${POSTGRES_IMAGE}" "${COMPOSE_FILE}" || fail 'PostgreSQL image/digest drift'
    grep -Fq "image: ${REDIS_IMAGE}" "${COMPOSE_FILE}" || fail 'Redis image/digest drift'
    grep -Fxq 'maxmemory 192mb' "${INSTALL_ROOT}/redis.conf" || fail 'Redis maxmemory drift'
    grep -Fxq 'maxmemory-policy noeviction' "${INSTALL_ROOT}/redis.conf" \
        || fail 'Redis eviction policy drift'
    grep -Fxq 'appendonly yes' "${INSTALL_ROOT}/redis.conf" || fail 'Redis AOF configuration drift'
    compose config --quiet
}

verify_preconditions() {
    require_root
    verify_infra
    verify_target_absent
    verify_network_capacity
    verify_no_host_listener
    verify_secrets
    verify_configuration
    log 'preflight PASS: exact target names are unused, infra healthy, secrets protected'
}

verify_pulled_images() {
    local image digest repo_digests
    for image in "${POSTGRES_IMAGE}" "${REDIS_IMAGE}"; do
        docker image inspect "${image}" >/dev/null 2>&1 || fail "pinned image not pulled: ${image}"
    done
    repo_digests="$(docker image inspect --format '{{join .RepoDigests ","}}' "${POSTGRES_IMAGE}")"
    [[ "${repo_digests}" == *"${POSTGRES_DIGEST}"* ]] || fail 'PostgreSQL RepoDigest mismatch'
    repo_digests="$(docker image inspect --format '{{join .RepoDigests ","}}' "${REDIS_IMAGE}")"
    [[ "${repo_digests}" == *"${REDIS_DIGEST}"* ]] || fail 'Redis RepoDigest mismatch'
    log 'pinned image digest verification PASS'
}

install_runtime() {
    local source_root
    require_root
    source_root="$(source_root)"
    [[ -f "${source_root}/data/compose.yaml" ]] || fail 'source data Compose file is missing'
    install -d -o root -g root -m 0755 "${INSTALL_ROOT}"
    install -o root -g root -m 0644 "${source_root}/data/compose.yaml" "${INSTALL_ROOT}/compose.yaml"
    install -o root -g root -m 0644 "${source_root}/data/redis.conf" "${INSTALL_ROOT}/redis.conf"
    install -o root -g root -m 0755 "${source_root}/scripts/phase08-data.sh" "${INSTALL_ROOT}/phase08-data.sh"
    install -o root -g root -m 0755 "${source_root}/scripts/phase08-postcheck.sh" "${INSTALL_ROOT}/phase08-postcheck.sh"
    install -o root -g root -m 0755 "${source_root}/scripts/phase08-provision-secrets.sh" \
        "${INSTALL_ROOT}/phase08-provision-secrets.sh"
    install -d -o root -g root -m 0750 "${SECRET_DIR}"
    log 'runtime configuration installed; no container, network or volume created'
}

wait_for_health() {
    local attempt name state health ready
    for attempt in $(seq 1 45); do
        ready=true
        for name in "${TARGET_CONTAINERS[@]}"; do
            state="$(docker inspect --format '{{.State.Status}}' "${name}" 2>/dev/null || true)"
            health="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "${name}" 2>/dev/null || true)"
            if [[ "${state}" != 'running' || "${health}" != 'healthy' ]]; then
                ready=false
            fi
        done
        [[ "${ready}" == true ]] && return 0
        sleep 2
    done
    return 1
}

require_execution_confirmation() {
    [[ "${ORVYND_PHASE08_OWNER_CONFIRMED:-}" == 'yes' ]] || fail 'owner execution confirmation is required'
    [[ "${ORVYND_PHASE08_SCOPE:-}" == '2c-2v-1n-0hostports' ]] || fail 'exact scope confirmation is required'
    [[ "${ORVYND_PHASE08_CONFIGURATION:-}" == 'pg18.7-redis8.8.5-aof-192mb' ]] \
        || fail 'owner image/persistence/maxmemory decision is required'
    [[ "${ORVYND_PHASE08_WINDOW_CONFIRMED:-}" == 'yes' ]] || fail 'owner execution window is required'
    [[ "${ORVYND_PHASE08_REBOOT_ACCEPTED:-}" == 'yes' ]] || fail 'controlled reboot acceptance is required'
}

require_running() {
    require_root
    local name state health
    for name in "${TARGET_CONTAINERS[@]}"; do
        state="$(docker inspect --format '{{.State.Status}}' "${name}" 2>/dev/null)" \
            || fail "missing target container ${name}"
        health="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "${name}")"
        [[ "${state}" == 'running' && "${health}" == 'healthy' ]] || fail "target not healthy: ${name}"
    done
}

execute_baseline() {
    require_execution_confirmation
    verify_preconditions
    log 'owner gates verified; pulling and starting only the isolated data stack'
    compose pull
    verify_pulled_images
    compose up --detach --no-build --pull never
    wait_for_health || fail 'data services did not become healthy within 90 seconds'
    log 'PostgreSQL and Redis are healthy; running read-only acceptance checks'
    "${INSTALL_ROOT}/phase08-postcheck.sh"
    log 'isolated data baseline execution complete'
}

synthetic_write() {
    require_running
    docker exec -i orvynd-data-postgres-1 sh -c \
        'PGPASSWORD="$(cat /run/secrets/postgres_password)"; export PGPASSWORD; exec psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U orvynd_bootstrap -d orvynd' <<SQL
CREATE TABLE IF NOT EXISTS public.orvynd_phase08_persistence_probe (
    id integer PRIMARY KEY,
    value text NOT NULL
);
INSERT INTO public.orvynd_phase08_persistence_probe (id, value)
VALUES (1, '${SYNTHETIC_VALUE}')
ON CONFLICT (id) DO UPDATE SET value = EXCLUDED.value;
SQL
    docker exec orvynd-data-redis-1 sh -c '
        export REDISCLI_AUTH="$(cat /run/secrets/redis_password)"
        redis-cli --no-auth-warning --user orvynd_bootstrap -h 127.0.0.1 SET orvynd:phase08:persistence-probe "$1"
        redis-cli --no-auth-warning --user orvynd_bootstrap -h 127.0.0.1 SAVE
    ' sh "${SYNTHETIC_VALUE}" >/dev/null
    log 'synthetic PostgreSQL/Redis persistence markers written'
}

synthetic_verify() {
    require_running
    local pg_value redis_value
    pg_value="$(docker exec orvynd-data-postgres-1 sh -c \
        'PGPASSWORD="$(cat /run/secrets/postgres_password)"; export PGPASSWORD; exec psql -X -A -t -v ON_ERROR_STOP=1 -h 127.0.0.1 -U orvynd_bootstrap -d orvynd -c "SELECT value FROM public.orvynd_phase08_persistence_probe WHERE id = 1"')"
    redis_value="$(docker exec orvynd-data-redis-1 sh -c '
        export REDISCLI_AUTH="$(cat /run/secrets/redis_password)"
        exec redis-cli --no-auth-warning --user orvynd_bootstrap -h 127.0.0.1 GET orvynd:phase08:persistence-probe
    ')"
    [[ "${pg_value}" == "${SYNTHETIC_VALUE}" ]] || fail 'PostgreSQL synthetic marker did not survive'
    [[ "${redis_value}" == "${SYNTHETIC_VALUE}" ]] || fail 'Redis synthetic marker did not survive'
    log 'synthetic persistence verification PASS'
    docker exec orvynd-data-postgres-1 sh -c \
        'PGPASSWORD="$(cat /run/secrets/postgres_password)"; export PGPASSWORD; exec psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U orvynd_bootstrap -d orvynd -c "DROP TABLE public.orvynd_phase08_persistence_probe"'
    docker exec orvynd-data-redis-1 sh -c '
        export REDISCLI_AUTH="$(cat /run/secrets/redis_password)"
        redis-cli --no-auth-warning --user orvynd_bootstrap -h 127.0.0.1 DEL orvynd:phase08:persistence-probe >/dev/null
        redis-cli --no-auth-warning --user orvynd_bootstrap -h 127.0.0.1 SAVE >/dev/null
    '
    local pg_remaining redis_remaining
    pg_remaining="$(docker exec orvynd-data-postgres-1 sh -c \
        'PGPASSWORD="$(cat /run/secrets/postgres_password)"; export PGPASSWORD; exec psql -X -A -t -v ON_ERROR_STOP=1 -h 127.0.0.1 -U orvynd_bootstrap -d orvynd -c "SELECT to_regclass('\''public.orvynd_phase08_persistence_probe'\'') IS NOT NULL"')"
    redis_remaining="$(docker exec orvynd-data-redis-1 sh -c '
        export REDISCLI_AUTH="$(cat /run/secrets/redis_password)"
        redis-cli --no-auth-warning --user orvynd_bootstrap -h 127.0.0.1 EXISTS orvynd:phase08:persistence-probe
    ')"
    [[ "${pg_remaining}" == 'f' ]] || fail 'PostgreSQL synthetic marker cleanup did not complete'
    [[ "${redis_remaining}" == '0' ]] || fail 'Redis synthetic marker cleanup did not complete'
    log 'synthetic persistence markers removed'
}

case "${1:-}" in
    install)
        install_runtime
        ;;
    verify)
        verify_preconditions
        ;;
    execute)
        execute_baseline
        ;;
    synthetic-write)
        synthetic_write
        ;;
    synthetic-verify)
        synthetic_verify
        ;;
    *)
        fail 'usage: phase08-data.sh install|verify|execute|synthetic-write|synthetic-verify'
        ;;
esac