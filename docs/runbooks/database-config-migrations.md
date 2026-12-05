# Faz 10 — runtime config, PostgreSQL rolleri ve migration temeli

## Kapsam ve güvenlik kararı

Faz 10, Faz 09'un beş runtime sınırını bozmadan yalnız `api-public`,
`api-admin` ve `worker` süreçlerine PostgreSQL/Redis erişimi verir. `web` ve
`admin` UI süreçleri veri ağına veya veritabanı kimlik bilgilerine sahip
değildir. `orvynd_bootstrap` yalnız veri altyapısı/migration bootstrap
kimliğidir; runtime credential değildir.

Bu fazın repository/CI sonucu **production aktivasyonu değildir**. Faz 10
çalışması local ve ephemeral CI container'larında yapıldı; VDS'ye deploy,
credential provisioning, DNS/Caddy değişikliği, gerçek veri migration'ı veya
gerçek kullanıcı verisi kullanılmadı. Production verisi Faz 24
backup/restore tamamlanmadan korunuyor sayılmaz.

## Runtime config sözleşmesi

Üç backend de başlangıçta `@orvynd/config` çağırır:

- `ORVYND_RUNTIME_IDENTITY`, başlatılan composition ile aynı olmalıdır.
- `ORVYND_DATABASE_URL_FILE` ve `ORVYND_REDIS_URL_FILE` mutlak, normal dosya
  yolları olmalıdır; symlink, boş/multiline değer, NUL, 16 KiB üzeri dosya ve
  okunamayan dosya reddedilir.
- Inline `ORVYND_DATABASE_URL`, `DATABASE_URL`, `ORVYND_REDIS_URL` veya
  `REDIS_URL` kabul edilmez.
- PostgreSQL DSN kullanıcısı runtime'a ayrılmış `api_public`, `api_admin` veya
  `worker` rolü, veritabanı `orvynd` olmalıdır. Redis DSN aynı kullanıcıyı
  kullanır ve logical DB `0` olmalıdır.
- Hata mesajları DSN, parola veya dosya değeri içermez.

Container hedefleri `/run/secrets/database_url` ve
`/run/secrets/redis_url`; host kaynakları
`/etc/orvynd/runtime/<runtime>/database-url` ve `redis-url` dosyalarıdır.
Production runtime secret dosyalarının sahibi `1000:1000`, modu `0400`
olmalıdır. CI'daki disposable fixture'lar unprivileged runner kısıtı nedeniyle
`0444` olabilir. Secret değerler Compose `environment`, image, Git veya
evidence içine yazılmaz.

## Migration ve rol modeli

`@orvynd/database` Drizzle migration'larını taşır:

- `orvynd_migration`: `orvynd` veritabanında migration journal/schema ve public
  schema nesnelerini yöneten ayrı LOGIN rolü.
- `api_public`: yalnız açıkça verilen public okuma/yazma izinleri; audit
  tablosu erişimi yok.
- `api_admin`: content/admin CRUD temeli ve audit `SELECT`/`INSERT`.
- `worker`: job/state temeli ve audit `SELECT`/`INSERT`.
- `orvynd_backup`: NOLOGIN; etkileşimli oturum yok. Faz 24'te yalnız backup
  gereksinimi kadar izin alır.

Bütün runtime rollerinde `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`,
`NOREPLICATION`, `NOBYPASSRLS` ve connection/statement/idle timeout sınırları
vardır. `PUBLIC`, veritabanı ve public schema üzerinde varsayılan yetkileri
kaldırılır. Runtime rolü `CREATE DATABASE` almaz; yalnız migration rolü Drizzle
journal schema'sını oluşturmak için gereken veritabanı `CREATE` iznini alır.

Migration runner oturum düzeyinde advisory lock alır; transaction içinde
Drizzle migration'larını uygular; journal tekrarını engeller. Audit tablosu hem
izinlerle hem de UPDATE/DELETE/TRUNCATE trigger'larıyla append-only korunur.

## Redis ACL modeli

`renderRedisAcl` yalnız SHA-256 verifier alır; plaintext parolayı ACL dosyasına
yazmaz. `default` kullanıcı kapalıdır. `orvynd_bootstrap` veri altyapısı
yönetimi için ayrıdır; runtime kullanıcıları yalnız kendi key/channel
pattern'lerini kullanabilir ve `@dangerous` komutları alamaz:

- `api_public`: `orvynd:public:*`, `orvynd:download:*`.
- `api_admin`: `orvynd:queue:*`, `orvynd:jobs:*`, `orvynd:cache:*`.
- `worker`: admin key alanları ve `orvynd:download:*`.

## Ephemeral doğrulama

```powershell
pnpm test:phase10
pnpm test:phase10:integration
```

Integration harness yalnız kendi `orvynd-phase10-data` proje/volume/network
adlarını kullanır; mevcut aynı adlı kaynak veya `172.24.0.0/24` overlap varsa
durur. Gerçek PostgreSQL 18 ve Redis 8 image'larıyla:

1. migration/public/admin/worker/backup rollerini iki kez provision eder;
2. baseline'dan head'e upgrade ve boş veritabanından fresh migration yapar;
3. migration journal tekrarını ve idempotency kontrolünü yapar;
4. runtime rollerinin schema/audit/DDL sınırlarını ve audit trigger'larını
   doğrular;
5. Redis key, command, cross-runtime, yanlış parola ve anonim erişim
   reddetmelerini doğrular;
6. inspect/log çıktılarında secret olmadığını kontrol eder.

## Production aktivasyon runbook'u (Faz 10'da çalıştırılmaz)

Aşağıdaki adımlar yalnız ileride açık bir aktivasyon fazı/onayı ile, owner
tarafından uygulanır. Önce `/etc/orvynd/migration` altında
`bootstrap-database-url`, `migration-database-url`, dört rol parolası ve dört
Redis parolası oluşturulur; runtime DSN dosyaları
`/etc/orvynd/runtime/<runtime>/` altına `1000:1000`, `0400` olarak konur.
Bootstrap ve migration DSN'leri runtime'a verilmez.

```bash
# Image'ı repository kaynağından oluştur.
docker compose -f infra/database/compose.migration.yaml build

# Önce LOGIN rollerini ve temel grant'leri oluştur; komut idempotenttir.
ORVYND_MIGRATION_SECRET_ROOT=/etc/orvynd/migration \
  docker compose -f infra/database/compose.migration.yaml \
  --profile bootstrap run --rm provision-roles

# Advisory-lock korumalı migration'ı ayrı migration kimliğiyle uygula.
ORVYND_MIGRATION_SECRET_ROOT=/etc/orvynd/migration \
  docker compose -f infra/database/compose.migration.yaml \
  run --rm migrate
```

Redis ACL değişikliği ayrı uygulanır: dört Redis parolasından yalnız SHA-256
verifier dosyaları üretilir; `render-redis-acl` çıktısı geçici dosyaya alınıp
başarıyla doğrulandıktan sonra atomik olarak `root:1000`, `0440` modunda
`/etc/orvynd/data/redis.acl` hedefine kurulur. Yeni ACL Redis restart edilmeden
yüklenmez; restart yalnız planlı aktivasyon penceresinde yapılır. Hatalı/eksik
verifier çıktısı mevcut çalışan ACL'nin üzerine yazılmaz.

## Rollback ve sınırlar

- Config hatasında container başlamaz; secret düzeltilip aynı immutable image
  yeniden başlatılır. Sessiz fallback veya inline env'e geçiş yoktur.
- Migration hatasında job nonzero çıkar; aynı kilit bırakılmaz ve journal
  partial/tam durumuna göre incelenir. Elle `DROP`, `TRUNCATE` veya
  `drizzle-kit push` kullanılmaz.
- Faz 10 rollback'i production verisi yokken migration/rol provisioning
  öncesindeki secret/DB snapshot'ına dönmektir. Gerçek veri oluştuktan sonra
  geri dönüş Faz 24'ün doğrulanmış restore prosedürünü gerektirir.
- Redis ACL rollback'i bir önceki doğrulanmış ACL dosyasını geri kurup planlı
  Redis restart yapmaktır. Runtime DSN'leri eski ACL ile uyumlu olmalıdır.
- Bu fazda production `docker compose down`, toplu prune, wildcard network
  removal veya gerçek veri üzerinde destructive test yoktur.
