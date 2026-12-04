# 02 — Sistem Mimarisi

## 1. Mimari karar

Orvynd **tek kod tabanlı modüler monolit** olarak geliştirilir. Public web, admin, public API, admin API ve worker ayrı deploy edilir. İş kuralları ve veri modeli ortaktır; runtime, secret ve DB yetkileri ayrıdır.

Bu karar mikroservis değildir. Amaç, public bir RCE/supply-chain açığının aynı process env'i veya admin runtime'ı üzerinden private alana geçmesini engellemektir.

## 2. Çalışma zamanı topolojisi

```text
                           Cloudflare
                               │
                      Public HTTP/HTTPS only
                               │
                         caddy-public
                         ┌─────┴──────┐
                         │            │
                    Next.js web    api-public
                                      │
                         Public modules + webhooks
                                      │
                         ┌────────────┼─────────────┐
                         │            │             │
                    PostgreSQL      Redis        Worker
                    public role    limited       private jobs
                                                   │
                                      GitHub/Brevo/provider APIs

Tailscale tailnet
       │
  caddy-admin (private TLS)
       │
       ├── admin Next.js
       └── api-admin
             ├── admin DB role
             ├── admin/MFA secrets
             └── private job enqueue

Modem backup client
       │
       └── Tailscale -> VDS read-only backup export + heartbeat
```

`api-public`, `api-admin` ve `worker` aynı repository'den build edilir fakat ayrı image command/entrypoint, container, environment ve secret seti kullanır.

## 3. Monorepo yapısı

```text
apps/
  web/                 # Public Next.js
  admin/               # Private Next.js admin
  api/                 # NestJS codebase
    public entry       # Yalnızca public modüller + webhook
    admin entry        # Yalnızca private admin modülleri
  worker/              # Queue consumers, scheduler, integrations

packages/
  core/                # Framework bağımsız iş kuralları ve tipler
  database/            # Drizzle schema, migrations, role grants
  contracts/           # OpenAPI contract ve generated types
  ui/                  # Orvynd design system primitives
  config/              # TS, lint, test, env validation
  content/             # Güvenli Markdown/GFM ve directive parser
  i18n/                # Git tabanlı ICU JSON mesajları

infra/
  compose/             # Base ve environment overlays
  caddy-public/        # Public routes
  caddy-admin/         # Private DNS-01 TLS; public route yok
  scripts/             # Reviewed operational scripts
  backup/              # Backup/restore runbooks and scripts

.github/
  workflows/           # CI, scans, image build, deploy approvals
```

Her Minecraft plugin/modu bu monoreponun içinde değildir; kendi GitHub reposunda yaşar.

## 4. Runtime sorumlulukları ve secret sınırları

| Runtime | Bootstrap edilenler | Verilmeyen secret/yetkiler |
|---|---|---|
| `web` | Public rendering, locale, SEO | Admin API, DB, GitHub App key, MFA key |
| `admin` | Private admin UI | Public webhook secret, GitHub App key |
| `api-public` | Public read/auth/download/webhook modülleri | Admin modülleri, MFA master key, GitHub App private key, provider write token'ları |
| `api-admin` | Admin identity, RBAC, content/release/settings modülleri | Public webhook endpoint'i, public internet listener |
| `worker` | GitHub sync, mail, media, validation, backup, scheduler | Public HTTP yüzeyi; yalnızca gerekli private health |

Ek kurallar:

- Public webhook HMAC secret'ı `api-public` tarafından kullanılır.
- GitHub App private key yalnızca `worker` tarafından kullanılır.
- `api-public`, admin route'larını “disabled controller” olarak bile yüklemez.
- `api-admin` public Caddy network'üne bağlanmaz.
- Worker'a gönderilen job payload'ları schema validation ve allowlist'ten geçer.
- Public API compromise olursa admin container'ın env/filesystem/network alanına doğrudan erişilmez.

## 5. NestJS modül composition

Ortak modüller:

- `ProjectsModule`
- `CompatibilityModule`
- `ReleasesModule`
- `DownloadSourcesModule`
- `DownloadsModule`
- `DocumentationModule`
- `ContentModule`
- `SearchModule`
- `SeoModule`
- `I18nModule`
- `FeatureModule`
- `SettingsModule`
- `AuditModule`
- `JobsModule`
- `HealthModule`

Yalnızca public composition:

- Public read controller'ları
- Public auth controller'ları; modül açıldığında
- Download redirect
- GitHub webhook receiver
- Public search endpoint'leri; feedback endpoint'leri yalnız Stage 2 modülü açıldığında

Yalnızca admin composition:

- `AdminIdentityModule`
- `AuthorizationModule`
- Admin content/release/settings controller'ları
- Backup/restore controls
- User/role/module management

Yalnızca worker:

- `GitHubAppModule`
- `MailModule` provider implementations
- Media processor
- Asset validator
- Retention/backup/source-health jobs

Modüller birbirinin tablosuna kontrolsüz yazmaz. Kritik akışlar application service ve transaction üzerinden yürür.

## 6. Private admin ve TLS

### Seçilen model

- Public hostname: yok
- Private URL: `https://admin.orvynd.com`
- WebAuthn RP ID: `admin.orvynd.com`
- Sertifika: Private Caddy + `caddy-dns/cloudflare` modüllü, pinlenmiş özel image ile DNS-01
- Private DNS: Tailscale split DNS veya AdGuard rewrite
- Listener: Yalnızca `<tailscale-ip>:443`; public interface/wildcard bind yok
- Public Caddy listener: Yalnızca `<public-ipv4>:80/443`; IPv6 etkinse explicit `<public-ipv6>`; wildcard bind yok
- Public Caddy route: yok

DNS-01 için public HTTP challenge gerekmez. Cloudflare API token private Caddy'ye verilir. Token zone-scoped DNS edit gerektirir; kayıt/challenge bazlı daraltılabildiği varsayılmaz. Bu nedenle yalnızca gerekli zone ile sınırlandırılır, private Caddy dışında kullanılmaz ve rotation runbook'una alınır. Sertifika public CA'dan alındığı için hostname Certificate Transparency kayıtlarında görünebilir; bu kabul edilmiştir. Private DNS kaydı veya CT kaydı servise public erişim sağlamaz.

### Boot ve bind güvenliği

- `caddy-public`, `<public-ipv4>:80:80` ve `<public-ipv4>:443:443` explicit binding kullanır; IPv6 etkinse yalnızca explicit `<public-ipv6>` adresleri eklenir.
- `caddy-admin`, `<tailscale-ip>:443:443` explicit binding kullanır. İki Caddy de wildcard (`0.0.0.0`/`::`) bind etmez.
- Public ve private 443'ün ayrı host IP'lerinde olduğu, iki container'ın aynı anda başladığı ve reboot sonrası başlama sırasından bağımsız ayağa kalktığı test edilir.
- Private Caddy `tailscaled.service` sonrasında başlar.
- Tailscale IP hazır değilse private listener başlamaz; wildcard fallback yapılmaz.
- Admin frontend ve API public host portuna publish edilmez.
- Tailscale ACL owner cihazlarına yalnız gerekli private Caddy HTTPS ve OpenSSH/deploy erişimini; modem backup kimliğine yalnız VDS SSH forced-command hedefini verir. Geniş tailnet erişimi verilmez.
- Tailscale SSH özelliği değil, klasik OpenSSH ve `authorized_keys` forced-command modeli kullanılır.
- Tailscale kesintisinde public HTTP admin fallback açılmaz.
- Acil `release yank` ve `module maintenance` işlemleri provider console üzerinden lokal, audit üreten CLI ile yapılır.

## 7. Public proxy ve client IP sözleşmesi

- Public origin yalnızca Cloudflare'den gelen HTTP/HTTPS trafiğini kabul edecek şekilde `DOCKER-USER`/nftables ile korunur.
- Caddy yalnızca Cloudflare IP aralıklarından gelen forwarding header'larına güvenir.
- `CF-Connecting-IP` ve `X-Forwarded-For` internetten gelen isteklerde doğrudan kabul edilmez; Caddy tarafından normalize/overwrite edilir.
- NestJS `trust proxy` yalnızca Caddy'nin private IP/network bilgisine güvenir.
- Direct-to-origin isteklerde client IP header'ları strip edilir.
- Rate limit, audit ve bot sınıflandırması aynı canonical client IP fonksiyonunu kullanır.
- Header spoofing ve direct-origin testleri güvenlik acceptance kriteridir.

Docker'ın publish edilen portları UFW kurallarını bypass edebilmesi nedeniyle yalnızca UFW'ye güvenilmez. İç servisler host portuna publish edilmez. `caddy-public` yalnız explicit public IP'lere, `caddy-admin` yalnız Tailscale IP'ye bind eder; zorunlu public portlar `DOCKER-USER` zincirinde ayrıca korunur.

## 8. API sınırları

Public route grupları:

```text
/api/v1/projects
/api/v1/releases
/api/v1/downloads
/api/v1/docs
/api/v1/search
/api/v1/changelog
/api/v1/auth/*              # yalnızca hesap modülü açıkken
/api/v1/webhooks/github     # public reachability, HMAC zorunlu
/api/v1/health/live
/api/v1/health/ready
```

Private admin API yalnızca private Caddy/Tailscale üzerinden erişilir. Public API'de benzer route bulunması admin runtime'ının public olduğu anlamına gelmez.

Browser session'larında:

- Token `localStorage` içinde tutulmaz.
- `HttpOnly + Secure + SameSite` cookie kullanılır.
- Public ve admin cookie/session alanları ayrıdır.
- CORS allowlist exact origin kullanır; credential ile wildcard kullanılmaz.
- Mutation'larda CSRF savunması uygulanır.
- Same-origin BFF/proxy tercih edilen yerlerde cookie Domain genişletilmez.

## 9. Önemli request akışları

### 9.1 Public sayfa

1. Caddy isteği web uygulamasına yönlendirir.
2. Locale ve route doğrulanır.
3. Yalnızca yayımlanmış locale içeriği public/indexable olur.
4. Web, API/application read modelinden veriyi alır.
5. Modül ve yayın durumu kontrol edilir.
6. Cache key locale + modül + içerik revizyonunu içerir.
7. SEO metadata ve structured data üretilir.

### 9.2 Dış kaynağa indirme

1. Kullanıcı proje/sürüm/source seçer.
2. Server release ve source kaydını doğrular.
3. Source published, healthy ve izinli olmalıdır.
4. Redis aggregate sayaç artırılır; tıklama başına job oluşturulmaz.
5. Provider ID/slug'dan sabit host şablonuyla hedef üretilir.
6. Response `302/307`, `Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow` döner.
7. Rastgele query URL'si kabul edilmez.

### 9.3 GitHub release senkronizasyonu

1. `api-public` raw body ve HMAC signature doğrular.
2. Delivery ID unique constraint ile dedupe edilir.
3. Hızlı acknowledgement sonrası minimal event queue'ya alınır.
4. Worker GitHub API'den güncel release/asset state'ini çeker.
5. Webhook yalnızca tetikleyicidir; canlı provider state'i source of truth'tur.
6. Repository/installation allowlist ve asset mapping doğrulanır.
7. Gecikmeli asset upload için re-poll ve manuel idempotent re-sync desteklenir.
8. Orvynd release taslağı oluşturulur/güncellenir.
9. Asset private quarantine'e indirilir ve validate edilir.
10. Admin onayıyla publish transaction çalışır.
11. Cache/sitemap/RSS/search/bildirim işleri outbox ile idempotent yürütülür.

### 9.4 Orvynd cache — Stage 2

1. Request asset ID ve release üzerinden çözülür.
2. Hazır/public cache varsa Caddy/internal handoff ile sunulur.
3. Miss durumunda kontrollü GitHub fetch veya GitHub direct fallback kullanılır.
4. Dosya quarantine -> validation -> public cache state machine'inden geçer.
5. TTL/LRU eviction ve blocked/yanked purge uygulanır.

## 10. Cache ve invalidation sözleşmesi

| Katman | Sorumluluk | Invalidation |
|---|---|---|
| PostgreSQL | Kalıcı yayın/modül/release state | Transaction + outbox |
| Redis | Queue, kısa ömürlü cache ve aggregate sayaç | Key prefix/ACL, bounded memory |
| Next.js | Public render/route cache | Tag/path revalidation, revision key |
| Cloudflare | Static asset/CDN; HTML varsayılan public cache değil | Purge yalnızca gerçekten kullanılan cache için |
| Download redirect | Cache yok | Her request DB/source state kontrolü |

Kurallar:

- Redis `maxmemory-policy`, BullMQ job key'lerini tahliye edebilecek şekilde ayarlanmaz; başlangıçta `noeviction`, bounded cache/counter key'leri ve memory alarmı kullanılır. Bellek baskısında cache/upload yazıları durdurulur.
- DB commit sonrası invalidation outbox ile retry edilir.
- Invalidation hatası DB publish'i geri almaz; `invalidation_pending` operasyon durumu ve alarm üretir.
- `yank` önce DB'de download/source state'ini kapatır; public download endpoint her zaman güncel state'i kontrol ettiği için stale sayfa dosyaya erişim sağlamaz.
- Modül disable işlemi route, search, sitemap, RSS, redirect ve worker handler'larını etkiler.
- Worker handler'ları iş başlarken modül state'ini yeniden okur.
- Cloudflare'de `/api/v1/downloads/*` için cache bypass kullanılır.

## 11. Ortamlar ve staging

### Local

- İzole Compose dependencies
- Fake/sandbox provider'lar
- Production secret'ı yok
- Geliştirici testleri ve unit/integration/E2E

### Ephemeral CI/staging

- PR/main için geçici test environment
- Yıkıcı, DAST, fuzz ve yük testleri burada
- Production verisi ve secret'ı yok
- Test sonrası kaynaklar yok edilir

### Lansman öncesi VDS staging

- Eski workload kaldırıldıktan sonra production'a kadar VDS staging olarak kullanılabilir.
- Public indexing ve erişim korumalıdır.
- Production secret'ları kullanılmaz.
- Lansmanda production'a kontrollü geçiş yapılır.

### Production VDS

- Kalıcı ikinci staging stack'i çalıştırılmaz.
- Yalnızca zararsız smoke/security kontrolleri yapılır.
- Riskli testler lokal/CI ephemeral ortamına taşınır.

## 12. Mimari karar kayıtları

| ADR | Karar | Gerekçe |
|---|---|---|
| ADR-001 | Tek kod tabanlı modüler monolit | Düşük operasyon yükü, açık modül sınırları |
| ADR-002 | `api-public`/`api-admin`/worker runtime ayrımı | Secret, RCE ve yetki izolasyonu |
| ADR-003 | Ayrı private admin ve Tailscale-only erişim | Public admin yüzeyi oluşturmamak |
| ADR-004 | Private Caddy DNS-01 TLS | Public listener olmadan güvenilir HTTPS/WebAuthn |
| ADR-005 | PostgreSQL source of truth | Transaction, revision ve audit |
| ADR-006 | Redis queue/cache/counter; source of truth değil | Kalıcı veri riskini azaltmak |
| ADR-007 | GitHub canonical artifact | Kalıcı VDS artifact ihtiyacını azaltmak |
| ADR-008 | CurseForge-first UX | Teknik olmayan kullanıcıya tanıdık kaynak |
| ADR-009 | Runtime MDX yok | SSR expression/RCE riskini kaldırmak |
| ADR-010 | Git UI i18n + DB dynamic i18n | Versiyonlama ve çeviri yönetimini ayırmak |
| ADR-011 | A/B testing yok | Düşük başlangıç trafiği ve gereksiz karmaşa |
| ADR-012 | Provider abstraction | Mail/storage/distribution değişim maliyeti |
| ADR-013 | Production VDS'de kalıcı staging yok | RAM/disk/kernel izolasyonu |
| ADR-014 | Orvynd metadata/digest immutable; upstream detect-and-yank | Supply-chain riskini azaltmak; publish/republish revalidation ve detection window |

## 13. İleride ölçekleme

İhtiyaç doğarsa sırasıyla:

1. Worker concurrency ve ayrı worker container'ları
2. Search index'in ayrılması
3. Asset validation/log analyzer işlerinin ayrı servise taşınması
4. Object storage ve CDN
5. Managed PostgreSQL veya ayrı database host
6. Public web'in Vercel/başka platforma taşınması
7. Yalnızca ölçülmüş darboğaz olan modülün servisleştirilmesi

Bunlar bugünkü acceptance kriteri değildir.