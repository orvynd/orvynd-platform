# Faz 12 — Public web shell, 404 ve trusted proxy sözleşmesi

**Durum:** **PASS**

**Tamamlanma:** 2026-12-05

**Kapsam:** Public Next.js yüzeyi için responsive header, footer ve birincil
navigasyon; mobil disclosure menüsü; skip link ve gerçek landing page;
markalı/noindex 404 yüzeyi; Caddy'nin trusted client IP çözümlemesini web
runtime'ına aktaran kanonik header sözleşmesi; gerçek Chromium, Caddy, axe ve
visual regresyon testleri.

**Production deployment:** Yok — VDS, DNS/Caddy aktivasyonu, production
credential, veri migration'ı veya public route aktivasyonu değiştirilmedi.
Hesap/secret kapısı olan Faz 22'ye kadar bu faz local/CI kapsamındadır.

## Kabul sonucu

- Public uygulama artık `/ui-preview` dışında gerçek bir site shell'ine sahip.
  Desktop header'da marka, Projects/Documentation/Changelog anchor
  navigasyonu ve tema kontrolü; mobilde native `<details>/<summary>` disclosure
  menüsü ve aynı tema kontrolü bulunur. Footer her iki breakpoint'te de
  birincil hedefleri tekrarlar.
- Skip link ilk klavye odağıdır ve `#main-content` hedefine gider. Ana içerik,
  404 ve footer landmark'ları semantiktir. Mobil menü JavaScript'e bağımlı
  olmadan native klavye davranışıyla açılıp kapanır.
- Ana sayfa nihai proje kataloğu iddiası taşımaz; örnek release kartları açıkça
  örnektir. Docs/changelog bölümleri modüllerin henüz public olmadığını
  belirtir. Gerçek içerik Faz 28 ve sonrasındaki modüllere aittir.
- Bilinmeyen route'lar markalı 404 sayfasını HTTP 404 ile döndürür. Sayfa
  noindex/nofollow/nocache metadata taşır, header/footer shell'ini korur ve
  ana sayfaya dönüş sağlar.
- Uygulama canonical client IP için doğrudan `CF-Connecting-IP`,
  `X-Forwarded-For` veya `X-Real-IP` okumaz. Yalnız Caddy'nin özel
  `X-Orvynd-Client-IP` header'ı kullanılır. Caddy snippet'i bu header'ı ve
  `X-Forwarded-For`'u `{client_ip}` ile overwrite eder, gelen
  `CF-Connecting-IP`'yi upstream'e taşımaz.
- Caddy trusted proxy davranışı gerçek container ile iki yönlü sınandı:
  trusted simülasyonunda Cloudflare benzeri header'dan canonical IP üretildi;
  doğrudan/untrusted proxy simülasyonunda istemcinin gönderdiği üç IP header'ı
  da client identity'ye dönüşmedi.
- `/diagnostics/client-ip` yalnız `ORVYND_CLIENT_IP_DIAGNOSTICS=1` ile açık,
  dinamik, no-store ve noindex bir local/CI probudur. Production env'inde
  etkin değildir; kapalıyken 404 döndürür. Amaç public IP servisi açmak değil,
  proxy sözleşmesini gerçek runtime'da doğrulamaktır.

## Test ve kayıt noktaları

- `pnpm --filter @orvynd/core test` — 5 test; canonical IP parser valid,
  malformed, list, zone-index, IPv4/IPv6 ve spoofable forwarding header
  ayrımını doğruluyor.
- `pnpm test:phase12` — 9 statik sözleşme testi PASS.
- `pnpm test:phase12:integration` — public Chromium projesinde 9 test PASS:
  shell/skip link, desktop anchor navigasyonu, mobil klavye menüsü, tema
  kalıcılığı, HTTP 404/noindex, axe, 6 visual baseline ve 2 gerçek Caddy proxy
  senaryosu.
- Dark/light desktop/mobile shell, açık mobil menü ve 404 için 6 Windows ve 6
  Linux baseline'ı ayrıdır. Normal entegrasyon komutu snapshot güncelleyemez.
- Axe WCAG 2.0/2.1/2.2 A/AA etiketleriyle ana sayfanın iki temasında ve 404
  sayfasında `axe violations=0` verdi. Otomatik klavye/focus kontrolleri PASS;
  bu, insan ekran okuyucu incelemesi olarak kaydedilmedi ve Faz 59 kapsamını
  değiştirmedi.
- Faz 11 gerçek Chromium regresyonu 14/14 PASS; public UI primitive ve visual
  baseline'ları değişmedi.
- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`,
  `pnpm build`, `pnpm check:secrets`, `pnpm check:boundaries` ve
  `pnpm audit --audit-level high` PASS. Audit sonucu High/Critical bulgu
  içermez.

## Kanıt dosyaları

- `local-static.txt` — Faz 12 statik sözleşme testleri.
- `local-integration.txt` — gerçek Chromium/Caddy doğrulaması.
- `local-runtime-regression.txt` — web image'ındaki core build sırası sonrası
  Faz 09 runtime izolasyon regresyonu.
- `phase-12-validation.json` — validator sonucu.
- `phase-12-artifacts-sha256.txt` — web shell, proxy, test, CI ve evidence
  artifact manifesti.

Kanıtlarda production secret, gerçek kullanıcı verisi veya auth token yoktur.

## Geri dönüş / ileri fix

Bu faz yalnız kaynak, stil, test ve henüz aktive edilmemiş Caddy yapılandırması
içerir. Production dağıtımı olmadığından runtime/VDS rollback gerekmez. Hatalı
shell veya proxy değişikliği forward-fix commit'iyle düzeltilir; visual baseline
değişikliği yalnız açık ve incelenmiş snapshot güncelleme komutuyla
yapılır.

## Kalan sınırlar

- Public shell şu an anchor tabanlıdır; locale route'ları Faz 14'te, gerçek
  katalog/docs/changelog/blog modülleri ilgili sonraki fazlarda gelecek.
- `Caddyfile.production` henüz aktive edilmedi. Web runtime'ın public proxy
  network'üne bağlanması ve gerçek DNS/TLS/production aktivasyonu deployment
  fazlarında ele alınacak.
- Admin Tailscale-only/no public emergency HTTP fallback, public runtime'dan
  admin modülü/secret izolasyonu ve worker'ın HTTP listenersız kalması
  değişmedi.
- Public registration ve production activation kapalı kaldı; VDS üzerinde
  `prune`, wildcard removal veya production `compose down` yapılmadı.
