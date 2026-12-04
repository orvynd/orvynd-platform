# 08 — Ayrıntılı Faz Yol Haritası

## Okuma kuralları

- Her faz tek bir bağımsız ve doğrulanabilir sonuç üretir.
- Her faz, [test stratejisindeki](./07-test-strategy.md) **kendisine applicable** kalite kapılarını geçer.
- **Launch:** İlk public lansman için gerekli.
- **Stage 2:** Çekirdek sonrasında yapılabilir; lansmanı bloklamaz.
- **Optional:** İlgili modül aktive edilmeden önce tamamlanır.
- Erken fazların ortamı local/CI ephemeral olabilir; production deployment pipeline'ı beklenmez.
- Gerçek production verisi backup/restore temeli tamamlanmadan “korunuyor” sayılmaz.

---

## A. Temel, güvenlik ve altyapı

| Faz | Sonuç | Minimum kabul/test | Sınıf |
|---:|---|---|---|
| 00 | Doküman ve review karar baseline'ı | Bütün kararlar, kapsam dışı maddeler ve review dispositions tutarlı | Launch |
| 01 | VDS/eski workload envanteri, backup capability ve decommission planı | Container/compose/volume/network/image/port listesi; saklanacak veri onayı; Keenetic model/firmware, Tailscale, non-interactive SSH/`scp`, scheduler, checksum, HTTPS/CA client ve USB capability kontrolü; salt okunur envanter | Launch |
| 02 | Monorepo ve package boundaries | Temiz kurulum/build/lint/typecheck; public/admin/worker dependency sınırları | Launch |
| 03 | CI kalite kapıları | Bozuk test/type/lint PR'ı bloklar; lockfile ve cache doğrulaması | Launch |
| 04 | Threat model ve güvenlik ADR'leri | Runtime split, TLS, Markdown, staging, secret ve incident kararları review edildi | Launch |
| 05 | Tailscale ve baseline SSH/host firewall hardening | Non-root sudo/deploy key, root/password kapatma, provider console testi, baseline firewall; yalnızca kısa ömürlü Tailscale bootstrap credential'ı; kalıcı production secret'ı yok | Launch |
| 06 | Docker port hardening, private DNS ve admin TLS | Önce `DOCKER-USER`, explicit public IP + `<tailscale-ip>:443`, iki Caddy eşzamanlı/reboot testi ve eski workload izolasyonu; sonra zone-scoped Cloudflare DNS token/private Caddy DNS-01; WebAuthn RP ID | Launch |
| 07 | Eski workload'un kontrollü decommission'ı | Yalnızca onaylı kaynaklar kaldırıldı; toplu prune yok; disk/port/container doğrulandı | Launch |
| 08 | İzole PostgreSQL ve Redis | Ayrı network/volume; host port yok; memory/health/log rotation testleri | Launch |
| 09 | Public/admin/worker runtime ayrımı | Ayrı entrypoint/container/env/network; public runtime admin module/secret yüklemiyor | Launch |
| 10 | DB rolleri, config validation ve migration temeli | Migration/public/admin/worker rolleri; eksik env fail-fast; fresh/upgrade migration | Launch |
| 11 | Orvynd design token ve UI primitives | Dark/light token, focus, form, dialog; visual ve axe testleri | Launch |
| 12 | Public web shell | Responsive header/footer/navigation; temel E2E, 404 ve trusted proxy davranışı | Launch |
| 13 | Private admin shell | Tailscale dışı route yok; public Host header/direct port negatif testleri | Launch |
| 14 | Git tabanlı ICU i18n ve locale routing | EN/TR, fallback, pluralization, missing key, unpublished locale route/alternate testi; sitemap consumer'ı Faz 45 | Launch |
| 15 | Teknik SEO temeli | Metadata, canonical, robots, locale alternate ve noindex testleri | Launch |
| 16 | Feature flag/modül çekirdeği | enabled/disabled/maintenance/scheduled, basit dependency ve cache key testleri | Launch |
| 17 | Private admin authentication + MFA | Passkey/TOTP, encrypted seed, recovery hash, session rotation, brute-force/lockout | Launch |
| 18 | RBAC ve permission guard'ları | Lansman rolleri, IDOR, forced browsing, object-level auth; optional rol altyapısı | Launch |
| 19 | DB-level append-only audit log | Kritik olay, correlation ID, redaction; runtime rol UPDATE/DELETE denemesi DB'de reddedilir | Launch |
| 20 | Admin modül yöneticisi — mevcut yüzeyler | Enable/disable/maintenance/scheduled; route/API/guard/cache etkileri; ileri consumer'lar ilgili fazda | Launch |
| 21 | Job, scheduler, outbox ve retention purge | Retry/backoff/idempotency/dead-letter; batch retention; in-flight module-state kontrolü | Launch |
| 22 | Observability ve ilk alarm kanalları | Health/metrics/structured log/redaction; admin dashboard, Discord ve VDS'den bağımsız external uptime alarmı | Launch |
| 23 | Mail provider foundation | Brevo/Resend contract, admin/support alert, locale template, kota ve failure testleri | Launch |
| 24 | Backup/restore foundation ve escrow transport | `age`, ayrı backup/heartbeat/escrow-read/escrow-ack credential'ları, manifest creation-time deadline, VDS dışı dead-man, 10 nokta rotation, izole DB restore; encrypted artifact escrow storage/transport/capacity foundation | Launch |

## B. Proje, sürüm ve public içerik

| Faz | Sonuç | Minimum kabul/test | Sınıf |
|---:|---|---|---|
| 25 | Project schema ve application API | CRUD validation, slug uniqueness, archive/soft delete ve auth testleri; proje arşivinin release state/download davranışını otomatik değiştirmemesi | Launch |
| 26 | Admin proje yönetimi | Draft/publish/archive, linkler, revision ve audit E2E | Launch |
| 27 | Persistent medya pipeline'ı | Quarantine, SVG/polyglot/pixel flood reddi, Sharp re-encode, media volume ve backup | Launch |
| 28 | Public proje kataloğu | Tür/platform/sürüm filtreleri, pagination, empty state ve mobil test | Launch |
| 29 | Public proje detayı | İşlenmiş galeri, link, lisans, dependency ve SEO; bozuk/eksik veri davranışı | Launch |
| 30 | Uyumluluk ve dependency motoru | Minecraft range, loader, Java, tested/expected/unsupported testleri | Launch |
| 31 | Release schema ve state machine | Bütün state/transition'lar; immutable repository/version/tag/filename/digest kimliği; mutable provider locator; ilk publish sonrası identity kilidi; archived download kapalı; `archived -> yanked` | Launch |
| 32 | Manuel release yönetimi | Asset/source metadata, review checklist, validation failure ve audit | Launch |
| 33 | Public release ve proje changelog'u | Stable/beta filtreleri, migration uyarısı, unpublish/yank/archive davranışı; changelog translation publish ve locale/RSS filtreleri | Launch |
| 34 | Distribution source mapping | Provider ID/slug, sabit host şablonları, fixture/sandbox CurseForge/GitHub/Modrinth validation; gerçek download activation 51–54 sonrası | Launch |
| 35 | Download chooser ve güvenli redirect | Fixture provider ile CurseForge öncelik, GitHub direct, Modrinth; 302/307, no-store, noindex, open-redirect testleri; 51–54 öncesi gerçek source/artifact yok | Launch |
| 36 | Aggregate download intent sayaçları | Redis HINCRBY, idempotent flush, bot/admin filtreleme, bounded cardinality | Launch |
| 37 | Publish transaction ve outbox/invalidation | DB commit sonrası retry, `invalidation_pending`, yank fail-closed; mevcut consumer'lar | Launch |
| 38 | Docs space ve version modeli | `latest`, major/minor, eski sürüm izolasyonu ve published locale fallback | Launch |
| 39 | Güvenli Markdown docs editörü ve revision | GFM/allowlist directive, raw HTML/MDX expression reddi, revision restore | Launch |
| 40 | Public docs renderer ve canonical | Anchor/kod/kopyalama, eski sürüm uyarısı, `latest`/numaralı canonical ve mobil E2E | Launch |
| 41 | Docs arama | Locale/version/project filtreleri; draft/private/unpublished locale sızıntısı yok | Launch |
| 42 | Global arama ve search invalidation consumer | Proje/docs/changelog; yalnız published changelog translation; disabled modül çıkarımı; launch aggregate sonuçsuz sayaçları; injection/outbox testleri | Launch |
| 43 | Docs feedback ve gelişmiş search analytics | Faydalı/faydasız, gelişmiş sorgu kırılımı/UI, truncation, cardinality ve retention | Stage 2 |
| 44 | Gelişmiş SEO metadata/schema | Organization, SoftwareApplication, TechArticle, Breadcrumb doğrulaması | Launch |
| 45 | Sitemap index, RSS, robots ve redirect consumer | Locale/modül bazlı çıktı; disabled/draft/yanked/archived/redirect hedef testleri; yalnız published changelog translation | Launch |
| 46 | Blog modülü — varsayılan kapalı | Draft/schedule/publish/revision; açıkken sitemap/RSS consumer'ları, kapalıyken route/API/search/sitemap temiz | Optional |
| 47 | About, Support ve Legal | Privacy/Terms/DMCA, support/legal mail akışı, SSS, security.txt/vulnerability disclosure, locale ve sitemap/SEO kontrolleri | Launch |

## C. GitHub release ve dağıtım otomasyonu

| Faz | Sonuç | Minimum kabul/test | Sınıf |
|---:|---|---|---|
| 48 | GitHub App ve seçili repo erişimi | Least privilege, installation allowlist, private key yalnızca worker, redaction | Launch |
| 49 | İmzalı webhook ingestion ve reconciliation | Raw-body HMAC, replay/duplicate/old delivery, wrong repo, provider-state reconciliation | Launch |
| 50 | GitHub release -> Orvynd draft sync | Tag/version mapping, sanitized notes, idempotency, delayed asset re-poll/manuel re-sync | Launch |
| 51 | Asset quarantine ve validation | Boyut/MIME/magic/checksum/zip-slip/bomb/yapısal parser; ClamAV RAM benchmark | Launch |
| 52 | Publish-time source validation | CurseForge/GitHub/Modrinth hedef/ID kontrolü, redirect allowlist, broken source engeli | Launch |
| 53 | Admin review, approval ve publish | Diff/checklist, RBAC, audit, provider timeout ve transaction testleri; source validation geçmeden publish yok | Launch |
| 54 | Release edit/delete/yank/archive, immutability ve escrow recovery | GitHub delete history silmez/source `missing`; locator-only değişiklikte yank yok; digest değişimi yank/review; 15 dk reconciliation; publish/republish revalidation; offline decrypt + out-of-band upload + exact-digest recovery rebind | Launch |
| 55 | Public checksum ve provenance bilgisi | Doğru digest, kopyalama UI, attestation varsa gösterim, değişen asset uyarısı | Launch |
| 56 | Geçici Orvynd download cache | TTL/LRU/kota, quarantine, miss fallback, aktif dosya silme, immediate yank purge, recovery rebind/locator değişiminde eski cache purge | Stage 2 |

## D. Production readiness ve lansman

| Faz | Sonuç | Minimum kabul/test | Sınıf |
|---:|---|---|---|
| 57 | Production deployment pipeline | Immutable image, approval, migration backup, health, smoke ve rollback provası; iki Caddy explicit bind/eşzamanlı boot/reboot doğrulaması | Launch |
| 58 | Performans ve yük doğrulaması | Web/API/search/download hedefleri, worker izolasyonu, OOM/headroom; prod+staging yok | Launch |
| 59 | Erişilebilirlik ve responsive QA | WCAG 2.2 AA kritik akışlar, klavye, screen reader, reduced motion | Launch |
| 60 | Kapsamlı güvenlik assessment | SAST/DAST/dependency/container/secret, runtime isolation ve manuel abuse-case regresyonu | Launch |
| 61 | Disaster recovery game day | Temiz environment'a DB/config/media restore, offline escrow decrypt, out-of-band exact-byte re-upload/recovery rebind, RPO/RTO, VDS dışı dead-man ve runbook | Launch |
| 62 | Private beta ve gerçek içerik regresyonu | Gerçek proje/release/docs; link, SEO/schema, a11y, XSS ve provider E2E | Launch |
| 63 | Public launch | DNS/TLS/SEO/smoke/backup/rollback/incident kontrolleri ve owner onayı | Launch |
| 64 | 24 saat/7 gün/30 gün review | Hata, CWV, index, disk, queue, mail, heartbeat ve kullanıcı geri bildirimi | Launch |

## E. Public hesaplar — modül açılmadan önce

| Faz | Sonuç | Minimum kabul/test | Sınıf |
|---:|---|---|---|
| 65 | Public identity schema ve kayıt feature flag'leri | Public/admin ayrımı, provider flag, kayıt kapalıyken login davranışı | Optional |
| 66 | E-posta/parola ve doğrulama | Argon2id, token hash/expiry/replay, enumeration ve rate-limit testleri | Optional |
| 67 | Parola sıfırlama ve session yönetimi | Reset replay, session rotation/revoke, cookie ve CSRF testleri | Optional |
| 68 | Discord OAuth | State/nonce/PKCE, callback allowlist, cancel/error/replay testleri | Optional |
| 69 | Google OAuth | Aynı güvenlik contract'ı; provider outage ve unverified email davranışı | Optional |
| 70 | Hesap ayarları ve açık account linking | Otomatik merge yok, re-auth, unlink/son giriş yöntemi ve audit | Optional |

## F. Genişleme modülleri

| Faz | Sonuç | Minimum kabul/test | Sınıf |
|---:|---|---|---|
| 71 | CurseForge/Modrinth metadata otomasyonu | API izinleri, rate limit, mapping, şartlara uyum ve manuel fallback | Optional |
| 72 | Otomatik source-health daemon | Timeout/429/500, redirect değişimi, SSRF allowlist, source disable ve alert | Optional |
| 73 | Public roadmap ve öneri/oy modülü | Moderasyon, abuse/rate limit, oy bütünlüğü ve modül lifecycle | Optional |
| 74 | Showcase/sunucu vitrini | Submission moderation, URL güvenliği, spam ve yayın onayı | Optional |
| 75 | Bildirimler ve subscriptions | Gerekli doğrulama, unsubscribe, quota ve preferences | Optional |
| 76 | Developer portal/API anahtarları | Scoped key, rotation, rate limit, JavaDoc/Maven/Gradle ve audit | Optional |
| 77 | Config generator | Schema-driven validation, secret alanı uyarısı, indirilebilir YAML/JSON | Optional |
| 78 | Kural tabanlı log analyzer | Sandbox parser, boyut limiti, PII/token maskeleme, zip-bomb ve timeout | Optional |

## Kritik faz bağımlılıkları

- 05 sırasında yalnızca kısa ömürlü/tagged Tailscale bootstrap credential'ı kullanılır. Kalıcı application/production secret'ı veya gerçek kullanıcı verisi; 05 baseline SSH/host firewall, 06'nın explicit public/Tailscale bind/iki Caddy testi ve eski workload izolasyonu tamamlanmadan VDS'ye konmaz. Zone-scoped Cloudflare DNS token ancak bu gate'ler sonrası 06'da private Caddy'ye verilir.
- 09–10 tamamlanmadan public/admin API tek runtime veya ortak DB owner rolüyle çalışmaz.
- 17–19 tamamlanmadan privileged admin mutation'ları açılmaz.
- 24 tamamlanmadan production verisi “korunuyor” sayılmaz; 27'de media backup eklenir. Keenetic non-interactive SSH, checksum ve HTTPS/CA capability'si doğrulanmadan modem pull/heartbeat/dead-man başarılı kabul edilmez; public HTTP fallback yoktur.
- Escrow storage/transport ve `escrow-read`/`escrow-ack` 24'te, release publish/recovery entegrasyonu ve exact-digest locator rebind 54'te, offline decrypt/out-of-band upload/exact-byte DR provası 61'de tamamlanır.
- İlk publish sonrası immutable artifact identity korunur; GitHub release/asset ID yalnız exact-digest doğrulamalı owner recovery rebind ile değişir.
- 20'nin search/sitemap/job consumer acceptance'ları ilgili 21, 42 ve 45. fazlarda tamamlanır.
- 34–37 fixture/fake provider ve sentetik artifact ile tamamlanır; 51–54 tamamlanmadan hiçbir gerçek artifact/source download public aktive edilmez. 34–37'nin chooser/redirect kodu tek başına activation onayı değildir.
- 37'nin search/sitemap invalidation acceptance'ları 42 ve 45. fazlarda tamamlanır.
- 45'in Blog ve Legal sitemap consumer acceptance'ları ilgili 46 ve 47. fazlarda tamamlanır.
- 39'daki içerik pipeline'ı runtime MDX kabul etmez; docs/blog/release notes/changelog aynı güvenli parser'ı kullanır.
- 48–54 tamamlanmadan GitHub kaynaklı publish akışı açılmaz; en fazla draft sync kullanılır. Hiçbir release admin onayı olmadan publish olmaz.
- 56 tamamlanmadan Orvynd cache seçeneği görünmez.
- 62'deki gerçek içerik regresyonu tamamlanmadan public launch yapılmaz.
- Optional modüller kendi fazları ve güvenlik testleri tamamlanmadan feature flag ile bile public açılmaz.

## İlk uygulanacak dikey dilim

İlk çalışan uçtan uca dilim:

```text
Monorepo ve CI
→ Tailscale + baseline SSH/firewall
→ Explicit public/Tailscale bind + private admin TLS + eski workload izolasyonu
→ Eski workload decommission
→ İzole DB/Redis ve runtime ayrımı
→ Private admin login/MFA/RBAC/audit
→ Backup/restore foundation
→ Proje + medya + uyumluluk
→ Release metadata
→ Public proje sayfası
→ Fixture tabanlı CurseForge/GitHub download chooser
→ Güvenli docs/changelog ve published translation filtreleri
→ GitHub draft sync
→ Source validation + admin review/publish + immutability
→ Production readiness ve gerçek içerik regresyonu
```

Bu dilim tamamlanmadan blog, hesaplar, showcase veya diğer genişleme modüllerine geçilmez.