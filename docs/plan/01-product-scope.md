# 01 — Ürün Kapsamı ve Fonksiyonel Gereksinimler

## 1. Vizyon

Orvynd.com; Minecraft plugin/mod projelerinin keşfedildiği, doğru sürümün bulunduğu, kurulumunun yapıldığı, dokümantasyonunun okunduğu ve sorunlarının çözüldüğü merkezdir.

CurseForge ve Modrinth keşif/dağıtım kanallarıdır. GitHub kaynak kodu ve canonical build artifact deposudur. Orvynd; metadata, dokümantasyon, uyumluluk, changelog, destek ve yayın yönetiminin merkezidir.

## 2. Hedef kullanıcılar

### Sunucu sahibi / oyuncu

- Minecraft sürümüne ve platformuna uygun dosyayı bulmak ister.
- Repository veya release sayfalarında vakit kaybetmek istemez.
- Kurulum, config, permission ve hata çözümü arar.
- CurseForge gibi tanıdık bir kaynak görmek ister.

### Geliştirici / contributor

- Kaynak koda, API docs'a, JavaDoc'a ve release notlarına ulaşmak ister.
- Docs veya proje üzerinde hata bildirmek ister.
- GitHub üzerinden katkı vermek ister.

### Site sahibi / release manager

- Proje, sürüm, docs, changelog ve modülleri yönetir.
- GitHub release'lerini kontrollü yayımlar.
- Güvenlik, audit, yedek ve sistem durumunu izler.

## 3. Modüller ve varsayılan yayın durumları

| Modül | İlk durum | Sınıf / not |
|---|---|---|
| Ana sayfa | Açık | Launch |
| Projeler | Açık | Launch |
| Sürümler ve changelog | Açık | Launch |
| İndirme/yönlendirme | Açık | Launch; CurseForge öncelikli |
| Dokümantasyon | Açık | Launch; sürümlü ve aranabilir |
| Genel arama | Açık | Launch |
| Destek/SSS | Açık | Launch |
| Hakkında/iletişim | Açık | Launch |
| Hukuki sayfalar | Açık | Launch |
| SEO altyapısı | Açık | Launch |
| Admin alert e-postası | Açık | Launch; Brevo/Resend |
| Blog | Kapalı | Optional; kapalı modül testini bloklamaz |
| Duyurular | Kapalı | Optional |
| Yol haritası | Kapalı | Optional |
| Showcase | Kapalı | Optional |
| Public status | Kapalı | Optional; iç monitoring önce |
| Public hesaplar | Kapalı | Optional; provider bazlı açılır |
| Bildirim abonelikleri | Kapalı | Optional |
| Developer portal | Kapalı | Optional |
| Config generator | Kapalı | Optional |
| Log analyzer | Kapalı | Optional |
| Docs feedback ve gelişmiş search analytics UI | Kapalı | Stage 2; launch'ta yalnızca privacy-preserving aggregate site-search sayaçları |
| Otomatik source-health daemon | Kapalı | Stage 2; publish-time kontrol launch'ta var |
| Geçici download cache | Kapalı | Stage 2; yalnızca kendi GitHub artifact'larımız |

Blog kapalı modül lifecycle testini bloklamaz; bu davranış changelog veya test modülüyle doğrulanır.

## 4. Fonksiyonel gereksinimler

### FR-01 Proje kataloğu

- Proje türleri: plugin, mod, library, datapack, tool.
- Liste; tür, platform, Minecraft sürümü ve duruma göre filtrelenebilir.
- Proje kartında logo, kısa açıklama, platformlar, desteklenen sürümler ve son stable sürüm bulunur.
- Arşivlenen proje public okunabilir kalır; indirme ve destek durumu açıkça belirtilir.
- Proje arşivi release state'lerini otomatik değiştirmez veya güvenlik yank'ı uygulamaz. Published release indirmeleri release kendi state'i `published` kaldığı sürece sürebilir; proje “archived/unsupported” olarak gösterilir. Güvenlik veya emeklilik nedeniyle indirme kapanacaksa ilgili release'ler ayrıca `yanked`/`archived` yapılır.
- `archived` ile `deleted` aynı şey değildir.

### FR-02 Proje detayı ve medya

Her proje sayfasında:

- Ad, slogan, logo/banner ve galeri
- Detaylı açıklama ve özellikler
- Client/server/hybrid gereksinimi
- Platform ve loader bilgileri
- Java gereksinimleri
- Bağımlılıklar ve opsiyonel entegrasyonlar
- Test edilmiş/test edilmemiş uyumluluk ayrımı
- Kurulum ve docs bağlantıları
- Komut, permission ve placeholder özetleri
- Son sürümler ve changelog
- GitHub, CurseForge, Modrinth bağlantıları
- Lisans, kaynak kod ve issue bağlantısı
- Bilinen sınırlamalar ve güvenlik notları

Medya kuralları:

- Dosyalar persistent media volume'de tutulur ve backup kapsamına girer.
- SVG varsayılan olarak reddedilir; raster görseller tercih edilir.
- Magic byte, MIME, boyut ve piksel limiti uygulanır.
- Sharp ile yeniden encode, EXIF temizliği ve WebP/AVIF varyantları üretilir.
- Public medya yalnızca işlenmiş dosyaları `nosniff` ile sunar.
- Orijinal upload private quarantine dışında executable/public olmaz.

### FR-03 Uyumluluk motoru

Kullanıcı Minecraft sürümü, platform ve Java sürümü seçerek uygun sürümü bulabilir.

Uyumluluk kayıtları en az şunları taşır:

- Minecraft version/range
- Platform/loader ve loader version/range
- Java major version
- Release/asset
- `tested`, `expected`, `unsupported` durumu
- Dependency veya entegrasyon notu
- Son doğrulama tarihi

Serbest metin tek başına uyumluluk kaynağı olmaz; filtreler yapılandırılmış veriden çalışır.

### FR-04 Release ve asset yönetimi

Release durumları:

```text
draft, validating, validation_failed, review, rejected,
approved, scheduled, published, yanked, archived
```

- Release kanalı: stable, beta, alpha, snapshot.
- Sürüm numarası, tag, yayın tarihi, dosya boyutu, checksum ve yayın notları tutulur.
- Bir release birden fazla asset/platform içerebilir.
- **Immutable artifact identity:** Repository ID, version/tag, normalized filename ve SHA-256 digest. Aynı sürüm altında yeni binary kabul edilmez; ilk publish sonrası bu alanlar `review`/`draft` dahil normal düzenlemeyle değiştirilemez.
- GitHub `release_id`/`asset_id` değerleri kimlik değil, değişebilir provider locator'dır. Yalnızca exact-digest doğrulamalı, owner onaylı `recovery rebind` ile güncellenir.
- Orvynd yalnızca GitHub direct byte'ları için detect-and-yank uygular. GitHub direct kaynakta reconciliation aralığı kadar detection window vardır; bu, provider byte'larının mutlak değişmezlik garantisi gibi sunulmaz.
- CurseForge/Modrinth byte'ları Orvynd tarafından proxy/rehost edilmediği için byte-level immutability/detect-and-yank garantisi verilmez; yalnız provider mapping ve source validation uygulanır.
- Stage 2'de Orvynd cache'ten sunulan kopya, daha önce validate edilmiş byte'ları taşır; cache miss fallback'i yine source politikasına tabidir.
- Her publish, republish, scheduled publish ve recovery `missing/locator_changed -> healthy` geçişi öncesi immutable identity, güncel locator ve provider digest'i yeniden doğrulanır. Uyuşmazlıkta işlem fail-closed olur.
- GitHub'da locator değişip digest aynı kalırsa source `locator_changed` olur; otomatik yank yerine owner onaylı recovery rebind gerekir.
- GitHub'da digest/immutable identity değişikliği tespit edilirse source disable edilir, release `yanked` olur ve security/admin review açılır.
- Değişmiş binary için aynı sürüm altında yeniden yayın yapılmaz; yeni sürüm gerekir.
- Kritik/güvenlik güncellemesi ayrı işaretlenir.
- Config veya DB migration gerektiren sürümlerde yükseltme notu zorunludur.
- `unpublish` ayrı bir state değil, `published -> review` geçişi yapan aksiyondur; public route/source/cache kapatılır ve audit üretilir. Republish öncesi yeniden validation zorunludur.
- `yanked` güvenlik/abuse amaçlıdır; public indirme kapanır, sayfa ve gerekçe kontrollü gösterilebilir.
- `archived` normal emeklilik/tarihçe durumudur; public metadata sayfası kalabilir fakat indirme source/cache kapatılır.
- `yanked -> archived` güvenlik blokunu ve gerekçeyi kaldırmaz. Arşivde yeni güvenlik bulgusu çıkarsa `archived -> yanked` geçişi yapılabilir; archived release yeniden publish edilemez.

### FR-05 İndirme kaynakları

Varsayılan kullanıcı deneyimi:

1. **CurseForge'ten indir** birincil buton.
2. “Diğer kaynaklar” altında GitHub direct download ve varsa Modrinth.
3. Stage 2'de etkinse Orvynd temporary cache.
4. Kaynak tercihini tarayıcıda hatırlama opsiyonu; zorunlu hesap yok.

Kurallar:

- Yalnızca yayınlanmış ve sağlıklı kaynaklar gösterilir.
- Kullanıcıdan alınan rastgele URL'ye yönlendirme yapılmaz.
- Provider hedefleri doğrulanmış ID/slug ve sabit host şablonlarından üretilir.
- Redirect `302` veya `307` kullanır; `301` kullanılmaz.
- Redirect response `Cache-Control: private, no-store` ve `X-Robots-Tag: noindex, nofollow` taşır.
- Cloudflare download route'larını cache'lemez.
- Her kaynak için aggregate yönlendirme istatistiği tutulur; tıklama başına job açılmaz.
- CurseForge/Modrinth tıklaması “tamamlanmış indirme” olarak sunulmaz.
- Dış platform şartları izin vermedikçe dosya proxy'lenmez veya yeniden barındırılmaz.

### FR-06 Geçici Orvynd cache — Stage 2

- Yalnızca Orvynd'in kendi GitHub release artifact'ları cache'lenebilir.
- Cache kalıcı dosya depolama veya yedek değildir.
- Dosya önce private quarantine alanına iner.
- Boyut, MIME/magic byte, checksum, arşiv yapısı ve zararlı yazılım kontrollerinden geçer.
- Cache key; repository, güncel release/asset locator ve digest içerir.
- Recovery rebind veya `missing/locator_changed` durumunda eski locator'a ait cache entry'leri purge edilir; yeni locator ile temiz cache oluşturulur.
- Sabit TTL, son erişim TTL'i ve global disk kotası/LRU desteklenir.
- Cache miss'te GitHub direct seçeneğine düşülebilir.
- Yanked/blocked asset bütün cache kopyalarıyla birlikte engellenir.
- Aktif indirme sırasında dosya silinmesi güvenli file handling ile yönetilir.

### FR-07 Dokümantasyon

- Proje ve docs version bazlı alanlar.
- `latest`, major/minor ve eski sürüm bağlantıları.
- Taslak, inceleme, yayınlanmış ve arşiv durumları.
- Revizyon geçmişi ve eski revizyona dönüş; gelişmiş visual diff ertelenebilir.
- Git dostu ve admin kontrollü Markdown içeriği.
- Runtime MDX/JS evaluation yok.
- Raw HTML, `import`, `export` ve JS expression desteklenmez.
- Allowlist directive örnekleri: note, warning, code group, tabs.
- Kod kopyalama, heading anchor, içindekiler, önceki/sonraki sayfa.
- Eski docs uyarısı ve yükseltme rehberi bağlantısı.
- Docs feedback Stage 2'ye kadar kapalı olabilir.

### FR-08 Changelog

- Proje bazlı ve global görünüm.
- Proje, sürüm, kanal, tarih ve etiket filtreleri.
- Added/Changed/Fixed/Removed/Security/Deprecated etiketleri.
- GitHub release notes'tan sanitize Markdown taslağı üretme.
- Her changelog entry'si için locale translation ve draft/review/published durumu.
- Yalnızca published translation ilgili locale sayfa/arama/RSS/sitemap yüzeyine girer.
- Kritik güncelleme ve migration uyarıları.
- RSS/Atom ve kalıcı sürüm anchor'ları.

### FR-09 Arama

- Proje, docs, changelog ve açık modüllerde birleşik arama.
- Tür, proje, dil ve docs sürümü filtreleri.
- PostgreSQL full-text/trigram ile başlayabilir.
- Admin/private/disabled modül içerikleri public index'e girmez.
- Launch'ta sonuçsuz sorgular için normalize, truncate ve cardinality limitli aggregate operasyon sayaçları tutulur.
- Gelişmiş sorgu kırılımları, docs feedback ve search analytics UI Stage 2'dir.

### FR-10 Modül ve feature flag yönetimi

Modül durumları:

- `enabled`
- `disabled`
- `maintenance`
- `scheduled`

Her modül için:

- Navbar/footer/ana sayfa görünürlüğü
- Sitemap/arama/RSS görünürlüğü
- Başlangıç/bitiş zamanı
- Admin önizleme
- Basit bağımlılık kontrolü
- Değişiklik audit'i

Modül kapatıldığında:

- Public route'lar kontrollü 404/410 veya kısa bakımlarda 503 verir.
- Menü, footer, ana sayfa bileşenleri ve iç linkler güncellenir.
- Redirect hedefi de modül durumuna göre kontrol edilir.
- Sitemap, search index ve cache temizlenir.
- Public API ve arka plan işleri modül politikasına göre kapanır/duraklar.
- Worker handler'ları çalışırken güncel modül durumunu tekrar kontrol eder.
- Veri ve admin içeriği silinmez.
- Yeniden açıldığında eski içerik geri gelir.

### FR-11 Admin

- Dashboard ve sistem sağlığı
- Proje/release/asset/source yönetimi
- Medya quarantine ve processing durumu
- Docs editörü ve revizyonlar
- Modül ve feature flag yönetimi
- Locale ve dinamik çeviri durumu
- Git tabanlı UI çevirilerinin completeness raporu
- SEO/redirect yönetimi
- Kullanıcı/rol/yetki yönetimi
- Audit log
- Job/webhook/dead-letter görünümü
- Backup/restore kontrolü
- GitHub/CurseForge/Modrinth bağlantı durumu
- Launch aggregate site-search/sonuçsuz arama sayaçları; gelişmiş search analytics UI Stage 2

### FR-12 Public hesaplar — Optional

- E-posta + parola ve zorunlu e-posta doğrulama
- Parola sıfırlama
- Discord ve Google OAuth
- GitHub login yalnızca geliştirici özellikleri için değerlendirilecek
- Provider bazlı açma/kapatma
- Yeni kayıtlar kapalıyken mevcut kullanıcı girişi açık kalabilir
- Hesap bağlama yalnızca kullanıcı giriş yaptıktan sonra açık onayla yapılır
- Aynı e-posta otomatik hesap birleştirme sebebi değildir
- Admin auth ve public auth tamamen ayrıdır

## 5. Tasarım gereksinimleri

- Hazır site/admin şablonu kullanılmaz.
- Koyu tema varsayılan; açık tema kullanıcı tercihi olarak saklanır.
- Tasarım token'ları: renk, tipografi, spacing, radius, shadow, motion, z-index.
- Public site ve admin aynı marka dilini kullanır fakat farklı yoğunlukta tasarlanır.
- Klavye navigasyonu, focus state, reduced motion ve WCAG 2.2 AA hedeflenir.
- Mobil docs, tablo ve kod blokları ayrıca test edilir.
- Animasyon içerik okumayı veya indirme akışını engellemez.

## 6. İlk public sürüm kapsamı

İlk public sürüm için en az:

- Bir gerçek proje ve yayımlanmış bir release
- Doğru uyumluluk tablosu
- CurseForge ve GitHub kaynakları
- Kurulum dokümanı ve en az bir sorun giderme sayfası
- Changelog
- İngilizce içerik; yayımlanmış Türkçe sayfalar için locale/SEO desteği
- Privacy/Terms/DMCA sayfaları
- Çalışan sitemap, robots, canonical ve hreflang
- Private admin, MFA ve runtime izolasyonu
- Audit log
- Backup ve başarılı restore testi
- Monitoring ve disk/servis alarmları
- Eski workload'un kontrollü decommission'ı

Blog, public hesaplar, docs feedback, showcase, config generator ve log analyzer ilk lansmanı bloklamaz.