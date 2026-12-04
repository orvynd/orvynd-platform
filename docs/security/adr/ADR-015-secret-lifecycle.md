# ADR-015 — Secret lifecycle, supply chain ve recovery credential sınırları

**Durum:** Accepted design baseline; runtime/secret uygulaması Faz 09–10, backup Faz 24, deployment Faz 57  
**Karar alanı:** Secret, CI/CD, backup/escrow ve artifact recovery  
**İlgili tehditler:** THR-03, THR-06, THR-07, THR-09, THR-11

## Bağlam

Tek bir genel amaçlı token veya VDS üzerinde tutulan GitHub write/decryption credential'ı compromise durumunda bütün platformu, artifact'ları ve yedekleri riske atar. Canonical artifact GitHub'da olsa bile upstream değişiklik ve artifact kaybı için güvenli recovery yolu gerekir.

## Karar

### Secret yaşam döngüsü

- Secret repository, image, client bundle, log, crash report veya audit payload'ına yazılmaz.
- Local/test/staging/prod secret'ları ayrıdır; production secret geliştirme veya CI test ortamına kopyalanmaz.
- Secret'lar runtime bazında ayrılır ve minimum scope/ayrı credential kullanır.
- GitHub Actions full commit SHA ile pinlenir; varsayılan token `contents: read`, `pull_request_target` yasaktır.
- Secret rotation temiz cihaz/ortamdan yapılır; etkilenen runtime yeniden başlatılır ve eski credential doğrulanarak iptal edilir.

### Yedek ve escrow

- VDS backup/escrow içeriğini yalnız `age` public key ile şifreler; private key offline owner kontrolündedir.
- Modem/USB yalnız ciphertext taşır.
- Modem VDS'ye Tailscale üzerinden klasik OpenSSH forced-command ile bağlanır; interactive shell/sudo/write yoktur.
- `backup-read`, `heartbeat`, `escrow-read` ve `escrow-ack` credential'ları ayrıdır ve birbirinin yerine kullanılamaz.
- Heartbeat freshness `creation_time + 26h` değerinden hesaplanır; heartbeat alım zamanı deadline'ı uzatmaz.
- Eski run, checksum/digest uyuşmazlığı veya replay heartbeat freshness, dead-man ve retention ilerletmez.

### GitHub ve recovery

- GitHub App selected repository + read-only metadata/contents ile sınırlıdır; release/asset write yoktur.
- VDS'de owner GitHub credential'ı veya GitHub write credential'ı bulunmaz.
- Escrow recovery: offline owner decrypt → exact byte/digest doğrulama → out-of-band owner GitHub upload → owner + yakın MFA re-auth + exact-digest `recovery rebind`.
- Rebind yalnız mutable `release_id`/`asset_id` locator alanlarını günceller; audit üretir ve eski locator cache'lerini purge eder.
- Locator-only değişiklikte digest aynıysa source disable + owner rebind gerekir; otomatik yank olmaz.
- Digest/identity farklıysa source disable + release `yanked` + security review uygulanır. `yanked` release recovery rebind ile publish'e dönemez.
- Farklı rebuild digest'i aynı sürüme yazılmaz; yeni sürüm açılır.

## Değerlendirilen alternatifler

- **Tek platform token'ı:** Blast radius ve rotation zorluğu nedeniyle reddedildi.
- **VDS'de GitHub write token'ı:** Compromise sonrası artifact değiştirme imkânı nedeniyle reddedildi.
- **VDS'de backup private key'i:** Ciphertext ve key'in aynı hostta bulunması nedeniyle reddedildi.
- **Rebuild edip aynı sürüme yükleme:** Byte/digest identity'sini bozduğu için reddedildi.

## Güvenlik invariants

1. Public/admin/worker env ve filesystem'leri birbirinin secret'larını taşımaz.
2. Heartbeat ve escrow credential'ları shell veya genel dosya yazma yetkisi vermez.
3. Eski/replay heartbeat freshness/dead-man/retention ilerletemez.
4. VDS artifact decrypt veya GitHub write işlemi yapmaz.
5. Digest değişimi otomatik olarak source disable + yank + review üretir.
6. Exact digest olmadan recovery rebind yapılmaz.

## Doğrulama

- Faz 03: secret scan, dependency review, action pinning ve lockfile drift.
- Faz 09/10: env/filesystem/DB role izolasyonu.
- Faz 24/61: ciphertext, checksum, replay/stale heartbeat, `creation_time + 26h`, credential ayrımı, offline decrypt ve exact-byte recovery.
- Faz 48: GitHub App minimum permission/selected repository.
- Faz 51/54: quarantine, immutable identity, locator-only rebind ve digest-change yank.

## Sonuç ve rollback

Daha fazla ayrı credential ve manuel owner recovery adımı operasyonel maliyet doğurur; buna karşılık compromise ve hatalı recovery blast radius'u küçülür. Credential sızıntısında ilgili credential iptal/rotate edilir, etkilenen akış durdurulur ve audit/replay kontrolleri çalıştırılır. Scope'u genişletmek veya write/decrypt credential'ını VDS'ye taşımak rollback değildir.
