#!/usr/bin/env bash
# Faz 01: read-only post-inventory state verification.
set -u

printf '%s\n' '## containers'
container_ids="$(docker ps -aq 2>/dev/null || true)"
if [ -n "$container_ids" ]; then
    docker inspect --format '{{.Name}}|id={{.Id}}|image={{.Config.Image}}|status={{.State.Status}}|started={{.State.StartedAt}}|restart={{.HostConfig.RestartPolicy.Name}}|ports={{json .HostConfig.PortBindings}}|mounts={{range .Mounts}}{{.Type}},{{.Name}},{{.Source}},{{.Destination}},rw={{.RW}};{{end}}|networks={{range $name, $network := .NetworkSettings.Networks}}{{$name}};{{end}}|compose_project={{index .Config.Labels "com.docker.compose.project"}}|compose_service={{index .Config.Labels "com.docker.compose.service"}}|working_dir={{index .Config.Labels "com.docker.compose.project.working_dir"}}|config_files={{index .Config.Labels "com.docker.compose.project.config_files"}}' $container_ids 2>/dev/null || true
fi

printf '%s\n' '## volumes'
volume_names="$(docker volume ls -q 2>/dev/null || true)"
if [ -n "$volume_names" ]; then
    docker volume inspect --format '{{.Name}}|driver={{.Driver}}|mountpoint={{.Mountpoint}}|labels={{json .Labels}}' $volume_names 2>/dev/null || true
fi

printf '%s\n' '## networks'
network_ids="$(docker network ls -q 2>/dev/null || true)"
if [ -n "$network_ids" ]; then
    docker network inspect --format '{{.Name}}|id={{.Id}}|driver={{.Driver}}|scope={{.Scope}}|internal={{.Internal}}|subnets={{range .IPAM.Config}}{{.Subnet}};{{end}}|containers={{range .Containers}}{{.Name}};{{end}}' $network_ids 2>/dev/null || true
fi

printf '%s\n' '## images'
docker image ls -a --no-trunc --format '{{.Repository}}:{{.Tag}}|{{.ID}}' 2>/dev/null | sort || true

printf '%s\n' '## listeners'
ss -lntp 2>/dev/null | awk 'NR > 1 {print $4}' | sort || true

printf '%s\n' '## firewall'
ufw status 2>/dev/null || true

printf '%s\n' '## postcheck-complete'