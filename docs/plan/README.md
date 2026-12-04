# Orvynd Platform — Ana Plan

**Durum:** Mimari ve planlama revize edildi; implementation başlamadı  
**Tarih:** 2026-12-04  
**Revizyon:** Gemini design review ve bağımsız Gemini/Opus tutarlılık incelemeleri bulguları işlendi  
**Kapsam:** Orvynd.com, public web, private admin, ayrılmış API runtime'ları, worker, veri katmanı, entegrasyonlar, güvenlik, yedekleme, SEO ve yayın yol haritası

> Bu klasördeki dokümanlar implementation için kaynak kabul edilir. Parola, private key, API token, recovery code veya başka secret değerleri burada tutulmaz.

## Doküman haritası

1. [Ürün kapsamı ve fonksiyonel gereksinimler](./01-product-scope.md)
2. [Sistem mimarisi](./02-system-architecture.md)
3. [Veri modeli ve dış entegrasyonlar](./03-data-and-integrations.md)
4. [Güvenlik, gizlilik ve abuse önlemleri](./04-security-privacy.md)
5. [Altyapı, deployment ve operasyon](./05-infrastructure-operations.md)
6. [SEO, çoklu dil ve analytics](./06-seo-i18n-analytics.md)
7. [Test ve güvenlik doğrulama stratejisi](./07-test-strategy.md)
8. [Ayrıntılı faz yol haritası](./08-roadmap.md)
9. [Yayın ve kabul kontrol listesi](./09-launch-checklist.md)
10. [Gemini review karar kaydı](./10-review-decisions.md)

## Ürün kararı özeti

| Konu | Kesinleşen karar |
|---|---|
| Ana domain | `orvynd.com`; docs, blog ve changelog ana domain altında |
| Public web | Next.js + React + TypeScript |
| Admin | Ayrı Next.js uygulaması; yalnızca Tailscale üzerinden erişim |
| Backend kod tabanı | NestJS modüler monolit |
| Backend runtime | `api-public`, `api-admin` ve `worker` olarak ayrı process/container/env |
| Veri | PostgreSQL + Drizzle ORM; Redis + BullMQ |
| DB yetkileri | Migration, public API, admin API, worker ve backup rolleri ayrılır |
| Kod organizasyonu | Web platformu monorepo; her Minecraft projesi kendi GitHub reposunda |
| Tasarım | Orvynd'e özel; hazır şablon yok; koyu tema varsayılan, açık tema opsiyonel |
| UI çevirileri | Git içindeki versiyonlu ICU JSON dosyaları |
| Dinamik çeviriler | PostgreSQL translation tabloları |
| Dil | İngilizce varsayılan, Türkçe ikinci; yalnızca yayımlanmış çeviriler indekslenebilir locale sayfası olur |
| Docs/blog içeriği | Runtime MDX yok; güvenli Markdown/GFM + allowlist directive/bileşenler |
| Dosya dağıtımı | CurseForge varsayılan kaynak; GitHub direct mirror; Modrinth varsa gösterilir |
| Canonical build artifact | Kendi public GitHub repository'lerimizdeki release asset'leri |
| VDS dosya politikası | Başlangıçta kalıcı artifact yok; Stage 2'de kendi GitHub artifact'larımız için TTL/LRU cache |
| Artifact kurtarma | Modem USB'de encrypted, deduplicated escrow; public source/canonical storage değil |
| Medya | Persistent local media volume, Sharp ile raster re-encode ve backup |
| Release politikası | GitHub release önce taslak oluşturur; validation ve admin onayı sonrası yayınlanır |
| Published asset | Repository/version/tag/filename/SHA-256 immutable; GitHub release/asset ID mutable locator ve owner recovery rebind; GitHub direct için detect-and-yank/revalidation |
| Kullanıcı hesapları | İlk public lansmanda kapalı; altyapı hazırlandığında e-posta doğrulama + Discord/Google |
| Giden e-posta | Brevo Free birincil, Resend Free alternatif; admin/support alertleri lansmanda kullanılabilir |
| Gelen e-posta | Cloudflare Email Routing |
| Analytics | Cloudflare Web Analytics + Search Console/Bing + aggregate ürün metrikleri |
| A/B testing | Kapsam dışı |
| Deployment | VDS + Docker Compose + Caddy; image build/test GitHub Actions |
| Staging | Lansman öncesi VDS kullanılabilir; production sonrası lokal/CI ephemeral ortamlar |
| Yedek | `age` ile şifreli paket; modemin Tailscale üzerinden pull etmesi; run/manifest-bound heartbeat; VDS dışı dead-man; 10 doğrulanmış restore noktası |
| Bütçe hedefi | Mevcut VDS ve domain dışında zorunlu ek maliyet oluşturmamak |

## Bilinçli olarak kapsam dışı olanlar

- Mikroservis mimarisi
- Public ve admin API'nin aynı process/env/secret alanında çalışması
- A/B testing ve istatistiksel deney motoru
- Public admin veya public acil admin HTTP fallback'i
- İlk lansmanda public kullanıcı kaydı
- DB'den gelen güvenilmeyen MDX/JS expression evaluation
- CurseForge/Modrinth dosyalarını izinsiz çekip yeniden barındırma
- Modem içine özel bir web/API projesi kurma
- R2/S3 zorunluluğu
- Production VDS üzerinde kalıcı ve yıkıcı staging
- Her download tıklaması için BullMQ job'ı
- Süresiz kişisel analytics ve session replay
- Hazır admin/site şablonu
- Faz sayısını azaltmak için birbirinden bağımsız sonuçları birleştirme

## VDS'de yapılan salt okunur envanter

| Alan | Gözlem |
|---|---|
| İşletim sistemi | Ubuntu 24.04 LTS, x86-64 |
| Kernel | 6.8.0-151-generic |
| CPU | 4 vCPU |
| RAM | Yaklaşık 7.8 GiB; envanter anında yaklaşık 6.6 GiB kullanılabilir |
| Swap | 3.1 GiB |
| Disk | 60 GB; yaklaşık 34 GB boş |
| Docker | 29.10.1 |
| Docker Compose | 5.8.1 |
| Tailscale | VDS'de kurulu değil |
| Firewall | UFW inactive; Docker port izolasyonu ayrıca ele alınacak |
| SSH | Root login ve password authentication etkin |
| Envanter anındaki workload | Eski projeye ait `orvynd-staging` stack'i ve beş container |
| Docker alanı | Build cache dahil yaklaşık 17 GB reclaimable alan bildirildi |

Bu envanter sırasında hiçbir ayar, container, volume, firewall kuralı veya dosya değiştirilmedi.

## Keenetic USB salt okunur gözlemi

| Alan | Gözlem |
|---|---|
| Filesystem | ext4 |
| Boş alan | Yaklaşık 27.1 GB |
| Kullanılabilir araçlar | `scp`, `tar`, `gzip` |
| Bulunmayan araçlar | `rsync`, `sftp-server` |
| Doğrulanacak capability | Exact model/firmware, Tailscale, non-interactive SSH/`scp`, scheduler, checksum, HTTPS/CA client ve USB; forced-command VDS sshd tarafında |

Bu gözlem yalnızca transport/capability planını daraltır; production backup veya escrow çalışıyormuş gibi kabul edilmez.

## Eski workload kararı

Owner eski projeden vazgeçtiğini ve `orvynd-staging` kaynaklarının kaldırılabileceğini onayladı. Implementation'daki sıra:

1. Container, compose dosyası, volume, network, image, hostname ve port envanteri.
2. Saklanması gereken veri için son owner onayı.
3. Gerekirse yedek ve okunabilirlik doğrulaması.
4. Tailscale ve baseline SSH/firewall erişiminin güvenli hâle getirilmesi; explicit public/Tailscale bind, private admin TLS ve eski workload public izolasyonunun doğrulanması.
5. Kalıcı production secret'larından önce eski workload izolasyonunun doğrulanması; ardından yalnızca envanterde adı geçen eski kaynakların kaldırılması.
6. Kapsamı belirsiz `docker system prune -a --volumes` kullanılmaması.
7. Disk, port ve container durumunun doğrulanması.

Yeni platform eski container, volume, network, PostgreSQL veya Redis'i yeniden kullanmaz.

## Review sonrası kabul edilen kritik mimari kararlar

### Runtime izolasyonu

`api-public` ve `api-admin` aynı kod tabanından üretilse bile aynı process'te çalışmaz:

- Public container admin modüllerini bootstrap etmez.
- Admin/MFA master key public container'a verilmez.
- GitHub App private key yalnızca worker'da bulunur.
- Public webhook secret yalnızca `api-public` ve gerekiyorsa ilgili secret store'da bulunur.
- Runtime DB rolleri ayrıdır; audit log runtime roller için append-only'dir.

### Private admin ve TLS

- URL: `https://admin.orvynd.com`
- WebAuthn RP ID: `admin.orvynd.com`
- Private Caddy, `caddy-dns/cloudflare` modüllü pinlenmiş özel image ile DNS-01 sertifikası alır.
- `caddy-public` explicit public IPv4/IPv6 adreslerine, `caddy-admin` yalnız `<tailscale-ip>:443` binding'ine sahiptir; iki Caddy de wildcard bind etmez.
- İki Caddy'nin aynı anda ve reboot sonrası başlama sırasından bağımsız çalıştığı test edilir.
- Hostname'in Certificate Transparency kayıtlarında görünmesi kabul edilir; bu, servisin public olduğu anlamına gelmez.
- Tailscale/AdGuard private DNS kullanılır.
- Private Caddy'nin başlangıcı `tailscaled` ve Tailscale IP hazır olduktan sonraya bağımlıdır.
- Cloudflare DNS token; Faz 05 SSH/host firewall, Faz 06 Docker/private-bind hardening ve eski workload izolasyonu sonrasında eklenir. Token zone-scoped DNS edit gerektirir.
- Tailscale ACL owner HTTPS/OpenSSH erişimini ve modem forced-command SSH hedefini ayırır; klasik OpenSSH kullanılır.
- Public acil HTTP admin fallback'i yoktur. Acil `yank/maintenance` için provider console üzerinden lokal CLI kullanılır.

### Release bütünlüğü ve artifact kurtarma

- Immutable artifact identity repository/version/tag/normalized filename/SHA-256'dır. GitHub `release_id`/`asset_id` mutable provider locator'dır.
- Her publish, republish, scheduled publish ve recovery `missing/locator_changed -> healthy` geçişi identity/locator/digest revalidation'dan geçer.
- Locator-only değişiklik otomatik yank üretmez; owner + MFA + audit + exact-digest recovery rebind ile düzeltilir. Digest/identity değişimi yank/security review üretir.
- GitHub direct byte'ları için reconciliation detection window'u kabul edilir; CurseForge/Modrinth byte-level garanti kapsamına alınmaz. Stage 2 validated cache kopyası daha güçlü byte garantisi verir.
- `archived` indirmeyi kapatır; `yanked -> archived` güvenlik blokunu korur, yeni bulguda `archived -> yanked` yapılabilir.
- Kendi GitHub artifact'larımız encrypted escrow'a alınır. Recovery offline owner decrypt + out-of-band exact-byte re-upload + exact-digest rebind ile yapılır; farklı rebuild digest'i yeni sürüm gerektirir.

### Staging ve test ortamı

- Lansman öncesinde VDS staging olarak kullanılabilir; production verisi ve secret'ları kullanılmaz.
- Production lansmanından sonra aynı VDS'de kalıcı staging çalıştırılmaz.
- Yıkıcı, yük, DAST ve exploit testleri lokal izole Compose veya CI ephemeral runner'larında yapılır.
- Production VDS'de yalnızca zararsız smoke, header/TLS ve erişim kontrolleri çalıştırılır.
- Her fazın “staging doğrulaması”, mevcut faz için uygun local/CI/ephemeral ortam kanıtı anlamına gelir; Faz 57'deki production deployment pipeline beklenmez.

### İçerik güvenliği

- DB'den okunan docs, blog, changelog ve release notes için runtime MDX derlenmez.
- Markdown/GFM, strict HTML sanitization ve allowlist directive'ler kullanılır.
- Raw HTML, JavaScript expression, `import` ve `export` desteklenmez.
- Code block içeriği executable component'e dönüştürülmez.

## Başarı tanımı

Platform, aşağıdaki koşullar sağlandığında başarılı sayılır:

- Ziyaretçi projesini, uyumluluğunu ve doğru sürümü kolayca bulabiliyorsa,
- Docs ve changelog proje sürümleriyle tutarlıysa,
- CurseForge/GitHub/Modrinth kaynakları güvenli ve doğru çalışıyorsa,
- Admin public internete kapalıysa,
- Public API compromise olduğunda admin secret/runtime alanına doğrudan geçilemiyorsa,
- Modüller veri silmeden açılıp kapatılabiliyorsa,
- Release süreci denetlenebilir, idempotent ve tekrarlanabilirse,
- Yedekten gerçek geri yükleme test edilmişse,
- Eski VDS workload'u kontrollü emekliye ayrılmışsa,
- SEO, erişilebilirlik, performans ve güvenlik kabul eşikleri karşılanıyorsa.

## Uygulamaya geçmeden önce kalanlar

Bunlar ürün kararını bloke etmez:

1. Eski workload'un ayrıntılı envanteri ve saklanacak veri onayı implementation başlangıcında alınacak.
2. Tailscale, private DNS ve private Caddy kurulumu implementation fazında yapılacak; Cloudflare DNS token hardening kapılarından sonra eklenecek.
3. Keenetic'in exact model/firmware, Tailscale, non-interactive SSH/`scp`, scheduler, checksum, HTTPS/CA client ve USB capability'si Faz 01/24'te doğrulanacak; desteklenmeyen capability public HTTP fallback ile kapatılmayacak.
4. Brevo hesap/domain doğrulaması admin alertleri aktive edilirken yapılacak; public hesap e-postaları hesap modülüne bağlı kalacak.
5. GitHub App, CurseForge API ve Modrinth API izinleri ilgili fazlarda oluşturulacak.
6. ClamAV'ın VDS'deki gerçek bellek tüketimi ölçülecek; zorunlu yapısal kontroller AV'ye bağımlı olmayacak.
7. Artifact escrow kapasitesi/ack transport'u, offline decrypt, out-of-band re-upload ve exact-digest recovery rebind provası Faz 24/54/61'de doğrulanacak.
8. Provider free-tier limitleri implementation tarihinde tekrar kontrol edilecek.