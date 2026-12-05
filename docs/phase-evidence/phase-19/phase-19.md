# Faz 19 - DB-level append-only audit

**Durum:** **PASS**

**Tamamlanma:** 2026-12-05

**Branch:** `faz-19-audit-integrity`

**Kapsam:** Code-reviewed audit action kataloğu, redacted/bounded metadata,
merkezi transaction-aware audit writer, runtime kolon yetkileri, DB check ve
pagination index'leri, permission-guarded read API. Testler gerçek
WebAuthn/TOTP/oturum, iki kullanıcı, ephemeral PostgreSQL/Redis ve gerçek
runtime DB rolleri kullanır; auth/MFA/RBAC bypass'ı yoktur.

## Kabul sonucu

- `auditActions` yalnız review edilmiş kritik action'ları kabul eder. Ortak
  `appendAuditLog`, runtime INSERT'te `id` veya `occurred_at` göndermez;
  Drizzle'ın generated-column `DEFAULT` davranışı explicit SQL column list ile
  kapatılmıştır. `api_admin` ve `worker` yalnız olay kolonlarına INSERT,
  SELECT yapabilir; `api_public` erişemez.
- `0004_audit_append_only.sql` mevcut append-only trigger'larını korur,
  PUBLIC/role tablo yetkilerini sıfırlayıp yalnız gerekli kolonları verir.
  Outcome/action/actor/target/correlation check'leri, bounded JSON object
  metadata ve correlation/time-id keyset index'leri eklenir.
- Correlation ID yalnız güvenli karakter ve bounded uzunlukta kabul edilir;
  geçersiz değer güvenli rastgele ID ile değiştirilir. Auth ve RBAC
  red/permission olayları actor, action, target, outcome ve correlation ile
  kalıcıdır.
- Metadata allowlist-shaped, bounded ve sensitive key/value redacted'dır.
  Nested object serialize edilmez; Bearer/JWT/recovery/private-key benzeri
  değerler ve gömülü parola ifadeleri audit'e yazılmaz. Audit log retention
  veya delete/update endpoint'i yoktur.
- RBAC kullanıcı/davet/rol/durum mutation'ları ve audit aynı transaction'da
  commit olur. Audit insert başarısızsa business mutation rollback olur.
  Authorization-denied ve login-failure olayları bağımsız yazılır; reddedilen
  operasyonla birlikte kaybolmaz.
- `GET /api/v1/admin/audit` yalnız `audit:read` ile actor/action/target/
  correlation/outcome/time filtreleri ve en fazla 100 kayıtlık keyset
  pagination sunar. Public runtime ve worker HTTP yüzeyi değişmemiştir.

## Test ve kayıt noktaları

- `pnpm --filter @orvynd/core test` - audit action/correlation/redaction/
  bounds testleri dahil 37 test PASS.
- `pnpm test:phase19` - 6 statik audit/migration/writer/read-API/CI sözleşmesi
  PASS.
- `pnpm test:phase19:integration` - gerçek owner + invited Editor/Admin iki
  kullanıcı; WebAuthn/TOTP, izinli audit read, Editor denial, correlation,
  pagination/filter, DB column privilege, forged id/time denial, append-only
  UPDATE/DELETE/TRUNCATE denial, invalid outcome check, api_public denial ve
  audit-failure rollback PASS.
- Faz 09 Docker runtime; Faz 10 fresh/upgrade migration ve DB/Redis ACL; Faz
  17 auth; Faz 18 iki kullanıcılı RBAC regresyonları PASS.
- Faz 11–16 runtime sözleşmeleri `pnpm test:ci` içinde PASS. Public/admin
  runtime ayrımı, worker'ın HTTP listener açmaması ve secret izolasyonu
  korunur.
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`,
  `pnpm format:check`, `pnpm check:secrets`, `pnpm check:boundaries`,
  `pnpm test:ci` ve `pnpm audit --audit-level high` PASS. High/Critical
  bulgu yoktur.
- Otomatik testler insan screen-reader testi yerine geçmez; Faz 59 WCAG
  launch gate olarak kalır.

## Kanıt dosyaları

- `local-integration.txt` - gerçek iki kullanıcılı audit/RBAC kabul akışı.
- `local-runtime-regression.txt` - Faz 10 fresh/upgrade migration ve
  DB/Redis ACL regresyonu.
- `local-docker-regression.txt` - Faz 09 runtime image/network/secret
  izolasyonu.
- `local-phase17-regression.txt` - Faz 17 auth regresyonu.
- `local-phase18-regression.txt` - Faz 18 RBAC regresyonu.
- `local-quality.txt` - kalite kapıları.
- `phase-19-validation.json` - doğrulama özeti.
- `phase-19-artifacts-sha256.txt` - migration, kod, test ve evidence SHA-256
  manifesti.

**Production deployment:** Yok - VDS, production credential, DNS, TLS, public
admin exposure veya production verisi değiştirilmedi.