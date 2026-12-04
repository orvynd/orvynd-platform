# 07 — Test ve Güvenlik Doğrulama Stratejisi

## 1. Temel politika

Her faz tek bir bağımsız sonuç üretir. Faz; kod yazılmasıyla değil, uygun test kanıtı, güvenlik kontrolü ve geri dönüş planıyla tamamlanır.

Amaç 100 faza ulaşmak değildir. Doğal iş bölümünün gerektirdiği kadar faz açılır; “buton rengi” gibi yapay görevler ayrılmaz. Çok sayıda küçük faz korunur fakat kalite kapıları yalnızca dokunulan yüzeye uygulanır.

## 2. Her fazın koşullu kalite kapıları

Her fazda:

- [ ] Fonksiyonel acceptance kriterleri
- [ ] İlgili unit/integration/E2E testler
- [ ] Authorization ve object-level access etkisi
- [ ] Validation, boundary ve hata durumları
- [ ] Tehdit modeli ve ilgili abuse case'ler
- [ ] Audit/log/secret redaction etkisi
- [ ] Rollback veya forward-fix planı
- [ ] Kısa faz kanıt kaydı

Yalnızca ilgiliyse:

- [ ] Migration/seed/config validation
- [ ] Feature flag açık/kapalı davranışı
- [ ] SEO/i18n/a11y etkisi
- [ ] Backup/restore/media etkisi
- [ ] Performans ve resource etkisi
- [ ] Provider contract/webhook testleri
- [ ] Runbook güncellemesi
- [ ] Eski workload geçiş etkisi

Kanıt kaydı kısa olabilir: commit/PR, test sonucu, güvenlik notu, bilinen risk ve rollback. Her faz için uzun rapor üretmek zorunlu değildir.

## 3. Test ortamları

### Local

- Unit ve integration testlerin büyük bölümü
- İzole Compose dependencies
- Fake/sandbox provider'lar
- Hızlı E2E

### Ephemeral CI/staging

- Temiz environment integration/E2E
- Migration testleri
- DAST, fuzz, yük ve yıkıcı testler
- Provider contract/recorded fixture testleri
- Production secret/data yok

### Lansman öncesi VDS staging

- Gerçek deployment provası
- Private admin/TLS/Tailscale testleri
- Backup/restore ve provider sandbox testleri
- Production'a geçişten önce temizlenir

### Production

- Zararsız smoke testler
- Health/readiness
- TLS/header/public-private erişim kontrolü
- Örnek public sayfa ve download redirect
- Exploit, brute force, yük testi veya destructive fuzzing yok

“Staging doğrulaması”, ilgili faz için uygun local/CI/ephemeral ortam kanıtı demektir; kalıcı staging pipeline'ın ilerideki bir faza bırakılması erken fazları bloklamaz.

## 4. Test katmanları

### Unit

- Domain kuralları
- Version/range karşılaştırmaları
- Release state transition
- Permission kararları
- Feature flag dependency/state
- TTL/LRU hesapları
- Locale fallback ve published translation
- SEO canonical/hreflang üretimi
- Checksum ve filename normalization
- Provider URL template üretimi

### Integration

- Gerçek PostgreSQL test container'ı
- Gerçek Redis test container'ı
- Drizzle migration ve transaction
- Runtime DB role grant/deny testleri
- Unique/idempotency constraint'leri
- Queue retry/dead-letter
- Retention purge
- Storage driver contract testleri
- Mail provider fake/contract testleri
- GitHub/CurseForge/Modrinth fixture testleri

### Contract

- OpenAPI request/response uyumu
- Webhook payload schema
- Hata response formatı
- Backward compatibility
- Provider API fixture değişiklikleri
- Public/admin composition boundary

### End-to-end

- Public proje keşfi ve indirme seçimi
- Docs sürüm değiştirme ve arama
- Admin login/MFA
- Proje/media oluşturma ve yayınlama
- GitHub release -> draft -> review -> publish
- Modül kapatma ve public yüzey temizliği
- Dil değiştirme ve unpublished locale davranışı
- Yedekten izole restore

### Smoke

- Health/readiness
- Ana sayfa ve örnek proje
- Docs
- Sitemap/robots
- Download redirect'in doğru provider'a gitmesi ve no-store header'ı
- Private admin'in public erişime kapalı olması
- Eski workload decommission kontrolleri; geçiş döneminde

## 5. Güvenlik test matrisi

| Alan | Zorunlu senaryolar |
|---|---|
| Runtime izolasyonu | Public container'da admin module/secret/network bulunmaması |
| Auth | Brute force, credential stuffing, enumeration, session fixation, logout, reset replay |
| MFA | Enrollment, recovery, bypass, replay, lockout, TOTP ciphertext |
| RBAC/DB roles | Yatay/dikey escalation, IDOR, runtime audit UPDATE/DELETE reddi |
| Admin network | Public IP/host, Host header, direct port, Tailscale IP boot race |
| TLS/WebAuthn | Private DNS, DNS-01 renewal, RP ID/origin, tailscaled down davranışı; DNS token öncesi hardening gate |
| Proxy/IP | Direct-origin, sahte CF/XFF header, rate-limit bypass |
| Docker firewall | UFW bypass, published port, `DOCKER-USER`, public/admin wildcard bind reddi, explicit public IP + `<tailscale-ip>:443`, iki Caddy eşzamanlı/reboot testi |
| XSS/content | Stored/reflected/DOM; Markdown, raw HTML, MDX expression, SVG/upload |
| CSRF | Login/logout ve bütün mutation'lar, origin/token doğrulaması |
| SQL/NoSQL | Parametreli sorgu ve filter/sort injection |
| SSRF | Redirect hop, DNS rebinding, metadata IP, RFC1918, Tailscale, Docker ağları |
| Open redirect | Download/source/login callback query parametreleri |
| Upload/media | MIME spoof, magic byte, polyglot, SVG, pixel flood, EXIF |
| Archive | Zip-slip, path traversal, compression/entry bomb |
| Webhook | Invalid signature, replay, duplicate, old delivery purge, wrong repo |
| Release state/immutability | `yanked -> archived`, `archived -> yanked`, archived download/republish reddi; ilk publish sonrası identity kilidi; locator-only recovery rebind; exact-digest mismatch reddi |
| Rate limit | Login, reset, search, download, webhook ve API |
| Cache | Poisoning, private leakage, stale yanked release, invalidation retry |
| Module lifecycle | In-flight job, redirect target, scheduled transition, search/sitemap leakage |
| Headers/TLS | CSP, HSTS, nosniff, frame, referrer, cookie flags |
| Secrets | Repo, image, client bundle, log, crash report, container inspect |
| Dependencies | Known CVE, malicious package, lockfile drift |
| Backup | Ciphertext, checksum, stale/replayed heartbeat, manifest creation-time deadline, external dead-man, export retention, restore isolation, escrow transport/ack ve exact-byte recovery |
| Workload geçişi | Yanlış volume/network silme, eski portların açık kalması |

## 6. İçerik ve locale testleri

- DB'den gelen `{process.env...}` veya JS expression render edilmez.
- Raw HTML/script/iframe allowlist dışıysa sanitize edilir.
- Markdown directive parser yalnızca tanımlı component'leri üretir.
- Code block executable component'e dönüşmez.
- Release notes, changelog ve docs aynı güvenli content pipeline'ı kullanır.
- Changelog translation draft/review/published durumları locale sayfa/RSS/search/sitemap çıktılarını doğru filtreler.
- Çevrilmemiş changelog entry'si locale yüzeyine İngilizce fallback ile sızmaz.
- Yayımlanmamış `/tr` route/sitemap/hreflang'a sızmaz.
- Docs `latest`, aktif numaralı sürüm ve eski major canonical testleri geçer.
- Disabled modül redirect hedefi public sızıntı oluşturmaz.
- Launch search analytics yalnızca bounded aggregate sayaç üretir; ham query event veya Stage 2 UI sızıntısı olmaz.

## 7. Performans hedefleri

Gerçek kullanıcı ve kontrollü lab ölçümleri birlikte kullanılır.

### Core Web Vitals hedefi — p75

- LCP ≤ 2.5 s
- INP ≤ 200 ms
- CLS ≤ 0.1

### Uygulama hedefleri

- Cache'lenmiş public read API p95 < 300 ms; dış provider süresi hariç
- Download redirect karar p95 < 200 ms; counter flush request'i bloklamaz
- Arama p95 < 500 ms normal veri setinde
- Admin tabloları pagination/server-side filtering kullanır
- Public web initial JS bütçesi route bazında izlenir
- Görseller responsive AVIF/WebP ve doğru boyutlarda sunulur
- Fontlar self-host ve `font-display` kontrollüdür
- Worker dış API yavaşladığında public siteyi bloklamaz
- Production + kalıcı staging aynı VDS'de çalıştırılmaz

Bunlar ilk lansman için ölçülür; kesin SLA vaadi değildir.

## 8. Erişilebilirlik

Hedef WCAG 2.2 AA:

- Klavye ile bütün kritik akışlar
- Görünür focus
- Semantic HTML ve heading sırası
- Form label/error association
- Kontrast
- Reduced motion
- Dialog focus trap ve escape
- Mobil docs/table/code block kullanımı
- Screen reader için indirme kaynağı ve dış bağlantı açıklaması
- Otomatik axe testleri + manuel klavye/screen reader kontrolü

## 9. Test verisi ve fixture

- Gerçek secret/token içermez.
- Gerçek kullanıcı e-postası veya IP'si taşımaz.
- Küçük, orta ve büyük JAR/ZIP fixture'ları
- Bozuk arşiv, sahte uzantı, polyglot ve pixel flood
- Çok sayıda release/asset
- Eski docs sürümleri ve eksik çeviri
- Uzun başlık/açıklama
- Yanked/archived/scheduled release
- Provider timeout/429/500 cevapları
- Eksik/geç yüklenen GitHub asset'leri

## 10. Kritik acceptance örnekleri

### Runtime izolasyonu

- `api-public` image/env içinde admin/MFA/GitHub App secret yok.
- Public runtime admin network'üne bağlanamıyor.
- Public DB role audit silemiyor veya admin tablolarına yazamıyor.
- Worker yalnızca allowlist job payload'larını kabul ediyor.

### GitHub release fazı

- Valid signature kabul, invalid signature reddedilir.
- Aynı delivery iki kez işlenmez.
- Eski delivery kaydı purge edilse bile reconciliation duplicate publish üretmez.
- Asset webhook'tan sonra yüklenirse re-poll/manuel sync tamamlar.
- Draft publish edilmeden public görünmez.
- Admin onayı olmadan stable yayınlanmaz.
- Her publish, republish, scheduled publish ve recovery `missing/locator_changed -> healthy` geçişi öncesi immutable identity, güncel locator ve digest yeniden doğrulanır; uyuşmazlık fail-closed olur.
- İlk publish sonrası repository/version/tag/normalized filename/digest `review`/`draft` dahil değiştirilemez.
- Locator değişip digest aynı kalırsa source `locator_changed` olur ve otomatik yank oluşmaz; owner + MFA + audit + exact-digest rebind sonrası healthy olur.
- Rebind yalnız `release_id`/`asset_id` locator'larını günceller; eski locator cache'lerini purge eder.
- Digest/identity değişirse source disable + yank/review oluşur; `yanked` release rebind ile publish'e dönemez.
- GitHub direct reconciliation detection window'u ve job gecikme alarmı dokümante/test edilir.
- `published -> archived` source/download/cache'i kapatır.
- `yanked -> archived` güvenlik blok/gerekçesini korur; `archived -> yanked` çalışır; archived release yeniden publish edilemez.
- GitHub release/asset silinince public source `missing` olur, audit geçmişi silinmez; salt silinme otomatik yank üretmez.
- Escrow exact-byte recovery offline owner decrypt + out-of-band upload + exact-digest rebind ile tamamlanır; farklı rebuild digest'i aynı sürüme yazılmaz.

### Modül kapatma fazı

- Navbar/footer/ana sayfa bağlantıları kalkar.
- Public route doğru HTTP durumunu verir.
- Sitemap/search/RSS/redirect hedefi temizlenir.
- Public API veri sızdırmaz.
- In-flight worker güncel state'i görüp durur.
- Admin içeriği ve verisi korunur.
- Yeniden açınca cache ve route'lar doğru döner.

### Backup

- Ciphertext private key olmadan okunamaz.
- VDS export son 2–3 paketi aşmaz.
- Modem checksum ve manifest doğrulamadan heartbeat göndermez.
- Heartbeat backup run ID, manifest creation time, package checksum, manifest digest ve restore point ID taşır.
- 26 saatlik deadline manifest `creation_time + 26h` olarak hesaplanır; heartbeat alım zamanı deadline'ı uzatmaz.
- Eski/yanlış run veya aynı run'ın replay heartbeat'i freshness/dead-man durumunu ilerletmez.
- Eski paketin tekrar pull edilmesi veya geç doğrulanması yeni başarılı backup/dead-man başarısı sayılmaz.
- Modem external dead-man ping öncesi yeni run ID ve creation-time freshness doğrular.
- Yeni restore point doğrulanmadan retention ilerlemez ve eski sağlam nokta silinmez.
- VDS tamamen kapandığında external dead-man/uptime alarmı VDS'den bağımsız ulaşır.
- Yeni bozuk yedek eski sağlam noktaları silmez.
- İzole DB/media restore başarılı olur.
- Escrow `escrow-read`/`escrow-ack` credential ayrımı, argüman allowlist'i ve ack replay reddi test edilir.
- Artifact escrow'dan offline decrypt, out-of-band exact-byte re-upload, exact-digest recovery rebind ve locator/cache doğrulaması başarılı olur; farklı rebuild digest'i aynı sürüme yazılmaz.

## 11. Test sıklığı

- Her PR: lint, type, unit, integration, secret/dependency/SAST, kritik E2E
- Main: immutable build, image scan, ephemeral E2E/smoke
- Haftalık veya release candidate: DAST, geniş security regresyonu, yük testi
- Production deploy: zararsız smoke ve erişim kontrolleri
- Aylık: restore testi
- Üç ayda bir: DR provası

## 12. Kanıt ve raporlama

Her faz için kısa kayıt:

- Commit/PR
- Çalıştırılan testler ve sonuç
- Güvenlik/abuse testleri
- Varsa migration/performans/a11y etkisi
- Bilinen riskler
- Rollback/forward-fix notu
- Reviewer/owner onayı

“Test geçti” ifadesi tek başına yeterli değildir; acceptance kriterinin hangi testle doğrulandığı görünmelidir.

## 13. Genel lansman kalite kapısı

- Kritik user journey E2E testleri yeşil
- Gerçek Critical security finding yok
- High finding yalnızca süreli ve telafi kontrollü istisna
- Secret/dependency/container scan kabul edilebilir
- Backup restore ve heartbeat provası başarılı
- Public admin erişimi negatif testle kanıtlı
- Public/admin runtime secret izolasyonu kanıtlı
- Eski workload kontrollü kaldırılmış
- Core Web Vitals/performans bütçesi kabul edilebilir
- Klavye ve temel screen reader akışları çalışıyor
- SEO/locale teknik kontrolleri tamam
- Gerçek içerik üzerinde XSS/link/SEO/a11y regresyonu tamam
- Rollback ve incident runbook'ları prova edilmiş