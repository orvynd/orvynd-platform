# Faz 08 — İzole PostgreSQL ve Redis

**Durum:** **PASS**

**Production execution:** 2026-12-05 tamamlandı

**Final controlled reboot:** 2026-12-05T11:02:46Z persistence/postcheck PASS

**Kapsam:** Ayrı Compose projesi/network/volume, host portu yayınlamama, memory/health/log rotation ve sentetik persistence kabulü

## Baseline ve owner kararları

`pre-phase-inventory.txt`, 2026-12-05T00:41:42Z salt okunur başlangıcı kaydeder: üç `orvynd-infra` container'ı healthy, yalnız `172.22.0.0/24` ve `172.23.0.0/24` mevcut, `orvynd-data` kaynağı/host `5432/6379` listener yok ve build cache korunuyor.

Owner 2026-12-05 execution öncesinde şunları onayladı:

- PostgreSQL `18.7-alpine3.23` ve Redis `8.8.5-alpine3.23` exact digest-pinned image'ları
- Redis AOF `everysec` + RDB snapshot
- Redis `maxmemory=192mb`, `noeviction`
- 2 container / 2 volume / 1 internal network / 0 host port kapsamı
- Execution window ve controlled reboot kabulü
- Root-only secret provisioning; secret değerleri sohbete veya Git'e verilmedi

## Çalışan mimari

| Bileşen | Production değeri |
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

Container'lar non-root, read-only rootfs, `cap_drop: ALL`, `no-new-privileges`, init, PID/memory limit ve healthcheck kullanır. PostgreSQL local/host SCRAM-only'dir; `trust` kuralı yoktur. Redis resmî entrypoint'in otomatik harici modül yüklemesini bypass eder ve yalnız image'a gömülü built-in `vectorset` envanterine sahiptir.

Runtime DB rolleri ve runtime Redis ACL'leri Faz 09–10'a bırakılmıştır. `orvynd_bootstrap` yalnız altyapı kurulumu, health ve sentetik persistence kabulü için kullanılır.

## Final kabul sonucu

- Exact iki container, iki volume ve bir network seti doğrulandı.
- Host `5432/6379` listener yok; public ve Tailscale adreslerinden dört data endpoint'i de dış negatif testte kapalı.
- Data network'ten internet/public/admin hedeflerine, Caddy network'lerinden data IP'lerine TCP erişimi yok.
- Container privilege, mount, resource, health, restart/OOM, log rotation ve secret-boundary kontrolleri PASS.
- PostgreSQL yanlış parola reddi ve Redis unauthenticated/yanlış parola negatifleri PASS.
- Redis runtime `maxmemory=201326592`, `noeviction`, AOF, RDB ve yalnız built-in modül envanteri PASS.
- Sentetik PostgreSQL/Redis marker'ları final temiz reboot sonrası okundu; yalnız bu marker'lar temizlendi.
- Beş container final boot sonrası running/healthy; restart count sıfır.
- Final salt okunur postcheck: `phase08-postcheck: PASS`.

## Controlled reboot ve bulunan boot defect'i

İlk reboot kabulü sırasında gerçek bir host boot defect'i yakalandı:

1. Eski `orvynd-docker-firewall-pre.service`, `multi-user.target` altında enabled ve `Before=docker.socket` sıralıydı. Direct enablement ile birlikte ordering cycle oluştu; ilk reboot'ta Docker kendiliğinden başlayamadı. Manuel recovery sonrası Docker ve beş container başlatıldı, sentetik marker'ların kalıcı olduğu görüldü; bu boot temiz kabul sayılmadı.
2. Direct `multi-user.target` enablement'ı kaldırıldı. İkinci boot'ta servisler kendiliğinden açıldı ancak journal'da hâlâ socket kaynaklı ordering cycle görüldü. Kök neden, normal servis default dependency'siyle unit'in `basic.target` sonrasına, buna karşılık `Before=docker.socket` ile `basic.target` tarafından çekilen `sockets.target` öncesine sıralanmasıydı.
3. Final düzeltme `Before=docker.socket` sıralamasını kaldırdı; `docker.service` üzerindeki `Requires=` + `After=` fail-closed firewall kapısı korundu. Unit `static` durumda ve enablement symlink'i yok. Üçüncü/final boot `ordering-cycles=none` verdi; journal firewall'un `docker.service`ten önce tamamlandığını, ardından Docker'ın başladığını gösteriyor. Bu final boot temiz kabul sayılır.

Aynı boot-order regresyonu `infra/systemd`, `infra/scripts/phase06-network.sh` ve `scripts/tests/phase06-network.test.mjs` içinde kalıcı olarak düzeltildi. `docker system prune`, `docker volume prune` veya `docker compose down` kullanılmadı; build cache korundu.

## Kanıt dosyaları

Hazırlık:

- `pre-phase-inventory.txt`
- `local-integration.txt`
- `external-negative-prepare.json` — execution öncesi ön kontrol, production kabul kanıtı değil
- `phase-08-preparation-validation.json`
- `phase-08-artifacts-sha256.txt` — hazırlık anındaki historical manifest

Execution:

- `execution.txt` — özgün `/tmp` logu controlled reboot sırasındaki temp cleanup ile kaybolduğu için journal ve gözlenen execution çıktısından hazırlanmış yoğun reconstruction; byte-for-byte raw transcript değildir
- `postcheck.txt` — final temiz boot sonrası salt okunur üretim kabulü
- `persistence-reboot.txt` — final marker PASS/cleanup ve systemd ordering kanıtı
- `external-negative.json` — final production dış negatifleri
- `phase-08-validation.json` — `scripts/validate-phase-08.ps1 -Mode Executed` sonucu
- `phase-08-execution-artifacts-sha256.txt` — execution/runbook/unit/test dosyalarının SHA-256 manifesti

Secret değerleri, private key, token, ACL plaintext/hash veya gerçek veri dump'ı kanıt dosyalarına girmez.

## Kalan sınır

Bu faz gerçek production verisi üretmez. Sentetik marker'lar dışında veri bırakılmaz. Faz 24 backup/restore ve izole restore provası tamamlanmadan production verisi **“korunuyor” sayılmaz**. Public registration kapalı ve admin Tailscale-only sınırları değişmemiştir.