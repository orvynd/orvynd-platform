# 05 — Altyapı, Deployment ve Operasyon

## 1. Başlangıç altyapısı

| Bileşen | Plan |
|---|---|
| VDS | 4 vCPU / ~8 GB RAM / 60 GB disk |
| OS | Ubuntu 24.04 LTS |
| Container | Docker + Docker Compose |
| Public proxy | `caddy-public`; yalnızca public 80/443 |
| Private proxy | `caddy-admin`; Cloudflare DNS-01, yalnızca Tailscale |
| Public web | Next.js container |
| Admin | Ayrı Next.js container; private network/Tailscale |
| Public API | `api-public`; public composition |
| Admin API | `api-admin`; private composition |
| Worker | Ayrı container/process |
| Database | Yeni platforma özel PostgreSQL container/volume |
| Queue/cache/counter | Yeni platforma özel Redis |
| Registry | GHCR |
| CI | GitHub Actions |
| Private access | Tailscale |
| Public DNS/CDN | Cloudflare |
| Backup target | Keenetic USB ext4; Tailscale üzerinden modem pull |

## 2. Eski workload'un kontrollü decommission'ı

Eski `orvynd-staging` stack'i owner onayıyla kaldırılabilir. Bu, implementation sırasında kontrolsüz silme yapılacağı anlamına gelmez.

Sıra:

1. Container, compose dosyası, volume, network, image, hostname ve port envanteri.
2. Saklanması gereken veri için son owner onayı.
3. Gerekirse yedek ve okunabilirlik doğrulaması.
4. Tailscale ve baseline SSH/firewall erişiminin doğrulanması.
5. Yalnızca envanterde adı geçen eski kaynakların durdurulup kaldırılması.
6. Kapsamı belirsiz `docker system prune -a --volumes` kullanılmaması.
7. Disk, açık port ve çalışan container doğrulaması.

Yeni platform eski container, volume, network, PostgreSQL veya Redis'i yeniden kullanmaz.

## 3. Network bölgeleri

### Public

- `caddy-public` 80/443
- Public web ve public API route'ları
- Webhook endpoint'leri signature ve rate limit arkasında
- Origin erişimi Cloudflare IP aralıklarına kısıtlanır

### Private application

- Web/API/worker/PostgreSQL/Redis container network'leri
- PostgreSQL ve Redis host portuna publish edilmez
- `api-public` admin network'üne erişemez
- `api-admin` public Caddy network'üne bağlı değildir

### Tailnet

- `caddy-admin` ve admin frontend
- `api-admin`
- SSH/deployment
- Backup export ve heartbeat
- Monitoring erişimi

### Storage

- Private quarantine
- Persistent media
- Temporary public cache
- PostgreSQL volume
- Backup staging/export

## 4. Docker ve firewall

- İç servisler `ports:` ile `0.0.0.0` veya `::` üzerinde publish edilmez.
- Public host portları yalnızca `caddy-public` için 80/443'tür. Tek istisna `caddy-admin`'in `<tailscale-ip>:443` binding'idir; public interface binding'i değildir.
- `caddy-public`, Compose'da `<public-ipv4>:80:80` ve `<public-ipv4>:443:443` explicit binding kullanır. IPv6 etkinse yalnız explicit `<public-ipv6>` adresleri eklenir; wildcard bind yoktur.
- `caddy-admin`, Compose'da `<tailscale-ip>:443:443` veya eşdeğer explicit host binding ile tanımlanır; wildcard bind/fallback yoktur.
- Public ve private 443'ün farklı host IP'lerinde olduğu, iki Caddy'nin aynı anda başladığı ve reboot sonrası başlama sırasından bağımsız ayağa kalktığı test edilir.
- Tailscale ACL ve host firewall/nftables, admin HTTPS'i yalnızca owner cihazlarına açar; Docker publish davranışı ayrıca test edilir.
- Zorunlu public portlar `DOCKER-USER`/nftables zincirinde korunur.
- Cloudflare-only origin politikası UFW'ye bırakılmaz.
- Private Caddy yalnızca Tailscale IP'ye bind olur.
- Tailscale IP yoksa private Caddy başlamaz; wildcard bind fallback yoktur.
- Container network'leri public/admin/data olarak ayrılır.
- Dışarıdan `nmap`, direct-origin ve spoofed-header testleri yapılır.

## 5. Resource başlangıç bütçesi

Bunlar başlangıç hedefleridir; load test sonrası ayarlanır.

| Servis | Bellek hedefi/limiti |
|---|---:|
| Public web | 512 MB |
| Admin web | 384 MB |
| `api-public` | 512 MB |
| `api-admin` | 384 MB |
| Worker | 768 MB |
| PostgreSQL | 1 GB |
| Redis | 256 MB |
| Public + private Caddy | 192 MB |
| AV tarama | On-demand; benchmark sonrası, yaklaşık 1 GB tavan adayı |

Kurallar:

- Production VDS'de ikinci kalıcı staging stack'i çalıştırılmaz.
- Worker ve AV taraması concurrency sınırı kullanır.
- Build işlemi production container'ları üzerinde yapılmaz.
- Node ve PostgreSQL memory ayarları container limitleriyle uyumlu olur.
- OOM kill ve restart sayıları izlenir.
- Host/OS ve beklenmeyen workload için headroom bırakılır.
- ClamAV 1 GB'a sığmazsa CI/structural validation/on-demand model kullanılır.

## 6. Private admin TLS ve Tailscale rollout

1. **Faz 05:** VDS'ye Tailscale kurulur ve tagged server olarak eklenir; yalnızca kısa ömürlü bootstrap credential'ı kullanılır.
2. **Faz 05:** Owner cihazı ile private connectivity, non-root sudo/deploy key, provider console ve baseline SSH/host firewall doğrulanır.
3. **Faz 06 ilk gate:** `DOCKER-USER`/nftables, `caddy-public` explicit public IP ve `caddy-admin` explicit Tailscale IP binding uygulanır; secret gerektirmeyen test config'iyle wildcard/public bind/direct-origin negatif testleri geçilir.
4. **Faz 06 ilk gate:** İki Caddy aynı anda ve reboot sonrası başlama sırasından bağımsız başlatılır; `admin.orvynd.com` private DNS/rewrite tanımlanır ve public admin route bulunmadığı dışarıdan doğrulanır.
5. **Faz 06 secret gate:** Baseline SSH/host firewall, Docker/private-bind hardening ve eski workload'un public ingress/host ayrıcalığının kaldırılması veya izolasyonu tamamlanır. Eski veri silme/decommission Faz 07'de owner onayıyla yapılır.
6. Cloudflare DNS token yalnızca gerekli zone ile sınırlı private Caddy'ye verilir. Token zone-scoped DNS edit gerektirir; kayıt/challenge bazlı daraltılabildiği varsayılmaz.
7. Private Caddy, `caddy-dns/cloudflare` modülü önceden eklenmiş, pinlenmiş özel image ile DNS-01 sertifikası alır; standart Caddy image'ında bu modülün bulunduğu varsayılmaz.
8. Private Caddy `tailscaled` ve Tailscale IP sonrasında başlar.
9. Admin frontend/API private network'e alınır.
10. Tailscale ACL owner cihazlarına yalnız gerekli HTTPS/OpenSSH erişimini, modem backup kimliğine yalnız VDS SSH forced-command hedefini verir; geniş tailnet erişimi verilmez.
11. Public admin route'unun bulunmadığı dışarıdan tekrar test edilir.
12. WebAuthn RP ID/origin `admin.orvynd.com` olarak doğrulanır.

Tailscale kesintisinde public admin fallback açılmaz. Acil işlemler provider console üzerindeki lokal CLI ile yapılır.

## 7. Cloudflare ve public routing

- Public DNS kayıtları Cloudflare proxy arkasında olabilir.
- Admin public proxy/route olarak oluşturulmaz.
- Origin public HTTP/HTTPS erişimi Cloudflare IP aralıklarına kısıtlanır.
- Cloudflare IP aralıkları version-controlled config ile periyodik güncellenir; eski aralık veya direct-origin erişimi deploy/dış testte doğrulanır.
- Caddy yalnızca Cloudflare kaynaklı forwarding header'larına güvenir.
- Direct-origin isteklerinde client IP header'ları strip edilir.
- Cloudflare API token yalnız gerekli zone ile sınırlı DNS edit kullanır; kayıt/challenge bazlı daraltılabildiği varsayılmaz ve private Caddy dışında kullanılmaz.
- Webhook route'u WAF/body/timeout ayarlarıyla signature doğrulamasını bozmaz.
- `/api/v1/downloads/*` için cache bypass uygulanır.
- Public download redirect response'u `302/307 + no-store + noindex` taşır.
- Upload/download timeout ve body limitleri route bazında ayarlanır.

## 8. Storage ve disk politikası

### Kalıcı

- PostgreSQL data
- Persistent media volume ve varyantları
- Uygulama config ve secret referansları
- Docs/release metadata
- Audit ve operasyon kayıtları

### Geçici

- Upload/quarantine
- Temporary download cache
- Build/deploy temp
- Backup staging/export
- Log rotation

### Kotalar

- Disk kullanımı %70 ve %85 eşiklerinde uyarı
- %90 üzerinde kontrollü upload/cache durdurma
- Cache için ayrı global kota
- PostgreSQL, media ve backup için ayrılmış headroom
- Docker/container log rotation
- Eski image'lar yalnızca current/rollback image'ları korunarak temizlenir
- VDS encrypted backup export son 2–3 paketle sınırlı
- Artifact escrow için USB'de ayrı kapasite bütçesi ve eşik alarmı; restore point retention'ı escrow dosyalarını silmez

## 9. Backup mimarisi

### Kapsam

- PostgreSQL logical dump
- Persistent media volume
- Gerekli compose/env template'leri; secret'lar ayrı ve şifreli
- Caddy/Tailscale/ACL yapılandırma dokümantasyonu
- Release artifact'ları canonical GitHub'da olduğu için genel backup'a toplu kopyalanmaz; kendi artifact'larımız için ayrı encrypted escrow politikası uygulanır

### Şifreleme ve transport

- VDS'de `age` public key ile şifreleme
- Private decryption key offline; VDS/modem/USB üzerinde değil
- Modemden VDS'ye Tailscale üzerinden, varlığı envanterde doğrulanan `scp` ile pull; SFTP yalnızca client desteği doğrulanırsa kullanılır
- VDS'de modem credential'ı yok
- Modemdeki VDS hesabı read-only backup/escrow export ile sınırlı; interactive shell/sudo/write yok, forced-command `scp` veya doğrulanmış read-only SFTP/chroot kullanılır
- Backup-read ve heartbeat ayrı credential/forced-command kullanır. Heartbeat için admin Caddy/HTTP endpoint'i açılmaz; modem, VDS'deki kısıtlı SSH heartbeat komutunu çağırır
- Heartbeat credential'ı yalnızca argümanları doğrulanan heartbeat yazma işlemine yetkilidir; shell/file read/write verilemez
- Escrow için backup/heartbeat'ten ayrı `escrow-read` ve `escrow-ack` credential/forced-command kullanılır. `escrow-read` yalnız encrypted export/manifest okur; `escrow-ack` yalnız escrow manifest alanlarını yazar
- External dead-man ping credential'ı yalnızca ping yetkili, modemde restricted config'de tutulur; admin/backup credential'larından ayrı ve rotation kapsamındadır
- Faz 01/24 başında Keenetic'in exact model/firmware, Tailscale, non-interactive key-based SSH/`scp` veya `dbclient`, scheduler, checksum ve HTTPS/CA client (`curl`/`wget`) capability'si doğrulanır. Forced-command VDS sshd tarafındadır. Eksik capability'de public HTTP fallback açılmaz; Faz 24 owner onaylı private alternatif kararıyla bloklanır

### Akış

1. VDS backup job'u benzersiz backup run ID, UTC creation time, PostgreSQL dump ve media snapshot hazırlar.
2. Paket sıkıştırılır ve `age` ile şifrelenir.
3. Ciphertext SHA-256, boyut ve backup run ID/creation time içeren manifest ile manifest digest üretilir.
4. VDS export alanında son 2–3 şifreli paket tutulur.
5. Modem paketi Tailscale üzerinden çeker.
6. Modem checksum ve manifesti doğrular; doğrulama başarılıysa USB'de **yeni** restore point'i tamamlar.
7. Modem, ayrı heartbeat credential'ıyla restricted SSH forced-command üzerinden backup run ID, package checksum, manifest digest, restore point ID ve verified-at değerlerini bildirir.
8. VDS heartbeat'i yalnızca en güncel başarılı backup run'ın export manifestiyle eşleştirir. Eski run, yanlış checksum/digest veya aynı run'ın replay heartbeat'i freshness/dead-man sayaçlarını ilerletmez.
9. 26 saatlik freshness penceresi heartbeat alım zamanından değil manifest `creation_time` değerinden başlar ve deadline `creation_time + 26h` olarak kaydedilir. Bu deadline'a kadar yeni doğrulanmış restore point görülmezse VDS alarmı oluşur; eski/geç paketin retention'a alınması dead-man'ı sıfırlamaz.
10. Modem, yeni run ID ve manifest `creation_time` tazeliğini doğruladıktan sonra VDS'den bağımsız external dead-man hedefine ping atar. VDS tamamen kaybolsa bile 26 saat ping gelmezse external alarm owner'a ulaşır; public HTTP/admin vhost kullanılmaz.
11. Modem 10 başarılı noktayı aşınca en eski uygun noktayı siler; retention yalnızca yeni paket doğrulandıktan sonra ilerler.
12. Başarısız yeni yedek eski sağlam noktaları silmez.

### Retention

- Son 10 başarılı ve checksum doğrulanmış restore point
- En az üç bilinen sağlam nokta korunur
- Disk baskısında yeni upload/cache durdurulur; rastgele backup silinmez
- İleride kapasite elverirse 7 günlük + 4 haftalık + 3 aylık model

### Canonical artifact escrow

- Yalnızca Orvynd'in kendi GitHub artifact'ları `validating` aşamasında, admin review öncesinde encrypted escrow'a alınır; public source veya download cache değildir.
- Escrow export'u günlük backup scheduler'ından bağımsızdır. Modem kısa aralıklı/pending-aware poll veya owner tetiklemeli pull kullanır; publish timeout/alarm tanımlıdır.
- VDS'de geçici encrypted export oluşur. Modem `escrow-read` ile okur, checksum/manifest doğrular ve USB'deki content-addressed escrow alanına taşır.
- Modem ayrı `escrow-ack` forced-command ile `escrow_id`, `release_id`, `asset_id`, `ciphertext_sha256`, `manifest_digest` ve `verified_at` bildirir. Ack replay/eski manifest verified state ilerletmez; ack sonrası VDS geçici kopyası silinir.
- Escrow kaydı digest, asset ID, boyut, encryption metadata ve doğrulama zamanı taşır.
- GitHub artifact kaybında owner escrow'u offline makinesinde açar; VDS decryption yapmaz. Owner exact byte/digest'i offline doğrulayıp GitHub'a out-of-band re-upload yapar.
- Owner + yakın MFA re-auth ile `recovery rebind` başlatılır. Worker yeni locator'ı quarantine'de exact identity/digest ile doğrular; aynı digest'te yalnız `release_id`/`asset_id` locator'ları güncellenir, eski locator cache'leri purge edilir ve audit üretilir.
- Digest/identity farklıysa veya release `yanked` ise recovery rebind ile publish'e dönülmez; eski release `yanked`/security review'a alınır ve yeni sürüm açılır.
- Escrow kapasitesi veya doğrulama başarısızlığı alarm üretir; publish sessizce korumasız devam etmez.

### Restore testi

- Her backup: checksum
- Offline private decryption key en az iki kontrollü offline kopyada tutulur; VDS'ye kalıcı olarak konmaz
- Aylık veya önemli değişiklik sonrası: owner tarafından offline key ile izole PostgreSQL'e gerçek restore
- Media için örnek dosya/checksum doğrulaması
- Artifact escrow'dan offline decrypt, out-of-band exact-byte re-upload, exact-digest recovery rebind ve locator/cache doğrulama provası
- Üç ayda bir: uygulama + config ile kapsamlı DR provası
- Restore süresi ve veri bütünlüğü `restore_checks` kaydına yazılır
- “Backup dosyası var” tek başına başarı kabul edilmez

## 10. Logging ve monitoring

### Sinyaller

- HTTP uptime ve latency; VDS'den bağımsız free-tier external uptime monitor
- VDS/power/network tamamen düştüğünde VDS'ye bağımlı olmayan external alarm
- Web/API/worker health
- Container restart/OOM
- CPU, RAM, disk, inode
- PostgreSQL bağlantı, disk ve yavaş sorgu
- Redis memory, queue depth ve counter flush
- Job failure/dead-letter
- Webhook signature failure
- Mail quota
- Provider source health
- Backup success, yeni restore point heartbeat'i ve restore check
- External dead-man ping ve VDS-bağımsız alarm yolu
- Artifact escrow kapasite, acknowledgement/replay ve doğrulama durumu
- GitHub `locator_changed`/`missing` source ve recovery rebind durumu
- TLS/domain expiry
- Geçiş boyunca eski workload; decommission sonrası kaldırılır

### Log kuralları

- Structured JSON log
- Correlation/request ID
- Secret, cookie, token, authorization header maskeleme
- Log rotation ve retention
- Audit log ile debug log ayrımı
- Public hata mesajında stack trace yok

### Alarm kanalları

- Admin dashboard
- Brevo/Resend e-posta
- İsteğe bağlı Discord webhook
- VDS içi backup heartbeat alarmı
- VDS/power/network kaybından bağımsız external dead-man ve uptime alarmı

Alarm yorgunluğunu önlemek için severity ve dedupe uygulanır.

## 11. CI/CD ve test ortamları

### Pull request

- Format/lint/typecheck
- Unit/integration test
- Migration validation
- Secret scan
- Dependency scan
- SAST
- Build
- Kritik E2E
- OpenAPI breaking-change kontrolü

### Main

- Immutable image build
- SBOM/image scan
- GHCR push
- Ephemeral integration/E2E
- Hızlı smoke test

### Haftalık veya release candidate

- DAST
- Daha geniş fuzz/security regresyonu
- Yük testi
- Provider contract testleri

### Production

- Protected environment/manuel approval
- Pre-deploy backup
- Expand/contract uyumlu migration
- Image digest ile deploy
- Health check
- Zararsız smoke test
- Hızlı application rollback
- DB rollback yerine forward-fix veya önceden test edilmiş geri dönüş planı

Production deploy owner tarafından Tailscale üzerinden kontrollü yapılabilir. Otomasyon güvenlik kapıları tamamlanmadan production'a doğrudan push olmaz.

## 12. Environments ve secret'lar

- Local/staging/prod secret'ları ayrı
- `.env` dosyaları Git'e girmez
- Production secret'ları local geliştirme makinelerine kopyalanmaz
- Ephemeral staging public indexing ve erişim korumalıdır
- Testte gerçek provider secret'ı yerine sandbox/fake kullanılır
- Secret rotation runbook'u bulunur
- Container inspect/log/crash dump içinde secret görünümü test edilir
- `api-public`, `api-admin` ve worker env dosyaları ayrıdır

## 13. Operasyon runbook'ları

Uygulama sırasında en az şu runbook'lar yazılır:

- Deploy ve rollback
- Migration failure
- Disk doluluğu
- Redis/PostgreSQL recovery
- Worker queue backlog
- GitHub webhook outage/reconciliation
- Release yank/cache purge
- Mail provider outage/kota
- Tailscale outage ve emergency CLI
- Admin lockout/MFA recovery
- Backup failure/heartbeat loss/external dead-man
- Restore ve DR
- Canonical GitHub artifact kaybı, offline escrow decrypt ve out-of-band exact-byte recovery
- Recovery rebind, locator/cache değişimi ve exact-digest validation
- Rebuild digest farkı, yank ve yeni sürüm kararı
- Şüpheli artifact/incident
- Secret rotation
- Eski workload decommission ve veri kurtarma
- Media restore

## 14. Maliyet politikası

Zorunlu başlangıç maliyetleri yalnızca mevcut VDS/domain kabul edilir.

- Brevo/Resend free provider
- Cloudflare free
- Tailscale mevcut personal/free kullanım
- GitHub public repo/Actions/GHCR imkânları
- VDS local storage/media
- USB yedek

Ücretli overage veya paid plan otomatik açılmaz. Free tier kotaları ilgili fazda tekrar kontrol edilir. Kullanım büyürse önce retention/optimizasyon, sonra ihtiyaç değerlendirmesi yapılır.