# 09 — Yayın ve Kabul Kontrol Listesi

## 1. Go/No-Go kuralı

Public lansman yalnızca owner onayıyla yapılır. Aşağıdaki **blocker** maddelerinden biri karşılanmıyorsa lansman ertelenir. Gerçek Critical güvenlik açığı owner tarafından kabul edilerek lansmana çıkarılamaz.

## 2. İçerik kabulü

- [ ] En az bir gerçek proje yayında
- [ ] Proje açıklaması, lisans, kaynak ve platform bilgileri doğru
- [ ] Logo/galeri işlenmiş, persistent volume ve backup kapsamında
- [ ] En az bir stable release yayında
- [ ] CurseForge kaynağı doğru proje/file hedefine gidiyor
- [ ] GitHub direct asset doğru sürümü indiriyor
- [ ] Varsa Modrinth kaynağı doğru sürüme gidiyor
- [ ] Uyumluluk tablosu gerçek test sonucunu yansıtıyor
- [ ] Java/dependency bilgileri doğru
- [ ] Kurulum dokümanı temiz bir test sunucusunda denenmiş
- [ ] En az bir sorun giderme/SSS sayfası var
- [ ] Changelog release notlarıyla tutarlı
- [ ] Changelog entry/locale translation durumları doğru; locale sayfa/RSS/search/sitemap yalnızca published translation içeriyor
- [ ] Kritik config/DB migration notları görünür
- [ ] Gerçek içerikte link, XSS, SEO/schema ve a11y regresyonu tamam

## 3. Public web ve locale

- [ ] Ana sayfa, proje kataloğu, proje detayı, docs, changelog ve destek çalışıyor
- [ ] 404/410/503 sayfaları doğru
- [ ] Mobil ve desktop kritik akışlar çalışıyor
- [ ] Dark/light tema ve tercih kalıcılığı çalışıyor
- [ ] Dış kaynak indirme seçimi anlaşılır
- [ ] Yanked/archived/unpublished release davranışı doğru; archived source/download/cache kapalı
- [ ] `yanked -> archived` güvenlik blok/gerekçesini koruyor; `archived -> yanked` çalışıyor; archived release yeniden publish edilemiyor
- [ ] Proje arşivi release state'lerini/indirmelerini otomatik değiştirmiyor; archived/unsupported durumu görünür ve güvenlik kapanışı release bazında yapılıyor
- [ ] Broken link taraması temiz
- [ ] Blog ve diğer kapalı modüller public görünmüyor
- [ ] Private/draft içerik public API ve search'te yok
- [ ] Yayımlanmamış `/tr` sayfaları route/sitemap/hreflang'a sızmıyor
- [ ] Dil seçici yalnızca kullanılabilir locale'leri gösteriyor

## 4. SEO

- [ ] Canonical ve hreflang doğru
- [ ] Sitemap index ve locale sitemap'leri erişilebilir
- [ ] `robots.txt` doğru
- [ ] Draft/admin/search/download endpoint'leri noindex/private
- [ ] Structured data kritik hata içermiyor
- [ ] Open Graph/Twitter kartları doğru
- [ ] Eski URL redirect'leri tek adım ve kapalı modüle sızdırmıyor
- [ ] Docs `latest`, aktif numaralı ve eski major canonical politikası doğru
- [ ] Search Console ve Bing doğrulama/sitemap gönderimi hazır
- [ ] Cloudflare/WAF önemli sayfa veya provider callback'lerini yanlış engellemiyor
- [ ] Cloudflare IP aralıkları güncel; direct-origin erişimi ve eski aralık davranışı test edilmiş

## 5. Admin, runtime ve kimlik izolasyonu

- [ ] Admin yalnızca Tailscale üzerinden açılıyor
- [ ] Private Caddy DNS-01 sertifikası ve renewal testi başarılı
- [ ] Cloudflare DNS token, SSH/host firewall, Docker/private-bind hardening ve eski workload izolasyonu sonrasında eklenmiş; token yalnız gerekli zone ile sınırlı
- [ ] `caddy-public` yalnız explicit `<public-ipv4>:80/443` (etkinse explicit IPv6), `caddy-admin` yalnız `<tailscale-ip>:443` bind ediyor; wildcard bind yok
- [ ] İki Caddy aynı anda ve reboot sonrası başlama sırasından bağımsız çalışıyor
- [ ] Tailscale IP yokken private Caddy wildcard bind'e düşmüyor
- [ ] Public internetten admin frontend/API negatif testi başarılı
- [ ] Public Caddy config'inde admin route yok
- [ ] WebAuthn RP ID/origin `admin.orvynd.com` olarak doğru
- [ ] `api-public`, `api-admin` ve worker ayrı container/env/network
- [ ] Public runtime admin modüllerini bootstrap etmiyor
- [ ] Public runtime'da admin/MFA/GitHub App/mail secret'ları yok
- [ ] GitHub App private key yalnızca worker'da
- [ ] Webhook secret yalnızca gereken public runtime'da
- [ ] Public/admin/worker DB rolleri ayrı ve least privilege
- [ ] Runtime audit UPDATE/DELETE denemeleri DB tarafından reddediliyor
- [ ] MFA zorunlu ve test edilmiş
- [ ] Recovery code'lar hash'li, TOTP seed şifreli
- [ ] Public registration kapalı
- [ ] Public ve admin session/cookie alanları ayrı
- [ ] RBAC ve object-level authorization testleri geçti
- [ ] Kritik mutation'lar audit log üretiyor
- [ ] Emergency CLI ve Tailscale outage runbook'u prova edildi

## 6. Release ve entegrasyon

- [ ] GitHub App minimum izinlerle kurulu
- [ ] Webhook signature raw body ile doğrulanıyor
- [ ] Replay/duplicate/old-delivery reconciliation idempotent
- [ ] Gecikmeli asset upload re-poll/manuel re-sync ile tamamlanıyor
- [ ] Release önce draft oluşuyor
- [ ] Admin review/onayı olmadan publish yok
- [ ] Artifact quarantine/yapısal validation çalışıyor
- [ ] ClamAV resource kullanımı ölçülmüş veya kontrollü devre dışı
- [ ] Zararlı/bozuk fixture'lar publish edilemiyor
- [ ] İlk publish sonrası repository/version/tag/normalized filename/SHA-256 immutable; `review`/`draft` dahil normal düzenlemeyle değişmiyor
- [ ] GitHub `release_id`/`asset_id` yalnız owner + MFA + audit + exact-digest recovery rebind ile değişiyor
- [ ] Her publish, republish, scheduled publish ve recovery `missing/locator_changed -> healthy` geçişi öncesi identity/locator/digest revalidation çalışıyor
- [ ] Locator-only değişiklik otomatik yank üretmiyor; owner onaylı recovery rebind sonrası source healthy oluyor ve eski locator cache'i purge ediliyor
- [ ] Digest/identity değişimi source disable + yank/review üretiyor; `yanked` release rebind ile publish'e dönemiyor
- [ ] Webhook'tan bağımsız varsayılan 15 dakikalık digest reconciliation çalışıyor; provider digest'i yoksa kontrollü re-download/checksum kullanılıyor
- [ ] GitHub direct detection window'u ve reconciliation job gecikme alarmı dokümante
- [ ] Archived release metadata/tarihçe sayfası kalırken source/download/cache kapalı
- [ ] Yank/unpublish/archive source ve cache'i hemen etkiliyor
- [ ] GitHub release/asset silinince public source `missing` oluyor; audit/local history silinmiyor ve salt silinme otomatik yank üretmiyor
- [ ] Gerçek artifact/source download yalnızca Faz 51–54 validation/publish/immutability kontrolleri sonrasında açılmış
- [ ] Kendi GitHub artifact'ları için encrypted escrow, offline decrypt, out-of-band exact-byte re-upload ve exact-digest recovery rebind provası tamamlanmış
- [ ] Provider timeout/429/500 kontrollü retry/dead-letter üretiyor
- [ ] Orvynd cache kapalıysa public seçenekte görünmüyor

## 7. Güvenlik

- [ ] Gerçek Critical finding yok
- [ ] High finding varsa süreli, telafi kontrollü ve owner onaylı istisna var
- [ ] Secret scan temiz
- [ ] Dependency/container scan sonucu incelendi
- [ ] TLS ve security header kontrolleri geçti
- [ ] CSP public ve admin için ayrı doğrulandı
- [ ] Trusted proxy/direct-origin/header spoofing testleri geçti
- [ ] Docker published-port ve `DOCKER-USER` testleri geçti; public/admin wildcard bind ve iki Caddy port çakışması yok
- [ ] CSRF/XSS/SSRF/open redirect/IDOR testleri geçti
- [ ] SSRF testleri private, metadata, Docker ve Tailscale hedeflerini kapsıyor
- [ ] Markdown/MDX expression/raw HTML injection testleri geçti
- [ ] Login/search/download/webhook rate limitleri çalışıyor
- [ ] Upload/media/archive path traversal ve bomb testleri geçti
- [ ] Loglarda secret/cookie/token yok
- [ ] PostgreSQL/Redis public host portunda değil
- [ ] Redis eviction politikası BullMQ job key'lerini tahliye etmiyor; memory alarmı ve bounded cache/counter key'leri çalışıyor
- [ ] Container'lar mümkün olan en az yetkiyle çalışıyor
- [ ] Tailscale ACL least privilege uyguluyor
- [ ] Production'da yıkıcı test yapılmayacağı runbook'ta açık

## 8. Altyapı ve eski workload geçişi

- [ ] Eski `orvynd-staging` kaynakları owner onayıyla envanterlendi
- [ ] Saklanması gereken veri yedeklendi ve doğrulandı
- [ ] Yalnızca onaylı container/network/volume/image kaynakları kaldırıldı
- [ ] Kapsamı belirsiz toplu Docker/volume prune kullanılmadı
- [ ] Disk, açık portlar ve çalışan container'lar doğrulandı
- [ ] Yeni PostgreSQL/Redis eski volume'lerden ve network'lerden izole
- [ ] Production VDS'de kalıcı staging stack'i yok
- [ ] Memory/CPU limitleri ve worker concurrency tanımlı
- [ ] Disk %70/%85 uyarıları çalışıyor
- [ ] Log rotation aktif
- [ ] Docker image/cache temizliği kontrollü
- [ ] Public hostname ve TLS doğru
- [ ] Health/readiness kontrolleri doğru
- [ ] Deploy ve rollback prova edildi

## 9. Backup ve felaket kurtarma

- [ ] `age` ile şifreli PostgreSQL backup'ı oluşuyor
- [ ] Private decryption key çevrimdışı
- [ ] Persistent media backup kapsamına alınmış
- [ ] Keenetic exact model/firmware, Tailscale, non-interactive key-based SSH/`scp`, scheduler, checksum, HTTPS/CA client ve USB capability'si doğrulandı
- [ ] Modem pull modeli veya tanımlı kısıtlı transport çalışıyor
- [ ] Production modem erişiminde root test anahtarı kullanılmıyor
- [ ] VDS'de modem credential'ı bulunmuyor
- [ ] Backup-read, heartbeat, escrow-read ve escrow-ack credential/forced-command'ları ayrı; heartbeat/ack admin HTTP/Caddy kullanmıyor
- [ ] Escrow ack argüman allowlist'i ve replay reddi çalışıyor
- [ ] VDS export son 2–3 paketle sınırlı
- [ ] Ciphertext checksum ve manifest doğrulaması çalışıyor
- [ ] Heartbeat backup run ID, manifest creation time, package checksum, manifest digest ve restore point ID ile export manifestine bağlı
- [ ] 26 saatlik deadline manifest `creation_time + 26h`; heartbeat alım zamanı veya eski paketin tekrar pull'u deadline'ı ilerletmiyor
- [ ] Eski/yanlış heartbeat veya aynı run replay'i freshness/dead-man durumunu ilerletmiyor
- [ ] Modem external dead-man ping öncesi yeni run ID ve creation-time freshness doğruluyor
- [ ] VDS tamamen düştüğünde external dead-man/uptime alarmı VDS'den bağımsız çalışıyor
- [ ] 10 restore point rotation yalnızca yeni paket doğrulanınca ilerliyor; başarısız yeni yedeği başarılı saymıyor
- [ ] En az bir gerçek DB restore izole ortamda tamamlandı
- [ ] Media restore/checksum testi tamamlandı
- [ ] Restore süresi ve veri bütünlüğü kaydedildi
- [ ] Secret/config kurtarma süreci dokümante
- [ ] Canonical GitHub artifact kaybı için encrypted escrow, offline decrypt, out-of-band exact-byte re-upload ve exact-digest recovery rebind provası var
- [ ] Rebuild farklı digest üretirse aynı sürüme yazılmıyor; eski release yank/review ve yeni sürüm akışı çalışıyor

## 10. Observability ve operasyon

- [ ] Web/public API/admin API/worker/DB/Redis health izleniyor
- [ ] VDS tamamen düştüğünde external uptime alarmı VDS'den bağımsız çalışıyor
- [ ] Disk/RAM/CPU/OOM alarmları çalışıyor
- [ ] Queue depth/dead-letter alarmı çalışıyor
- [ ] Webhook hata alarmı çalışıyor
- [ ] Mail kota alarmı çalışıyor
- [ ] Backup/heartbeat/restore/external dead-man alarmı çalışıyor
- [ ] Retention purge job'u çalışıyor ve cardinality sınırlı
- [ ] Correlation ID ile hata takibi yapılabiliyor
- [ ] Deploy, rollback, incident, disk full, admin lockout runbook'ları hazır

## 11. Lansman günü sırası

1. Owner go/no-go onayı
2. Eski workload'un kapalı/emekli olduğunun ve disk/port durumunun doğrulanması
3. Son production backup ve checksum
4. Migration ve deploy
5. Internal health/readiness
6. Public smoke test
7. Download provider ve no-store testleri
8. Private admin negatif public erişim testi
9. Public/admin runtime secret izolasyonunun son kontrolü
10. Sitemap/robots/canonical/locale örneklemi
11. Log ve alarm gözlemi
12. Beklenmeyen container/port/volume bulunmadığının kontrolü
13. İlk saat gözlem ve gerekirse rollback

## 12. Lansman sonrası

### İlk 24 saat

- Hata oranı, latency, restart/OOM
- Download redirect hataları
- Queue/dead-letter
- Disk büyümesi
- Şüpheli login/webhook trafiği
- Backup heartbeat
- Kullanıcı geri bildirimi

### İlk 7 gün

- Core Web Vitals
- Search Console/Bing ilk index sinyalleri
- Launch aggregate sonuçsuz site/docs arama sayaçları; gelişmiş analytics Stage 2 ise kapsamı
- Source health
- Backup başarısı
- Mail kotası

### İlk 30 gün

- İçerik ve docs açıkları
- Organik sorgular
- Proje/release conversion
- Restore provası
- Dependency güncellemeleri
- Kapasite ve maliyet değerlendirmesi
- Optional modüllerden gerçekten ihtiyaç olanın seçilmesi

## 13. Rollback kriterleri

Aşağıdaki durumlarda deploy durdurulur ve rollback/forward-fix kararı verilir:

- Public site veya kritik download akışı bozuk
- Private admin public erişime açılmış
- Public runtime'a admin secret/module sızmış
- Veri sızıntısı veya yanlış authorization
- Migration veri bütünlüğünü bozuyor
- Korunması gereken eski veri veya kaynaklar yanlışlıkla etkileniyor
- Yanked/zararlı artifact public servis ediliyor
- Backup/restore kritik hatası
- Hata oranı veya resource tüketimi kontrolsüz artıyor

Rollback application image ve route seviyesinde hızlı olmalıdır. Veritabanında körlemesine down migration uygulanmaz; expand/contract ve forward-fix tercih edilir.