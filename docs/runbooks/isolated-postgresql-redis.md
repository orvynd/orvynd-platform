# Faz 08 — İzole PostgreSQL ve Redis runbook'u

**Durum:** Yerel hazırlık — **PENDING_OWNER_GATES**  
**Production execution:** Henüz yapılmadı  
**Kapsam:** Ayrı `orvynd-data` Compose projesi, internal data network, explicit volume'ler, memory/health/log rotation ve persistence kabulü  
**Ön koşul:** Faz 07 PASS; eski workload ve eski PostgreSQL/Redis kaynakları kaldırılmış olmalı

> Bu faz gerçek production verisi üretmez. Sentetik persistence marker'ları dışında veri bırakılmaz. Faz 24 backup/restore ve izole restore provası tamamlanmadan production verisi “korunuyor” sayılmaz.

## Owner kapıları

Execution öncesinde owner şu kararları açıkça verir:

| Karar                      | Hazırlanan varsayılan                                                                              | Durum                |
| -------------------------- | -------------------------------------------------------------------------------------------------- | -------------------- |
| PostgreSQL image           | `postgres:18.7-alpine3.23@sha256:339a86bf416979bb4d3d2e30a1f9e096e7302564faff4151b804cf53463059d5` | Owner onayı bekliyor |
| Redis image                | `redis:8.8.5-alpine3.23@sha256:83d8462d991ddfb50e6d9602c6b04392599574d3a7c29285b8e39736b1c59d75`   | Owner onayı bekliyor |
| Redis persistence          | AOF `everysec` + RDB snapshot                                                                      | Owner onayı bekliyor |
| Redis `maxmemory` / policy | `192mb` / `noeviction`                                                                             | Owner onayı bekliyor |
| Execution window           | İş başlamadan owner tarafından belirlenir                                                          | Owner onayı bekliyor |
| Secret provisioning        | Owner'ın VDS'de çalıştırdığı root-only üretici; değerler sohbete/Git'e yazılmaz                    | Owner onayı bekliyor |
| Controlled reboot          | Sentetik marker sonrası owner kontrollü reboot kabulü                                              | Owner onayı bekliyor |

Bu kararlar olmadan `execute` komutu fail-closed kalır. Faz 08 lokal/CI hazırlık doğrulaması production execution veya production PASS iddiası değildir.

## Mimari ve değişmez sınırlar

| Kaynak            | Değer                                                                     |
| ----------------- | ------------------------------------------------------------------------- |
| Compose project   | `orvynd-data`                                                             |
| Containers        | `orvynd-data-postgres-1`, `orvynd-data-redis-1`                           |
| Network           | `orvynd-data-data`, bridge, `internal: true`, IPv6 kapalı                 |
| Subnet            | `172.24.0.0/24`; PostgreSQL `172.24.0.10`, Redis `172.24.0.20`            |
| Volumes           | `orvynd-data-postgres`, `orvynd-data-redis`                               |
| Host ports        | Yok; PostgreSQL/Redis yalnız data network ve loopback                     |
| PostgreSQL memory | 1 GB; `shared_buffers=256MB`, `max_connections=50`, SCRAM-SHA-256         |
| Redis memory      | 256 MB container limiti; `maxmemory=192mb`, `noeviction`                  |
| Logs              | `json-file`, `10m`, `3` dosya                                             |
| Secrets           | `/etc/orvynd/data`; root-only provisioning, container-specific group read |

- Public/admin Caddy network'leri, public/admin runtime network'leri ve data network birbirine bağlanmaz.
- PostgreSQL ve Redis `ports:` kullanmaz; wildcard host bind yoktur.
- Redis protected mode, ACL, `noeviction` ve RDB/AOF kullanır. Resmî Redis 8.8 image'ındaki harici `.so` modülleri yüklenmez; yalnız image'a gömülü `vectorset` built-in modülü envanterde kabul edilir. Redis source of truth değildir; PostgreSQL kaydı olmayan veri kurtarma garantisi verilmez.
- PostgreSQL yalnız SCRAM-SHA-256 kabul eder; local `trust` auth kapalıdır. Yanlış parola reddi her iki engine için de test edilir.
- Her iki container non-root, read-only rootfs, `cap_drop: ALL`, `no-new-privileges`, `init`, PID/memory limit ve healthcheck ile çalışır.
- Runtime DB rolleri ve runtime Redis ACL'leri Faz 09–10 kapsamındadır. Bu fazdaki `orvynd_bootstrap` yalnız altyapı kurulum/health/persistence kabul credential'ıdır.
- Docker socket mount edilmez. `docker system prune`, `docker volume prune`, `docker image prune`, `docker builder prune` veya `docker compose down` kullanılmaz.

## Hazırlanan dosyalar

- `infra/data/compose.yaml`: production `orvynd-data` projesi
- `infra/data/redis.conf`: AOF + RDB, 192 MB, `noeviction`
- `infra/data/compose.test.yaml`, `infra/data/redis.test.conf`: yalnız izole yerel/CI test overlay'i; VDS'de ikinci/staging stack başlatmak için kullanılmaz
- `infra/scripts/phase08-data.sh`: `install`, `verify`, `execute`, `synthetic-write`, `synthetic-verify`
- `infra/scripts/phase08-provision-secrets.sh`: one-time secret üretici
- `infra/scripts/phase08-postcheck.sh`: salt okunur kabul kontrolü
- `scripts/tests/phase08-data.test.mjs`: statik izolasyon/negatif testler
- `scripts/tests/phase08-integration.test.mjs`: gerçek image'larla ephemeral Docker kabul testi; VDS production kaynakları veya secret'larıyla çalışmaz
- `scripts/phase08-external-negative.ps1`: public/Tailscale IP ve data portları için dış negatif kanıt üretir
- `scripts/validate-phase-08.ps1`: prepare/executed evidence doğrulayıcı

## Salt okunur başlangıç durumu

`docs/phase-evidence/phase-08/pre-phase-inventory.txt` 2026-12-05T00:41:42Z baseline'ıdır:

- Üç `orvynd-infra` container'ı healthy.
- Yalnız `172.22.0.0/24` ve `172.23.0.0/24` mevcut; `172.24.0.0/24` boş.
- `orvynd-data` container/volume/network yok.
- Host `5432/6379` listener yok.
- Yaklaşık 33 GB disk boş; ~19.83 GB build cache korunuyor.

## Yerel/CI ephemeral integration testi

Gerçek image'lar ve production Compose hardening'i `orvynd-data-test` projesinde şu komutla test edilir:

```powershell
pnpm test:phase08:integration
```

- Test kendi geçici secret'larını üretir; `/etc/orvynd/data` veya production secret kullanmaz.
- Production container'ı veya `172.24.0.0/24` kullanan herhangi bir network varsa başlamayı reddeder.
- Exact test container/volume/network oluşturur; test bitince yalnız kendi kaynaklarını kaldırır.
- SCRAM-only PostgreSQL, Redis ACL/auth negatifleri, host port yokluğu, internal network ve data-path erişimini doğrular.
- İnternet/public/admin hedeflerine çıkışı, Redis harici `.so` modüllerini ve yanlış parolaları reddeder.
- Sentetik marker'ları `docker restart` sonrası okuyup temizler. Yerel Docker restart testi VDS controlled reboot kabulünün yerine geçmez.
- CI'da Docker zorunludur. Yerelde Docker daemon yoksa test açıkça skip edilir; `ORVYND_REQUIRE_PHASE08_DOCKER=1` ile zorunlu hale getirilebilir.

## Kurulum — execution değildir

Review edilmiş dosyalar Windows path'inden CRLF shell script olarak uzak Linux'a taşınmaz; Git index'inden LF blob export edilir. Secret dosyaları tar/scp içine girmez.

```powershell
git add infra scripts docs package.json
git checkout-index --all --prefix=C:\Users\omurk\AppData\Local\Temp\opencode\phase08-index\
tar -C C:\Users\omurk\AppData\Local\Temp\opencode\phase08-index -cf C:\Users\omurk\AppData\Local\Temp\opencode\phase08-infra.tar infra scripts
scp -i C:\Users\omurk\.ssh\orvynd_prod_admin C:\Users\omurk\AppData\Local\Temp\opencode\phase08-infra.tar orvynd@100.77.39.120:/tmp/
ssh -i C:\Users\omurk\.ssh\orvynd_prod_admin orvynd@100.77.39.120
```

VDS'de:

```bash
sudo install -d -m 0755 /root/phase08-src
sudo tar -C /root/phase08-src -xf /tmp/phase08-infra.tar
sudo bash /root/phase08-src/infra/scripts/phase08-data.sh install
```

`install` yalnız `/opt/orvynd-data` altındaki config/script dosyalarını ve `/etc/orvynd/data` dizinini hazırlar; image pull, container, network veya volume oluşturmaz.

## Owner secret provisioning

Secret'lar CLI argümanı, environment, sohbet veya evidence ile verilmez. Owner VDS SSH oturumunda doğrudan çalıştırır:

```bash
sudo /opt/orvynd-data/phase08-provision-secrets.sh
```

Üretici:

- PostgreSQL ve Redis için ayrı 48-byte random hex bootstrap secret üretir.
- Redis ACL dosyasında plaintext değil SHA-256 verifier tutar; Redis `default` user kapalıdır.
- `/etc/orvynd/data/postgres_password` dosyasını `root:70/0440` yapar.
- `redis_password` ve `redis.acl` dosyalarını `root:1000/0440` yapar.
- Değerleri stdout'a yazmaz; `/root` altındaki geçici staging alanını temizler.
- Dosya zaten varsa veya data container'ı varsa durur. Rotation bu runbook'un parçası değildir; ayrı, kontrollü secret rotation runbook'u gerekir.

Ardından preflight:

```bash
sudo /opt/orvynd-data/phase08-data.sh verify
```

Preflight; target isimlerinin boş olduğunu, subnet/port çakışmadığını, infra health'i, image/digest config'ini, secret owner/mode/formatını ve Redis ACL eşleşmesini doğrular.

## Guarded execution

Yalnız owner kararları ve execution window sonrası:

```bash
sudo env \
  ORVYND_PHASE08_OWNER_CONFIRMED=yes \
  ORVYND_PHASE08_SCOPE=2c-2v-1n-0hostports \
  ORVYND_PHASE08_CONFIGURATION=pg18.7-redis8.8.5-aof-192mb \
  ORVYND_PHASE08_WINDOW_CONFIRMED=yes \
  ORVYND_PHASE08_REBOOT_ACCEPTED=yes \
  /opt/orvynd-data/phase08-data.sh execute 2>&1 | tee /tmp/phase08-execution.log
```

Execution sırası:

1. Owner gate'lerini ve taze preflight'ı tekrarlar.
2. Yalnız digest-pinned iki image'ı pull eder ve RepoDigest doğrular.
3. `orvynd-data` projesini `--no-build --pull never` ile oluşturur.
4. Healthcheck'leri en fazla 90 saniye bekler.
5. Salt okunur postcheck'i çalıştırır.

Hiçbir eski kaynak, default network, `orvynd-infra` volume'ü veya build cache hedeflenmez.

## Kabul testleri

### Otomatik/salt okunur

```bash
sudo /opt/orvynd-data/phase08-postcheck.sh 2>&1 | tee /tmp/phase08-postcheck.txt
```

Kontrol edilenler:

- Exact container/volume/network seti ve explicit volume isimleri
- Internal network, IPv4-only, static adresler ve yalnız iki container
- Host `5432/6379` listener yok
- Data network'ten internet/public/admin network'lerine, Caddy network'lerinden data IP'lerine TCP erişimi yok
- Non-root/read-only/cap-drop/no-new-privileges/init
- PostgreSQL 1 GB, Redis 256 MB, PID limitleri, log rotation
- Health/restart/OOM/restart count
- PostgreSQL SCRAM ve runtime ayarları; yanlış parola reddi
- Redis `maxmemory=201326592`, `noeviction`, AOF, RDB save point, yalnız built-in modül envanteri; yanlış/unauthenticated auth reddi
- Exact mount seti, secret mode ve inspect/log secret sızıntısı yok
- `orvynd-infra` health ve disk/docker kullanım durumu

### Dış negatif testler

Owner Windows/internet bağlantısından:

```powershell
pwsh -NoProfile -File scripts/phase08-external-negative.ps1 -JsonPath docs/phase-evidence/phase-08/external-negative.json
```

Betik şu dört endpoint'i sınar:

```powershell
Test-NetConnection 31.57.187.104 -Port 5432
Test-NetConnection 31.57.187.104 -Port 6379
Test-NetConnection 100.77.39.120 -Port 5432
Test-NetConnection 100.77.39.120 -Port 6379
```

Dördü de `TcpTestSucceeded=False` olmalıdır. `external-negative.json` şeması exact hedef/port setini, sonucu ve zamanı saklar. Public Cloudflare/direct-origin ve admin Tailscale negatif testleri Faz 06 kanıtına regresyon olarak tekrarlanır.

### Sentetik persistence ve controlled reboot

```bash
sudo /opt/orvynd-data/phase08-data.sh synthetic-write 2>&1 | tee /tmp/phase08-persistence-reboot.txt
# Owner controlled reboot'u başlatır.
sudo /opt/orvynd-data/phase08-data.sh synthetic-verify 2>&1 | tee -a /tmp/phase08-persistence-reboot.txt
sudo /opt/orvynd-data/phase08-postcheck.sh 2>&1 | tee /tmp/phase08-postcheck-after-reboot.txt
```

`synthetic-write` yalnız `public.orvynd_phase08_persistence_probe` tablosuna ve `orvynd:phase08:persistence-probe` key'ine aynı sabit marker'ı yazar; Redis `SAVE` ile diske flush eder. Reboot sonrası iki marker okunmadan cleanup yapılmaz. Başarılı doğrulamadan sonra yalnız bu iki sentetik marker kaldırılır.

Kontrollü reboot ayrıca Docker restart policy, pre-Docker firewall ve `orvynd-infra` health regresyonunu doğrular. Reboot script içine gömülmez; owner SSH bağlantısı koptuğunda komutun belirsiz durumda kalmaması için ayrı/manuel adımdır.

## Kanıt

Hazırlık:

- `pre-phase-inventory.txt`
- `phase-08.md` — açık şekilde execution bekliyor olarak işaretlenir
- `local-integration.txt`
- `external-negative-prepare.json` — execution öncesi dış negatif ön kontrol; execution kabulünde geçerli değildir
- `phase-08-preparation-validation.json` — `scripts/validate-phase-08.ps1 -Mode Prepare` sonucu

Execution sonrası eklenecekler:

- `execution.txt`
- `postcheck.txt`
- `persistence-reboot.txt`
- `external-negative.json`
- `phase-08-validation.json`

Gerçek secret, ACL plaintext/hash, private key, token, Redis key dump veya PostgreSQL row dump evidence'a yazılmaz. Yalnız marker'ın eşleştiği/temizlendiği sonucu kaydedilir.

Execution kanıtları VDS'den şu dosyalarla alınır: `/tmp/phase08-execution.log` → `execution.txt`, `/tmp/phase08-postcheck-after-reboot.txt` → `postcheck.txt`, `/tmp/phase08-persistence-reboot.txt` → `persistence-reboot.txt`. Ardından Windows'ta dış negatif script `external-negative.json` üretir ve son doğrulama çalıştırılır:

```powershell
pwsh -NoProfile -File scripts/validate-phase-08.ps1 -Mode Executed -JsonPath docs/phase-evidence/phase-08/phase-08-validation.json
```

## Rollback ve failure sınırları

- İlk hata ayıklama adımı log/inspect toplamaktır; volume veya config silinmez.
- Başarısız ilk kurulumda yalnız exact iki yeni container durdurulabilir. Explicit volume silme işlemi owner onayı olmadan yapılmaz.
- `docker compose down`, wildcard removal ve prune kullanılmaz. `orvynd-data-postgres`/`orvynd-data-redis` dışındaki hiçbir volume hedeflenmez.
- Secret yanlışsa servis açılmaz; secret değerleri loglara yazdırılmaz. Yeniden üretim running container varken engellenir.
- Network izolasyonu veya host listener testi başarısızsa public/admin firewall gevşetilmez; data stack izole bırakılır/durdurulur ve forward-fix doğrulanmadan kabul edilmez.
- Sentetik marker dışında gerçek veri yazılmaz. Gerçek production verisi ve backup iddiası Faz 24 sonrasına aittir.
- Public admin fallback açılmaz; Tailscale/SSH arızasında provider console kullanılır.
