# Faz 18 - RBAC, object-level authorization ve owner continuity

**Durum:** **PASS**

**Tamamlanma:** 2026-12-05

**Branch:** `faz-18-rbac-authorization`

**Kapsam:** Lansman rolleri, permission/object guard'ları, davetli çok kullanıcılı
enrollment, service account sınırı, canlı rol değişiklikleri ve son Owner
koruması. Testler gerçek Chromium virtual authenticator, ephemeral
PostgreSQL/Redis ve iki ayrı insan oturumu kullanır; auth/MFA/RBAC bypass'ı
yoktur.

## Kabul sonucu

- `@orvynd/core` code-reviewed rol/permission kataloğu Owner, Admin, Editor,
  Release Manager ve Viewer lansman rollerini; pasif Moderator ve Support
  altyapısını tanımlar. Kalıcı silme, kullanıcı/rol/güvenlik yönetimi, audit
  retention ve backup restore izinleri code matrix ve DB grant paritesiyle
  Owner-only kalır.
- `0003_unusual_catseye.sql` rol/permission/assignment/invitation tablolarını
  ve katalog seed'lerini additive ekler. Runtime rollerinin katalog yazma,
  public/worker erişimi veya davet/rol yetkisi yoktur. Initial human owner
  backfill'i migration ile yapılır.
- `AdminPermissionGuard` aktif MFA ve sunucu taraflı permission ister;
  mutation guard sırası aktif auth, origin/CSRF ve permission'dır.
  `AdminObjectPermissionGuard` global grant yoksa yalnız exact object scope
  kabul eder, yatay IDOR'u `404` ile kapatır ve denial audit'i yazar.
- Global ve `admin_user` scoped rol atamaları aynı kullanıcıda ayrı tutulur.
  Scoped Admin kendi kullanıcı nesnesini okuyabilir; global kullanıcı listesi
  ve başka admin nesneleri kapalıdır. Rol değişiklikleri mevcut session'a
  canlı yansır.
- Davet token'ı HMAC/keyed hash ile saklanır, süreli ve tek kullanımlıdır;
  exact username/display name olmadan enrollment başlamaz. Service
  account'lar active olsa bile interactive login/enrollment veya credential
  taşımaz.
- Son aktif human Owner'ın rolünü kaldırma/devre dışı bırakma PostgreSQL
  advisory transaction lock altında `409 last-owner-required` ile reddedilir.
  Kullanıcının kendini disable etmesi ayrıca `cannot-disable-self` ile
  engellenir.
- RBAC/audit metadata'sı allowlist biçimli, bounded ve redacted'dır; invitation,
  setup, session, CSRF veya credential materyali audit'e yazılmaz. Mevcut
  Faz 10 append-only trigger/grant sınırı korunur.
- Admin access yüzeyi yalnız yetkili rollerde görünür; UI hiding'i güvenlik
  sınırı olarak kullanılmaz. Public runtime admin/RBAC modülü yüklemez,
  worker HTTP listener açmaz.

## Test ve kayıt noktaları

- `pnpm --filter @orvynd/core test` - 34 katalog/scope/permission testi PASS.
- `pnpm test:phase18` - 6 statik migration/RBAC/invitation/UI/CI sözleşmesi
  PASS.
- `pnpm test:phase18:integration` - gerçek Owner + invited Editor/Admin iki
  kullanıcı akışı; invitation expiry/exact identity/replay, service account,
  CSRF, forced browsing, vertical escalation, scoped self-read, horizontal
  IDOR `404`, owner continuity `409`, audit redaction ve live role update PASS.
- Faz 09 Docker runtime image/network/secret izolasyonu; Faz 10
  fresh/upgrade migration ve DB/Redis ACL; Faz 17 auth regresyonu PASS.
- Faz 11 14/14, Faz 12 9/9, Faz 13 11/11, Faz 14 6/6, Faz 15 3/3 ve Faz 16
  2/2 gerçek Chromium regresyonları PASS; visual baseline değişmedi.
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`,
  `pnpm format:check`, `pnpm check:secrets`, `pnpm check:boundaries`,
  `pnpm test:ci` ve `pnpm audit --audit-level high` PASS. High/Critical
  bulgu yoktur.
- Otomatik axe/klavye testleri geçmiştir; insan screen-reader testi yerine
  geçmez ve Faz 59 WCAG launch gate olarak kalır.

## Kanıt dosyaları

- `local-integration.txt` - gerçek iki kullanıcılı RBAC/IDOR/invitation kabul
  akışı.
- `local-docker-regression.txt` - Faz 09 runtime image/network/secret
  izolasyonu.
- `local-runtime-regression.txt` - Faz 10 migration ve DB/Redis ACL
  regresyonu.
- `local-phase17-regression.txt` - Faz 17 auth regresyonu.
- `local-ui-regressions.txt` - Faz 11-16 Chromium, axe ve baseline
  regresyonları.
- `local-quality.txt` - kalite kapıları.
- `phase-18-validation.json` - doğrulama özeti.
- `phase-18-artifacts-sha256.txt` - kaynak, migration, test ve evidence
  artifact SHA-256 manifesti.

**Production deployment:** Yok - VDS, production credential, DNS, TLS, public
admin exposure veya production verisi değiştirilmedi.