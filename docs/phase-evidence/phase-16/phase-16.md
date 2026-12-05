# Faz 16 - Feature flag/modül çekirdeği

**Durum:** **PASS**

**Tamamlanma:** 2026-12-05

**Kapsam:** Framework-bağımsız modül durumları (`enabled`, `disabled`,
`maintenance`, `scheduled`), inclusive ve deterministik zamanlama,
fail-closed dependency çözümleme ve locale/modül/içerik revision içeren güvenli
cache key/prefix sözleşmesi. Kalıcı modül tablosu veya production consumer'ı
eklenmedi.

**Production deployment:** Yok - VDS, DNS, TLS, production credential, veri
migration'ı veya gerçek modül aktivasyonu değiştirilmedi. Persistent admin modül
yönetimi Faz 20/21 consumer fazlarındadır.

## Kabul sonucu

- `packages/core/src/modules.ts` Next.js, React, environment veya mevcut zaman
  bağımlılığı olmadan state/schedule/dependency/cache-key kararları üretir.
  Tüm zaman çözümlemeleri caller-supplied ISO instant, epoch veya `Date` ile
  deterministiktir.
- Scheduled modüller inclusive `at` anında hedef `state` değerine geçer. `at`
  öncesi varsayılan `disabled`, açık `before` değeriyle kontrollü şekilde
  değiştirilebilir. Geçersiz ISO instant, artık gün normalizasyonu, bilinmeyen
  target state ve scheduled olmayan tanımdaki schedule reddedilir.
- Registry duplicate ID, malformed ID, duplicate/unknown/self dependency ve
  dependency cycle reddeder. Availability yalnız etkin modülü etkin
  dependency'lerle kullanılabilir sayar; doğrudan `blockedBy` evidence verir.
  Bilinmeyen modül, maintenance, disabled ve geçersiz caller zamanı fail closed
  davranır.
- Cache key
  `orvynd:module:<id>:<locale>:<resource>:<n|s><revision>` biçimindedir.
  Locale/module/resource/revision için strict allowlist, non-negative safe
  numeric revision ve `orvynd:module:<id>:` module-wide invalidation prefix'i
  doğrulandı. Tehlikeli key materyali reddedilir.
- Test-only web fixture'ı exact `ORVYND_MODULE_FIXTURE=1` olmadan 404 döner;
  dynamic, noindex ve sabit `2026-12-05T12:00:00.000Z` instant'ı kullanır.
  Fixture generic ID'lerle çekirdeği sınar, production modül consumer'ı değildir.
  Public runtime'a admin/MFA/GitHub secret'ı veya privileged mutation eklenmedi.
- Admin Tailscale-only sınırı, kapalı public registration, worker'ın HTTP
  listener açmaması ve runtime secret izolasyonu değişmedi. VDS üzerinde
  `prune`, wildcard removal, production `compose down` veya production verisine
  dokunan işlem yapılmadı.

## Test ve kayıt noktaları

- `pnpm --filter @orvynd/core test` - 4 test dosyası, 26 test PASS; 14 modül
  çekirdeği testi state, inclusive schedule, invalid calendar date, dependency,
  blockedBy, cycle ve cache-key sözleşmelerini içerir.
- `pnpm test:phase16` - 4 statik kernel/fixture/gating/CI kaydı PASS.
- `pnpm test:phase16:integration` - gerçek Chromium'da 2 test PASS; standalone
  fixture enabled ortamda 200, env unset iken 404 doğrulandı. Dark/light axe
  ihlali `0`; normal integration snapshot güncellemez.
- Faz 09 Docker runtime regresyonu 5 image, 5 container, 4 network, secret ve
  module izolasyonu, cross-runtime negatifleri ve worker no-listener kontrolüyle
  PASS. Faz 10 fresh/upgrade migration, DB rol reddi ve Redis ACL regresyonu PASS.
- Faz 11 14/14, Faz 12 9/9, Faz 13 11/11, Faz 14 6/6 ve Faz 15 3/3 gerçek
  Chromium regresyonları PASS. Visual baseline değiştirilmedi.
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`,
  `pnpm format:check`, `pnpm check:secrets`, `pnpm check:boundaries`,
  `pnpm test:ci` ve `pnpm audit --audit-level high` PASS. Audit yalnız
  development-only Moderate `GHSA-67mh-4wv8-2f99` (`drizzle-kit`) bildirir;
  High/Critical yoktur.
- Otomatik axe ve klavye/focus testleri PASS; bu insan ekran okuyucu
  incelemesi olarak kaydedilmedi. İnsan screen-reader testi Faz 59 WCAG
  lansman kapısında kalır.

## Kanıt dosyaları

- `local-static.txt` - core unit ve Faz 16 statik sözleşme testleri.
- `local-integration.txt` - gerçek Chromium ve standalone enabled/unset fixture.
- `local-runtime-regression.txt` - Faz 09/10 runtime, DB ve network regresyonları.
- `local-ui-regressions.txt` - Faz 11/12/13/14/15 Chromium ve axe regresyonları.
- `local-quality.txt` - lint, typecheck, unit, build, format, secret, boundary,
  CI/security ve audit kalite kapıları.
- `phase-16-validation.json` - validator sonucu.
- `phase-16-artifacts-sha256.txt` - kernel, fixture, test, CI ve evidence
  artifact manifesti.

Kanıtlarda production secret, gerçek kullanıcı verisi veya auth token yoktur.

## Geri dönüş / ileri fix

Bu faz yalnız kaynak, policy, gated test fixture, test ve CI değişiklikleri
içerir. Production dağıtımı olmadığından runtime/VDS rollback gerekmez. Hatalı
çekirdek davranışı forward-fix commit'iyle düzeltilir; fixture ve testler ilgili
integration sözleşmesiyle birlikte geri alınır.

## Kalan sınırlar

- Persistent modül konfigürasyonu, admin route/API/guard etkileri, audit ve
  cache invalidation Faz 20/21'de gerçek privileged consumer'lara bağlanır.
  Search ve sitemap consumer acceptance'ları sırasıyla Faz 42 ve Faz 45'tedir.
- Sitemap/RSS/robots.txt consumer'ı eklenmedi; sitemap Faz 45, structured data
  Faz 44 kapsamındadır.
- Public registration, admin authentication/MFA/RBAC ve privileged mutation
  yüzeyleri kapalı kalır; ilgili güvenlik kapıları Faz 17-19'dadır.