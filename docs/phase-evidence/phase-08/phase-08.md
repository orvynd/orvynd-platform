# Faz 08 — İzole PostgreSQL ve Redis

**Durum:** Yerel hazırlık — **PENDING_OWNER_GATES**  
**Production execution:** Yapılmadı  
**Hazırlık tarihi:** 2026-12-05  
**Kapsam:** Ayrı Compose projesi/network/volume, host portu yayınlamama, memory/health/log rotation ve sentetik persistence kabulü

## Baseline

`pre-phase-inventory.txt` salt okunur Faz 08 başlangıcını kaydeder:

- Üç `orvynd-infra` container'ı `running/healthy`.
- Yalnız `172.22.0.0/24` public-edge ve `172.23.0.0/24` admin-edge mevcut.
- `172.24.0.0/24` boş; `orvynd-data` container/network/volume yok.
- Host `5432/6379` listener yok.
- `/dev/sda2` üzerinde yaklaşık 33 GB boş alan var; ~19.83 GB build cache korunuyor.

## Hazırlanan mimari

| Bileşen | Karar |
| --- | --- |
| Compose | Ayrı `orvynd-data`; iki servis |
| PostgreSQL | `18.7-alpine3.23`, digest-pinned, 1 GB, SCRAM-SHA-256, `orvynd-data-postgres` |
| Redis | `8.8.5-alpine3.23`, digest-pinned, 256 MB limit, `orvynd-data-redis` |
| Network | `orvynd-data-data`, internal, IPv4-only, `172.24.0.0/24` |
| Adresler | PostgreSQL `172.24.0.10`, Redis `172.24.0.20` |
| Host publish | Yok |
| Redis | `maxmemory=192mb`, `noeviction`, AOF `everysec` + RDB snapshot |
| Log | `json-file`, `10m`, `3` dosya |
| Secret | `/etc/orvynd/data`; owner-run root provisioning, plaintext evidence yok |

Container'lar non-root, read-only rootfs, `cap_drop: ALL`, `no-new-privileges`, init, PID/memory limit ve healthcheck kullanır. Data network public/admin Caddy ve runtime network'lerinden ayrıdır. PostgreSQL local/host SCRAM-only'dir; Redis harici `.so` modülleri yüklemez ve yalnız gömülü `vectorset` modülünü taşır.

Runtime DB rolleri ve runtime Redis ACL'leri Faz 09–10'a bırakılmıştır. Bu fazdaki bootstrap credential'ları yalnızca altyapı kurulumu, health ve sentetik kabul için kullanılır.

## Kabul tasarımı

- Exact container/volume/network seti ve explicit isimler
- Host `5432/6379` listener yokluğu
- Data network'ten internet/public/admin network'lerine ve Caddy network'lerinden data network'e TCP negatif testleri
- Public IP ve Tailscale IP üzerinden dış `5432/6379` negatif testleri
- PostgreSQL auth/SCRAM, Redis auth/noeviction/AOF runtime kontrolü
- Memory/PID/log rotation/restart/OOM/health gözlemi
- Secret owner/mode ve inspect/log sızıntı kontrolü
- Sentetik PostgreSQL/Redis marker'larının owner controlled reboot sonrası okunması ve sonra yalnız marker'ların temizlenmesi
- `orvynd-infra` container'larında regresyon olmaması

## Bekleyen owner kararları

- Exact image tag/digest çiftleri
- AOF `everysec` + RDB ve `192mb` `maxmemory`
- Execution window
- VDS üzerinde root-only secret provisioning
- Sentetik persistence sonrası controlled reboot kabulü

Bu kararlar ve execution kanıtları olmadan Faz 08 **PASS sayılmaz**. Gerçek production verisi ancak Faz 24 backup/restore foundation tamamlandıktan sonra “korunuyor” kabul edilir.

## Kanıt dosyaları

Hazırlık:

- `pre-phase-inventory.txt`
- `phase-08.md`
- `local-integration.txt`
- `external-negative-prepare.json` (execution öncesi ön kontrol; kabul kanıtı olan `external-negative.json` execution sonrası aynı scriptle yeniden üretilir)
- `phase-08-preparation-validation.json` (`scripts/validate-phase-08.ps1 -Mode Prepare` sonucu)

Execution sonrası:

- `execution.txt`
- `postcheck.txt`
- `persistence-reboot.txt`
- `external-negative.json`
- `phase-08-validation.json`

Secret değerleri, private key, token, ACL plaintext/hash veya gerçek veri dump'ı kanıt dosyalarına girmez.

[phase-08-artifacts-sha256.txt](phase-08-artifacts-sha256.txt), hazırlık evidence/runbook/script/test/validator dosyalarının SHA-256 manifestidir. Makine-okunur hazırlık sonucu: [phase-08-preparation-validation.json](phase-08-preparation-validation.json). Production execution ve `phase-08-validation.json` owner gate'leri sonrasına aittir.