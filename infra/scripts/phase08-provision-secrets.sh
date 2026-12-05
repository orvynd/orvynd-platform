#!/usr/bin/env bash
# Faz 08: one-time, owner-run, root-only bootstrap secret provisioning.
# Generated values are never written to stdout, Git or evidence.
set -Eeuo pipefail
umask 077
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

readonly SECRET_DIR='/etc/orvynd/data'
readonly -a SECRET_FILES=(
    postgres_password
    redis_password
    redis.acl
)

log() {
    printf '[phase08-secrets] %s\n' "$*"
}

fail() {
    printf '[phase08-secrets] FAIL: %s\n' "$*" >&2
    exit 1
}

[[ "${EUID}" -eq 0 ]] || fail 'run with sudo/root on the VDS'
command -v openssl >/dev/null 2>&1 || fail 'openssl is required'

for name in "${SECRET_FILES[@]}"; do
    if [[ -e "${SECRET_DIR}/${name}" ]]; then
        fail "secret already exists: ${SECRET_DIR}/${name}; rotation requires a separate runbook"
    fi
done
if docker inspect orvynd-data-postgres-1 >/dev/null 2>&1 \
    || docker inspect orvynd-data-redis-1 >/dev/null 2>&1; then
    fail 'data containers already exist; refusing to replace bootstrap secrets'
fi

staging="$(mktemp -d /root/orvynd-phase08-secrets.XXXXXXXX)"
cleanup() {
    rm -rf -- "${staging}"
}
trap cleanup EXIT HUP INT TERM

postgres_password="$(openssl rand -hex 48)"
redis_password="$(openssl rand -hex 48)"
redis_hash="$(printf '%s' "${redis_password}" | openssl dgst -sha256 -r | awk 'NR == 1 {print $1}')"
[[ "${postgres_password}" =~ ^[0-9a-f]{96}$ ]] || fail 'PostgreSQL random generation failed'
[[ "${redis_password}" =~ ^[0-9a-f]{96}$ ]] || fail 'Redis random generation failed'
[[ "${redis_hash}" =~ ^[0-9a-f]{64}$ ]] || fail 'Redis ACL hash generation failed'

printf '%s\n' "${postgres_password}" > "${staging}/postgres_password"
printf '%s\n' "${redis_password}" > "${staging}/redis_password"
printf 'user default off\nuser orvynd_bootstrap on #%s ~* &* +@all\n' \
    "${redis_hash}" > "${staging}/redis.acl"
unset postgres_password redis_password redis_hash

install -d -o root -g root -m 0750 "${SECRET_DIR}"
install -o root -g 70 -m 0440 "${staging}/postgres_password" "${SECRET_DIR}/postgres_password"
install -o root -g 1000 -m 0440 "${staging}/redis_password" "${SECRET_DIR}/redis_password"
install -o root -g 1000 -m 0440 "${staging}/redis.acl" "${SECRET_DIR}/redis.acl"

[[ "$(stat -c '%u:%g:%a' "${SECRET_DIR}/postgres_password")" == '0:70:440' ]] \
    || fail 'PostgreSQL secret permissions were not applied'
[[ "$(stat -c '%u:%g:%a' "${SECRET_DIR}/redis_password")" == '0:1000:440' ]] \
    || fail 'Redis secret permissions were not applied'
[[ "$(stat -c '%u:%g:%a' "${SECRET_DIR}/redis.acl")" == '0:1000:440' ]] \
    || fail 'Redis ACL permissions were not applied'
log 'bootstrap secrets provisioned: PostgreSQL root:70/0440, Redis root:1000/0440'
log 'values were not printed; store no copy in Git, chat, shell history or evidence'