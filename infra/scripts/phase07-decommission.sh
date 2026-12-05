#!/usr/bin/env bash
# Faz 07: explicit, owner-gated old workload decommission.
# No wildcard removal and no Docker prune operation is permitted.
set -Eeuo pipefail
umask 077

readonly EXPECTED_PROJECT='orvynd-staging'
readonly VOLUME_NAME='orvynd-staging_postgres-data'
readonly VOLUME_MOUNT='/var/lib/docker/volumes/orvynd-staging_postgres-data/_data'
readonly VOLUME_BYTES='65839104'

readonly -a CONTAINER_NAMES=(
    orvynd-staging-velocity-1
    orvynd-staging-minestom-1
    orvynd-staging-web-1
    orvynd-staging-backend-1
    orvynd-staging-postgres-1
)
readonly -A CONTAINER_IDS=(
    [orvynd-staging-velocity-1]='fb7c8129c1be5829208406c02a30b60f97c19fbfc1345357fc8551e2e97a402b'
    [orvynd-staging-minestom-1]='8c33a24e75d7d82a18327ba767286e8c4c26eb5545950e33f5d34be799a0334e'
    [orvynd-staging-web-1]='2f77ca1ecc36eac43b8824b16f94b93e1a608e6512612b2e3e9ebec7d6bfe32f'
    [orvynd-staging-backend-1]='b1b8220a0d83367b0e6f6776ea0eb49f53e372532f837b1da9cd5952181c7d67'
    [orvynd-staging-postgres-1]='29ac682372fd730aa1f6db29144ecdecef8ebeef6319029432590f2b7a395154'
)
readonly -A CONTAINER_PORTS=(
    [orvynd-staging-velocity-1]='{"25577/tcp":[{"HostIp":"127.0.0.1","HostPort":"25577"}]}'
    [orvynd-staging-minestom-1]='{}'
    [orvynd-staging-web-1]='{"3000/tcp":[{"HostIp":"127.0.0.1","HostPort":"3000"}]}'
    [orvynd-staging-backend-1]='{}'
    [orvynd-staging-postgres-1]='{}'
)
readonly -A CONTAINER_MOUNTS=(
    [orvynd-staging-velocity-1]=''
    [orvynd-staging-minestom-1]=''
    [orvynd-staging-web-1]=''
    [orvynd-staging-backend-1]=''
    [orvynd-staging-postgres-1]='volume,orvynd-staging_postgres-data,/var/lib/postgresql,true;'
)

readonly -a NETWORK_NAMES=(
    orvynd-staging_backend
    orvynd-staging_data
    orvynd-staging_edge
    orvynd-staging_runtime
)
readonly -A NETWORK_IDS=(
    [orvynd-staging_backend]='e9e62135dc19c1a0622e471d05d8fca689e350177ce92b0387b6169fa1b14a45'
    [orvynd-staging_data]='4f0d32993c32c4e69866b814fa5f98160906005292c5db42859fcfa94e2bb4a0'
    [orvynd-staging_edge]='c795634f2c04c75a94d3668f499cc10be865a3de5238449feea82ad17f4be100'
    [orvynd-staging_runtime]='d92c89f9d48690d79c7022b96242039e0c3413548302be5f8f7b5e80c4963ea6'
)
readonly -A NETWORK_INTERNAL=(
    [orvynd-staging_backend]='true'
    [orvynd-staging_data]='true'
    [orvynd-staging_edge]='false'
    [orvynd-staging_runtime]='true'
)

readonly -a IMAGE_IDS=(
    sha256:dd364e6fd7d55c5486e8a3564783bdbe37130efc4912625ce6698698effe1d64
    sha256:b7b74cfd611aacbe2146afb0b688b1d59fc947eb73872d99b87321be07ca0d6f
    sha256:c8593c46588efc315b7a449b3bb5a3064d8f8eeed6bd13c9e79001e0dcbf9e2d
    sha256:ec8a7d8c8d3a81c10cee6dbd8dabb7a43426d57c821409ca898442e37a813707
    sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71
)
readonly -a IMAGE_TAGS=(
    orvynd-staging-backend:latest
    orvynd-staging-minestom:latest
    orvynd-staging-velocity:latest
    orvynd-staging-web:latest
)
readonly -a INFRA_CONTAINERS=(
    orvynd-infra-caddy-public-1
    orvynd-infra-caddy-admin-1
    orvynd-infra-private-dns-1
)

fail() {
    printf 'phase07: FAIL: %s\n' "$*" >&2
    exit 1
}

log() {
    printf 'phase07: %s\n' "$*"
}

require_root() {
    [[ "${EUID}" -eq 0 ]] || fail 'run with sudo/root'
}

sorted_lines() {
    printf '%s\n' "$@" | LC_ALL=C sort
}

verify_containers() {
    local actual expected name id state health restart ports mounts
    actual="$(docker ps -a --filter "label=com.docker.compose.project=${EXPECTED_PROJECT}" --format '{{.Names}}' | LC_ALL=C sort)"
    expected="$(sorted_lines "${CONTAINER_NAMES[@]}")"
    [[ "${actual}" == "${expected}" ]] || fail "unexpected ${EXPECTED_PROJECT} container set"

    for name in "${CONTAINER_NAMES[@]}"; do
        id="$(docker inspect --format '{{.Id}}' "${name}" 2>/dev/null)" || fail "missing container ${name}"
        [[ "${id}" == "${CONTAINER_IDS[${name}]}" ]] || fail "container ID mismatch: ${name}"
        state="$(docker inspect --format '{{.State.Status}}' "${name}")"
        health="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "${name}")"
        restart="$(docker inspect --format '{{.HostConfig.RestartPolicy.Name}}' "${name}")"
        [[ "${state}" == 'running' && "${health}" == 'healthy' ]] || fail "container not healthy: ${name}"
        [[ "${restart}" == 'unless-stopped' ]] || fail "restart policy mismatch: ${name}"
        ports="$(docker inspect --format '{{json .HostConfig.PortBindings}}' "${name}")"
        [[ "${ports}" == "${CONTAINER_PORTS[${name}]}" ]] || fail "host publish mismatch: ${name}"
        mounts="$(docker inspect --format '{{range .Mounts}}{{.Type}},{{.Name}},{{.Destination}},{{.RW}};{{end}}' "${name}")"
        [[ "${mounts}" == "${CONTAINER_MOUNTS[${name}]}" ]] || fail "mount mismatch: ${name}"
    done
}

verify_volume() {
    local actual project mountpoint bytes users
    actual="$(docker volume ls --filter "label=com.docker.compose.project=${EXPECTED_PROJECT}" --format '{{.Name}}')"
    [[ "${actual}" == "${VOLUME_NAME}" ]] || fail 'unexpected old-project volume set'
    project="$(docker volume inspect --format '{{index .Labels "com.docker.compose.project"}}' "${VOLUME_NAME}" 2>/dev/null)" || fail 'missing old PostgreSQL volume'
    [[ "${project}" == "${EXPECTED_PROJECT}" ]] || fail 'volume project label mismatch'
    mountpoint="$(docker volume inspect --format '{{.Mountpoint}}' "${VOLUME_NAME}")"
    [[ "${mountpoint}" == "${VOLUME_MOUNT}" ]] || fail 'volume mountpoint mismatch'
    bytes="$(timeout 60 du -sx -B1 "${mountpoint}" 2>/dev/null | awk 'NR==1 {print $1}')"
    [[ "${bytes}" == "${VOLUME_BYTES}" ]] || fail "volume size changed: ${bytes:-unknown}"
    users="$(docker ps -a --filter "volume=${VOLUME_NAME}" --format '{{.Names}}')"
    [[ "${users}" == 'orvynd-staging-postgres-1' ]] || fail 'unexpected volume consumer'
}

verify_networks() {
    local actual expected name id internal containers expected_containers
    actual="$(docker network ls --filter "label=com.docker.compose.project=${EXPECTED_PROJECT}" --format '{{.Name}}' | LC_ALL=C sort)"
    expected="$(sorted_lines "${NETWORK_NAMES[@]}")"
    [[ "${actual}" == "${expected}" ]] || fail 'unexpected old-project network set'

    for name in "${NETWORK_NAMES[@]}"; do
        id="$(docker network inspect --format '{{.Id}}' "${name}" 2>/dev/null)" || fail "missing network ${name}"
        [[ "${id}" == "${NETWORK_IDS[${name}]}" ]] || fail "network ID mismatch: ${name}"
        internal="$(docker network inspect --format '{{.Internal}}' "${name}")"
        [[ "${internal}" == "${NETWORK_INTERNAL[${name}]}" ]] || fail "network internal flag mismatch: ${name}"
        containers="$(docker network inspect --format '{{range .Containers}}{{.Name}}{{"\n"}}{{end}}' "${name}" | sed '/^$/d' | LC_ALL=C sort)"
        case "${name}" in
            orvynd-staging_backend)
                expected_containers="$(sorted_lines orvynd-staging-web-1 orvynd-staging-backend-1)"
                ;;
            orvynd-staging_data)
                expected_containers="$(sorted_lines orvynd-staging-postgres-1 orvynd-staging-backend-1)"
                ;;
            orvynd-staging_edge)
                expected_containers="$(sorted_lines orvynd-staging-web-1 orvynd-staging-velocity-1)"
                ;;
            orvynd-staging_runtime)
                expected_containers="$(sorted_lines orvynd-staging-minestom-1 orvynd-staging-velocity-1)"
                ;;
        esac
        [[ "${containers}" == "${expected_containers}" ]] || fail "unexpected network consumer: ${name}"
    done
}

verify_images() {
    local id actual_tags expected_tags container_id container_name container_image
    for id in "${IMAGE_IDS[@]}"; do
        docker image inspect "${id}" >/dev/null 2>&1 || fail "missing expected image ${id}"
    done
    actual_tags="$(docker image ls --filter 'reference=orvynd-staging-*' --format '{{.Repository}}:{{.Tag}}' | LC_ALL=C sort)"
    expected_tags="$(sorted_lines "${IMAGE_TAGS[@]}")"
    [[ "${actual_tags}" == "${expected_tags}" ]] || fail 'unexpected old-project image tags'

    while IFS='|' read -r container_id container_name; do
        [[ -n "${container_id}" ]] || continue
        container_image="$(docker inspect --format '{{.Image}}' "${container_id}")"
        if printf '%s\n' "${IMAGE_IDS[@]}" | grep -Fxq "${container_image}"; then
            case "${container_name}" in
                orvynd-staging-velocity-1|orvynd-staging-minestom-1|orvynd-staging-web-1|orvynd-staging-backend-1|orvynd-staging-postgres-1)
                    ;;
                *)
                    fail "target image used by out-of-scope container: ${container_name}"
                    ;;
            esac
        fi
    done < <(docker ps -a --no-trunc --format '{{.ID}}|{{.Names}}')
}

verify_infra() {
    local name state health
    for name in "${INFRA_CONTAINERS[@]}"; do
        state="$(docker inspect --format '{{.State.Status}}' "${name}" 2>/dev/null)" || fail "missing infrastructure container ${name}"
        health="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "${name}")"
        [[ "${state}" == 'running' && "${health}" == 'healthy' ]] || fail "infrastructure not healthy: ${name}"
    done
}

verify_all() {
    require_root
    verify_containers
    verify_volume
    verify_networks
    verify_images
    verify_infra
    log 'verification PASS: exact 5 containers + 1 volume + 4 networks + 5 images'
}

require_execution_confirmation() {
    [[ "${ORVYND_PHASE07_OWNER_CONFIRMED:-}" == 'yes' ]] || fail 'owner execution confirmation is required'
    [[ "${ORVYND_PHASE07_DATA_DECISION:-}" == 'no-data-to-retain' ]] || fail 'owner data decision is required'
    [[ "${ORVYND_PHASE07_SCOPE:-}" == '5c-1v-4n-5i' ]] || fail 'exact scope confirmation is required'
}

verify_target_images_unused() {
    local id container_id container_image
    for id in "${IMAGE_IDS[@]}"; do
        while IFS= read -r container_id; do
            [[ -n "${container_id}" ]] || continue
            container_image="$(docker inspect --format '{{.Image}}' "${container_id}")"
            [[ "${container_image}" != "${id}" ]] || fail "target image still used by ${container_id}"
        done < <(docker ps -aq)
    done
}

verify_removed() {
    local name id
    for name in "${CONTAINER_NAMES[@]}"; do
        ! docker inspect "${name}" >/dev/null 2>&1 || fail "container still exists: ${name}"
    done
    ! docker volume inspect "${VOLUME_NAME}" >/dev/null 2>&1 || fail 'old volume still exists'
    for name in "${NETWORK_NAMES[@]}"; do
        ! docker network inspect "${name}" >/dev/null 2>&1 || fail "network still exists: ${name}"
    done
    for id in "${IMAGE_IDS[@]}"; do
        ! docker image inspect "${id}" >/dev/null 2>&1 || fail "image still exists: ${id}"
    done
    for name in bridge host none; do
        docker network inspect "${name}" >/dev/null 2>&1 || fail "default Docker network missing: ${name}"
    done
    verify_infra
    if ss -ltn '( sport = :25577 or sport = :3000 )' | tail -n +2 | grep -q .; then
        fail 'old loopback listener still exists'
    fi
    log 'post-removal verification PASS'
}

execute_decommission() {
    local name id
    require_execution_confirmation
    verify_all
    log 'owner confirmation and exact scope verified; starting explicit removal'

    docker stop --time 30 "${CONTAINER_NAMES[@]}"
    for name in "${CONTAINER_NAMES[@]}"; do
        docker rm "${name}"
        log "removed container ${name}"
    done

    docker volume rm "${VOLUME_NAME}"
    log "removed volume ${VOLUME_NAME}"

    for name in "${NETWORK_NAMES[@]}"; do
        docker network rm "${name}"
        log "removed network ${name}"
    done

    verify_target_images_unused
    for id in "${IMAGE_IDS[@]}"; do
        docker image rm "${id}"
        log "removed image ${id}"
    done

    verify_removed
    log 'decommission complete'
}

case "${1:-}" in
    verify)
        verify_all
        ;;
    execute)
        execute_decommission
        ;;
    *)
        fail 'usage: phase07-decommission.sh verify|execute'
        ;;
esac