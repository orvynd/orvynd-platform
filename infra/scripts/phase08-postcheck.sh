#!/usr/bin/env bash
# Faz 08: read-only isolation and runtime acceptance check.
# No create, start, stop, restart, remove, save or prune operation is permitted.
set -Eeuo pipefail
umask 077
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

if [[ "${EUID}" -ne 0 ]]; then
    printf 'phase08-postcheck: FAIL: run with sudo/root\n' >&2
    exit 1
fi

readonly PROJECT='orvynd-data'
readonly NETWORK_NAME='orvynd-data-data'
readonly POSTGRES_IP='172.24.0.10'
readonly REDIS_IP='172.24.0.20'
readonly POSTGRES_IMAGE='postgres:18.7-alpine3.23@sha256:339a86bf416979bb4d3d2e30a1f9e096e7302564faff4151b804cf53463059d5'
readonly REDIS_IMAGE='redis:8.8.5-alpine3.23@sha256:83d8462d991ddfb50e6d9602c6b04392599574d3a7c29285b8e39736b1c59d75'
readonly SECRET_DIR='/etc/orvynd/data'
readonly -a TARGET_CONTAINERS=(orvynd-data-postgres-1 orvynd-data-redis-1)
readonly -a TARGET_VOLUMES=(orvynd-data-postgres orvynd-data-redis)
readonly -a INFRA_CONTAINERS=(
    orvynd-infra-caddy-public-1
    orvynd-infra-caddy-admin-1
    orvynd-infra-private-dns-1
)

failures=0
fail() {
    printf 'phase08-postcheck: FAIL: %s\n' "$*" >&2
    failures=$((failures + 1))
}

log() {
    printf 'phase08-postcheck: %s\n' "$*"
}

inspect_value() {
    local container="$1"
    local format="$2"
    docker inspect --format "${format}" "${container}" 2>/dev/null || true
}

expect_equal() {
    local label="$1"
    local expected="$2"
    local actual="$3"
    if [[ "${actual}" == "${expected}" ]]; then
        printf '%s=%s\n' "${label}" "${actual}"
    else
        printf '%s=%s (expected %s)\n' "${label}" "${actual:-missing}" "${expected}"
        fail "${label} mismatch"
    fi
}

verify_exact_resource_sets() {
    local actual expected name
    actual="$(docker ps -a --filter "label=com.docker.compose.project=${PROJECT}" --format '{{.Names}}' | LC_ALL=C sort)"
    expected="$(printf '%s\n' "${TARGET_CONTAINERS[@]}" | LC_ALL=C sort)"
    expect_equal 'compose_container_set' "${expected}" "${actual}"
    actual="$(docker volume ls --filter "label=com.docker.compose.project=${PROJECT}" --format '{{.Name}}' | LC_ALL=C sort)"
    expected="$(printf '%s\n' "${TARGET_VOLUMES[@]}" | LC_ALL=C sort)"
    expect_equal 'compose_volume_set' "${expected}" "${actual}"
    actual="$(docker network ls --filter "label=com.docker.compose.project=${PROJECT}" --format '{{.Name}}' | LC_ALL=C sort)"
    expect_equal 'compose_network_set' "${NETWORK_NAME}" "${actual}"
    for name in "${TARGET_VOLUMES[@]}"; do
        expect_equal "volume_driver:${name}" 'local' \
            "$(docker volume inspect --format '{{.Driver}}' "${name}" 2>/dev/null || true)"
        expect_equal "volume_project:${name}" "${PROJECT}" \
            "$(docker volume inspect --format '{{index .Labels "com.docker.compose.project"}}' "${name}" 2>/dev/null || true)"
    done
}

verify_common_container() {
    local name="$1"
    local state health restart image user read_only cap_drop security_opt init network_mode bindings
    state="$(inspect_value "${name}" '{{.State.Status}}')"
    health="$(inspect_value "${name}" '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}')"
    restart="$(inspect_value "${name}" '{{.HostConfig.RestartPolicy.Name}}')"
    image="$(inspect_value "${name}" '{{.Config.Image}}')"
    user="$(inspect_value "${name}" '{{.Config.User}}')"
    read_only="$(inspect_value "${name}" '{{.HostConfig.ReadonlyRootfs}}')"
    cap_drop="$(inspect_value "${name}" '{{json .HostConfig.CapDrop}}')"
    security_opt="$(inspect_value "${name}" '{{json .HostConfig.SecurityOpt}}')"
    init="$(inspect_value "${name}" '{{.HostConfig.Init}}')"
    network_mode="$(inspect_value "${name}" '{{.HostConfig.NetworkMode}}')"
    bindings="$(inspect_value "${name}" '{{json .HostConfig.PortBindings}}')"
    expect_equal "${name}:state" 'running' "${state}"
    expect_equal "${name}:health" 'healthy' "${health}"
    expect_equal "${name}:restart_policy" 'unless-stopped' "${restart}"
    expect_equal "${name}:read_only" 'true' "${read_only}"
    expect_equal "${name}:cap_drop" '["ALL"]' "${cap_drop}"
    expect_equal "${name}:security_opt" '["no-new-privileges:true"]' "${security_opt}"
    expect_equal "${name}:init" 'true' "${init}"
    expect_equal "${name}:network_mode" "${NETWORK_NAME}" "${network_mode}"
    if [[ -z "${bindings}" || "${bindings}" == '{}' || "${bindings}" == 'null' ]]; then
        printf '%s:host_port_bindings=none\n' "${name}"
    else
        printf '%s:host_port_bindings=%s\n' "${name}" "${bindings}"
        fail "${name} publishes a host port"
    fi
    expect_equal "${name}:oom_killed" 'false' "$(inspect_value "${name}" '{{.State.OOMKilled}}')"
    if [[ "${image}" == "${POSTGRES_IMAGE}" ]]; then
        expect_equal "${name}:user" '70:70' "${user}"
        expect_equal "${name}:memory_limit" '1073741824' "$(inspect_value "${name}" '{{.HostConfig.Memory}}')"
        expect_equal "${name}:pids_limit" '256' "$(inspect_value "${name}" '{{.HostConfig.PidsLimit}}')"
    elif [[ "${image}" == "${REDIS_IMAGE}" ]]; then
        expect_equal "${name}:user" '999:1000' "${user}"
        expect_equal "${name}:memory_limit" '268435456' "$(inspect_value "${name}" '{{.HostConfig.Memory}}')"
        expect_equal "${name}:pids_limit" '128' "$(inspect_value "${name}" '{{.HostConfig.PidsLimit}}')"
    else
        printf '%s:image=%s\n' "${name}" "${image:-missing}"
        fail "${name} unexpected image"
    fi
    printf '%s:image=%s\n' "${name}" "${image}"
    printf '%s:id=%s\n' "${name}" "$(inspect_value "${name}" '{{.Id}}')"
    printf '%s:restart_count=%s\n' "${name}" "$(inspect_value "${name}" '{{.RestartCount}}')"
    printf '%s:log_driver=%s\n' "${name}" "$(inspect_value "${name}" '{{.HostConfig.LogConfig.Type}}')"
    printf '%s:log_max_size=%s\n' "${name}" \
        "$(inspect_value "${name}" '{{index .HostConfig.LogConfig.Config "max-size"}}')"
    printf '%s:log_max_file=%s\n' "${name}" \
        "$(inspect_value "${name}" '{{index .HostConfig.LogConfig.Config "max-file"}}')"
    expect_equal "${name}:log_driver_check" 'json-file' "$(inspect_value "${name}" '{{.HostConfig.LogConfig.Type}}')"
    expect_equal "${name}:log_max_size_check" '10m' \
        "$(inspect_value "${name}" '{{index .HostConfig.LogConfig.Config "max-size"}}')"
    expect_equal "${name}:log_max_file_check" '3' \
        "$(inspect_value "${name}" '{{index .HostConfig.LogConfig.Config "max-file"}}')"
}

verify_mounts() {
    local name="$1"
    local actual expected postgres_mount redis_mount
    postgres_mount="$(docker volume inspect --format '{{.Mountpoint}}' orvynd-data-postgres 2>/dev/null || true)"
    redis_mount="$(docker volume inspect --format '{{.Mountpoint}}' orvynd-data-redis 2>/dev/null || true)"
    actual="$(docker inspect --format '{{range .Mounts}}{{.Type}}|{{.Name}}|{{.Source}}|{{.Destination}}|{{.RW}}{{println}}{{end}}' "${name}" 2>/dev/null | sed '/^$/d' | LC_ALL=C sort || true)"
    if [[ "${name}" == 'orvynd-data-postgres-1' ]]; then
        expected="$(printf '%s\n' \
            'bind||/etc/orvynd/data/postgres_password|/run/secrets/postgres_password|false' \
            "volume|orvynd-data-postgres|${postgres_mount}|/var/lib/postgresql|true" \
            | LC_ALL=C sort)"
    else
        expected="$(printf '%s\n' \
            'bind||/etc/orvynd/data/redis.acl|/etc/redis/users.acl|false' \
            'bind||/etc/orvynd/data/redis_password|/run/secrets/redis_password|false' \
            'bind||/opt/orvynd-data/redis.conf|/etc/redis/redis.conf|false' \
            "volume|orvynd-data-redis|${redis_mount}|/data|true" \
            | LC_ALL=C sort)"
    fi
    if [[ "${actual}" == "${expected}" ]]; then
        printf '%s:mounts=exact\n' "${name}"
    else
        printf '%s:mounts=\n%s\n' "${name}" "${actual:-missing}"
        fail "${name} mount set mismatch"
    fi
}

verify_network() {
    local actual expected
    expect_equal 'data_network:driver' 'bridge' \
        "$(docker network inspect --format '{{.Driver}}' "${NETWORK_NAME}" 2>/dev/null || true)"
    expect_equal 'data_network:project' "${PROJECT}" \
        "$(docker network inspect --format '{{index .Labels "com.docker.compose.project"}}' "${NETWORK_NAME}" 2>/dev/null || true)"
    expect_equal 'data_network:internal' 'true' \
        "$(docker network inspect --format '{{.Internal}}' "${NETWORK_NAME}" 2>/dev/null || true)"
    expect_equal 'data_network:ipv6' 'false' \
        "$(docker network inspect --format '{{.EnableIPv6}}' "${NETWORK_NAME}" 2>/dev/null || true)"
    expect_equal 'data_network:subnet' '[172.24.0.0/24 172.24.0.1]' \
        "$(docker network inspect --format '{{range .IPAM.Config}}[{{.Subnet}} {{.Gateway}}]{{end}}' "${NETWORK_NAME}" 2>/dev/null || true)"
    actual="$(docker network inspect --format '{{range .Containers}}{{.Name}}|{{.IPv4Address}}{{"\n"}}{{end}}' "${NETWORK_NAME}" 2>/dev/null | sed '/^$/d' | LC_ALL=C sort || true)"
    expected="$(printf '%s\n' \
        'orvynd-data-postgres-1|172.24.0.10/24' \
        'orvynd-data-redis-1|172.24.0.20/24' \
        | LC_ALL=C sort)"
    expect_equal 'data_network:container_set' "${expected}" "${actual}"
}

verify_infra() {
    local name state health
    for name in "${INFRA_CONTAINERS[@]}"; do
        state="$(inspect_value "${name}" '{{.State.Status}}')"
        health="$(inspect_value "${name}" '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}')"
        printf 'infra=%s|state=%s|health=%s\n' "${name}" "${state:-missing}" "${health:-missing}"
        if [[ "${state}" != 'running' || "${health}" != 'healthy' ]]; then
            fail "infrastructure not healthy: ${name}"
        fi
    done
}

verify_host_ports() {
    local listeners
    listeners="$(ss -H -ltn '( sport = :5432 or sport = :6379 )' || true)"
    if [[ -z "${listeners}" ]]; then
        printf 'host_data_listeners=none\n'
    else
        printf 'host_data_listeners:\n%s\n' "${listeners}"
        fail 'PostgreSQL/Redis host listener exists'
    fi
}

verify_network_negative_tests() {
    local name target
    for name in "${TARGET_CONTAINERS[@]}"; do
        if ! docker exec "${name}" sh -c 'command -v nc >/dev/null 2>&1'; then
            fail "${name} lacks the network probe utility"
            continue
        fi
        for target in '1.1.1.1 443' '172.22.0.10 8080' '172.23.0.10 8443'; do
            if docker exec "${name}" sh -c "nc -w 3 ${target} </dev/null >/dev/null 2>&1"; then
                printf 'unexpected_reachability:%s:%s\n' "${name}" "${target// /:}"
                fail "${name} reached out-of-scope target ${target}"
            else
                printf 'blocked:%s:%s\n' "${name}" "${target// /:}"
            fi
        done
    done

    if docker exec orvynd-data-postgres-1 sh -c "nc -z -w 3 ${REDIS_IP} 6379 >/dev/null 2>&1"; then
        printf 'data_path:postgres_to_redis=reachable\n'
    else
        fail 'PostgreSQL cannot reach Redis on the data network'
    fi
    if docker exec orvynd-data-redis-1 sh -c "nc -z -w 3 ${POSTGRES_IP} 5432 >/dev/null 2>&1"; then
        printf 'data_path:redis_to_postgres=reachable\n'
    else
        fail 'Redis cannot reach PostgreSQL on the data network'
    fi

    for name in orvynd-infra-caddy-public-1 orvynd-infra-caddy-admin-1; do
        if ! docker exec "${name}" sh -c 'command -v nc >/dev/null 2>&1'; then
            fail "${name} lacks the network probe utility"
            continue
        fi
        for target in '172.24.0.10 5432' '172.24.0.20 6379'; do
            if docker exec "${name}" sh -c "nc -w 3 ${target} </dev/null >/dev/null 2>&1"; then
                printf 'unexpected_reachability:%s:%s\n' "${name}" "${target// /:}"
                fail "${name} reached isolated data target ${target}"
            else
                printf 'blocked:%s:%s\n' "${name}" "${target// /:}"
            fi
        done
    done
}

verify_runtime_settings() {
    local pg_settings pg_trust_rules redis_maxmemory redis_policy redis_aof redis_save redis_modules
    local redis_protected_mode redis_debug_command redis_module_command redis_protected_configs unauthenticated
    pg_settings="$(docker exec orvynd-data-postgres-1 sh -c '
        PGPASSWORD="$(cat /run/secrets/postgres_password)"; export PGPASSWORD
        exec psql -X -A -t -v ON_ERROR_STOP=1 -h 172.24.0.10 -U orvynd_bootstrap -d orvynd -c "SELECT '\''server_version='\'' || current_setting('\''server_version'\'') || '\'',shared_buffers='\'' || current_setting('\''shared_buffers'\'') || '\'',max_connections='\'' || current_setting('\''max_connections'\'') || '\'',password_encryption='\'' || current_setting('\''password_encryption'\'')"
    ' 2>/dev/null || true)"
    expect_equal 'postgres:runtime_settings' 'server_version=18.7,shared_buffers=256MB,max_connections=50,password_encryption=scram-sha-256' "${pg_settings}"
    pg_trust_rules="$(docker exec orvynd-data-postgres-1 sh -c '
        PGPASSWORD="$(cat /run/secrets/postgres_password)"; export PGPASSWORD
        exec psql -X -A -t -v ON_ERROR_STOP=1 -h 172.24.0.10 -U orvynd_bootstrap -d orvynd -c "SELECT count(*) FROM pg_hba_file_rules WHERE error IS NULL AND auth_method = '\''trust'\''"
    ' 2>/dev/null || true)"
    expect_equal 'postgres:trust_rules' '0' "${pg_trust_rules}"
    if docker exec -e PGPASSWORD=phase08-invalid orvynd-data-postgres-1 \
        psql -X -q -v ON_ERROR_STOP=1 -h 172.24.0.10 -U orvynd_bootstrap -d orvynd \
        -c 'SELECT 1' >/dev/null 2>&1; then
        fail 'PostgreSQL invalid-password authentication succeeded'
    else
        printf 'postgres:invalid_password=denied\n'
    fi
    redis_maxmemory="$(docker exec orvynd-data-redis-1 sh -c '
        export REDISCLI_AUTH="$(cat /run/secrets/redis_password)"
        redis-cli --no-auth-warning --user orvynd_bootstrap -h 172.24.0.20 CONFIG GET maxmemory | tail -n 1
    ' 2>/dev/null || true)"
    redis_policy="$(docker exec orvynd-data-redis-1 sh -c '
        export REDISCLI_AUTH="$(cat /run/secrets/redis_password)"
        redis-cli --no-auth-warning --user orvynd_bootstrap -h 172.24.0.20 CONFIG GET maxmemory-policy | tail -n 1
    ' 2>/dev/null || true)"
    redis_aof="$(docker exec orvynd-data-redis-1 sh -c '
        export REDISCLI_AUTH="$(cat /run/secrets/redis_password)"
        redis-cli --no-auth-warning --user orvynd_bootstrap -h 172.24.0.20 CONFIG GET appendonly | tail -n 1
    ' 2>/dev/null || true)"
    redis_save="$(docker exec orvynd-data-redis-1 sh -c '
        export REDISCLI_AUTH="$(cat /run/secrets/redis_password)"
        redis-cli --no-auth-warning --user orvynd_bootstrap -h 172.24.0.20 CONFIG GET save | tail -n 1
    ' 2>/dev/null || true)"
    redis_modules="$(docker exec orvynd-data-redis-1 sh -c '
        export REDISCLI_AUTH="$(cat /run/secrets/redis_password)"
        redis-cli --no-auth-warning --user orvynd_bootstrap -h 172.24.0.20 --json MODULE LIST
    ' 2>/dev/null || true)"
    redis_protected_mode="$(docker exec orvynd-data-redis-1 sh -c '
        export REDISCLI_AUTH="$(cat /run/secrets/redis_password)"
        redis-cli --no-auth-warning --user orvynd_bootstrap -h 172.24.0.20 CONFIG GET protected-mode | tail -n 1
    ' 2>/dev/null || true)"
    redis_debug_command="$(docker exec orvynd-data-redis-1 sh -c '
        export REDISCLI_AUTH="$(cat /run/secrets/redis_password)"
        redis-cli --no-auth-warning --user orvynd_bootstrap -h 172.24.0.20 CONFIG GET enable-debug-command | tail -n 1
    ' 2>/dev/null || true)"
    redis_module_command="$(docker exec orvynd-data-redis-1 sh -c '
        export REDISCLI_AUTH="$(cat /run/secrets/redis_password)"
        redis-cli --no-auth-warning --user orvynd_bootstrap -h 172.24.0.20 CONFIG GET enable-module-command | tail -n 1
    ' 2>/dev/null || true)"
    redis_protected_configs="$(docker exec orvynd-data-redis-1 sh -c '
        export REDISCLI_AUTH="$(cat /run/secrets/redis_password)"
        redis-cli --no-auth-warning --user orvynd_bootstrap -h 172.24.0.20 CONFIG GET enable-protected-configs | tail -n 1
    ' 2>/dev/null || true)"
    expect_equal 'redis:maxmemory_bytes' '201326592' "${redis_maxmemory}"
    expect_equal 'redis:maxmemory_policy' 'noeviction' "${redis_policy}"
    expect_equal 'redis:appendonly' 'yes' "${redis_aof}"
    expect_equal 'redis:save_points' '900 1 300 10 60 10000' "${redis_save}"
    expect_equal 'redis:loaded_modules' '[{"name":"vectorset","ver":1,"path":"","args":[]}]' "${redis_modules}"
    expect_equal 'redis:protected_mode' 'yes' "${redis_protected_mode}"
    expect_equal 'redis:enable_debug_command' 'no' "${redis_debug_command}"
    expect_equal 'redis:enable_module_command' 'no' "${redis_module_command}"
    expect_equal 'redis:enable_protected_configs' 'no' "${redis_protected_configs}"
    if docker exec -e REDISCLI_AUTH=phase08-invalid orvynd-data-redis-1 \
        redis-cli --no-auth-warning --user orvynd_bootstrap -h 172.24.0.20 PING 2>/dev/null | grep -q PONG; then
        fail 'Redis invalid-password authentication succeeded'
    else
        printf 'redis:invalid_password=denied\n'
    fi
    unauthenticated="$(docker exec orvynd-data-redis-1 redis-cli -h 172.24.0.20 PING 2>&1 || true)"
    if [[ "${unauthenticated}" == *PONG* ]]; then
        fail 'Redis unauthenticated PING succeeded'
    else
        printf 'redis:unauthenticated_ping=denied\n'
    fi
}

verify_secret_permissions_and_exposure() {
    local metadata path name secret inspect_text logs acl_hash exposed
    acl_hash="$(awk '$1 == "user" && $2 == "orvynd_bootstrap" {
        for (i = 1; i <= NF; i++) if ($i ~ /^#[0-9a-f]{64}$/) { print substr($i, 2); exit }
    }' "${SECRET_DIR}/redis.acl" 2>/dev/null || true)"
    [[ "${acl_hash}" =~ ^[0-9a-f]{64}$ ]] || fail 'Redis ACL verifier is missing or malformed'
    for path in postgres_password redis_password redis.acl; do
        metadata="$(stat -c '%u:%g:%a' "${SECRET_DIR}/${path}" 2>/dev/null || true)"
        case "${path}" in
            postgres_password)
                expect_equal 'secret:postgres_password:mode' '0:70:440' "${metadata}"
                ;;
            *)
                expect_equal "secret:${path}:mode" '0:1000:440' "${metadata}"
                ;;
        esac
    done
    for name in "${TARGET_CONTAINERS[@]}"; do
        exposed=false
        inspect_text="$(docker inspect "${name}" 2>/dev/null || true)"
        logs="$(docker logs --tail 200 "${name}" 2>&1 || true)"
        for path in postgres_password redis_password; do
            secret="$(tr -d '\r\n' < "${SECRET_DIR}/${path}" 2>/dev/null || true)"
            [[ -n "${secret}" ]] || continue
            if [[ "${inspect_text}" == *"${secret}"* || "${logs}" == *"${secret}"* ]]; then
                fail "${name} exposes ${path} in inspect or logs"
                exposed=true
            fi
        done
        if [[ -n "${acl_hash}" && ( "${inspect_text}" == *"${acl_hash}"* || "${logs}" == *"${acl_hash}"* ) ]]; then
            fail "${name} exposes the Redis ACL verifier in inspect or logs"
            exposed=true
        fi
        if [[ "${exposed}" == false ]]; then
            printf '%s:secret_exposure=none\n' "${name}"
        fi
    done
}

printf 'timestamp_utc=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
printf '\n## exact-resource-sets\n'
verify_exact_resource_sets
printf '\n## container-runtime\n'
for name in "${TARGET_CONTAINERS[@]}"; do
    verify_common_container "${name}"
    verify_mounts "${name}"
done
printf '\n## network-isolation\n'
verify_network
verify_infra
verify_host_ports
verify_network_negative_tests
printf '\n## runtime-settings\n'
verify_runtime_settings
printf '\n## secret-boundary\n'
verify_secret_permissions_and_exposure
printf '\n## disk\n'
df -B1 --output=source,fstype,size,used,avail,pcent,target /
printf '\n## docker-disk-usage\n'
docker system df

if [[ "${failures}" -gt 0 ]]; then
    printf '\nphase08-postcheck: FAIL (%s)\n' "${failures}" >&2
    exit 1
fi
printf '\nphase08-postcheck: PASS\n'