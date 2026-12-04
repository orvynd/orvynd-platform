# Faz 05 — Tailscale ve baseline SSH/host firewall hardening

**Durum:** PASS  
**Kapsam:** VDS Tailscale tagged server, non-root sudo/deploy key, klasik OpenSSH hardening, default-deny host firewall ve boot doğrulaması  
**Production etkisi:** Kontrollü. Yalnız Faz 05 kapsamında Tailscale/SSH/UFW değişikliği yapıldı; eski workload container/volume/network/image kaynakları korunarak sağlıklı şekilde yeniden başlatıldı.

## Sonuç

- VDS Tailscale `1.106.4` ile `orvynd-vds` hostname'i ve `tag:orvynd-vds` tag'iyle tailnet'e alındı.
- Tailscale SSH kapalı (`RunSSH=false`); klasik OpenSSH kullanılıyor.
- Non-root `orvynd` kullanıcısı, ayrı Ed25519 key ve sudoers doğrulaması kuruldu.
- Root SSH, password/keyboard-interactive authentication ve SSH forwarding/tunnel kapatıldı.
- UFW incoming default-deny oldu; TCP 22 yalnız `tailscale0` üzerinde, Tailscale direct path için UDP 41641 açık.
- Public SSH ve public 80/443/25577 erişimi negatif testle doğrulandı.
- Owner cihazından Tailscale SSH ve `sudo -n true` testi geçti.
- Keyubu VNC provider console root login owner tarafından doğrulandı.
- Kontrollü reboot sonrası Tailscale, SSH, UFW, sudo ve eski workload container'larının tamamı healthy durumda geri geldi.

## Kabul kriterleri

| Kriter | Kanıt | Durum |
|---|---|---|
| Tailscale tagged server | `tailscale status`: `orvynd-vds`, `100.77.39.120`, `Tags=["tag:orvynd-vds"]` | PASS |
| Kısa ömürlü bootstrap | İnteraktif browser login; kalıcı auth key/secret yok; tag owner tarafından console'dan uygulandı | PASS |
| Non-root sudo/deploy key | `orvynd`, mode `0600` authorized_keys, `visudo -cf`, `sudo -n true` | PASS |
| Root/password SSH kapalı | `sshd -T`: `permitrootlogin no`, `passwordauthentication no`, `kbdinteractiveauthentication no` | PASS |
| Owner/Tailscale SSH kısıtı | UFW 22 yalnız `tailscale0`; owner Tailscale SSH PASS, public SSH timeout, root SSH denied | PASS |
| Provider console | Keyubu VNC console root login owner tarafından doğrulandı | PASS |
| Baseline firewall | Incoming deny, outgoing allow, routed deny; yalnız gerekli 22/tailscale0 ve 41641/udp kuralları | PASS |
| Tailscale SSH kullanılmıyor | `tailscale debug prefs`: `RunSSH=false`; klasik OpenSSH log/testleri | PASS |
| Reboot dayanıklılığı | Tailscale/SSH/UFW active, identity/tag preserved, owner SSH/sudo PASS | PASS |
| Eski workload korunuyor | Beş container da `unless-stopped` ve reboot sonrası `healthy`; silme/prune yok | PASS |
| Kalıcı application secret yok | Cloudflare DNS token/app secret eklenmedi; auth key/private key/root password evidence'a yazılmadı | PASS |

Makine tarafından doğrulanan ayrıntılar: [remote-acceptance.json](./remote-acceptance.json).

## Gerçekleştirilen bootstrap

Tailscale auth-key arayüzü iki kez `invalid key: unable to validate API key` döndürdü; key dosyası kabul edilmedi ve kalıcı secret olarak saklanmadı. Bunun yerine kısa ömürlü interaktif browser login kullanıldı. Tag CLI login sırasında kabul edilmediği için owner `tag:orvynd-vds` tag'ini Tailscale Machines console üzerinden uyguladı. Son durum `tailscale status` ile `Tags=["tag:orvynd-vds"]` olarak doğrulandı.

Bu sapma kalıcı bir credential bırakmadı. Kullanılan geçici auth-key dosyası ve başarısız login URL'leri evidence'a alınmadı; auth-key dosyası silindi.

VDS host key'i Tailscale IP için mevcut doğrulanmış root SSH kanalı üzerinden public host key okunarak `known_hosts` içine eklendi. Private host key veya private user key okunmadı/kopyalanmadı.

## SSH/firewall durumu

Etkili sshd ayarları:

```text
permitrootlogin no
passwordauthentication no
kbdinteractiveauthentication no
pubkeyauthentication yes
authenticationmethods publickey
x11forwarding no
allowagentforwarding no
allowtcpforwarding no
permittunnel no
maxauthtries 3
logingracetime 30
allowusers orvynd
```

UFW:

```text
Default: deny (incoming), allow (outgoing), deny (routed)
22/tcp on tailscale0    ALLOW IN
41641/udp               ALLOW IN   # Tailscale direct path
```

`00-orvynd-hardening.conf`, cloud-init'in `50-cloud-init.conf` dosyasından önce yüklenir. Bu sıra, ilk değerin kazandığı OpenSSH yapılandırmasında `PasswordAuthentication yes` ezmesini önler. `sshd -t` ve `sshd -T` doğrulaması reload'dan sonra çalıştırıldı.

## Negatif testler

| Test | Sonuç |
|---|---|
| `orvynd@100.77.39.120` + owner Ed25519 key | PASS |
| Aynı bağlantı üzerinden `sudo -n true` | PASS |
| Public `31.57.187.104:22` | BLOCKED — timeout |
| Public `31.57.187.104:80` | BLOCKED |
| Public `31.57.187.104:443` | BLOCKED |
| Public `31.57.187.104:25577` | BLOCKED |
| Tailscale IP üzerinden root SSH | BLOCKED — `Permission denied (publickey)` |
| Password-only SSH | BLOCKED — yalnız `publickey` |
| Tailscale SSH | BLOCKED/disabled — `RunSSH=false` |

Public port testleri owner ağından yapıldı. Dış bağımsız ağ/WAF/direct-origin testleri ilgili Caddy fazlarında tekrarlanacak; bu sonuç tek başına bütün ağlardan izolasyon iddiası değildir.

## Reboot ve eski workload

Reboot öncesi beş container da `unless-stopped` ve `healthy` idi. Reboot sonrası:

- `tailscaled` active/enabled.
- `ssh.socket` active/enabled.
- Tailscale IP/tag/identity korundu.
- Owner Tailscale SSH ve sudo tekrar PASS.
- UFW aktif ve public portlar kapalı.
- `orvynd-staging-velocity-1`, `minestom-1`, `web-1`, `backend-1`, `postgres-1` health check tamamlanınca beşinin de `healthy` olduğu doğrulandı.

Eski workload container/volume/network/image kaynakları silinmedi; `docker system prune` kullanılmadı. Decommission Faz 07'de owner kontrollü envanter/veri kararıyla yapılacak.

## Test ve build sonucu

| Kontrol | Sonuç |
|---|---|
| Tailscale/SSH/UFW production acceptance | PASS |
| Owner Tailscale SSH/sudo + root/password/public negatif testler | PASS |
| Controlled reboot + old workload health | PASS |
| Workspace boundary regression | PASS |
| CI configuration/security regression | PASS |
| Prettier format check | PASS |
| ESLint | PASS |
| TypeScript typecheck | PASS |
| Unit/boundary/security tests | PASS |
| Production build | PASS |
| Secret scan | PASS |
| Plan/doküman regresyonu | PASS |
| Phase-03 artifact manifest | PASS |

Ayrıntılı machine-readable sonuç: [phase-05-validation.json](./phase-05-validation.json).

Tekrar çalıştırma:

```powershell
node .\scripts\validate-phase-05.mjs
```

Production SSH/firewall testlerini tekrar çalıştırmak owner Tailscale erişimi ve mevcut `orvynd_prod_admin` private key'ini gerektirir; CI production'a bağlanmaz.

## Güvenlik notları ve sonraki kapılar

- UFW PASS sonucu Docker port izolasyonu kanıtı değildir. `DOCKER-USER`/nftables, explicit Caddy public/Tailscale bind ve direct-origin testleri Faz 06'dadır.
- Cloudflare DNS token bu fazda eklenmedi; Faz 06 secret gate'leri tamamlanmadan eklenmeyecek.
- `admin.orvynd.com`, private Caddy, DNS-01 ve WebAuthn origin bu fazda yayınlanmadı.
- Public HTTP admin/emergency fallback açılmadı.
- UFW public UDP 41641 Tailscale direct path içindir; uygulama servisi değildir.
- VDS yedekleme/monitoring/secret lifecycle kontrolleri ilgili sonraki fazlarda uygulanacak.

## Rollback / recovery

- Erişim arızasında Keyubu VNC console kullanılır; public SSH/HTTP admin fallback açılmaz.
- SSH kaynaklı kilitlenmede `00-orvynd-hardening.conf` kaldırılıp `sshd -t` sonrası sshd reload edilir.
- UFW kaynaklı kilitlenmede console üzerinden `ufw disable` uygulanır; kalıcı çözüm aynı negatif testlerle forward-fix edilir.
- Tailscale SSH fallback olarak açılmaz.
- Eski workload etkilenirse container/volume/network silinmez; yalnız ilgili SSH/UFW değişikliği geri alınır.