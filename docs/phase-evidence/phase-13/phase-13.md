# Faz 13 — Private admin shell ve Tailscale-only route sözleşmesi

**Durum:** **PASS**

**Tamamlanma:** 2026-12-05

**Kapsam:** Private Next.js admin uygulamasında responsive overview/system shell'i,
mobile disclosure navigasyonu, tema kontrolü, skip link ve markalı/noindex 404;
private Caddy'nin Tailscale-bound listener üzerinden admin UI ve admin API
route'ları; canonical client-IP overwrite sözleşmesi; public Host/direct-port
negatif testleri; gerçek Chromium, Caddy, axe ve visual regresyon testleri.

**Production deployment:** Yok — VDS, DNS/Caddy aktivasyonu, Tailscale listener
aktivasyonu, production credential, veri migration'ı veya public route
değiştirilmedi. Hesap/secret kapısı olan Faz 22'ye kadar bu faz local/CI
kapsamındadır.

## Kabul sonucu

- Admin `/` ve `/system` rotaları ortak `(shell)` layout'unu kullanır. Header
  marka/scope, desktop navigasyonu, Tailscale-only göstergesi ve tema kontrolü;
  mobilde native `<details>/<summary>` menüsü ve ikinci tema kontrolü bulunur.
  Footer her iki breakpoint'te birincil private hedefleri tekrarlar.
- Skip link ilk klavye odağıdır ve `#main-content` hedefine gider. Ana içerik,
  tablo, navigasyon ve footer landmark'ları semantiktir. Shell kimlik doğrulaması
  simüle etmez; Passkey/TOTP ve session akışı Faz 17'ye bırakılmıştır.
- `/ui-preview`, Faz 11 davranışını ve visual baseline'larını korumak için shell
  dışında kaldı. Bilinmeyen private route'lar HTTP 404, noindex/nofollow/nocache
  metadata ve markalı admin 404 yüzeyi döndürür.
- Private Caddy yalnız `/api/v1/*` isteklerini `api-admin:3021`'e, diğer
  istekleri `admin:3010`'a yönlendirir. Public Caddy'de admin hostname, admin
  upstream veya emergency HTTP fallback yoktur.
- Private Caddy cevapları `X-Robots-Tag: noindex, nofollow, noarchive`,
  `Cache-Control: private, no-store`, HSTS, `nosniff`, `no-referrer`, frame
  yasağı ve temel CSP/Permissions-Policy başlıklarını taşır.
- Caddy, çağıranın verdiği `X-Orvynd-Client-IP`, `X-Forwarded-For`,
  `CF-Connecting-IP` ve `X-Real-IP` değerlerini upstream identity'sine
  dönüştürmez; kanonik değeri `{client_ip}` ile overwrite eder ve Cloudflare/
  real-IP başlıklarını upstream'e taşımaz.
- Public Caddy'nin admin Host header'ını private içerikle sunmadığı ve admin
  upstream/direct private port açmadığı gerçek container testleriyle iki ayrı
  senaryoda doğrulandı. Eşleşmeyen Host davranışı Caddy sürümüne göre boş HTTP
  200 veya 404 olabilir; güvenlik iddiası gövdenin boş ve public/admin marker
  içermemesidir.
- Caddy ile admin/api-admin arasında ayrı `admin-ingress` ağı tanımlandı. Bu ağ
  `orvynd-infra-admin-ingress` (`172.24.0.0/24`) adını taşır ve yalnız
  `caddy-admin`, `admin` ve `api-admin` bileşenlerini bağlar. Public servisler
  ve worker bu ağa bağlanmaz; production ağ tanımı `internal:true` kalır.
- Private Caddy production Caddyfile'ı custom Caddy image ile `caddy adapt`
  doğrulamasından geçti. Local proxy testleri aynı route/header sözleşmesini
  üretilmiş `tls internal` yapılandırmasıyla çalıştırır; production DNS-01
  yapılandırması değiştirilmez. Test istemcisi sertifika doğrulamasını kapatmaz;
  her ephemeral Caddy container'ının ürettiği local root CA test süresince okunur
  ve yalnız ilgili HTTPS isteğinde trust anchor olarak kullanılır.

## Test ve kayıt noktaları

- `pnpm test:phase13` — 9 statik shell, route, header, topology, negatif surface
  ve CI kayıt sözleşmesi PASS.
- `pnpm test:phase13:integration` — gerçek Chromium ve Caddy üzerinde 11 test
  PASS: 5 private shell/keyboard/404, 1 tema kalıcılığı, 1 axe, 1 visual, 2
  public-negative ve 2 private route/header senaryosu.
- Dark/light desktop/mobile shell, açık mobil menü ve system page için 6 Windows
  ve 6 Linux visual baseline'ı ayrıdır. Normal entegrasyon komutu snapshot
  güncelleyemez.
- Axe WCAG 2.0/2.1/2.2 A/AA etiketleriyle iki tema/ana shell ve 404 analizinde
  `axe violations=0` verdi. Otomatik klavye/focus kontrolleri PASS; bu, insan
  ekran okuyucu incelemesi olarak kaydedilmedi ve Faz 59 kapsamını değiştirmedi.
- `pnpm test:phase09:integration` Faz 13 ağ genişletmesi sonrasında 5 image, 5
  container, 4 network, secret/module izolasyonu, cross-runtime negatifleri ve
  worker no-listener kontrolüyle PASS oldu.
- Faz 10 ve Faz 11 gerçek Chromium regresyonları PASS; Faz 11 primitive/visual
  baseline'ları değişmedi. Faz 12 public shell/proxy regresyonu 9/9 PASS.
- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`,
  `pnpm build`, `pnpm check:secrets`, `pnpm check:boundaries` ve
  `pnpm audit --audit-level high` PASS. Audit sonucu yalnız dev bağımlılığında
  Moderate `GHSA-67mh-4wv8-2f99`; High/Critical bulgu yoktur.

## Kanıt dosyaları

- `local-static.txt` — Faz 13 statik sözleşme testleri.
- `local-integration.txt` — gerçek Chromium/Caddy private shell ve negatif
  route doğrulaması.
- `local-runtime-regression.txt` — Faz 09 runtime/network izolasyon regresyonu.
- `phase-13-validation.json` — validator sonucu.
- `phase-13-artifacts-sha256.txt` — admin shell, private Caddy, test, CI ve
  evidence artifact manifesti.

Kanıtlarda production secret, gerçek kullanıcı verisi veya auth token yoktur.

## Geri dönüş / ileri fix

Bu faz yalnız kaynak, stil, test, CI ve henüz aktive edilmemiş private Caddy
yapılandırması içerir. Production dağıtımı olmadığından runtime/VDS rollback
gerekmez. Hatalı shell veya proxy değişikliği forward-fix commit'iyle düzeltilir;
admin-ingress topoloji değişikliği ilgili runtime/Compose testleriyle birlikte
geri alınır. Visual baseline değişikliği yalnız açık ve incelenmiş snapshot
güncelleme komutuyla yapılır.

## Kalan sınırlar

- Admin shell kimlik doğrulamasız bir private foundation'dır; gerçek admin
  kimliği, MFA, session ve RBAC Faz 17–18 kapsamındadır.
- Production Caddyfile ve admin-ingress kaynak tanımları henüz aktive
  edilmedi. Tailscale/DNS/TLS aktivasyonu ve deployment Faz 57 ve ilgili
  production readiness kapılarında ele alınacak.
- Sistem sayfası statik mimari sözleşmeyi gösterir; canlı health/telemetry
  Faz 22 kapsamındadır.
- Admin Tailscale-only/no public emergency HTTP fallback, public runtime'dan
  admin modülü/secret izolasyonu ve worker'ın HTTP listenersız kalması
  değişmedi. Public registration ve production activation kapalı kaldı.
- İnsan ekran okuyucu testi otomatik axe/keyboard kanıtının yerine geçmez;
  WCAG 2.2 AA lansman kapısında ayrıca yürütülecektir.
- VDS üzerinde `prune`, wildcard removal, production `compose down` veya
  production verisine dokunan bir işlem yapılmadı.