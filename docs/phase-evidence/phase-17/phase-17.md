# Faz 17 - Private admin authentication, MFA and session security

**Durum:** **PASS**

**Tamamlanma:** 2026-12-05

**Branch/commit:** `faz-17-admin-auth-mfa` / `9f956d5`

**Kapsam:** Tailscale-only private admin için gerçek WebAuthn passkey,
şifreli TOTP, tek kullanımlık recovery code, opaque rotating session, CSRF,
lockout/rate limit, audit ve runtime/DB secret izolasyonu. Public registration
veya emergency public admin HTTP fallback eklenmedi.

## Kabul sonucu

- Bootstrap owner setup'ı gerçek webauthn registration ceremony ile TOTP,
  recovery code ve passkey kurar; credential private key authenticator'da
  kalır. WebAuthn RP ID/origin production'da `admin.orvynd.com` ve
  `https://admin.orvynd.com` olarak sabittir; localhost yalnız
  `NODE_ENV=test` ve `ORVYND_TEST_ENVIRONMENT=1` birlikteyken açılır.
- TOTP seed'leri AES-256-GCM ile HKDF-derived key kullanarak şifrelenir.
  Recovery code'lar HMAC hash'li ve tek kullanımlıdır. Session/CSRF token'ları
  opaque üretilir, DB'de yalnız keyed hash olarak tutulur.
- Session `pending_mfa` durumundan `active` durumuna rotation ile geçer;
  `Secure; HttpOnly; SameSite=Strict`, idle/absolute expiry, logout, tekil
  session revoke ve kullanıcı session listesi uygulanır. Logout ve diğer
  mutation'lar origin + CSRF doğrulamasından geçer.
- Admin identity/rol ayrımı ve DB role grant'ları korunur. Public runtime
  admin auth modülünü veya admin/MFA/GitHub secret'ını yüklemez; worker HTTP
  listener açmaz. Admin/API server'ı loopback/Tailscale-only çalışma
  modelinde kaldı.
- Başarısız passkey/TOTP/recovery denemeleri lockout üretir; setup, login,
  TOTP, recovery ve lockout audit kayıtları korelasyon ID taşır. Audit
  metadata'sına secret/token/cookie/authorization materyali girmez.
- Mevcut admin home ve visual baseline içerikleri değiştirilmedi. Security
  navigasyonu yalnız `/api/v1/auth/session` aktif session bildirdiğinde görünür.

## Test ve kayıt noktaları

- `pnpm test:phase17` - 6 statik güvenlik/runtime sözleşmesi PASS.
- `pnpm test:phase17:integration` - gerçek Chromium virtual authenticator,
  ephemeral PostgreSQL/Redis, Passkey/TOTP/recovery, ikinci passkey, session
  rotation/replay, CSRF, lockout, expiry ve audit PASS.
- Faz 09 Docker runtime/network/secret izolasyonu ve Faz 10 fresh/upgrade
  migration, runtime DB/Redis ACL regresyonları PASS.
- Faz 11 14/14, Faz 12 9/9, Faz 13 11/11, Faz 14 6/6, Faz 15 3/3 ve Faz 16
  2/2 gerçek Chromium regresyonları PASS; visual baseline güncellenmedi.
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`,
  `pnpm format:check`, `pnpm check:secrets`, `pnpm check:boundaries`,
  `pnpm test:ci` ve `pnpm audit --audit-level high` PASS. Audit High/Critical
  bildirmez. Development-only Moderate `GHSA-67mh-4wv8-2f99`
  (`drizzle-kit` → `esbuild`) ve Low `GHSA-6hxq-p678-4hr2`
  (`@simplewebauthn/server@13.2.2` attestation trust-anchor zinciri) kalır.
  Kayıt akışı `attestationType: 'none'` kullandığından attestation trust
  anchor doğrulaması talep etmez; upstream patch `>=13.3.2` izlenecektir.
- Otomatik axe/klavye testleri geçmiştir; insan screen-reader testi yerine
  geçmez ve Faz 59 WCAG launch gate olarak kalır.

## Kanıt dosyaları

- `local-integration.txt` - gerçek Chromium/WebAuthn/TOTP/session kabul akışı.
- `local-runtime-regression.txt` - Faz 09/10 runtime/DB/Redis izolasyonu.
- `local-ui-regressions.txt` - Faz 11-16 Chromium, axe ve baseline regresyonları.
- `phase-17-validation.json` - doğrulama özeti.
- `phase-17-artifacts-sha256.txt` - kaynak, migration, test ve evidence
  artifact SHA-256 manifesti.

**Production deployment:** Yok - VDS, production credential, DNS, TLS, public
admin exposure veya production verisi değiştirilmedi.