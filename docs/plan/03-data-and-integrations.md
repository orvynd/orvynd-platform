# 03 — Veri Modeli ve Dış Entegrasyonlar

## 1. Veri ilkeleri

- PostgreSQL kalıcı verinin source of truth'udur.
- Bütün önemli tablolarda `id`, `created_at`, `updated_at`; gerekli yerlerde `created_by`, `updated_by` bulunur.
- Public ve admin identity ayrıdır.
- Runtime DB rolleri migration/table owner rolünden ayrıdır.
- Silme işlemi varsayılan olarak soft delete/archive'dır; kalıcı silme ayrı yetki ve audit gerektirir.
- Çok dilli dinamik public içerik translation tablolarında tutulur.
- Statik UI çeviri key'leri PostgreSQL'de değil, Git içindeki ICU JSON dosyalarındadır.
- Dış provider ID'leri unique constraint ile korunur.
- Webhook ve job işlemleri idempotency key kullanır.
- Zamanlar UTC saklanır; kullanıcıya locale ile gösterilir.
- Secret değerler plaintext settings tablosunda tutulmaz.

## 2. Ana varlık grupları

### Identity ve yetki

| Tablo/varlık | Amaç |
|---|---|
| `admin_users` | Private admin hesapları |
| `admin_sessions` | Admin oturumları, cihaz, son kullanım, iptal |
| `admin_mfa_factors` | WebAuthn public key veya şifreli TOTP seed metadata |
| `admin_recovery_codes` | Hash'lenmiş tek kullanımlık recovery code'lar |
| `public_users` | İleride public hesaplar |
| `public_sessions` | Public oturumlar |
| `oauth_accounts` | Discord/Google/GitHub provider bağlantıları |
| `email_verification_tokens` | Hash'lenmiş, tek kullanımlık doğrulama token'ları |
| `password_reset_tokens` | Hash'lenmiş, kısa ömürlü reset token'ları |
| `roles`, `permissions` | RBAC tanımları |
| `admin_role_assignments` | Admin rol atamaları |
| `audit_logs` | Kim/ne/ne zaman/hedef/sonuç; runtime append-only |

TOTP seed plaintext veya statik env referansı olarak tutulmaz. `api-admin` env'indeki master key ile authenticated encryption uygulanır. WebAuthn private key authenticator'da kalır; server yalnızca public key ve metadata saklar.

### Modül ve ayarlar

| Tablo/varlık | Amaç |
|---|---|
| `modules` | Modül kimliği, `enabled/disabled/maintenance/scheduled` state |
| `module_settings` | Typed ayarlar ve görünürlük |
| `feature_flags` | Operasyonel açma/kapatma ve scheduled rollout |
| `site_settings` | Public marka, social, analytics ayarları |
| `redirects` | Eski/yeni URL, HTTP status ve hedef modül |
| `locales` | Aktif locale ve fallback metadata; mesaj içeriği Git'te |

### Proje ve medya

| Tablo/varlık | Amaç |
|---|---|
| `projects` | Slug, tür, status, lisans, featured, owner |
| `project_translations` | Locale bazlı ad, slogan, açıklama |
| `project_links` | GitHub, CurseForge, Modrinth, Discord, docs |
| `project_members` | Proje sahibi/contributor |
| `platforms` | Paper, Purpur, Fabric, Forge, NeoForge, Folia vb. |
| `minecraft_versions` | Normalize Minecraft sürümleri |
| `java_versions` | Java major sürümleri |
| `project_compatibilities` | Test edilmiş/beklenen uyumluluk |
| `project_dependencies` | Zorunlu/opsiyonel dependency ve entegrasyonlar |
| `media_assets` | Storage key, mime, boyut, checksum, processing state |
| `media_variants` | WebP/AVIF boyutları ve public key |
| `project_gallery` | Medya ilişkisi ve sıralama |
| `categories`, `tags` | Filtreleme ve keşif |

### Release ve dağıtım

| Tablo/varlık | Amaç |
|---|---|
| `repositories` | GitHub repo ID, owner/name, installation |
| `releases` | Proje, version, tag, channel, state, yayın bilgileri |
| `release_translations` | Locale bazlı özet/yükseltme notları |
| `release_assets` | Immutable repository/version/tag/normalized filename/SHA-256 kimliği; mutable GitHub release/asset locator; validation |
| `release_compatibilities` | Asset/release uyumluluk eşleşmeleri |
| `release_sources` | Provider mapping, `healthy/missing/disabled/locator_changed` state ve public source durumu |
| `release_changelogs` | Locale-neutral changelog entry, tür ve sıralama |
| `release_changelog_translations` | Entry/locale bazlı başlık ve sanitize Markdown gövde, translation status |
| `release_reviews` | Admin kontrol listesi ve onay |
| `artifact_escrow_entries` | Kendi GitHub artifact'ımız için encrypted escrow digest, manifest, ack/verified state ve konum |
| `artifact_recovery_rebinds` | Eski/yeni provider locator, immutable digest, owner onayı, taze validation ve recovery audit kaydı |
| `download_cache_entries` | Geçici cache state, TTL, digest, son erişim |
| `download_daily_stats` | Proje/release/source/locale bazlı aggregate |
| `source_health_checks` | Publish-time/Stage 2 source sağlık kayıtları |

`release_sources.provider` en az şunları destekler:

- `curseforge`
- `github`
- `modrinth`
- `orvynd_cache`

Serbest hedef URL alanı source of truth değildir. Provider ID/slug saklanır; hedef URL server tarafında sabit host şablonlarından üretilir.

### Docs ve yayıncılık

| Tablo/varlık | Amaç |
|---|---|
| `doc_spaces` | Proje/bağımsız docs alanı |
| `doc_versions` | `latest`, `2.x`, `1.x` gibi sürümler |
| `documents` | Hiyerarşi, slug, sıra, status |
| `document_translations` | Locale Markdown içeriği |
| `document_revisions` | İçerik revizyonları ve diff metadata |
| `posts` | Optional blog/haber/duyuru |
| `post_translations` | Locale içerik |
| `post_revisions` | Revizyonlar |
| `roadmap_items` | Optional roadmap |
| `showcase_entries` | Optional showcase |
| `feedback` | Stage 2 docs/proje geri bildirimi |

### Operasyon

| Tablo/varlık | Amaç |
|---|---|
| `job_runs` | Kritik arka plan işlerinin gözlemlenebilir kaydı |
| `webhook_deliveries` | Provider delivery ID, signature sonucu, işlenme durumu |
| `dead_letters` | Tekrar denemesi tükenen işler |
| `notifications` | Admin/kullanıcı bildirimleri |
| `incidents` | İç/opsiyonel public incident kayıtları |
| `backup_runs` | Backup run ID, başlangıç/bitiş, ciphertext checksum, boyut, manifest digest, sonuç |
| `restore_checks` | Geri yükleme testi, artifact escrow recovery ve doğrulama sonucu |
| `backup_heartbeats` | Backup run ID, manifest creation time/freshness deadline, package checksum, manifest digest, modem restore point ID, verified/received time, freshness kabulü |
| `search_queries_daily` | Launch aggregate arama/sonuçsuz sorgu sayaçları; gelişmiş kırılımlar Stage 2 |
| `docs_feedback_daily` | Stage 2 aggregate docs geri bildirimi |

## 3. Release state machine

| Mevcut state | İzinli geçişler | Koşul / sonuç |
|---|---|---|
| `draft` | `validating` | Zorunlu metadata ve asset/source mapping tamamlanır |
| `validating` | `review`, `validation_failed` | Bütün zorunlu validation kontrolleri başarılıysa `review`; aksi hâlde `validation_failed` |
| `validation_failed` | `draft`, `validating` | Düzenleme veya yeniden validation; doğrudan `review`/`publish` yok |
| `review` | `approved`, `rejected`, `draft` | Onay, ret veya düzenleme; düzenleme sonrası yeniden validation |
| `rejected` | `draft` | Ret kaydı ve gerekçe korunur |
| `approved` | `published`, `scheduled`, `review`, `validation_failed` | Publish öncesi taze asset/source revalidation; hata `validation_failed` |
| `scheduled` | `published`, `approved`, `review`, `validation_failed` | Publish anında revalidate + idempotent publish; hata `validation_failed` |
| `published` | `review`, `yanked`, `archived` | `review` yalnızca `unpublish` aksiyonuyla; `archived` indirmeyi kapatır |
| `yanked` | `archived` | Aynı binary sürüm yeniden publish edilmez; güvenlik blok/gerekçesi arşivde de korunur |
| `archived` | `yanked` | Normal arşiv terminaldir; yalnızca yeni güvenlik/abuse bulgusuyla `yanked` yapılır. Her iki durumda da indirme kapalıdır ve yeniden publish edilemez |

Kurallar:

- Tabloda bulunmayan state geçişleri server-side reddedilir.
- **Immutable artifact identity:** Repository ID, version/tag, normalized filename ve SHA-256 digest. İlk publish sonrasında bu alanlar `review`/`draft` dahil hiçbir normal düzenleme akışında değiştirilemez.
- **Mutable provider locator:** GitHub `release_id`/`asset_id` alanları kimlik değil locator'dır. Yalnızca aşağıdaki owner onaylı `recovery rebind` aksiyonuyla güncellenebilir.
- Her `approved/scheduled -> published` ve unpublish sonrası republish; immutable identity, güncel provider locator ve taze digest/provider state revalidation'ından geçer. Provider digest'i yoksa kontrollü re-download/checksum yapılır; uyuşmazlık publish'i fail-closed durdurur.
- `unpublish`, ayrı bir state değil `published -> review` aksiyonudur; public route/source/cache kapatılır, kayıt ve audit korunur. Republish de aynı revalidation ve review kapılarından geçer.
- `yanked`, güvenlik/abuse durumudur; aynı binary sürüm yeniden publish edilemez ve recovery rebind ile `published` durumuna döndürülemez.
- `archived`, normal emeklilik/tarihçe durumudur; public metadata sayfası kalabilir fakat source/download/cache kapalıdır. `yanked -> archived` güvenlik blokunu veya gerekçeyi temizlemez.
- Orvynd'nin published release binary/asset mapping'i ve immutable artifact identity'si değişmezdir; editoryal metadata yalnız review/revision akışıyla değişir. GitHub direct byte'ları için mutlak değişmezlik değil, detect-and-yank garantisi verilir. CurseForge/Modrinth byte'ları Orvynd tarafından proxy/rehost edilmediği için bu garanti kapsamına alınmaz.
- GitHub direct reconciliation varsayılan 15 dakikada bir locator, filename, size ve digest karşılaştırır. Digest yoksa veya metadata değiştiyse kontrollü content checksum yapılır; yalnızca filename/size eşitliği değişmezlik kanıtı sayılmaz. Reconciliation job gecikmesi alarm üretir ve detection window dokümante edilir.
- Locator değişip immutable identity/digest aynıysa bu `locator_changed` olarak source disable + admin alert üretir; **tek başına yank üretmez**. Healthy duruma dönüş owner onaylı recovery rebind ve taze validation ister.
- Digest veya immutable identity değişirse source disable, release `yanked` ve admin/security review üretilir.
- GitHub release/asset silinirse source `missing` olur ve public source kapanır; yalnızca silinme nedeniyle release otomatik `yanked` yapılmaz. `missing -> healthy` da audit'li revalidation gerektirir.
- Her transition yetki kontrolü ve audit üretir; publish/unpublish/yank/archive/rebind işlemleri transactional outbox/invalidation event'i üretir.
- Scheduled publish için server-side job ve idempotency zorunludur.

## 4. GitHub entegrasyonu

### Secret sınırları

- `api-public`: Webhook HMAC secret; yalnızca signature doğrulama.
- `worker`: GitHub App private key, installation token üretimi ve GitHub API okuma.
- `api-admin`: GitHub App private key veya webhook secret almaz.
- Secret'lar admin panelinde gösterilmez.

### GitHub App izinleri

Yalnızca seçili repository'ler ve gereken minimum izinler:

- Metadata: read; GitHub App için zorunlu temel metadata
- Contents: read; release ve asset metadata/API okuması için
- Release event webhook'ları
- Asset/release write veya re-upload yetkisi verilmez
- Recovery re-upload, platform credential'ı veya GitHub App yerine owner tarafından GitHub UI/CLI üzerinden out-of-band yapılır; owner credential'ı VDS'ye alınmaz
- Write izni yalnızca ileride gerçekten gerekirse ayrıca değerlendirilir

### Release sync

1. Desteklenen release event'leri alınır.
2. Signature raw body üzerinden doğrulanır.
3. Delivery ID unique constraint ile tekrar engellenir.
4. Repository ve installation allowlist kontrol edilir.
5. Minimal event queue'ya alınır.
6. Worker güncel release/asset state'ini GitHub API'den çeker.
7. Webhook yalnızca tetikleyicidir; provider state'i ile idempotent reconciliation yapılır.
8. Tag/version mapping ve asset/platform mapping uygulanır.
9. Draft release oluşturulur veya güncellenir.
10. Release notes sanitize Markdown taslağına çevrilir.
11. Validation job'ları çalışır.
12. Admin review ekranında kaynak/hedef diff gösterilir.

Gecikmeli asset upload için kısa re-poll ve admin ekranında manuel idempotent “GitHub'dan yeniden senkronize et” aksiyonu bulunur. Eksik asset sessizce başarılı sayılmaz.

Yayımlanmış release'ler için webhook'tan bağımsız bir GitHub reconciliation job'u provider locator, filename, size ve digest değerlerini varsayılan 15 dakikada bir yeniden karşılaştırır. Bu güvenlik kontrolü optional source-health daemon'dan bağımsızdır. Provider digest alanı yoksa veya metadata değiştiyse asset kontrollü biçimde yeniden indirilip SHA-256 karşılaştırması yapılır; yalnızca filename/size eşitliği değişmezlik kanıtı sayılmaz.

Reconciliation sonucu:

- Locator ve digest aynı: source `healthy` kalır.
- Locator farklı, immutable identity ve digest aynı: source `locator_changed`/public kapalı olur; admin alert ve recovery rebind gerekir, otomatik yank olmaz.
- Digest veya immutable identity farklı: source disable, release `yanked` ve admin/security review.
- Locator/asset/release bulunamıyor: source `missing`, public source kapalı ve admin alert; yalnızca silinme yank sebebi değildir.

Her publish, republish, scheduled publish ve `missing/locator_changed -> healthy` geçişi transaction'ından hemen önce aynı revalidation zorunludur. GitHub direct bağlantısında iki reconciliation arasındaki upstream değişiklik detection window'u açıkça kabul edilir. Validated byte garantisi Stage 2'de yalnızca Orvynd cache'ten sunulan kopya için verilir.

GitHub release veya asset silindiğinde Orvynd kaydı ya da audit geçmişi otomatik silinmez. Source `missing` olur, public download source'u kapatılır ve admin uyarısı çıkar.

### Artifact doğrulama

- Beklenen repository, version/tag, normalized filename ve SHA-256 immutable identity
- Güncel provider release/asset locator
- Maksimum dosya boyutu
- Filename normalization
- Content type tek başına güvenilmez
- ZIP/JAR magic byte, parser ve arşiv bütünlüğü
- Entry sayısı, compression ratio ve expansion limiti
- Zip-slip/path traversal kontrolü
- SHA-256/SHA-512 checksum
- GitHub digest alanı mevcutsa karşılaştırma
- Varsa GitHub artifact attestation/provenance doğrulaması
- ClamAV veya eşdeğer tarama; VDS RAM benchmark'ına bağlı
- Quarantine dışında execute/extract etmeme
- Validation sonucu ve scanner version kaydı

Yapısal kontroller AV'den bağımsız ve zorunludur. ClamAV'ın Minecraft'a özel zararlı yazılımları yakalama garantisi yoktur.

### Canonical artifact escrow ve kurtarma

- Kendi GitHub release artifact'larımız `validating` aşamasında, admin review öncesinde `age` ile şifrelenip modem USB'deki content-addressed escrow alanına aktarılır; VDS'de kalıcı artifact bırakılmaz.
- Escrow export'u günlük backup scheduler'ından bağımsızdır. Modem kısa aralıklı/pending-aware poll veya owner tetiklemeli pull kullanır; publish bekleme süresi ve hata alarmı tanımlıdır.
- Modem `escrow-read` forced-command ile yalnızca encrypted escrow export/manifest okur. Ciphertext checksum/manifesti doğruladıktan sonra ayrı `escrow-ack` forced-command ile `escrow_id`, `release_id`, `asset_id`, `ciphertext_sha256`, `manifest_digest` ve `verified_at` bildirir.
- Ack replay/eski manifest verified state ilerletmez; modem ciphertext checksum/manifesti doğrulayıp ayrı `escrow-ack` bildirene kadar kayıt `verified` olmaz. Ack sonrası VDS geçici export kopyası silinir.
- Escrow public download source veya cache değildir; CurseForge/Modrinth dosyaları izinsiz escrow'a alınmaz.
- Escrow kaydı repository, historical release/asset locator, SHA-256, boyut, encryption metadata ve doğrulama zamanı taşır; aynı digest tekrar saklanmaz. Recovery rebind bu tarihsel kaydı veya audit geçmişini yeniden yazmaz.
- Kendi artifact'ımızda escrow başarısızsa publish sessizce korumasız devam etmez; publish durur veya açık, audit'li owner risk onayı gerekir.

**GitHub artifact kaybında exact-byte recovery:**

1. Source `missing` olur; public source kapanır, release/audit history silinmez.
2. Owner escrow ciphertext'ini offline makinesine alır ve offline `age` private key ile açar. VDS decryption yapmaz; private key VDS/modem/USB üzerinde bulunmaz.
3. Owner exact byte'ları ve SHA-256'yı offline doğruladıktan sonra GitHub UI/CLI ile out-of-band re-upload yapar. Read-only GitHub App veya platform owner credential'ı kullanılmaz.
4. Owner, yakın zamanlı MFA re-auth ile admin `recovery rebind` aksiyonunu başlatır.
5. Worker yeni GitHub locator'daki asset'i quarantine'e indirir; repository, version/tag, normalized filename, boyut ve SHA-256 immutable identity ile birebir eşleşmelidir. Varsa provenance da doğrulanır.
6. Digest aynıysa transaction yalnızca mutable `release_id`/`asset_id` locator alanlarını günceller, eski/yeni locator ve owner onayıyla audit üretir, eski locator cache'lerini purge eder ve source'u `healthy` yapar.
7. Digest/identity farklıysa rebind reddedilir; source disable + release `yanked` + security review uygulanır. `yanked` release recovery rebind ile publish'e döndürülemez.

- Kaynak koddan yeniden build alınırsa byte/digest farklı olabilir. Farklı digest aynı sürüme yazılmaz; eski release `yanked`/security review'a alınır ve yeni sürüm açılır.
- Escrow kapasitesi yetmezse yeni publish sessizce korumasız yapılmaz; alarm ve owner kararıyla kapasite/retention sorunu çözülür.

## 5. CurseForge ve Modrinth

### CurseForge

- Public UX'te birincil kaynak.
- Proje ve file/page mapping'i admin tarafından doğrulanır.
- API anahtarı varsa izin verilen metadata/health işlemleri için kullanılır.
- API erişimi yoksa numeric ID/slug mapping ile başlanır.
- Hedef URL sabit `curseforge.com` host şablonundan üretilir.
- Dosyalar izinsiz scrape/proxy/rehost edilmez.
- “CurseForge ile giriş” varsayılmaz.
- CurseForge hesabı sahipliği, aynı OAuth provider kullanılmasıyla kanıtlanmış sayılmaz.

### Modrinth

- Proje yayınlanmışsa alternatif kaynak olarak gösterilir.
- Project/version ID mapping kullanılır.
- Hedef URL sabit `modrinth.com` host şablonundan üretilir.
- API ve şartların izin verdiği metadata/health işlemleri yapılır.
- Dosya yeniden barındırılmaz.

## 6. E-posta entegrasyonu

### Provider ve zamanlama

- Gelen posta: Cloudflare Email Routing
- Giden transactional: Brevo Free birincil
- Alternatif: Resend Free veya SMTP
- Development/test: Mailpit veya fake provider
- Admin/support alert provider'ı lansmanda aktive edilebilir.
- Public doğrulama/parola e-postaları public hesap modülü açıldığında aktive edilir.

### Mail türleri

- Admin sistem/backup/security alertleri
- Support/legal giden yanıtları için kontrollü provider kullanımı
- E-posta doğrulama
- Parola sıfırlama
- Güvenlik uyarısı
- Release/bildirim e-postaları; ileride ve açık tercih ile

### Kurallar

- SPF, DKIM ve DMARC doğrulanır.
- `From`, `Reply-To` ve bounce davranışı tanımlıdır.
- Template'ler locale destekler.
- Provider API key yalnızca worker secret alanında bulunur.
- Günlük/aylık kota izlenir; ücretli overage otomatik açılmaz.
- Kota tükenince e-posta sessizce kaybolmaz; kullanıcı ve admin kontrollü bilgilendirilir.
- Marketing e-postası açık rıza olmadan gönderilmez.

## 7. Storage ve medya

Storage driver interface en az şu işlemleri soyutlar:

- `putPrivate`
- `putPublic`
- `openReadStream`
- `stat`
- `moveToPublic`
- `delete`
- `exists`
- `getChecksum`
- `getPublicUrl` veya internal file-serving handoff

İlk driver local filesystem'dir. S3/R2 driver sonradan aynı contract ile eklenebilir.

Medya akışı:

1. Admin upload private quarantine'e alınır.
2. Boyut/piksel/MIME/magic-byte kontrolü yapılır.
3. SVG ve executable içerik reddedilir.
4. Worker Sharp ile decode/re-encode, EXIF temizliği ve varyant üretimi yapar.
5. İşlenmiş dosyalar persistent media volume'e atomic taşınır.
6. Public Caddy/web yalnızca işlenmiş medyayı read-only sunar.
7. Media volume backup kapsamındadır.

## 8. Download sayaçları

- Tıklama başına BullMQ job'ı oluşturulmaz.
- Redis'te bounded key yapısıyla saatlik/günlük `HINCRBY` sayaçları tutulur.
- Periyodik worker aggregate değerleri PostgreSQL'e idempotent flush eder.
- Flush başarısızsa veri kaybı riski sınırlı ve gözlemlenebilir olur; kuyruk/Redis memory alarmı üretir.
- Bot/admin trafiği aggregate sayaca yazılmadan önce elenir.
- Raw IP analytics tablosuna yazılmaz.

## 9. Veri saklama ve purge

| Veri | Öneri |
|---|---|
| Proje/release/docs metadata | Proje ömrü boyunca |
| Audit log | En az 1 yıl; kapasiteye göre daha uzun |
| Webhook delivery metadata | 30–90 gün; replay ayrıca provider state reconciliation ile etkisizleştirilir |
| Job run ayrıntıları | 30 gün; dead-letter daha uzun |
| Raw download event | Tutulmaz; Redis aggregate + daily PostgreSQL |
| Daily aggregate | Uzun süre |
| Arama sorguları | Launch'ta normalize/truncate/cardinality limitli aggregate sayaç; 30–90 gün; gelişmiş kırılım/UI Stage 2 |
| Source health kayıtları | 30–90 gün |
| E-posta provider logları | Provider ve ihtiyaçla sınırlı |
| Geçici upload/quarantine | İşlem sonrası kısa süre |
| Cache artifact | TTL/LRU politikası |
| Canonical artifact escrow | Encrypted, deduplicated; published/yanked/archived tarihçesi boyunca veya owner onaylı retention ile |
| VDS encrypted backup export | Son 2–3 paket |
| Modem restore point | 10 doğrulanmış nokta |

Günlük retention worker'ı `job_runs`, `webhook_deliveries`, `source_health_checks`, `search_queries_daily` ve geçici dosyaları temizler. Temizlik batch/limit ile çalışır ve audit/metric üretir.