# Faz 10 — DB rolleri, config validation ve migration temeli

**Durum:** **PASS**

**Tamamlanma:** 2026-12-05

**Kapsam:** `api-public`, `api-admin` ve `worker` için file-only runtime data
config'i; ayrı PostgreSQL migration/runtime/backup rolleri; least-privilege
Drizzle migration'ları; SHA-256 verifier tabanlı Redis ACL'leri.

**Production deployment:** Yok — VDS'ye bu fazda deploy, gerçek credential
provisioning, DNS/Caddy değişikliği veya gerçek veri migration'ı yapılmadı.

## Kabul sonucu

- Yalnız üç backend runtime data ağına ve `database_url`/`redis_url` dosya
  secret'larına sahip. `web` ve `admin` UI data ağı veya DSN almıyor.
- Runtime identity credential kullanıcısıyla eşleşiyor. Inline DSN, kimlik
  uyuşmazlığı, yanlış veritabanı/logical DB, symlink, göreli yol,
  okunamayan/normal olmayan dosya, boş/multiline/NUL/oversized değer fail-fast
  reddediliyor; hata mesajı secret değeri taşımıyor.
- `orvynd_migration`, `api_public`, `api_admin`, `worker` ve NOLOGIN
  `orvynd_backup` rolleri iki kez idempotent provision edildi. Runtime rolleri
  superuser/createdb/createrole/replication/bypassrls yetkileri almıyor.
- Baseline'dan head'e upgrade ve boş veritabanından fresh migration aynı şemaya
  ulaştı. Migration tekrarında journal satırı çoğalmadı. Advisory lock ayrı
  migration kimliğiyle çalışıyor.
- Runtime rolleri yalnız `schema_metadata` okuyabiliyor; DDL ve audit erişimi
  public rolde kapalı. Admin/worker audit `SELECT`/`INSERT` yapabiliyor;
  UPDATE/DELETE/TRUNCATE hem grant'lerle hem de trigger'larla reddediliyor.
- Redis ACL dosyasında yalnız SHA-256 verifier var; `default` kapalı. Her
  runtime yalnız kendi key alanlarına erişiyor; cross-runtime, yanlış parola,
  anonim ve dangerous komut denemeleri reddedildi.
- Migration/provision container'ları host portu, Docker socket'i veya public
  ağı olmadan, non-root/read-only/cap-drop ALL ile çalıştı. Inspect ve log
  çıktılarında DSN/parola bulunmadı.

## Rol ve erişim matrisi

| Kimlik | Tür | İzin özeti |
|---|---|---|
| `orvynd_migration` | LOGIN, migration | Public schema/journal owner; migration için sınırlı DB `CREATE`; runtime değil |
| `api_public` | LOGIN, runtime | Açıkça verilen public izinler ve `schema_metadata SELECT`; audit yok |
| `api_admin` | LOGIN, runtime | Admin/content temeli; `audit_logs SELECT/INSERT`; audit mutation yok |
| `worker` | LOGIN, runtime | Job/state temeli; `audit_logs SELECT/INSERT`; audit mutation yok |
| `orvynd_backup` | NOLOGIN | Faz 24'e kadar oturum ve tablo yetkisi yok |

Runtime rollerinde connection limit 10; idle-in-transaction timeout 30 saniye;
statement timeout 20 saniye; lock timeout 5 saniyedir. Migration rolünde uzun
şema değişiklikleri için statement timeout 15 dakika, lock timeout 10 saniyedir.

## Redis key alanları

| Runtime | Key alanları |
|---|---|
| `api_public` | `orvynd:public:*`, `orvynd:download:*` |
| `api_admin` | `orvynd:queue:*`, `orvynd:jobs:*`, `orvynd:cache:*` |
| `worker` | Admin key alanları ve `orvynd:download:*` |

## Test ve kayıt noktaları

- `pnpm test:phase10` — 8 statik config, Compose, rol, migration, Redis ACL ve
  CI kayıt testi PASS.
- `pnpm test:phase10:integration` — gerçek PostgreSQL 18/Redis 8 disposable
  stack'inde fresh/upgrade/idempotency, rol/grant/trigger, ACL ve secret
  non-disclosure testi PASS.
- `pnpm test:phase09` ve `pnpm test:phase09:integration` — backend data-network
  genişletmesi ve shared-network cross-access negatifleriyle PASS.
- `scripts/validate-phase-10.ps1` — artifact, evidence, CI kaydı ve secret
  taraması doğrulaması.
- `.github/workflows/ci.yml` / `scripts/verify-ci-config.mjs` — Faz 10 statik
  ve ephemeral integration kalite kapıları kayıtlı.

## Kanıt dosyaları

- `local-static.txt` — Faz 10 statik testleri.
- `local-integration.txt` — gerçek disposable PostgreSQL/Redis testi.
- `phase-10-validation.json` — validator sonucu.
- `phase-10-artifacts-sha256.txt` — config, database, migration, runtime,
  runbook, test ve evidence artifact manifesti.

Kanıtlar yalnız rastgele üretilmiş ephemeral test credential'ları içerir;
production secret veya gerçek veri yoktur.

## Kalan sınırlar

- Faz 10 production activation değildir. VDS runtime/migration secret'ları
  oluşturulmadı; `provision-roles`, `migrate` ve Redis ACL aktivasyonu
  çalıştırılmadı. Bu adımlar runbook'ta ayrı aktivasyon kapısı olarak durur.
- Migration'ın production deployment onayı, backup gate'i ve rollback provası
  Faz 57'ye aittir. Production verisi Faz 24 backup/restore tamamlanmadan
  korunuyor sayılmaz.
- Audit'in kritik olay kapsamı, correlation/redaction davranışı ve uygulama
  seviyesi append-only sözleşmesi Faz 19'da genişletilecektir.
- Public registration kapalı, admin Tailscale-only/no public emergency HTTP
  fallback, CurseForge önceliği ve runtime MDX yasağı kararları değişmemiştir.
- VDS bırakıldı; `prune`, wildcard network removal, production `compose down`
  veya destructive production-data testi yapılmadı.