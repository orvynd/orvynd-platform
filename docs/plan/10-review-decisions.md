# 10 — External Review Karar Kaydı

## Amaç

Bu doküman, external design review bulgularının hangilerinin kabul edildiğini, hangilerinin değiştirildiğini ve nedenini kaydeder. Amaç review önerilerini körlemesine uygulamak değil, bilinçli ürün kararlarını korumaktır.

## Genel sonuç

Review sonucu: **GO WITH CHANGES**

Beş ana blocker'ın tamamı kabul edildi ve mimari dokümanlara işlendi. Diğer findings'lerin büyük bölümü kabul edildi; faz sadeleştirme ve bazı erteleme önerileri ürün tercihleri doğrultusunda değiştirildi.

## Ana blocker dispositions

| Bulgu | Karar | Uygulanan değişiklik |
|---|---|---|
| B1 — Tek VDS'de staging/production ve yıkıcı test izolasyonu | Kabul | Production VDS'de kalıcı staging yok; lansman öncesi VDS staging olabilir; sonrasında local/CI ephemeral test ortamları |
| B2 — Private admin TLS ve Docker/UFW | Kabul | `admin.orvynd.com` + private Caddy DNS-01; Tailscale-only bind; boot dependency; `DOCKER-USER`/nftables |
| B3 — SSH/firewall hardening'in geç fazda olması | Kabul | Baseline SSH/firewall/Tailscale hardening ilk fazlara çekildi; secret'lardan önce tamamlanır |
| B4 — Public/admin API aynı runtime | Kabul | Aynı kod tabanı, ayrı `api-public`/`api-admin` container, env, network, secret ve DB rolleri |
| B5 — Runtime MDX/RCE | Kabul | DB kaynaklı içerikte runtime MDX yok; Markdown/GFM + strict sanitize + allowlist directive |

## Kabul edilen diğer önemli değişiklikler

- Cloudflare/Caddy/Nest trusted proxy ve canonical client IP sözleşmesi
- Download redirect'te `302/307`, `Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow`
- SSRF redirect/DNS/IP kontrolleri; private, metadata, Docker ve Tailscale ağları
- GitHub delayed asset upload için re-poll ve manuel idempotent re-sync
- Webhook'un yalnızca tetikleyici olması; GitHub state reconciliation
- Published asset digest'i için webhook'tan bağımsız periyodik reconciliation
- Release state machine'de validation failure sonrası doğrudan review/publish yasağı ve açık transition allowlist'i
- Publish-time source validation'ın admin publish fazından önce tamamlanması
- ClamAV için VDS benchmark; yapısal JAR/ZIP kontrollerinin zorunlu kalması
- Audit log için DB-level append-only runtime rolleri
- TOTP seed envelope encryption ve recovery code hash
- `age` backup, VDS export retention, run/manifest-bound modem heartbeat ve 26 saatlik dead-man alarmı
- VDS tamamen düştüğünde çalışacak bağımsız external uptime ve dead-man alarmı
- Backup-read, heartbeat, escrow-read ve escrow-ack credential ayrımı; admin HTTP yerine restricted SSH forced-command
- Keenetic non-interactive SSH, checksum ve HTTPS/CA capability doğrulaması; desteklenmeyen capability için public HTTP fallback yasağı
- Kendi GitHub artifact'ları için encrypted escrow, offline decrypt, out-of-band exact-byte re-upload ve exact-digest recovery rebind
- Redis eviction politikasının BullMQ job key'lerini tahliye etmemesi
- Private Caddy için `caddy-dns/cloudflare` modüllü pinlenmiş özel image; DNS token'dan önce baseline SSH/host firewall, Docker/private-bind hardening ve eski workload izolasyonu
- `caddy-public` explicit public IP, `caddy-admin` explicit `<tailscale-ip>:443`; wildcard bind yasağı ve iki Caddy eşzamanlı/reboot testi
- Cloudflare DNS token için zone-scoped DNS edit; kayıt/challenge bazlı daraltma varsayılmaması
- Persistent media volume, raster re-encode, EXIF temizliği, SVG reddi ve media backup
- Retention purge worker'ı ve search/feedback cardinality limitleri
- Eksik release state transition'ları; archived download block ve `archived -> yanked`
- Provider ID/slug + sabit host şablonuyla URL üretimi
- Worker handler'larında runtime modül-state kontrolü
- Redirect hedeflerinde modül-state kontrolü
- Gerçek artifact/source download activation'ının Faz 51–54 validation/publish/immutability kontrollerine bağlanması; 34–37 fixture-only
- Launch aggregate site-search sayaçları ile Stage 2 gelişmiş search analytics/docs feedback ayrımı
- Changelog entry + locale translation modeli ve published-only locale yüzeyleri
- Tailscale outage için audit üreten lokal emergency CLI; DB kesintisinde root-only lokal journal
- Bütün admin hesaplarında zorunlu MFA
- Critical güvenlik bulgularının owner acceptance ile geçilememesi
- Support/legal giden e-postalarının provider ve SPF/DKIM/DMARC kapsamına alınması

## Değiştirilerek kabul edilen öneriler

| Review önerisi | Bizim kararımız |
|---|---|
| Launch fazlarını 15–20 milestone'a indir | Faz sayısı korunur; kalite kapıları applicable/conditional yapılır ve kanıt formatı hafifletilir |
| Blog'u Optional yap | Kabul edildi |
| Statik UI çevirilerini Git JSON'a al | Kabul edildi; dinamik çeviriler DB'de kalır |
| Lansmanda RBAC rol sayısını azalt | Lansman rolleri Owner/Admin/Editor/Release Manager/Viewer; Moderator/Support optional |
| Scheduled modül state'ini kaldır | Reddedildi; scheduled activation ürün gereksinimi |
| OpenAPI codegen'i tamamen ertele | Temel OpenAPI contract kalır; dış client codegen'i dış tüketici oluşunca |
| Docs feedback ve otomatik source-health daemon'ı ertele | Kabul edildi; publish-time source validation lansmanda kalır |
| DAST'ı her main build'de çalıştır | PR'da SAST/secret/dependency; DAST haftalık veya release candidate |
| Docs visual diff/zamanlanmış yayın ertele | Revision ve rollback kalır; gelişmiş visual diff ve scheduled docs ertelenebilir |
| ClamAV RAM tahmini | Kesin rakam kabul edilmedi; VDS'de ölçülecek |

## Giderilen doküman çelişkileri

1. **Blog sınıfı:** Optional; kapalı modül lifecycle testi changelog/test modülüyle yapılır.
2. **Mail zamanı:** Admin/support alert provider'ı lansmanda; public hesap e-postaları optional hesap modülüyle.
3. **Release state sayısı:** Bütün state'ler tek state machine'de birleştirildi.
4. **`unpublish`:** Ayrı state değil, `published -> review` aksiyonu.
5. **Published asset mutability:** Repository/version/tag/normalized filename/SHA-256 immutable; GitHub release/asset ID mutable locator ve yalnız owner onaylı exact-digest recovery rebind ile değişebilir. GitHub direct için detect-and-yank/revalidation; Stage 2 validated cache daha güçlü byte garantisi verir.
6. **Webhook/GitHub secret:** Webhook secret `api-public`; GitHub App private key yalnızca worker.
7. **Stage 1/Stage 2 artifact:** Stage 1 `validate -> delete`; Stage 2 `validate -> cache`.
8. **Eski workload monitoring:** Yalnızca geçiş dönemi; decommission sonrası kaldırılır.
9. **Dikey dilim/faz sırası:** Backup ve güvenlik erken fazlara alındı; dikey dilim numaralı roadmap ile hizalandı.
10. **Faz 20/37 ileri consumer testleri:** Search/sitemap/job consumer acceptance'ları ilgili sonraki fazlara dağıtıldı.
11. **Gerçek içerik sonrası test:** Private beta/real content fazına link, SEO, a11y ve XSS regresyonu eklendi.
12. **Locale fallback:** Yayımlanmamış locale public/indexable route, sitemap veya hreflang'a girmez.
13. **Docs canonical:** `latest`, aktif numaralı sürüm ve eski major politikası açıkça tanımlandı.
14. **Archived state:** Normal arşivde indirme kapalı; `yanked -> archived` blok/gerekçeyi korur, `archived -> yanked` mümkün, archived release yeniden publish edilemez.
15. **Immutable kapsamı:** Repository/version/tag/normalized filename/SHA-256 immutable; GitHub release/asset ID mutable locator. Publish/republish/scheduled publish ve recovery revalidation zorunlu.
16. **Heartbeat freshness:** Backup run ID, manifest creation time, package checksum ve manifest digest yeni restore point'e bağlandı; 26 saatlik deadline `creation_time + 26h`. Replay/eski/geç heartbeat freshness veya retention ilerletmez. External dead-man VDS kaybından bağımsızdır.
17. **Heartbeat transport:** Private admin HTTP yüzeyi yerine ayrı credential'lı restricted SSH forced-command seçildi; modem non-interactive SSH/checksum/HTTPS capability'si faz kapısı oldu.
18. **Artifact kurtarma:** Canonical GitHub kaybı için encrypted escrow, offline owner decrypt, out-of-band exact-byte re-upload ve exact-digest recovery rebind tanımlandı; farklı rebuild digest'i yeni sürüm gerektirir.
19. **Private Caddy portu:** `caddy-public` explicit public IP, `caddy-admin` explicit Tailscale IP kullanır; iki Caddy de wildcard bind etmez ve eşzamanlı/reboot testi gerekir.
20. **Gerçek download kapısı:** Faz 34–37 fixture-only; gerçek provider/artifact exposure Faz 51–54 sonrasına bağlandı.
21. **Search analytics:** Launch'ta privacy-preserving aggregate sayaçlar; gelişmiş search analytics UI/docs feedback Stage 2.
22. **Changelog i18n:** Locale-neutral entry + locale translation ve draft/review/published modeli eklendi; yalnız published translation locale yüzeylerine girer.
23. **Recovery locator:** GitHub re-upload yeni `release_id`/`asset_id` üretir. Immutable identity repository/version/tag/normalized filename/SHA-256 olarak tanımlandı; locator yalnız owner + MFA + audit + exact-digest rebind ile değişir.
24. **Reconciliation ayrımı:** Locator-only değişiklik `locator_changed` ve public source disable üretir, otomatik yank üretmez. Digest/identity değişikliği yank üretir; salt GitHub silme `missing` bırakır.
25. **Escrow transport:** Günlük backup'tan bağımsız `escrow-read`/`escrow-ack` forced-command ve credential'ları, argüman allowlist'i, pending-aware pull ve ack replay reddi tanımlandı.
26. **26 saat semantics:** Deadline heartbeat alım zamanından değil backup manifest `creation_time` değerinden hesaplanır; eski/geç paket dead-man'ı sıfırlamaz.
27. **Provider guarantee scope:** Detect-and-yank yalnız GitHub direct için yazıldı; CurseForge/Modrinth byte-level garanti kapsamı dışında bırakıldı.
28. **ACL/SSH dili:** Owner HTTPS + OpenSSH/deploy ve modem forced-command SSH erişimi ayrıldı; Tailscale SSH yerine klasik OpenSSH/`authorized_keys` seçildi.
29. **Proje arşivi:** Proje arşivi release state/download davranışını otomatik değiştirmez; güvenlik veya emeklilik kapanışı release bazında `yanked`/`archived` ile yapılır.

## Review sorularına verilen cevaplar

### 1. Admin domain ve TLS

`admin.orvynd.com` + private Caddy Cloudflare DNS-01. Hostname CT loglarında görünebilir; servis public açılmaz. WebAuthn RP ID `admin.orvynd.com` olarak sabitlendi.

### 2. Production sonrası staging

Lokal izole Compose ve CI ephemeral ortamlar. Gerçekten gerekirse geçici test VM'i. Production VDS'de kalıcı staging yok.

### 3. Lansmanda e-posta alerti

Brevo/Resend admin ve support alertleri için lansmanda kullanılabilir. Public kullanıcı doğrulama/parola e-postaları hesap modülü açıldığında aktive edilir.

### 4. Published GitHub asset değişirse

Immutable identity repository/version/tag/normalized filename/SHA-256'dır; GitHub release/asset ID mutable locator'dır. Locator-only değişiklikte source `locator_changed` olur ve owner onaylı exact-digest recovery rebind gerekir; otomatik yank olmaz. Digest/identity değişikliğinde source disable + release `yanked` + security/admin review uygulanır. Aynı sürüm altında yeni binary publish edilmez. GitHub direct için detection window belgelenir; Stage 2 cache validated byte garantisi sağlar.

### 5. Proje görselleri

VDS persistent media volume + modem yedeği. SVG reddi, magic byte, boyut/piksel limiti, EXIF temizliği ve WebP/AVIF re-encode.

## İkinci bağımsız review sonucu

İkinci bağımsız read-only inceleme; archived state, hardening/secret faz sırası, immutable garantisinin kapsamı, heartbeat freshness/transport, artifact kurtarma, private Caddy portu, gerçek download activation kapısı, search analytics sınıfı ve changelog i18n konularını yeniden açtı. Doğrulanan bulgular yukarıdaki kararlara ve ilgili dokümanlara işlendi.

## Üçüncü bağımsız review sonucu — Gemini ve Opus

Gemini ve Opus read-only incelemeleri iki ortak HIGH bulguda birleşti: GitHub re-upload sırasında provider locator'larının değişmesi ve public Caddy wildcard bind ederken private Caddy ile 443 çakışması. Her iki bulgu da doğrulandı. Ayrıca escrow ack transport'u, manifest creation-time freshness, eski workload izolasyon sırası, Cloudflare token kapsamı, ACL/SSH ifadesi, provider guarantee scope ve proje arşivi/release ilişkisi netleştirildi. Implementation başlatılmadı.

## Sonraki implementation review odağı

Implementation sırasında özellikle şunlar kanıtla doğrulanmalı:

- Runtime secret/DB role ayrımının gerçekten uygulanabilirliği
- Hardening gate sonrası explicit public/Tailscale bind, iki Caddy eşzamanlı/reboot boot ve DNS/WebAuthn akışı
- Cloudflare-only origin ve Docker firewall kuralları
- Webhook reconciliation, publish/republish revalidation, detection window ve locator-only recovery rebind
- Backup heartbeat creation-time deadline/replay, external dead-man, retention, escrow ack ve offline recovery senaryoları
- Keenetic capability doğrulaması ve restricted SSH forced-command sınırları
- Faz bağımlılıklarındaki kalan uygulama hataları
- Güvenlik kontrollerinin implementation yükü ve olası false positive'leri