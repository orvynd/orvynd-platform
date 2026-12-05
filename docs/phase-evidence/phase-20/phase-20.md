# Faz 20 - Yönetilebilir modül state ve public surface tüketimi

**Durum:** **PASS**

**Tamamlanma:** 2026-12-05

**Branch:** `faz-20-module-management`

**Baz:** `5dbc14e` (Faz 19 branch head; PR hedefi `origin/main` `2dc4bf9`)

**Kapsam:** Code-reviewed modül kataloğu, additive DB migration ve dar runtime
yetkileri, revision kontrollü admin mutation'ları, transaction-içi audit,
schedule çözümleme, bounded Redis read model ve public web surface filtreleme.
Testler gerçek WebAuthn/TOTP/oturum, gerçek ikinci kullanıcı RBAC'si, ephemeral
PostgreSQL/Redis ve gerçek runtime rolleri kullanır; auth/MFA/RBAC bypass'ı
yoktur.

## Kabul sonucu

- `moduleCatalog` yalnız review edilmiş `core`, `projects`, `docs` ve
  `changelog` kayıtlarını kabul eder. `core` yönetilemez; yönetilebilir üç
  yüzeyin dependency'leri koddan gelir ve runtime'da değiştirilemez.
- `0005_module_management.sql` additive tablo, check, index ve seed ekler.
  `api_public` yalnız güvenli state kolonlarını okuyabilir; `api_admin` yalnız
  state/schedule/revision/update metadata kolonlarını güncelleyebilir.
  Dependency, identity veya timestamp forging yolu yoktur.
- Admin update `admin:modules:manage`, origin/CSRF ve aktif MFA sonrası
  `expectedRevision` doğrular. `7272902005` advisory transaction lock altında
  tüm registry tekrar validate edilir; revision conflict `409` döner. Business
  mutation ve `admin.modules.updated` audit event'i aynı transaction'da commit
  veya rollback olur.
- Public API yalnız güvenli availability projection'ı sunar. Aggregate cache
  anahtarı `orvynd:public:modules:state:v1`, TTL en fazla 30 saniye ve gelecek
  schedule boundary ile sınırlıdır. Redis invalidation post-commit ve
  non-authoritative'dir; PostgreSQL authoritative kalır. DB/cache hata veya
  bozuk payload durumunda public state fail-closed döner.
- Public web state'i yalnız server-side internal API'den okur; browser'a DB,
  Redis, admin modülü veya secret verilmez. Disabled/maintenance modüllerin
  navigation ve home surface'leri kapanır. `(site)` layout dinamik render eder.
- Global 404 presentational, fail-closed `SiteFrame` kullanır ve runtime API
  read yapmaz. Unpublished locale path'leri proxy tarafından internal unmatched
  path'e rewrite edilerek branded global 404 üretilir; orijinal public URL
  korunur.
- Public runtime'a yalnız gerekli DB/Redis bağımlılıkları eklendi; admin auth,
  WebAuthn ve admin modülleri public package/tsconfig dışında kaldı. Worker
  HTTP listener açmaz.

## Test ve kayıt noktaları

- `pnpm --filter @orvynd/core test` - 37 test PASS.
- `pnpm test:phase20` - 8 statik catalog/migration/API/cache/web/runtime/CI
  sözleşmesi PASS.
- `pnpm test:phase20:integration` - gerçek Owner WebAuthn/TOTP enrollment,
  gerçek ikinci Editor oturumu, read/mutation RBAC ayrımı, CSRF, revision
  conflict, forged field/core/schedule reddi, audit rollback, DB grants,
  Redis invalidation, schedule boundary ve public surface filtering PASS.
- Faz 09 beş runtime image/network/secret/worker izolasyonu; Faz 10
  fresh/upgrade migration ve DB/Redis ACL regresyonları PASS.
- Faz 17 gerçek Passkey/TOTP/recovery/session/CSRF/lockout; Faz 18 gerçek iki
  kullanıcılı RBAC/invitation/object-scope/escalation regresyonları PASS.
- Faz 11 14/14, Faz 12 9/9, Faz 13 11/11, Faz 14 6/6, Faz 15 3/3 ve Faz 16
  2/2 gerçek Chromium regresyonları PASS; axe ihlali yoktur. Fail-closed 404
  için `not-found-dark-desktop-public-chromium-win32.png` ve
  `not-found-dark-desktop-public-chromium-linux.png` baseline'ları bilinçli
  güncellendi; Linux baseline'ı CI Chromium çıktısından alındı.
- `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`,
  `pnpm build`, `pnpm test:ci`, `pnpm check:secrets`,
  `pnpm check:boundaries` ve `pnpm audit --audit-level high` PASS. High/Critical
  bulgu yoktur; 1 low ve 1 moderate audit bulgusu vardır.
- Otomatik axe/klavye testleri geçmiştir; insan screen-reader testi yerine
  geçmez ve Faz 59 WCAG launch gate olarak kalır.

## Kanıt dosyaları

- `local-phase20-integration.txt` - gerçek WebAuthn/RBAC/modül/cache/schedule
  kabul akışı.
- `local-phase09-integration.txt` - runtime image/network/secret izolasyonu.
- `local-phase10-integration.txt` - migration ve DB/Redis ACL regresyonu.
- `local-phase17-integration.txt` - auth regresyonu.
- `local-phase18-integration.txt` - RBAC regresyonu.
- `local-phase11-integration.txt` ... `local-phase16-integration.txt` - Chromium,
  axe, visual ve standalone regresyonları.
- `local-quality.txt` - format/lint/typecheck/test/build/CI/secret/boundary ve
  dependency-audit kalite kapıları.
- `phase-20-validation.json` - doğrulama özeti.
- `phase-20-artifacts-sha256.txt` - kaynak, migration, test ve evidence
  artifact SHA-256 manifesti.

**Production deployment:** Yok - VDS, production credential, DNS, TLS, public
admin exposure veya production verisi değiştirilmedi.
