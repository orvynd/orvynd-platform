# 04 — Güvenlik, Gizlilik ve Abuse Önlemleri

## 1. Güvenlik hedefleri

- Public web/API compromise private admin runtime'a doğrudan geçiş sağlamamalı.
- Public ve admin API ayrı process, env, secret, network ve DB rolü kullanmalı.
- Admin public internette dinlememeli.
- Baseline SSH/firewall hardening secret'lar oluşmadan tamamlanmalı.
- Secret'lar repository, image, client bundle ve loglarda bulunmamalı.
- Release artifact'ı doğrulanmadan public sunulmamalı.
- Published asset değişirse indirme otomatik durdurulmalı.
- Modül kapatmak veri sızdıran public endpoint veya arka plan işi bırakmamalı.
- Yedekler çalınsa bile içerik kolay okunamamalı.
- Eski workload yalnızca kontrollü envanterle kaldırılmalı.

## 2. Trust boundary'ler

1. İnternet → Cloudflare/caddy-public
2. Cloudflare/Caddy → public web/api-public
3. api-public → PostgreSQL public role/Redis limited keys
4. api-public → worker job queue
5. Worker → dış provider'lar
6. GitHub webhook → api-public signature boundary
7. Tailscale → caddy-admin/admin/api-admin/SSH
8. api-admin → privileged DB/job operations
9. Worker → quarantine/media/public cache
10. Modem → VDS read-only backup/escrow export + restricted heartbeat/escrow-ack
11. CI/CD → registry ve deployment

Her boundary'de authentication, authorization, validation, rate limit ve logging ayrı değerlendirilir.

## 3. Erken VDS hardening

Envanterde root SSH, password authentication ve inactive UFW görüldü. Bunlar implementation'ın ilk güvenlik fazlarında ele alınır; production hardening aşamasına bırakılmaz.

Sıra:

1. Eski workload ve gerekli port envanteri.
2. Non-root sudo/deploy kullanıcısı ve SSH key doğrulaması.
3. Tailscale private ağ erişimi ve provider out-of-band console testi. Tailscale SSH özelliği değil, klasik OpenSSH/`authorized_keys` forced-command modeli kullanılır.
4. **Faz 05:** Baseline host firewall, `PermitRootLogin no`, `PasswordAuthentication no` ve owner/Tailscale SSH kısıtı.
5. İkinci SSH session açıkken erişim doğrulanmadan mevcut session kapatılmaz.
6. **Faz 06 ilk gate:** `DOCKER-USER`/nftables, explicit public/Tailscale bind ve public/direct-origin negatif testleri.
7. **Faz 06 secret gate:** Eski workload'un public ingress/host ayrıcalığı kaldırılmış veya izole edilmiş ve bütün eski portlar firewall envanterine alınmış olmalıdır. Veri silme/decommission Faz 07'de owner onayıyla yapılır.
8. Ancak bu hardening gate'leri sonrası Cloudflare DNS token gibi kalıcı production secret'ları eklenir.
9. Eski workload kaldırıldıktan sonra gereksiz portların kapatılması.
10. Dışarıdan port ve header testleri.

Docker'ın publish portlarının UFW'yi bypass edebilmesi nedeniyle yalnızca UFW sonucu yeterli kabul edilmez.

## 4. Runtime izolasyonu

### Public API

- Yalnızca public modülleri bootstrap eder.
- Admin controller/service/module yüklemez.
- Admin MFA master key, GitHub App private key ve mail provider key almaz.
- Public DB role ve sınırlı Redis key/queue permission kullanır.
- Admin network'üne route'u yoktur.

### Admin API

- Yalnızca private network/Tailscale listener kullanır.
- Ayrı admin DB role ve secret seti kullanır.
- Public webhook secret veya GitHub App private key almaz.
- Public Caddy network'üne bağlı değildir.

### Worker

- Public HTTP surface sunmaz.
- GitHub App key, mail key ve media/validation secret'larını taşır.
- Job payload'larını schema ve allowlist ile doğrular.
- Public API'nin gönderdiği her job'u koşulsuz privileged command saymaz.

### Database rolleri

- Migration role: DDL/table owner; yalnızca migration job'u.
- `api_public`: minimum public read ve gerekli sınırlı write.
- `api_admin`: content/admin CRUD; audit üzerinde INSERT/SELECT.
- `worker`: gereken job/state tabloları; audit üzerinde INSERT/SELECT.
- Backup role: yalnızca backup ihtiyacı; interactive login yok.
- Runtime roller `audit_logs` üzerinde UPDATE/DELETE yapamaz.

## 5. Private admin ve TLS

### Network

- `https://admin.orvynd.com` yalnızca Tailscale/private DNS ile çözülür.
- Private Caddy, `caddy-dns/cloudflare` modüllü pinlenmiş özel image ile DNS-01 public CA sertifikası alır.
- Private Caddy yalnızca `<tailscale-ip>:443` explicit binding ile dinler; public 80/443 `caddy-public`'in explicit public IP binding'leridir.
- `caddy-public` de wildcard bind etmez; `<public-ipv4>:80/443`, etkinse explicit `<public-ipv6>` kullanır. İki Caddy'nin aynı anda ve reboot sonrası başlama sırasından bağımsız çalıştığı test edilir.
- `tailscaled` ve Tailscale IP hazır olmadan private listener başlamaz.
- Tailscale IP yoksa `0.0.0.0`/`::` fallback yapılmaz.
- Public Caddy config'inde admin hostname'i bulunmaz.
- Tailscale ACL owner cihazlarına yalnız gerekli private Caddy HTTPS ve OpenSSH/deploy erişimini; modem backup kimliğine yalnız VDS SSH forced-command hedefini verir. Geniş tailnet erişimi verilmez.
- Cloudflare DNS token, Faz 05 SSH/host firewall ve Faz 06 Docker/private-bind/eski-workload izolasyon kapılarından önce VDS'ye konmaz. Token zone-scoped DNS edit gerektirir; kayıt/challenge bazlı daraltılabildiği varsayılmaz.

### Uygulama

- Bütün admin hesapları için WebAuthn/passkey veya TOTP MFA zorunludur; owner hesabında passkey tercih edilir.
- WebAuthn RP ID `admin.orvynd.com`, origin `https://admin.orvynd.com` olarak sabittir.
- Admin session public session'dan ayrı tablo/cookie/realm kullanır.
- Kritik mutation'larda yakın zamanda re-authentication istenir.
- Oturumlar cihaz bazında listelenir ve iptal edilebilir.
- Başarısız girişler kademeli rate limit ve geçici kilitlenme ile korunur.
- Kullanıcı adı/e-posta enumeration engellenir.
- Bütün privileged mutation'lar audit log üretir.

### Acil durum CLI

Provider console üzerinden root/yetkili OS erişimiyle çalışan lokal CLI:

- `release yank`
- `module maintenance`
- `session revoke`
- `source disable`

komutlarını destekler. Komutlar audit log üretir, public HTTP endpoint açmaz ve normal admin API'nin yerine geçmez. DB erişilemiyorsa root-only, append-only lokal journal'a yazılır ve DB geri geldiğinde audit kaydıyla reconcile edilir. Tailscale outage runbook'unda test edilir.

## 6. Authorization ve RBAC

Permission altyapısı bütün rolleri destekleyebilir; lansmanda yalnızca ihtiyaç olan roller aktive edilir.

Önerilen lansman rolleri:

- Owner
- Admin
- Editor
- Release Manager
- Viewer

Optional modüllerle:

- Moderator
- Support

İlkeler:

- Her API route'unda server-side permission kontrolü.
- UI'da buton gizlemek güvenlik kontrolü sayılmaz.
- Proje/release/docs bazlı object-level authorization.
- Release publish, yank, role change, module change ve permanent delete ayrı permission'lar.
- Owner-only: owner/rol yönetimi, security settings, audit retention, backup restore.
- Service account'lar interactive login yapamaz.
- Testlerde yatay ve dikey yetki yükseltme senaryoları zorunludur.

## 7. Session, parola ve MFA secret güvenliği

- Cookie: `Secure`, `HttpOnly`, uygun `SameSite`, mümkünse host-only.
- Login sonrası session ID rotation.
- Logout ve şifre değişiminde ilgili session'ların iptali.
- Admin session daha kısa idle/absolute timeout.
- Token'lar `localStorage` veya URL query içinde tutulmaz.
- Public parolalar Argon2id ile hash'lenir.
- E-posta doğrulama/reset token'ları random, kısa ömürlü, tek kullanımlık ve hash'li saklanır.
- OAuth `state`, `nonce` ve destekleniyorsa PKCE kullanılır.
- Callback URL exact allowlist ile doğrulanır.
- Aynı e-posta ile otomatik account linking yapılmaz.
- TOTP seed `api-admin` master key ile authenticated encryption kullanır.
- MFA master key rotation ve yeniden şifreleme runbook'u bulunur.
- Recovery code'lar yüksek entropili, tek kullanımlık ve hash'li saklanır.
- WebAuthn public key'leri secret değildir; private key authenticator'dan çıkmaz.

## 8. Web, proxy ve API güvenliği

- HTTPS, HSTS ve güvenli TLS yapılandırması
- Content Security Policy; nonce/hash tabanlı script politikası
- `X-Content-Type-Options: nosniff`
- Uygun `Referrer-Policy` ve `Permissions-Policy`
- Clickjacking için `frame-ancestors`
- CSRF token/origin validation
- XSS için contextual escaping ve HTML sanitization
- SQL injection için parametreli Drizzle sorguları
- Request body, upload, pagination ve query limitleri
- Login/reset/search/download/webhook endpoint'lerinde ayrı rate limit
- CORS credential ile wildcard origin kullanmama
- Stack trace ve SQL hatasını public cevaba sızdırmama
- Cloudflare/Caddy/Nest trusted proxy zincirini spoofing'e kapatma
- Direct-origin isteklerinde forwarding header'larını strip etme

## 9. SSRF ve egress güvenliği

Dış URL fetch eden bütün worker/API işlemleri:

- Provider hostname allowlist kullanır.
- Her redirect hop'unu yeniden doğrular.
- DNS çözümleme sonrası loopback, private, link-local, CGNAT/Tailscale, Docker/internal ve IPv6 eşdeğerlerini engeller.
- `169.254.0.0/16`, `100.64.0.0/10`, RFC1918, `fc00::/7`, `fe80::/10` ve metadata IP'lerini kapsar.
- DNS rebinding'e karşı connect sırasında kullanılan IP'yi de kontrol eder.
- GitHub asset redirect host'larını açıkça allowlist'te tutar.
- Response boyutu, timeout, content type ve redirect sayısı uygular.
- Tailscale IP, Docker gateway ve cloud metadata adreslerine karşı negatif test içerir.

## 10. Release, medya ve dosya güvenliği

### Quarantine

- Public web root dışında private alan
- Execute permission yok
- Worker non-root ve mümkün olduğunca read-only root filesystem
- Dosya adı ve path kullanıcı girdisinden türetilmez
- Arşiv extraction varsayılan olarak yapılmaz

### Validation

- Maksimum boyut, entry sayısı ve compression ratio
- MIME + magic byte + parser validation
- JAR/ZIP bütünlüğü ve yapısal kontroller
- Zip-slip/path traversal kontrolü
- SHA-256/SHA-512 ve provider digest
- Varsa provenance/attestation
- AV taraması; benchmark ve opsiyonel kapasite
- AV sonucu tek güvenlik garantisi sayılmaz

### Publish

- Validation başarısızsa publish yok.
- Stage 1: `quarantine -> validate -> encrypted escrow export -> metadata publish -> VDS geçici artifact delete`
- Stage 2: `quarantine -> validate -> encrypted escrow export -> atomic cache move -> TTL/LRU`
- Escrow export `validating` aşamasında oluşur; modem ayrı `escrow-read` ve `escrow-ack` credential/forced-command kullanır. Ack veya audit'li owner risk onayı olmadan kendi artifact'ımız için publish korumasız devam etmez.
- Her publish/republish/scheduled publish ve recovery `missing/locator_changed -> healthy` geçişi öncesi immutable identity, güncel locator ve provider digest'i yeniden doğrulanır; uyuşmazlık fail-closed olur.
- GitHub `release_id`/`asset_id` yalnız owner + yakın MFA re-auth + audit + exact-digest revalidation içeren `recovery rebind` ile güncellenebilir.
- Recovery rebind VDS'de decryption veya GitHub write credential'ı kullanmaz; offline owner decrypt ve out-of-band owner upload sonrası worker yeni locator'ı quarantine'de doğrular.
- Aynı version/asset sessiz overwrite yok.
- Public response `Content-Disposition: attachment` ve `nosniff`.
- Yanked asset immediate DB block, source disable ve cache purge.
- Archived release source/download/cache kapalıdır; `yanked -> archived` güvenlik blokunu korur.
- Şüpheli dosyada incident açılır.

### Medya

- SVG ve executable upload reddi
- Magic byte/MIME/boyut/piksel limiti
- Sharp decode/re-encode ve EXIF temizliği
- Decompression bomb/pixel flood kontrolü
- Public medyanın read-only volume'den sunulması
- Persistent media volume'ün backup kapsamına alınması

## 11. Webhook ve entegrasyon güvenliği

- GitHub webhook HMAC signature raw body ile doğrulanır.
- Webhook secret yalnızca `api-public` secret alanındadır.
- Delivery ID unique constraint ile dedupe edilir.
- Repository/installation allowlist uygulanır.
- Payload schema validation ve maksimum boyut uygulanır.
- Webhook yalnızca tetikleyicidir; worker güncel GitHub state'iyle reconciliation yapar.
- Eski delivery kaydı purge edilse bile replay, state reconciliation nedeniyle duplicate/yanlış publish üretmez.
- Webhook endpoint'i genel API rate limit'inden ayrı sınırlandırılır.
- Hata durumunda secret/payload loglanmaz.
- Dead-letter ve manuel replay audit'lidir.
- CurseForge/Modrinth token'ları minimum scope ve secret store kullanır.

## 12. Secret ve supply-chain güvenliği

- Secret manager/env injection; Git'e secret yok
- Gitleaks veya eşdeğer secret scanning
- Dependency review ve lockfile enforcement
- Kontrollü dependency güncellemeleri
- Semgrep/SAST ve Trivy/container scan
- Base image pinning ve düzenli güncelleme
- GitHub Actions least privilege ve environment approval
- Mümkünse action commit SHA pinning
- Build artifact'larında production secret bulunmaması
- SBOM üretimi
- Deployment audit'i

## 13. Audit log

Kaydedilecek olaylar:

- Login/logout/MFA/session revoke
- Role/permission değişiklikleri
- Proje/release/docs/media mutation'ları
- Publish/unpublish/yank/archive/republish
- Artifact escrow acknowledgement/replay reddi, recovery rebind, exact-digest validation ve owner risk onayı
- Modül açma/kapatma
- Settings/SEO/redirect değişiklikleri
- API key/GitHub installation metadata
- Backup/restore/heartbeat/external dead-man failure
- Cache purge ve manual replay
- Emergency CLI
- Başarısız authorization

Runtime DB rollerinin audit üzerinde UPDATE/DELETE yetkisi yoktur. Audit kaydında secret, cookie, authorization header veya gereksiz kişisel veri bulunmaz.

## 14. Yedek güvenliği

- Backup VDS'de `age` public key ile şifrelenir; private key offline tutulur.
- Modem/USB yalnızca ciphertext saklar.
- Modem, Tailscale üzerinden VDS'deki read-only backup export'a bağlanır; birincil transport varlığı envanterde doğrulanan `scp`, SFTP ise client desteği doğrulandığında alternatiftir.
- VDS'de modem credential'ı bulunmaz.
- Modemdeki VDS hesabı yalnızca backup export okuyabilir; interactive shell/sudo/write yetkisi yoktur. Transport, forced-command `scp` veya doğrulanmış read-only SFTP/chroot ile sınırlandırılır.
- Backup-read ve heartbeat credential'ları ayrıdır. Heartbeat, admin Caddy/HTTP endpoint'i yerine ayrı restricted SSH forced-command ile yapılır.
- Heartbeat komutu backup run ID, manifest creation time, ciphertext checksum, manifest digest, restore point ID ve verified-at dışında yetki/argüman kabul etmez.
- Escrow için `escrow-read` ve `escrow-ack` ayrı credential/forced-command kullanır. `escrow-ack` yalnız `escrow_id`, `release_id`, `asset_id`, `ciphertext_sha256`, `manifest_digest` ve `verified_at` kabul eder; heartbeat veya admin HTTP kanalına bindirilmez.
- External dead-man ping token'ı yalnızca ping yetkilidir; admin/backup credential'larından ayrıdır ve rotation runbook kapsamındadır.
- VDS export dizininde son 2–3 şifreli paket tutulur.
- Heartbeat yalnızca en güncel başarılı backup run'ın manifestiyle eşleşir. Eski run, yanlış checksum/digest veya replay heartbeat freshness/dead-man durumunu ilerletmez.
- 26 saatlik freshness penceresi heartbeat'in alındığı andan değil, backup run/manifest `creation_time` değerinden başlar. Deadline `creation_time + 26h` olarak kaydedilir; eski veya geç doğrulanan paket retention'a alınsa bile dead-man'ı sıfırlamaz.
- Modem external dead-man ping'inden önce de yeni run ID ve manifest `creation_time` tazeliğini doğrular.
- Yeni restore point doğrulanmadan eski nokta ve retention durumu silinmez/ilerlemez.
- Keenetic'in exact model/firmware, Tailscale, non-interactive key-based SSH/`scp` veya `dbclient`, scheduler, checksum ve HTTPS/CA client (`curl`/`wget`) capability'si Faz 01/24'te doğrulanır. Forced-command VDS sshd tarafındadır. Capability açığı public HTTP fallback ile kapatılmaz.
- Restore ve artifact escrow recovery testleri izole environment'ta yapılır.

## 15. Gizlilik ve veri minimizasyonu

- Cloudflare Web Analytics gibi az veri toplayan çözümler tercih edilir.
- Raw IP adresi uygulama analytics tablolarında süresiz tutulmaz.
- Download sayaçlarında aggregate ve bot filtreleme kullanılır.
- Rate limit için kısa ömürlü teknik kayıtlar kullanılır.
- Arama sorgularında token, e-posta ve uzun kişisel metinler truncate/maske edilir.
- Log analyzer IP, UUID, access token ve benzeri verileri maskeler.
- Public registration açılmadan önce Privacy Policy ve retention bilgisi güncellenir.
- KVKK/GDPR kapsamındaki haklar için iletişim ve silme/export süreci tanımlanır.
- Zorunlu olmayan çerez/bildirimler için gerekli consent mekanizması uygulanır.

## 16. Incident response

### Şüpheli release artifact

1. Release/source disable ve cache purge
2. GitHub/CurseForge/Modrinth kaynaklarını kontrol
3. Audit ve job loglarını koru
4. Etkilenen sürümleri belirle
5. Offline owner decrypt + out-of-band exact-byte re-upload + exact-digest recovery rebind veya temiz artifact ile yeni release/security duyurusu; farklı rebuild digest'ini aynı sürüme yazma
6. Gerekirse provider'a bildirim

### Admin hesabı şüphesi

1. Session'ları iptal et
2. Tailscale cihaz/ACL erişimini gözden geçir
3. Secret rotation planını uygula
4. Audit log ve login kayıtlarını incele
5. Gerekirse kontrollü deploy/rollback yap

### VDS compromise şüphesi

1. Public trafiği kontrollü kes veya maintenance'a al
2. Evidence için snapshot imkânını değerlendir
3. Secret'ları temiz sistemden rotate et
4. Temiz image/host ile yeniden kur
5. Doğrulanmış backup'tan kontrollü dön
6. Korunması gereken başka veri/workload kalıp kalmadığını incele

## 17. Güvenlik kabul politikası

- Gerçek **Critical** finding owner tarafından kabul edilerek lansmana çıkamaz; yalnızca kanıtlı false-positive/unreachable istisnadır.
- **High** finding yalnızca telafi edici kontrol, owner onayı ve bitiş tarihiyle geçici kabul edilebilir.
- Medium/Low riskler dokümante edilir ve roadmap'e alınır.
- Private admin'in public erişimi, auth bypass, RCE veya veri sızıntısı her zaman blocker'dır.

## 18. Public lansmanı bloklayan güvenlik şartları

- Private admin'in public internetten erişilemediğinin negatif testi
- `api-public` env/filesystem/network içinde admin secret bulunmaması
- MFA, RBAC ve DB role testleri
- Webhook signature/replay/reconciliation testleri
- Upload/cache/media validation testleri
- Trusted proxy spoofing testleri
- Open redirect/SSRF/XSS/CSRF/IDOR testleri
- Secret scanning temizliği
- Backup restore ve heartbeat testi
- Audit log DB-level append-only testi
- Security headers ve TLS kontrolü
- Rate limit ve abuse testleri
- Incident, emergency CLI ve rollback runbook provası