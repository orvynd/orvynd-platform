# Faz 14 — Git tabanlı ICU i18n ve locale routing

**Durum:** **PASS**

**Tamamlanma:** 2026-12-05

**Kapsam:** Git içindeki EN/TR JSON message catalog'ları, ICU plural/placeholder
biçimlendirme, fallback/missing-key/strict davranışları, publication-aware locale
route'ları, Cookie/Accept-Language negotiation, locale switcher, canonical ve
alternate metadata, markalı localized 404 ve EN-only publication negatifleri.

**Production deployment:** Yok — VDS, DNS, TLS, production credential, veri
migration'ı veya public route aktivasyonu değiştirilmedi. Sitemap/RSS consumer'ı
Faz 45'e bırakıldı; bu fazda sitemap yüzeyi veya consumer'ı eklenmedi.

## Kabul sonucu

- `@orvynd/i18n`, `intl-messageformat@12.2.1` kullanan framework-bağımsız
  catalog, ICU formatting, fallback, strict/missing-key ve catalog-validation
  sözleşmelerine sahiptir. Git tabanlı EN/TR catalog'ları build sırasında
  `dist/messages` altına da emit edilir.
- Public localized sayfalar `app/[locale]` altındadır. `/en` ve `/tr` build
  zamanında statik üretilir; published locale dışındaki route'lar
  `dynamicParams = false` ve publication metadata'sı ile dışarıda kalır.
- Locale'siz sayfa istekleri Cookie, ardından `Accept-Language` ile 307 locale
  redirect'i alır. Redirect `Cache-Control: private, no-store` ve
  `Vary: Cookie, Accept-Language` kullanır. Güvenli pathname doğrulaması,
  same-origin clone ve yönlendirme hedefi locale allowlist'i open redirect
  yüzeyini kapatır.
- Desteklenmeyen/yayınlanmamış locale biçimli yollar başka locale'e
  yönlendirilmez; gerçek HTTP 404 üretir. Utility, asset ve gelecekteki
  robots/sitemap/RSS yolları locale redirect dışında kalır.
- Dil değiştirici mevcut path ve hash'i korur, `orvynd-locale` tercihini
  consent-free `SameSite=Lax` cookie olarak saklar ve yayınlanmış EN/TR
  dilleri arasında geçiş yapar. Erişilebilir ad görünür `EN`/`TR` metnini
  içerir; header/shell/404 metinleri seçilen locale'e göre render edilir.
- Canonical ve `hreflang` değerleri yalnız yayınlanan locale'leri ve
  `x-default` girdisini içerir. EN-only fixture build'inde `/tr` HTTP 404
  döner, Türkçe alternate/canonical üretilmez ve `Accept-Language: tr`
  yönlendirmesi `/en` hedefine düşer.
- Localized 404, proxy'nin yalnız yayınlanmış locale için set ettiği
  `x-orvynd-locale` request header'ını kullanır. Gelen spoof header'ları
  silinir. `/tr/...` bilinmeyen yolları `lang="tr"`, Türkçe markalı içerik,
  noindex/nofollow/nocache ile HTTP 404 döndürür; `/de` ve EN-only `/tr` varsayılan
  İngilizce 404'e düşer.
- Admin Tailscale-only sınırı, public runtime admin/MFA/GitHub secret
  izolasyonu, worker'ın HTTP listenersız kalması ve kapalı public registration
  değişmedi. VDS üzerinde `prune`, wildcard removal, production `compose down`
  veya production verisine dokunan bir işlem yapılmadı.

## Test ve kayıt noktaları

- `pnpm --filter @orvynd/i18n test` — 14 ICU/routing/publication testi PASS:
  EN/TR plural/placeholders, fallback ve `onMissing`, strict missing-key,
  invalid ICU, catalog eksik/fazla anahtarları, Accept-Language kalite/sıra,
  cookie önceliği, publication ve alternate doğrulaması.
- `pnpm test:phase14` — 7 statik catalog, routing, redirect/cache, publication,
  localized 404, standalone asset ve CI kayıt sözleşmesi PASS.
- `pnpm test:phase14:integration` — gerçek Chromium'da 6 test PASS; ayrıca
  EN-only fixture build/standalone doğrulaması PASS. `axe violations=0`.
- Localized redirect, cookie/Accept-Language, current-page/hash dil geçişi,
  canonical/alternate, Türkçe 404/noindex, utility/asset/future-machine bypass
  ve header-spoofing kontrolleri gerçek route'lar üzerinde geçti.
- Faz 09 Docker runtime regresyonu 5 image, 5 container, 4 network, secret ve
  module izolasyonu, cross-runtime negatifleri ve worker no-listener
  kontrolüyle PASS. Standalone `/tr` Türkçe içerik ve runtime catalog'ları
  doğrulandı.
- Faz 11 14/14, Faz 12 9/9 ve Faz 13 11/11 gerçek Chromium regresyonları PASS.
  Faz 12 public shell/noindex 404 visual baseline'ları locale switcher ve
  localized linklerle bilinçli olarak yenilendi; Windows ve Linux için altışar
  baseline vardır. Normal integration komutları snapshot güncelleyemez.
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`,
  `pnpm format:check`, `pnpm check:secrets`, `pnpm check:boundaries`,
  `pnpm test:ci` ve `pnpm audit --audit-level high` PASS. Audit yalnız
  development-only Moderate `GHSA-67mh-4wv8-2f99` (`drizzle-kit`) bildirir;
  High/Critical yoktur.
- Otomatik axe ve klavye/focus testleri PASS; bu insan ekran okuyucu
  incelemesi olarak kaydedilmedi. İnsan screen-reader testi Faz 59 WCAG
  lansman kapısında kalır.

## Kanıt dosyaları

- `local-static.txt` — ICU unit testleri ve Faz 14 statik sözleşme testleri.
- `local-integration.txt` — gerçek Chromium EN/TR routing ve EN-only fixture.
- `local-runtime-regression.txt` — Faz 09 runtime/network izolasyon regresyonu.
- `local-ui-regressions.txt` — Faz 11/12/13 Chromium ve visual regresyonları.
- `local-quality.txt` — lint, typecheck, unit, build, format, secret, boundary
  ve audit kalite kapıları.
- `phase-14-validation.json` — validator sonucu.
- `phase-14-artifacts-sha256.txt` — i18n, public route, test, CI ve evidence
  artifact manifesti.

Kanıtlarda production secret, gerçek kullanıcı verisi veya auth token yoktur.

## Geri dönüş / ileri fix

Bu faz yalnız kaynak, catalog, route, test, CI ve henüz aktive edilmemiş public
uygulama yüzeyini içerir. Production dağıtımı olmadığından runtime/VDS rollback
gerekmez. Hatalı locale davranışı forward-fix commit'iyle düzeltilir; publication
fixture'ı ve localized 404 değişiklikleri ilgili integration testleriyle birlikte
geri alınır. Visual baseline değişikliği yalnız açık ve incelenmiş snapshot
güncelleme komutuyla yapılır.

## Kalan sınırlar

- Faz 14 yalnız şu anki public sayfaları yerelleştirir. İlerideki proje, sürüm,
  docs, changelog ve legal route'ları kendi fazlarında aynı publication
  sözleşmesine bağlanacaktır.
- Canonical/alternate temeli bulunur; kapsamlı metadata/schema ve robots
  yönetişimi Faz 15 ve Faz 44 kapsamındadır. Sitemap consumer'ı Faz 45'ten
  önce eklenmez.
- Locale preference yalnız bu cihazdaki tarayıcı tercihidir; hesap/profil
  tercihi veya cross-device senkronizasyon değildir.
- Public registration, admin authentication/MFA/RBAC ve privileged mutation
  yüzeyleri kapalı kalır; ilgili güvenlik kapıları Faz 17–19'dadır.
