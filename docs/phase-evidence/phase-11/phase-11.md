# Faz 11 — Tasarım token'ları ve erişilebilir UI primitive'leri

**Durum:** **PASS**

**Tamamlanma:** 2026-12-05

**Kapsam:** Ortak `@orvynd/ui` paketinde koyu/açık tema token'ları, self-hosted
tipografi, focus/reduced-motion stilleri, form alanı, buton, tema anahtarı ve
klavye odaklı dialog primitive'leri; public/admin UI test yüzeyleri; gerçek
Chromium üzerinde visual, axe ve klavye doğrulaması.

**Production deployment:** Yok — VDS, DNS/Caddy, production credential, veri
migration'ı veya public route aktivasyonu değiştirilmedi.

## Kabul sonucu

- Renk, tipografi, spacing, radius, shadow, motion ve z-index token'ları TS ve
  CSS tarafında tanımlı. Koyu tema varsayılan, açık tema kullanıcı tercihi
  olarak `orvynd-color-scheme` anahtarında yalnız `dark`/`light` değerleriyle
  saklanıyor. Geçersiz/okunamayan storage koyu temaya düşüyor.
- Public ve admin kök layout'ları aynı `@orvynd/ui/styles.css` dosyasını,
  harici `/theme-bootstrap.js` dosyasını ve `data-theme="dark"` başlangıç
  değerini kullanıyor. Inline bootstrap script'i veya auth/PII için
  `localStorage` kullanımı yok. Standalone runtime image'ları da `public`
  varlıklarını taşır; iki runtime'ın `/theme-bootstrap.js` cevabı Faz 09
  gerçek container regresyonunda doğrulandı. Tema simgesi sabit boyutlu
  inline SVG'dir; Unicode/emoji fallback fontları layout veya visual
  baseline'ları etkilemez.
- Inter variable font ve OFL lisansı paket içinde self-host ediliyor.
  `font-display: swap`, `color-scheme`, 3 px `:focus-visible` göstergesi ve
  `prefers-reduced-motion: reduce` davranışı mevcut.
- `Button`, `TextField`, `ThemeToggle` ve `Dialog` primitive'leri mevcut.
  Form label/hint/error/required ilişkileri `htmlFor`,
  `aria-describedby`, `aria-invalid`, `aria-errormessage` ve görünür hata
  metniyle bağlı. Placeholder label yerine kullanılmıyor.
- Dialog native top-layer/`showModal()` ile açılıyor; accessible name/description,
  açık focus indicator, açık Tab/Shift+Tab tuzağı, Escape ile kapanma ve focus
  return davranışı gerçek tarayıcıda doğrulanıyor.
- `/ui-preview` rotaları dinamik, noindex ve yalnız sunucu tarafı
  `ORVYND_UI_PREVIEW=1` ile görünür. Bayrak yokken `notFound()` çalışıyor.
- Public/admin runtime sınırları değişmedi: yalnız iki web uygulaması
  `@orvynd/ui` bağımlılığı aldı. API/worker tarafına UI, React, Next veya
  admin modülü eklenmedi.

## Token ve kontrast sözleşmesi

Semantik renkler `canvas`, `surface`, `surface-raised`, `text`, `text-muted`,
`border`, `accent`, `on-accent`, `danger`, `on-danger` ve `focus` adlarını
paylaşıyor. Vitest token/CSS eşleşmesini ve WCAG kontrast hesaplarını doğruluyor:

- Normal ve muted metin: en az 4.5:1.
- Buton içerikleri ve hata metni: en az 4.5:1.
- Kontrol sınırı ve focus göstergesi: en az 3:1.

Tema anahtarının görünür metni ile accessible name aynıdır; `aria-pressed`
açık temanın etkin olup olmadığını bildirir.

## Test ve kayıt noktaları

- `pnpm --filter @orvynd/ui test` — 11 token, kontrast ve storage birim testi.
- `pnpm test:phase11` — 10 statik paket, token, erişilebilirlik, uygulama kapısı,
  tarayıcı suite'i ve CI kayıt testi PASS.
- `pnpm test:phase11:integration` — gerçek Chromium'da iki uygulama/proje
  üzerinde 14 test: tema kalıcılığı ve geçersiz değer fallback'i, form
  ilişkileri, dialog focus trap/Escape/focus return, reduced motion, axe ve
  visual baseline kontrolleri PASS.
- Axe WCAG 2.0/2.1/2.2 A/AA etiketleriyle koyu, açık ve açık-dialog
  durumlarında 6 analizde `axe violations=0` verdi.
- Görsel baseline'lar her platform için 10 adet: iki yüzey × iki tema ×
  desktop/mobile (8) ve iki yüzey için açık dialog (2). Platforma özgü
  `win32` ve `linux` baseline'ları ayrıdır; entegrasyon komutu snapshot
  güncelleyemez.
- Klavye/focus davranışı otomatik gerçek-tarayıcı testleriyle doğrulandı.
  İnsan ekran okuyucu kontrolü otomatik axe kanıtının yerine sayılmadı ve
  lansman erişilebilirlik kapısında ayrıca yürütülecek.
- CI `pnpm test:phase11` ve `pnpm test:phase11:integration` kalite kapılarına
  kayıtlı; Playwright Chromium sürümü paket sürümüyle sabitlendi. Başarısız
  koşularda yalnız sentetik UI tanılama çıktıları kısa süreli artifact olarak
  saklanır; normal test komutu snapshot güncellemez.
- Tarayıcı testleri tema geçişlerini ve dialog animasyonlarını bekleterek axe
  ölçümünü kararlı UI durumunda yapar.
- `pnpm test:phase09:integration` beş runtime image'ını yeniden kurarak
  standalone public varlıklarının runtime izolasyonunu ve iki web
  runtime'ının `/theme-bootstrap.js` cevabını doğruladı.

## Kanıt dosyaları

- `local-static.txt` — Faz 11 statik testleri.
- `local-integration.txt` — gerçek Chromium visual/axe/keyboard testi.
- `local-runtime-regression.txt` — Faz 09 beş-runtime container regresyonu ve
  standalone tema bootstrap kontrolü.
- `phase-11-validation.json` — validator sonucu.
- `phase-11-artifacts-sha256.txt` — UI, test, CI ve evidence artifact
  manifesti.

Kanıtlarda production secret, gerçek kullanıcı verisi veya auth token yoktur.

## Geri dönüş / ileri fix

Bu faz yalnız kaynak, stil, test ve CI değişikliği içerir. Üretim dağıtımı
olmadığından rollback veri veya altyapı geri dönüşü gerektirmez. Hatalı bir
tema/primitive değişikliği yeni bir forward-fix commit'iyle düzeltilir;
görsel baseline değişikliği yalnız açık, incelenmiş bir snapshot güncelleme
komutuyla yapılır.

## Kalan sınırlar

- Koyu/açık tema, axe ve klavye/focus kapsamı tamamlandı; kapsamlı ekran
  okuyucu insan testi WCAG 2.2 AA lansman kapısına bağlıdır.
- UI primitive'leri bu fazda yalnız test yüzeylerinde kullanılıyor. Gerçek
  kamu sayfaları ve admin akışlarına entegrasyon sonraki ürün fazlarındadır.
- Production UI dağıtımı yapılmadı; public registration kapalı, admin
  Tailscale-only/no public emergency HTTP fallback ve runtime veri sınırları
  değişmedi.
- VDS bırakıldı; `prune`, wildcard network removal, production `compose down`
  veya production verisine dokunan bir işlem yapılmadı.