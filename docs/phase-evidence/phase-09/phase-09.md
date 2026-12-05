# Faz 09 — Public/admin/worker runtime ayrımı

**Durum:** **PASS**

**Tamamlanma:** 2026-12-05

**Kapsam:** `web`, `api-public`, `admin`, `api-admin` ve `worker` için ayrı entrypoint, image, env, secret, network ve container contract'ı

**Production deployment:** Yok — VDS'ye bu fazda runtime deploy edilmedi; production execution/credential kullanılmadı.

## Kabul sonucu

Faz 09 kabulü lokal/CI ephemeral ortamında gerçek beş image build edilerek yapıldı:

- Beş runtime container'ı, üç network ve sıfır volume/host portu doğrulandı.
- Public ve admin API production filesystem'leri ayrı TypeScript build'lerinden üretildi. Public `/app/dist/admin`, admin `/app/dist/public` ve karşı entrypoint'i içermiyor.
- Public, admin ve worker filesystem'lerinde karşı runtime composition marker'ı bulunmadığı tarandı. Runtime package manifestlerinde build script'leri ve development dependency'leri yok.
- Secret mount setleri yalnız kendi runtime'ına ait. Bütün runtime'larda diğer secret path'leri ve image/env/filesystem içinde beş sentetik secret sentinel değeri arandı; sızıntı yok.
- Public app, admin app ve worker network'leri arasında doğrudan hedef IP kullanan on iki cross-runtime probe başarısız; aynı network içi web → public API ve admin UI → admin API health yolları başarılı.
- Worker'da runtime UID `1000` ait veya loopback dışı TCP listener yok. Docker Desktop'ın root sahipli `127/8` Docker DNS/altyapı listener'ı runtime HTTP yüzeyi olarak kabul edilmedi.
- Bütün container'lar non-root, read-only rootfs, `cap_drop: ALL`, `no-new-privileges`, init, PID/memory limiti, healthcheck ve bounded JSON log ile doğrulandı.
- Worker healthcheck HTTP kullanmaz; `dist/main.js` process'ini arar. Public/admin API liveness endpoint'leri yalnız kendi composition'larının health controller'ını döndürür.

## Runtime matrisi

| Runtime | Entrypoint/image | Network | Secret |
|---|---|---|---|
| `web` | `apps/web/server.js` | `orvynd-runtime-public-app` (internal) | Yok |
| `api-public` | `dist/public-main.js`, target `public` | `orvynd-runtime-public-app` (internal) | Yalnız `github_webhook_hmac` |
| `admin` | `apps/admin/server.js` | `orvynd-runtime-admin-app` (internal) | Yok |
| `api-admin` | `dist/admin-main.js`, target `admin` | `orvynd-runtime-admin-app` (internal) | `admin_session`, `mfa_master_key` |
| `worker` | `dist/main.js`, application context | `orvynd-runtime-worker-egress` | `github_app_private_key`, `mail_provider_key` |

Host portları kapalıdır. `public-app` ve `admin-app` internal, worker egress ağı dış provider erişimi için açıktır. Beş runtime'ın tamamı aynı anda `orvynd-data-data` ağına eklenmemiştir.

## Test ve kayıt noktaları

- `pnpm test:phase09` — Compose, env/secret allocation, Dockerfile, per-entry build, source composition ve CI registration contract'ı.
- `pnpm test:phase09:integration` — gerçek Docker build/run, image inspection, filesystem/secret sentinel, read-only rootfs, network negatifleri ve worker listener kontrolü.
- `.github/workflows/ci.yml` — Phase 09 ephemeral integration kalite kapısına kayıtlı; quality job üst sınırı 30 dakika.
- `scripts/verify-ci-config.mjs` — Phase 09 integration komutu zorunlu kalite kapıları listesinde.
- `scripts/validate-phase-09.ps1` — artifact, evidence, CI registration ve secret taraması doğrulaması.

## Kanıt dosyaları

- `local-static.txt` — 10 statik contract testi PASS.
- `local-integration.txt` — gerçek beş image/container entegrasyon testi PASS.
- `phase-09-validation.json` — validator sonucu.
- `phase-09-artifacts-sha256.txt` — runtime, test, runbook ve validator artifact manifesti.

Kanıtlarda yalnız sentetik sentinel adları bulunur; production secret, private key, token veya gerçek veri yoktur.

## Kalan sınırlar

- Faz 09 production deployment değildir. Public web/API'nin gerçek Caddy upstream bağlantısı, adminin private Caddy/Tailscale route aktivasyonu ve deploy/rollback pipeline'ı sonraki kapılardadır.
- Runtime DB/Redis rolleri, ACL'leri, migration ve fail-fast config validation Faz 10'a aittir. Bootstrap DB credential'ları runtime'lara verilmemiştir.
- Worker'ın provider secret'ları yalnız mount contract'ını kanıtlar; GitHub App, mail veya kalıcı queue entegrasyonu bu fazda aktive edilmemiştir.
- Public registration kapalı, admin Tailscale-only/no public emergency HTTP fallback, CurseForge önceliği ve runtime MDX yasağı kararları değişmemiştir.
- İzolasyon ihlalinde runtime birleştirme rollback'i yoktur; ilgili runtime izole edilir, secret'ları rotate edilir ve forward-fix doğrulanmadan açılmaz.
