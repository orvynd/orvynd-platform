# Faz 01 — VDS/eski workload envanteri, backup capability ve decommission planı

**Durum:** PASS  
**Yöntem:** Salt okunur SSH envanteri + yerel evidence/decommission dokümantasyonu  
**Production etkisi:** Container, volume, network, image, firewall, SSH, Tailscale, cron veya dosya yapılandırması değiştirilmedi; hiçbir kaynak silinmedi.

## Kabul kriterleri

- Container/Compose/volume/network/image/port envanteri çıkarıldı.
- Saklanacak veri için owner kararı alındı.
- Keenetic model/firmware, Tailscale, non-interactive SSH/`scp`, scheduler, checksum, HTTPS/CA client ve USB capability'si kontrol edildi.
- Kontrollü decommission runbook'u hazırlandı.
- Salt okunur işlem öncesi/sonrası VDS resource state karşılaştırması yapıldı.

## VDS envanteri

| Alan | Gözlem |
|---|---|
| OS / kernel | Ubuntu 24.04 LTS / `6.8.0-151-generic` |
| Sanallaştırma | VMware |
| CPU / RAM | 4 vCPU / 8,326,926,336 byte (~7.75 GiB) |
| Root disk | 63.29 GB; 35.63 GB kullanılabilir, %42 dolu |
| Docker / Compose | 29.10.1 / 5.8.1 |
| Docker storage | `overlayfs`, cgroup v2, `/var/lib/docker` |
| Eski workload | `orvynd-staging`, beş `running/healthy` container |
| Persistent veri | Yalnız `orvynd-staging_postgres-data`, 65.84 MB / 62.8 MiB |
| Eski network | `backend`, `data`, `edge`, `runtime`; üçü internal |
| Eski image | Dört Orvynd image'ı + eski PostgreSQL image'ı |
| Build cache | 16.95 GB; kapsam dışı, silinmedi |
| Eski host publish | Yalnız loopback: `127.0.0.1:25577`, `127.0.0.1:3000` |
| Public host listener | SSH `0.0.0.0:22` ve `[::]:22`; eski workload için public 80/443 yok |

Container label'larındaki Compose path'i Windows'a ait bir konumdur ve VDS'de doğrulanabilir bir config dosyası değildir. Bu nedenle decommission `docker compose down` yerine explicit resource kimlikleri kullanacaktır.

Ayrıntı: [vds-inventory.txt](./vds-inventory.txt).

### Gözlemlenen güvenlik baseline'ı

- UFW pasif; nftables içinde Docker kuralları bulunuyor ancak `DOCKER-USER` hardening zinciri boş.
- `PermitRootLogin yes`, `PasswordAuthentication yes`, `X11Forwarding yes`.
- UID >= 1000 regular human/sudo kullanıcısı bulunmuyor; `sudo` grubu boş.
- VDS'de Tailscale CLI/daemon kurulu değil ve servis inactive/not-found.
- Bunlar Faz 01'de değiştirilmedi. Sırasıyla Faz 05 baseline SSH/firewall ve Faz 06 Docker/private-bind/eski workload izolasyonu kapsamında ele alınacak.
- Public exploit, brute-force veya yıkıcı firewall testi yapılmadı.

## Eski veri kararı

Owner'a eski PostgreSQL volume'ünün akıbeti soruldu. Karar: **“Saklanacak veri yok.”**

- Faz 07 öncesinde ayrı PostgreSQL backup/restore zorunlu değildir.
- Volume silme işlemi geri döndürülemez olarak runbook'a işlendi.
- Faz 07 execution anında volume kimliği ve owner kararı yeniden doğrulanacak; beklenmeyen yeni mount/veri görülürse silme duracak.

## Keenetic capability sonucu

| Capability | Sonuç | Kanıt/not |
|---|---|---|
| Model / firmware | PASS | Keenetic Hopper `KN-3811`; `5.1.9`, release `5.01.C.9.0-3`, aarch64 |
| USB storage | PASS | `/dev/sda2` ext4, `/opt` altında mount; 28,449,156 KiB (~27.13 GiB) boş |
| Tailscale | PASS | CLI/daemon 1.104.4; bağlı ve self state okunuyor |
| SSH / SCP | PASS | Dropbear 2026.94, `/opt/bin/ssh`, `/opt/bin/scp`; identity, port ve remote command desteği |
| Non-interactive seçenekler | PASS | `BatchMode`, `StrictHostKeyChecking`, `-i`, `-T` ve remote command desteği |
| Scheduler | PASS | `crond` ve `crontab` kurulu; cron process çalışıyor |
| Checksum | PASS | `sha256sum`, `sha1sum`, `md5sum` mevcut |
| HTTPS / CA | PASS | curl 8.23.0 + OpenSSL 3.5.9; `https://example.com` HTTP 200, `ssl_verify_result=0` |
| Arşiv araçları | PASS | `tar`, `gzip` mevcut |
| SFTP / rsync | Kapsam notu | Client bulunamadı; planlanan transport `scp` olduğundan blocker değil |
| OpenSSL CLI / `timeout` | Kapsam notu | Bulunamadı; checksum `sha256sum` ile yapılabilir, timeout ihtiyacı Faz 24 script tasarımında ele alınır |

Ayrıntı: [keenetic-inventory.txt](./keenetic-inventory.txt) ve [keenetic-ssh-options.txt](./keenetic-ssh-options.txt).

### Capability sınırları

- Bu test production VDS credential'ı oluşturmaz veya modemden VDS'ye authenticated SSH/SCP çalıştırmaz.
- VDS'de Tailscale henüz kurulu olmadığından modem → VDS Tailscale backup/heartbeat/escrow transport'u **çalışıyor kabul edilmez**.
- Production modem hesabı, passphrase'siz kısıtlı key, `known_hosts`, VDS forced-command allowlist'i, `escrow-read`/`escrow-ack` ve end-to-end retry/timeout davranışı Faz 24'te test edilecek.
- Audit sırasında mevcut root test anahtarı kullanıldı; production modem erişiminde bu root anahtarı kullanılmayacak.
- USB kapasitesinin varlığı backup/escrow retention veya restore başarısı kanıtı değildir. Kota, rotation, checksum ve izole restore Faz 24/61 kapsamındadır.

## Decommission planı

[Eski workload decommission runbook'u](../../runbooks/old-workload-decommission.md):

- Beş container, bir volume, dört network ve beş image'ı exact isim/ID ile sınırlar.
- Varsayılan Docker network'lerini ve 16.95 GB build cache'i kapsam dışı bırakır.
- Wildcard ve `docker system prune`/`volume prune`/`image prune -a`/`builder prune` kullanımını yasaklar.
- Faz 05/06 güvenlik kapılarını ve execution-time owner reconfirmation'ı zorunlu tutar.
- Volume silmenin geri dönüş sınırını ve doğrulama/rollback adımlarını tanımlar.

**Faz 07'ye kadar runbook çalıştırılmaz.**

## Test ve doğrulama

| Kontrol | Sonuç |
|---|---|
| VDS inventory completion marker | PASS |
| Beş eski container ve exact state/ID/start-time kaydı | PASS |
| Volume/network/image/host publish envanteri | PASS |
| Salt okunur sonrası container ID/config state karşılaştırması | PASS — değişiklik yok |
| Salt okunur sonrası volume state karşılaştırması | PASS — değişiklik yok |
| Salt okunur sonrası network state karşılaştırması | PASS — değişiklik yok |
| Keenetic exact model/firmware ve USB ext4/free-space | PASS |
| Tailscale bağlı durum | PASS |
| SSH/SCP/BatchMode/host-key option capability | PASS |
| Cron binary + çalışan process | PASS |
| SHA-256 ve CA-doğrulamalı HTTPS | PASS |
| Owner veri kararı ve explicit decommission kapsamı | PASS |
| Decommission gerçekten çalıştırılmadı | PASS |
| Evidence/runbook yüksek güvenli secret pattern taraması | PASS |

Final makine-okunur sonuç: [phase-01-validation.json](./phase-01-validation.json).

Tekrar çalıştırma:

```powershell
.\scripts\validate-phase-01.ps1 `
  -JsonPath .\docs\phase-evidence\phase-01\phase-01-validation.json
```

## Güvenlik, rollback ve manuel adımlar

- Envanter script'leri yalnız okuma komutları kullanır; environment variable, secret, private key veya container config secret'ı toplanmaz.
- Evidence içindeki yüksek güvenli secret pattern taraması temizdir; bu, bütün olası sensitive verileri kapsamayan sınırlı bir taramadır.
- Faz 01'de production rollback gerekmez. Yerel evidence/script hatası forward-fix edilir; gerekirse yalnız bu fazda oluşturulan yerel dosyalar kaldırılıp salt okunur envanter tekrarlanır.
- VDS/Keenetic SSH erişimi başarılı olduğu için teknik manuel kullanıcı adımı gerekmedi.
- Owner veri kararı alındı: **saklanacak veri yok**. Faz 07'de yalnız execution-time yeniden teyit istenecek.
- Faz 02 öncesinde başka production/network işlemi yapılmadı.