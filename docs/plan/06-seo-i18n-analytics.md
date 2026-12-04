# 06 — SEO, Çoklu Dil ve Analytics

## 1. SEO ilkeleri

SEO yalnızca meta tag değildir. Teknik erişilebilirlik, güçlü proje/docs içeriği, kalıcı URL'ler, doğru indeksleme ve dış kaynaklardan gelen gerçek bağlantılar birlikte ele alınır.

“Birinci sıra” garanti edilmez. Hedef; Orvynd'in kendi proje, sürüm, uyumluluk ve kurulum bilgilerinin arama motorları tarafından doğru anlaşılmasıdır.

## 2. URL yapısı

Tercih edilen locale prefix yapısı:

```text
/en/
/tr/
/en/projects/
/en/projects/{slug}/
/en/projects/{slug}/versions/{version}/
/en/docs/{space}/latest/...
/en/docs/{space}/{docVersion}/...
/en/changelog/
/en/blog/                    # modül ve çeviri açıkken
/en/support/
/en/about/
/en/legal/privacy/
/en/legal/terms/
/en/legal/dmca/
```

- `/` varsayılan İngilizce deneyime kontrollü yönlenir.
- Kullanıcının açık dil seçimi cookie/local preference ile hatırlanır.
- IP'ye göre zorunlu ve sürekli yönlendirme yapılmaz.
- Her locale kendi canonical ve `hreflang` kümelerine sahip olur.
- `x-default` İngilizce veya dil seçim sayfasına işaret eder.
- Proje ve docs teknik slug'ları diller arasında sabit tutulur; çeviri içeriği ayrıdır.
- Blog gibi editoryal içeriklerde localized slug kullanılabilir.
- Slug değişince eski URL için 301/308 redirect oluşturulur.

## 3. Key tabanlı i18n

### Statik UI çevirileri

- Git içindeki versiyonlu ICU JSON dosyaları
- Namespace örnekleri: `common`, `nav`, `project`, `release`, `docs`, `auth`, `admin`
- Parametreli çoğul/cinsiyet/sayı/tarih ifadeleri
- Eksik key production'da sessizce boş görünmez; fallback ve development uyarısı
- Key'ler cümleden değil anlamdan türetilir: `project.download.curseforge`
- UI çevirileri için PostgreSQL translation key tablosu veya admin CRUD'u yazılmaz
- Admin yalnızca Git mesajlarından üretilen completeness raporunu gösterebilir

### Dinamik içerik çevirileri

- Proje, release, changelog, docs, blog ve SEO alanları PostgreSQL translation tablolarında
- Changelog entry kimliği/türü/sırası locale-neutral; başlık ve sanitize Markdown gövde locale translation tablosunda
- Her çeviri için draft/review/published durumu
- Kaynak içerik değişince “outdated translation” işareti
- Eksik çeviri admin panelinde completeness göstergesi üretir
- Makine çevirisi otomatik publish edilmez

### Yayımlanmış locale kuralı

- Bir locale sayfası public ve indexable olmak için gerekli dinamik çevirisi yayımlanmış olmalıdır.
- Changelog entry'leri locale-neutral kimlikle saklansa da public locale yüzeyi yalnızca published translation kullanır.
- Locale changelog/RSS/search/sitemap çıktısına çevrilmemiş entry İngilizce fallback ile eklenmez; hiç published entry yoksa ilgili locale changelog route/sitemap/hreflang kümesine girmez.
- Yayımlanmamış `/tr` sayfası public route, sitemap veya `hreflang` kümesine girmez.
- Yalnızca İngilizce fallback gösteren duplicate `/tr` sayfaları indekslenmez.
- Dil seçicide yalnızca kullanılabilir/yayımlanmış locale gösterilir veya çeviri durumu açıkça belirtilir.

### Yeni dil ekleme

1. Locale config ve routing
2. Git UI key çevirileri
3. E-posta/template çevirileri
4. Dinamik public içerik çevirileri
5. SEO title/description
6. Sitemap/hreflang
7. Dil seçici
8. Çeviri completeness ve QA

Yeni dil eklemek component kodunu değiştirmeyi gerektirmemelidir.

## 4. Metadata ve structured data

Sayfa türüne göre:

- Unique title/description
- Canonical
- Open Graph ve sosyal kart
- Twitter/X card
- Breadcrumb
- Robots directive
- Locale alternate'leri

Yapılandırılmış veri:

- `Organization`
- `WebSite`
- `SoftwareApplication` uygun proje sayfalarında
- `TechArticle` docs/blog için
- `BreadcrumbList`
- Gerçek ve görünür SSS içeriği varsa `FAQPage`

Yapılandırılmış veri sayfada olmayan ödül, yorum, fiyat veya özellik uydurmaz.

## 5. Sitemap ve indeksleme

Modül ve locale bazlı sitemap index:

```text
/sitemap.xml
/sitemaps/projects-en.xml
/sitemaps/projects-tr.xml
/sitemaps/docs-en.xml
/sitemaps/docs-tr.xml
/sitemaps/releases-en.xml
/sitemaps/content-en.xml
```

Kurallar:

- Disabled modül sitemap'ten çıkarılır.
- Draft/private/admin/search result sayfaları indekslenmez.
- Yayımlanmamış locale sitemap'e girmez.
- Yanked release sayfası kalabilir; indirme kapalıdır ve durum açıklanır.
- Archived release sayfası metadata/tarihçe olarak kalabilir; source/download/cache kapalıdır, `yanked -> archived` güvenlik gerekçesi korunur ve archived release yeniden publish edilemez.
- Arşiv proje SEO değeri korunarak arşivlenir. Proje arşivi release state'lerini veya indirme iznini otomatik değiştirmez; release indirmeleri kendi state'i `published` kaldığı sürece sürebilir ve sayfada archived/unsupported durumu açıkça gösterilir. Güvenlik/emeklilik indirme kapanışı release bazında `yanked`/`archived` ile yapılır.
- Thin compatibility sayfaları yalnızca yeterli özgün içerik varsa indekslenir.
- Download redirect endpoint'leri indekslenmez.
- `robots.txt` güvenlik sınırı olarak kullanılmaz; private kaynaklar auth ile korunur.

## 6. Docs canonical politikası

- `/docs/{space}/latest/...` güncel stable docs'un canonical adresidir.
- Aktif sürümün numaralı URL'si duplicate oluşturuyorsa `/latest/...` adresine canonical olur.
- Yeni major çıktığında önceki major, hâlâ destekleniyorsa kendi self-canonical/index politikasına geçer.
- EOL eski sürümler migration rehberi veya `noindex` politikasıyla yönetilir.
- Aynı içeriğin `/latest`, aktif numaralı sürüm ve locale URL'leri kontrolsüz çoğaltılmaz.

## 7. İçerik SEO'su

Öncelikli içerikler:

- Proje ve sürüm sayfaları
- Platform/Minecraft/Java uyumluluk tabloları
- Kurulum ve yükseltme rehberleri
- Permission/config/placeholder dokümanları
- Yaygın hata ve çözüm sayfaları
- Folia/Paper/Purpur gibi gerçek uzmanlık içerikleri
- Changelog ve güvenlik duyuruları

Kaçınılanlar:

- Anahtar kelime doldurma
- Kopya/spun içerik
- Yüzlerce değersiz sürüm/etiket sayfası
- Sahte FAQ veya review schema
- Satın alınmış spam backlink
- Botlara farklı içerik gösterme

## 8. Dış otorite

- GitHub README ve docs'tan Orvynd canonical bağlantı
- CurseForge/Modrinth proje sayfalarından Orvynd docs/proje bağlantısı
- Teknik yazılar ve gerçek topluluk katkıları
- Release duyurularında canonical URL
- RSS/Atom
- Search Console ve Bing Webmaster Tools doğrulaması

## 9. Analytics

### Web analytics

- Cloudflare Web Analytics veya eşdeğer privacy-friendly çözüm
- Sayfa görüntüleme, referrer, ülke/cihaz gibi sınırlı aggregate metrikler
- Mümkünse cookie'siz ölçüm

### Ürün metrikleri

Launch:

- Proje/release/source bazlı günlük download intent
- CurseForge/GitHub/Modrinth yönlendirme dağılımı
- Normalize/truncate/cardinality limitli aggregate sonuçsuz site/docs arama sayaçları
- Popüler docs ve projeler
- 404/kırık source
- Release yayınlama süresi

Stage 2:

- Docs helpful/not helpful aggregate
- Gelişmiş search analytics UI ve sorgu kırılımları
- Docs feedback ile arama davranışı arasındaki ürün analizleri

### Search Console/Bing

- Index coverage
- Query/page görünürlüğü
- Sitemap durumu
- Core Web Vitals ve kullanılabilirlik

## 10. Analytics dışı bırakılanlar

- A/B testing
- Kullanıcı bazlı uzun süreli davranış profili
- Session replay
- Heatmap
- Reklam pixel'leri
- Her tıklamanın süresiz raw event olarak saklanması
- Her download tıklaması için BullMQ job'ı
- Admin analytics verisinin public gösterilmesi

## 11. Event ve retention modeli

Örnek event'ler:

- `download_redirected`
- `docs_feedback_submitted`
- `search_completed`
- `project_viewed`

Event alanları minimize edilir:

- Timestamp/date
- Locale
- Project/release/source ID
- Path template; serbest query değil
- Coarse device/bot classification
- Gerekirse kısa ömürlü request/dedupe ID

Download sayaçları Redis aggregate + PostgreSQL daily aggregate modelini kullanır; download için raw event tutulmaz. `search_completed` launch'ta serbest sorgu event'i olarak saklanmaz; normalize/truncate/cardinality limitli günlük aggregate üretir. Başka bir operasyonel event gerçekten gerekiyorsa 7–30 gün, daily aggregate daha uzun saklanır. IP adresi analytics tablosunda kalıcı alan değildir.

## 12. SEO ve analytics kabul testleri

- Her public route doğru canonical/hreflang üretir.
- Yayımlanmamış locale route/sitemap/hreflang'a sızmaz.
- Changelog locale sayfası/RSS/search/sitemap yalnızca published translation içerir; eksik entry İngilizce fallback ile çoğaltılmaz.
- Launch sonuçsuz arama sayaçları normalize/truncate/cardinality limitlidir; ham sorgu event'i veya gelişmiş analytics UI'ı Stage 2'den önce açılmaz.
- Disabled blog sitemap, search ve navigation'dan kaybolur.
- Draft docs public API/search/sitemap'e sızmaz.
- Locale fallback sonsuz redirect veya duplicate indexable sayfa oluşturmaz.
- Docs `latest` ve numaralı sürüm canonical testleri geçer.
- Eski slug redirect zinciri tek adımdır.
- Structured data validator kritik hata vermez.
- `robots.txt` sitemap'i doğru gösterir.
- Download redirect endpoint'leri noindex ve no-store'dur.
- 404/410/503 davranışları modül state ile uyumludur.
- Analytics secret'ları client bundle'a sızmaz.
- Bot/admin trafiği aggregate sayaçları şişirmez.
- Consent gerekiyorsa ilgili script consent öncesi yüklenmez.