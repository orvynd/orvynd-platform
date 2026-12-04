#!/usr/bin/env bash
# Faz 01: read-only VDS inventory. No Docker, firewall, SSH or filesystem mutation.
set -u

section() {
    printf '\n## %s\n' "$1"
}

section 'identity-and-os'
date -u +'%Y-%m-%dT%H:%M:%SZ'
hostname
hostnamectl 2>/dev/null || true
printf 'kernel='
uname -r
printf 'architecture='
uname -m
printf 'cpu_count='
getconf _NPROCESSORS_ONLN
printf 'memory_bytes='
awk '/MemTotal:/ {printf "%.0f\n", $2 * 1024}' /proc/meminfo
printf 'root_filesystem='
df -B1 --output=source,fstype,size,used,avail,pcent,target / 2>/dev/null || df -h /
printf 'uptime='
uptime -p 2>/dev/null || true

section 'network-addresses-and-routes'
ip -brief address 2>/dev/null || true
ip route 2>/dev/null || true

section 'listening-sockets'
ss -lntup 2>/dev/null || true

section 'firewall-status'
ufw status verbose 2>/dev/null || true
printf '%s\n' 'nftables_ruleset_begin'
nft list ruleset 2>/dev/null || true
printf '%s\n' 'nftables_ruleset_end'

section 'effective-ssh-security'
if command -v sshd >/dev/null 2>&1; then
    sshd -T 2>/dev/null | awk '/^(port|addressfamily|listenaddress|permitrootlogin|passwordauthentication|kbdinteractiveauthentication|pubkeyauthentication|authorizedkeysfile|allowusers|allowgroups|denyusers|denygroups|permitemptypasswords|x11forwarding) / {print}'
elif [ -x /usr/sbin/sshd ]; then
    /usr/sbin/sshd -T 2>/dev/null | awk '/^(port|addressfamily|listenaddress|permitrootlogin|passwordauthentication|kbdinteractiveauthentication|pubkeyauthentication|authorizedkeysfile|allowusers|allowgroups|denyusers|denygroups|permitemptypasswords|x11forwarding) / {print}'
else
    printf '%s\n' 'sshd_not_found'
fi
printf 'sudo_group='
getent group sudo 2>/dev/null || true
printf 'human_users='
getent passwd 2>/dev/null | awk -F: '$3 >= 1000 && $3 < 65534 {printf "%s:%s:%s\n", $1, $3, $7}'

section 'tailscale-presence'
command -v tailscale 2>/dev/null || printf '%s\n' 'tailscale_cli_not_found'
command -v tailscaled 2>/dev/null || printf '%s\n' 'tailscaled_not_found'
systemctl is-enabled tailscaled 2>/dev/null || true
systemctl is-active tailscaled 2>/dev/null || true

section 'docker-versions-and-info'
docker version --format 'server={{.Server.Version}} api={{.Server.APIVersion}}' 2>/dev/null || true
docker compose version 2>/dev/null || true
docker info --format 'storage_driver={{.Driver}} cgroup_driver={{.CgroupDriver}} cgroup_version={{.CgroupVersion}} docker_root={{.DockerRootDir}} containers={{.Containers}} running={{.ContainersRunning}} images={{.Images}}' 2>/dev/null || true

section 'compose-projects'
docker compose ls --all --format json 2>/dev/null || true

section 'containers'
docker ps -a --no-trunc --format '{{json .}}' 2>/dev/null || true
container_ids="$(docker ps -aq 2>/dev/null || true)"
if [ -n "$container_ids" ]; then
    docker inspect --format '{{.Name}}|id={{.Id}}|image={{.Config.Image}}|status={{.State.Status}}|started={{.State.StartedAt}}|restart={{.HostConfig.RestartPolicy.Name}}|ports={{json .HostConfig.PortBindings}}|mounts={{range .Mounts}}{{.Type}},{{.Name}},{{.Source}},{{.Destination}},rw={{.RW}};{{end}}|networks={{range $name, $network := .NetworkSettings.Networks}}{{$name}};{{end}}|compose_project={{index .Config.Labels "com.docker.compose.project"}}|compose_service={{index .Config.Labels "com.docker.compose.service"}}|working_dir={{index .Config.Labels "com.docker.compose.project.working_dir"}}|config_files={{index .Config.Labels "com.docker.compose.project.config_files"}}' $container_ids 2>/dev/null || true
fi

section 'volumes'
docker volume ls 2>/dev/null || true
volume_names="$(docker volume ls -q 2>/dev/null || true)"
if [ -n "$volume_names" ]; then
    docker volume inspect --format '{{.Name}}|driver={{.Driver}}|mountpoint={{.Mountpoint}}|labels={{json .Labels}}' $volume_names 2>/dev/null || true
    printf '%s\n' 'volume_usage_begin'
    for volume_name in $volume_names; do
        mountpoint="$(docker volume inspect --format '{{.Mountpoint}}' "$volume_name" 2>/dev/null || true)"
        if [ -n "$mountpoint" ] && [ -d "$mountpoint" ]; then
            bytes="$(timeout 60 du -sx -B1 "$mountpoint" 2>/dev/null | awk 'NR==1 {print $1}')"
            printf '%s|bytes=%s\n' "$volume_name" "${bytes:-unknown}"
        fi
    done
    printf '%s\n' 'volume_usage_end'
fi

section 'networks'
docker network ls 2>/dev/null || true
network_ids="$(docker network ls -q 2>/dev/null || true)"
if [ -n "$network_ids" ]; then
    docker network inspect --format '{{.Name}}|id={{.Id}}|driver={{.Driver}}|scope={{.Scope}}|internal={{.Internal}}|subnets={{range .IPAM.Config}}{{.Subnet}};{{end}}|containers={{range .Containers}}{{.Name}};{{end}}' $network_ids 2>/dev/null || true
fi

section 'images'
docker image ls -a --no-trunc --format '{{json .}}' 2>/dev/null || true

section 'docker-disk-usage'
docker system df 2>/dev/null || true

section 'compose-file-metadata-only'
config_paths="$(docker ps -a --format '{{.Label "com.docker.compose.project.config_files"}}' 2>/dev/null | tr ',' '\n' | sort -u || true)"
if [ -n "$config_paths" ]; then
    while IFS= read -r config_path; do
        [ -n "$config_path" ] || continue
        if [ -f "$config_path" ]; then
            stat -c 'path=%n|size=%s|modified=%y|mode=%a|owner=%U:%G' "$config_path" 2>/dev/null || true
            env_path="$(dirname "$config_path")/.env"
            if [ -e "$env_path" ]; then
                stat -c 'adjacent_env_path=%n|size=%s|modified=%y|mode=%a|owner=%U:%G' "$env_path" 2>/dev/null || true
            fi
        fi
    done <<< "$config_paths"
else
    printf '%s\n' 'no_compose_config_label_found'
fi

section 'inventory-complete'