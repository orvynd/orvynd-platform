# Faz 15 - Teknik SEO temeli

**Durum:** **PASS**

**Tamamlanma:** 2026-12-05

**Kapsam:** Framework-bağımsız robots/indexability policy, güvenli varsayılan
indexing kontrolü, locale'e özel title/description/canonical/alternate metadata,
Open Graph ve Twitter/X kartları, yayınlanmamış locale/çeviri/modül yüzeylerinde
fail-closed noindex ve 404/private/utility/search/download noindex sözleşmeleri.

**Production deployment:** Yok - VDS, DNS, TLS, production credential, veri
migration'ı veya public route aktivasyonu değiştirilmedi. `robots.txt` ve sitemap
consumer'ı eklenmedi; sitemap Faz 45, structured data Faz 44 kapsamındadır.

## Kabul sonucu

- `packages/core/src/seo.ts` robots kararını Next.js veya React'e bağımlı olmadan
  üretir. `public`, `not-found`, `private`, `utility`, `search` ve `download`
  yüzeyleri ayrı politikalara sahiptir. Public yüzey yalnızca indexing izni,
  yayınlanmış locale, yayınlanmış çeviri ve kullanılabilir modül birlikte
  doğrulandığında `index, follow` olur.
- Indexing varsayılan olarak kapalıdır. Yalnızca `ORVYND_SITE_INDEXING=allow`
  exact değeri public sayfaları indexlenebilir yapar; unset, `deny` ve diğer
  bütün değerler `noindex, nofollow, nocache` üretir. Bu değer build sırasında
  statik public sayfaya uygulanır.
- Localized metadata self-canonical, yalnızca yayınlanmış locale'leri içeren
  `hreflang` ve `x-default` alternate'leri, Open Graph URL/site/locale alanları
  ve Twitter summary kartı üretir. `toXRobotsTag` gelecekteki route handler'lar
  için kararlı HTTP header serialization sağlar; `robots.txt` güvenlik sınırı
  olarak kullanılmaz.
- 404 yanıtları canonical/alternate üretmez ve noindex/nofollow/nocache taşır.
  Utility layout ve gated UI preview noindex'tir. `robots.ts`, `robots.txt`,
  `sitemap.ts` ve `sitemap.xml` consumer'ları eklenmemiştir.
- Admin Tailscale-only sınırı, public runtime admin/MFA/GitHub secret izolasyonu,
  worker'ın HTTP listenersız kalması ve kapalı public registration değişmedi.
  VDS üzerinde `prune`, wildcard removal, production `compose down` veya
  production verisine dokunan bir işlem yapılmadı.

## Test ve kayıt noktaları

- `pnpm --filter @orvynd/core test` - 12 core test PASS; SEO policy, fail-closed
  yüzeyler ve X-Robots-Tag serialization dahil.
- `pnpm test:phase15` - 5 statik SEO policy, metadata, noindex, fixture ve CI
  kayıt sözleşmesi PASS.
- `pnpm test:phase15:integration` - gerçek Chromium'da 3 test PASS; indexing
  kapalı fixture'da noindex, canonical/alternate ve social metadata doğrulandı.
  Ayrı standalone indexing-allow fixture build'i `index, follow`, self-canonical,
  published alternates ve Open Graph/Twitter değerlerini doğruladı.
  `axe violations=0`.
- Faz 09 Docker runtime regresyonu 5 image, 5 container, 4 network, secret ve
  module izolasyonu, cross-runtime negatifleri ve worker no-listener kontrolüyle
  PASS. Faz 10 fresh/upgrade migration, DB rol reddi ve Redis ACL regresyonu PASS.
- Faz 11 14/14, Faz 12 9/9, Faz 13 11/11 ve Faz 14 6/6 gerçek Chromium
  regresyonları PASS. Visual baseline değiştirilmedi; normal integration
  komutları snapshot güncelleyemez.
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`,
  `pnpm format:check`, `pnpm check:secrets`, `pnpm check:boundaries`,
  `pnpm test:ci` ve `pnpm audit --audit-level high` PASS. Audit yalnız
  development-only Moderate `GHSA-67mh-4wv8-2f99` (`drizzle-kit`) bildirir;
  High/Critical yoktur.
- Otomatik axe ve klavye/focus testleri PASS; bu insan ekran okuyucu
  incelemesi olarak kaydedilmedi. İnsan screen-reader testi Faz 59 WCAG
  lansman kapısında kalır.

## Kanıt dosyaları

- `local-static.txt` - core SEO unit ve Faz 15 statik sözleşme testleri.
- `local-integration.txt` - gerçek Chromium, indexing-disabled ve allow fixture.
- `local-runtime-regression.txt` - Faz 09/10 runtime, DB ve network regresyonları.
- `local-ui-regressions.txt` - Faz 11/12/13/14 Chromium ve axe regresyonları.
- `local-quality.txt` - lint, typecheck, unit, build, format, secret, boundary
  ve audit kalite kapıları.
- `phase-15-validation.json` - validator sonucu.
- `phase-15-artifacts-sha256.txt` - SEO, public metadata, test, CI ve evidence
  artifact manifesti.

Kanıtlarda production secret, gerçek kullanıcı verisi veya auth token yoktur.

## Geri dönüş / ileri fix

Bu faz yalnız kaynak, metadata, policy, test, CI ve henüz aktive edilmemiş public
uygulama yüzeyini içerir. Production dağıtımı olmadığından runtime/VDS rollback
gerekmez. Hatalı SEO davranışı forward-fix commit'iyle düzeltilir; indexing
fixture'ı ve metadata değişiklikleri ilgili integration testleriyle birlikte geri
alınır.

## Kalan sınırlar

- İlerideki proje, sürüm, docs, changelog ve legal route'ları kendi fazlarında
  aynı policy ve publication sözleşmesine bağlanacaktır. Translation ve modül
  durumu henüz dinamik consumer'lara bağlı değildir; Faz 16 modül çekirdeğini,
  Faz 20 yönetim consumer'ını sağlar.
- Sitemap/RSS consumer'ı Faz 45'ten, kapsamlı structured data Faz 44'ten önce
  eklenmez. Bu fazdaki `X-Robots-Tag` serializer'ı bu consumer'ların yerine
  geçmez.
- Public registration, admin authentication/MFA/RBAC ve privileged mutation
  yüzeyleri kapalı kalır; ilgili güvenlik kapıları Faz 17-19'dadır.
