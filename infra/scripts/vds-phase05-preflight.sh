#!/usr/bin/env bash
set -u
printf 'SECTION os\n'
hostnamectl
printf 'SECTION identity\n'
id
printf 'SECTION sudo_group\n'
getent group sudo || true
printf 'SECTION human_users\n'
getent passwd | awk -F: '$3 >= 1000 && $3 < 65534 {print $1 ":" $3 ":" $6 ":" $7}'
printf 'SECTION sshd_effective\n'
sshd -T | grep -E '^(permitrootlogin|passwordauthentication|pubkeyauthentication|x11forwarding|allowtcpforwarding|permitunnel|allowagentforwarding) '
printf 'SECTION ssh_service\n'
systemctl is-active ssh
systemctl is-enabled ssh
printf 'SECTION firewall\n'
ufw status verbose || true
printf 'SECTION docker_user\n'
iptables -S DOCKER-USER 2>&1 || true
printf 'SECTION tailscale\n'
command -v tailscale || true
systemctl is-active tailscaled 2>&1 || true
tailscale status --json 2>/dev/null || true
printf 'SECTION listeners\n'
ss -ltnp
printf 'SECTION containers\n'
docker ps --format '{{.Names}}|{{.Status}}|{{.Ports}}'
printf 'SECTION resources\n'
free -b
df -B1 / | tail -n 1
printf 'SECTION end\n'