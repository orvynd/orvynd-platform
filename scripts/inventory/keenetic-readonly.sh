#!/usr/bin/env sh
# Faz 01: read-only Keenetic capability inventory. No configuration or file mutation.

section() {
    printf '\n## %s\n' "$1"
}

section 'identity-and-firmware'
date -u +'%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || true
uname -a 2>/dev/null || true
for file in /etc/os-release /etc/openwrt_release /etc/ndm/version /etc/version; do
    if [ -r "$file" ]; then
        printf 'file=%s\n' "$file"
        cat "$file" 2>/dev/null
    fi
done
if command -v ndmc >/dev/null 2>&1; then
    printf '%s\n' 'ndmc_show_version_begin'
    ndmc -c 'show version' 2>/dev/null || true
    printf '%s\n' 'ndmc_show_version_end'
fi

section 'storage-and-usb'
printf '%s\n' 'mounts_begin'
cat /proc/mounts 2>/dev/null || true
printf '%s\n' 'mounts_end'
df -k 2>/dev/null || df -h 2>/dev/null || true
for path in /opt /tmp /mnt /media; do
    if [ -e "$path" ]; then
        ls -ld "$path" 2>/dev/null || true
    fi
done

section 'transport-and-crypto-tools'
for tool in ssh scp sftp dbclient rsync tar gzip curl wget openssl sha256sum sha1sum md5sum cksum timeout; do
    resolved="$(command -v "$tool" 2>/dev/null || true)"
    if [ -n "$resolved" ]; then
        printf '%s=%s\n' "$tool" "$resolved"
    else
        printf '%s=not_found\n' "$tool"
    fi
done
for tool in ssh scp dbclient curl wget openssl; do
    if command -v "$tool" >/dev/null 2>&1; then
        printf '%s_version_begin\n' "$tool"
        case "$tool" in
            ssh|dbclient) "$tool" -V 2>&1 || true ;;
            scp) "$tool" 2>&1 | head -n 3 || true ;;
            curl) "$tool" --version 2>&1 | head -n 2 || true ;;
            wget) "$tool" --version 2>&1 | head -n 2 || true ;;
            openssl) "$tool" version 2>&1 || true ;;
        esac
        printf '%s_version_end\n' "$tool"
    fi
done

section 'ca-certificates'
for ca in /etc/ssl/certs/ca-certificates.crt /etc/ssl/cert.pem /opt/etc/ssl/certs/ca-certificates.crt /opt/etc/ssl/cert.pem; do
    if [ -r "$ca" ]; then
        bytes="$(wc -c < "$ca" 2>/dev/null || printf 'unknown')"
        printf '%s|readable=yes|bytes=%s\n' "$ca" "$bytes"
    else
        printf '%s|readable=no\n' "$ca"
    fi
done

section 'tailscale'
command -v tailscale 2>/dev/null || printf '%s\n' 'tailscale_cli_not_found'
command -v tailscaled 2>/dev/null || printf '%s\n' 'tailscaled_not_found'
if command -v tailscale >/dev/null 2>&1; then
    tailscale version 2>/dev/null || true
    if tailscale status --self --peers=false >/dev/null 2>&1; then
        printf '%s\n' 'tailscale_connected=yes'
        tailscale status --self --peers=false 2>/dev/null | awk 'NR==1 {print "tailscale_self_hostname=" $2; print "tailscale_self_os=" $4; print "tailscale_self_state=" $5}'
    else
        printf '%s\n' 'tailscale_connected=no'
    fi
fi
for init in /opt/etc/init.d/S*tailscale* /etc/init.d/*tailscale*; do
    if [ -e "$init" ]; then
        ls -l "$init" 2>/dev/null || true
    fi
done

section 'scheduler'
for tool in crond crontab cru fcrontab; do
    resolved="$(command -v "$tool" 2>/dev/null || true)"
    if [ -n "$resolved" ]; then
        printf '%s=%s\n' "$tool" "$resolved"
    else
        printf '%s=not_found\n' "$tool"
    fi
done
printf '%s\n' 'cron_processes_begin'
ps 2>/dev/null | grep '[c]ron' || true
printf '%s\n' 'cron_processes_end'
if command -v crontab >/dev/null 2>&1; then
    crontab -l 2>/dev/null | awk 'NF && $0 !~ /^#/ {count++} END {print "active_cron_entries=" (count + 0)}'
fi
for directory in /opt/etc/cron.d /opt/etc/cron.daily /opt/var/spool/cron /etc/crontabs; do
    if [ -d "$directory" ]; then
        printf 'scheduler_directory=%s|present=yes\n' "$directory"
    fi
done

section 'ssh-client-noninteractive-options'
if command -v ssh >/dev/null 2>&1; then
    ssh 2>&1 | head -n 45 || true
fi

section 'https-ca-connectivity'
if command -v curl >/dev/null 2>&1; then
    https_output="$(curl -fsS -o /dev/null -w 'http_code=%{http_code} ssl_verify_result=%{ssl_verify_result}' --max-time 20 'https://example.com/' 2>&1)"
    https_rc=$?
    printf 'curl_example_exit=%s\n%s\n' "$https_rc" "$https_output"
elif command -v wget >/dev/null 2>&1; then
    wget -S --spider --timeout=20 'https://example.com/' 2>&1 | awk '/HTTP\// {print "wget_example_status=" $0; found=1} END {if (!found) print "wget_example_status=no_http_status"}' || true
else
    printf '%s\n' 'https_client_not_found'
fi

section 'capability-inventory-complete'