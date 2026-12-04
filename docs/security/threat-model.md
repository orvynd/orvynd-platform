# Orvynd Platform — Threat Model

**Faz:** 04 — Threat model ve güvenlik ADR'leri  
**Durum:** Design review tamamlandı; runtime kontrolleri ilgili implementation fazlarında kanıtlanacak  
**Kapsam:** Public web, private admin, `api-public`, `api-admin`, worker, PostgreSQL/Redis, Caddy/Cloudflare, Tailscale, CI/CD, GitHub/provider entegrasyonları, backup/escrow ve incident yolları  
**Production etkisi:** Yok. VDS, DNS, firewall, Docker workload veya secret değiştirilmez.

Makine tarafından doğrulanan karar ve threat/risk eşlemeleri: [security-decisions.json](./security-decisions.json). Ayrıntılı kararlar: [ADR index](./adr/README.md).

## 1. Amaç ve güvenlik hedefleri

Bu model, implementation başlamadan önce hangi varlığın hangi güven sınırında hangi saldırgana karşı korunacağını ve bu korumanın hangi fazda hangi testle kanıtlanacağını tanımlar.

Başlıca hedefler:

1. Public RCE/supply-chain compromise private admin runtime'a doğrudan geçemez.
2. Admin public internette dinlemez; Tailscale/private DNS dışında route oluşmaz.
3. Secret, private key ve decryption/write capability'si runtime, repository, image, client bundle ve log sınırını aşmaz.
4. Runtime içerik script veya server expression çalıştıramaz.
5. Artifact doğrulanmadan publish edilmez; digest/identity değişimi fail-closed yank üretir.
6. Backup/heartbeat/recovery replay eski güvenlik durumunu ilerletemez.
7. Modül kapatma, locale/publish filtresi veya cache invalidation veriyi sızdıran public yüzey bırakmaz.
8. Incident sırasında da public HTTP admin fallback açılmaz ve gerçek Critical finding launch blocker olarak kalır.

## 2. Varlıklar ve veri sınıfları

| Varlık                                                           | Güvenlik ihtiyacı                           | Kayıp/etki                               |
| ---------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------- |
| Admin identity, session, MFA/recovery verileri                   | Gizlilik, bütünlük, replay direnci          | Hesap ele geçirme, privileged mutation   |
| Runtime secret'ları, GitHub App/webhook/mail/MFA key'leri        | Gizlilik, en az yetki, rotation             | Runtime/provider compromise              |
| Release metadata, immutable identity, audit                      | Bütünlük, inkâr edilemezlik                 | Yanlış/zararlı artifact publish          |
| Canonical GitHub artifact ve escrow ciphertext                   | Bütünlük, erişilebilirlik, offline recovery | Supply-chain veya kalıcı artifact kaybı  |
| Proje/docs/media/translation içeriği                             | Bütünlük, sanitization, publish izolasyonu  | Stored XSS, veri sızıntısı, SEO/itibar   |
| PostgreSQL, media ve backup restore point'leri                   | Gizlilik, bütünlük, doğrulanmış restore     | Veri kaybı, backup compromise            |
| Public kullanıcı/session/e-posta verileri; hesap modülü açılırsa | Veri minimizasyonu, ayrı realm              | Hesap ve privacy ihlali                  |
| Audit/log/heartbeat/dead-man kayıtları                           | Bütünlük, freshness, redaction              | Incident körlüğü, replay, privacy ihlali |
| VDS/Tailscale/CI/GHCR deployment yetkileri                       | En az yetki, environment approval           | Geniş çaplı compromise                   |

## 3. Aktörler

- Anonim internet kullanıcısı ve bot/scraper.
- Authenticated public kullanıcı; yalnız optional hesap modülleri açıldığında.
- Owner, Admin, Editor, Release Manager, Viewer; optional Moderator/Support.
- Çalınmış admin session/credential veya Tailscale cihazı kullanan saldırgan.
- Kötü niyetli/compromised GitHub, CurseForge, Modrinth, mail veya DNS provider.
- Public repository fork'u ve zararlı PR/dependency/action üreten supply-chain saldırganı.
- Worker/API üzerinden iç ağa erişmeye çalışan SSRF saldırganı.
- Compromised modem/backup credential veya eski heartbeat/package replay eden aktör.
- VDS/provider console ve offline recovery owner'ı.

## 4. Güven sınırları

Planlanan 11 sınırın tamamı aşağıda korunur. `security-decisions.json` her sınırı en az bir threat ID'sine bağlar; validator eksik/yetim eşlemeyi reddeder.

| ID    | Sınır                               | Başlıca risk                                            | Temel kontrol                                                                     |
| ----- | ----------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------- |
| TB-01 | Internet → Cloudflare/caddy-public  | Header spoofing, direct-origin, DoS, admin discovery    | Cloudflare-only origin, explicit bind, normalize headers, rate limit              |
| TB-02 | Cloudflare/Caddy → web/api-public   | Spoofed proxy, public RCE, private data leakage         | Trusted proxy chain, public composition, no-store/private cache                   |
| TB-03 | api-public → PostgreSQL/Redis       | Privilege escalation, audit mutation, cache/key abuse   | Public DB role, Redis key/ACL, runtime audit immutability                         |
| TB-04 | api-public → worker queue           | Privileged job injection, payload abuse                 | Schema + allowlist, idempotency, module-state check                               |
| TB-05 | Worker → external providers         | SSRF, token exfiltration, malicious response            | Egress allowlist/IP checks, scoped secrets, size/time limits                      |
| TB-06 | GitHub webhook → api-public         | Forged/replayed delivery                                | Raw-body HMAC, delivery dedupe, provider reconciliation                           |
| TB-07 | Tailscale → admin/SSH               | Stolen device/session, public exposure, WebAuthn origin | Tailscale ACL, MFA, explicit private bind, fixed RP ID/origin                     |
| TB-08 | api-admin → privileged DB/job       | IDOR, unauthorized publish/role/settings                | Server-side RBAC, re-auth, append-only audit, transaction/outbox                  |
| TB-09 | Worker → quarantine/media/cache     | Zip-slip/bomb/polyglot, cache poisoning                 | Quarantine, structural validation, atomic move, module-aware purge                |
| TB-10 | Modem → VDS backup/escrow/heartbeat | Replay, stale heartbeat, credential abuse               | Forced commands, separate credentials, run/digest binding, creation-time deadline |
| TB-11 | CI/CD → registry/deploy             | Malicious action/dependency/secret exfiltration         | SHA pin, read-only default, environment approval, immutable digest                |

## 5. STRIDE tehdit kaydı

`S` spoofing, `T` tampering, `R` repudiation, `I` information disclosure, `D` denial of service, `E` elevation of privilege. Bütün kategoriler en az bir boundary/threat eşlemesiyle kapsanır.

| ID     | STRIDE | Tehdit                                                              | Kontrol kararı                                                              | İlk doğrulama |
| ------ | ------ | ------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------- |
| THR-01 | S,T    | Sahte CF/XFF header veya direct-origin ile rate-limit/audit bypass  | Cloudflare-only origin; Caddy overwrite/strip; Nest yalnız Caddy'ye güvenir | Faz 06        |
| THR-02 | I,E    | Admin'in public IP/Host/direct port üzerinden keşfi                 | Explicit private bind, public route yok, no wildcard fallback               | Faz 06/13     |
| THR-03 | I,E    | Public runtime'dan admin env/network/DB'ye yatay geçiş              | Ayrı composition/container/env/network/DB role, worker allowlist            | Faz 09/10     |
| THR-04 | S,T    | Yanlış listener/RP ID/origin veya DNS-01 boot race                  | Fixed RP ID/origin, Tailscale-ready dependency, private DNS-01              | Faz 06        |
| THR-05 | T,E    | MDX/JS/raw HTML/directive ile XSS/RCE                               | Runtime MDX yok, strict sanitize, allowlist directive, inert code block     | Faz 39/62     |
| THR-06 | I,E    | Secret/action/dependency üzerinden CI/CD veya runtime exfiltration  | Secret scan, full-SHA action, least privilege, runtime secret split         | Faz 03/09/57  |
| THR-07 | I,E    | Provider/redirect/DNS rebinding ile metadata/private/Tailscale SSRF | Host/redirect/IP allowlist, connect IP check, timeout/size/redirect limit   | Faz 34/51/72  |
| THR-08 | S,T,R  | Forged webhook veya replay ile duplicate/yanlış publish             | Raw-body HMAC, delivery unique, repository allowlist, reconciliation        | Faz 49/50     |
| THR-09 | T,R    | Upstream asset/locator değişimi veya recovery rebind istismarı      | Immutable identity, exact-digest rebind, digest change yank/review          | Faz 51/54     |
| THR-10 | T,D,E  | MIME spoof, SVG/polyglot, pixel flood, zip-slip/bomb                | Quarantine, magic/parser/structure checks, Sharp re-encode, no execute      | Faz 27/51     |
| THR-11 | T,R,D  | Eski backup/heartbeat/ack replay veya stale deadline                | Run/manifest/digest binding, separate credentials, creation-time + 26h      | Faz 24/61     |
| THR-12 | S,R,E  | Session/MFA/RBAC/IDOR ile privileged işlem                          | Mandatory MFA, object-level RBAC, re-auth, append-only audit                | Faz 17–19     |
| THR-13 | I      | Disabled modül/draft/unpublished locale/stale cache sızıntısı       | Tüketici bazlı module-state, published filters, outbox invalidation         | Faz 20/37/42  |
| THR-14 | R,D    | Incident/emergency yolunun audit üretmemesi veya fallback açması    | Local audited CLI, offline journal, severity runbook, no public fallback    | Faz 04/22/61  |
| THR-15 | I,D    | Test/staging'in production secret/data/availability'yi etkilemesi   | Ephemeral env, no production secret/data, production-safe smoke only        | Faz 04/57     |

## 6. Abuse case ve tabletop senaryoları

Bunlar Faz 04 design walkthrough sonuçlarıdır; runtime exploit iddiası değildir. Gerçek saldırı testleri ilgili fazlarda izole ortamda yapılır.

| Senaryo                | Saldırgan davranışı                                                                       | Beklenen fail-closed sonuç                                                                            | Doğrulanacağı faz |
| ---------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------- |
| Public RCE             | `api-public` env/filesystem/network ve admin endpoint'i arar                              | Admin module/secret/network yok; public DB role audit silemez; admin runtime etkilenmez               | 09/10/60          |
| Origin spoofing        | Doğrudan origin'e `CF-Connecting-IP`/XFF gönderir                                         | Origin Cloudflare dışıysa reddedilir; header normalize/strip; canonical IP değişmez                   | 06                |
| Tailscale outage       | Admin hostname'e public interface/Host/direct port dener                                  | Public route/listener yok; wildcard fallback yok; console/lokal CLI + audit                           | 06/13/60          |
| DNS token race         | Hardening öncesi token veya geniş scope kullanılmaya çalışılır                            | Secret gate token'ı reddeder; zone-scoped DNS edit; yalnız private Caddy                              | 06                |
| Stored content payload | MDX expression, import/export, raw HTML, malicious directive, code block payload kaydeder | Çalıştırılmaz; sanitize/allowlist dışı çıktı oluşmaz; docs/RSS/search/API aynı sonucu verir           | 39/42/62          |
| SSRF chain             | Provider URL redirect/DNS rebinding/metadata/RFC1918/Tailscale/Docker hedefine gider      | Her hop ve connect IP reddedilir; timeout/size/redirect limit; secret exfil olmaz                     | 34/51/72          |
| Webhook replay         | İmzalı eski delivery veya duplicate delivery tekrar oynatılır                             | Dedupe ve provider-state reconciliation duplicate/yanlış publish üretmez                              | 49/50             |
| Locator/digest attack  | Aynı locator'da byte değiştirir veya re-upload sonrası rebind ister                       | Digest farkı source disable + yank + review; aynı digest + yeni locator yalnız owner/MFA/audit rebind | 51/54             |
| Malicious upload       | Polyglot/SVG/pixel flood/zip-slip/compression bomb yükler                                 | Quarantine, structural validation ve re-encode public alandan önce durdurur; execute yok              | 27/51             |
| Backup replay          | Eski package/heartbeat/ack veya eski `creation_time` gönderir                             | Freshness/dead-man/retention ilerlemez; yeni restore point doğrulanmadan eski silinmez                | 24/61             |
| Admin session theft    | Çalıntı session ile role/publish/rebind mutation dener                                    | Object RBAC ve yakın re-auth ister; audit append-only; session revoke uygulanır                       | 17–19             |
| Module disable         | Kapanan modül route/search/sitemap/RSS/redirect/worker/consumer'larını dener              | Public veri ve redirect hedefi temizlenir; worker güncel state ile durur; admin verisi korunur        | 20/37/42          |
| CI fork attack         | Fork PR secret okumaya veya `pull_request_target`/mutable action kullanmaya çalışır       | Token read-only/secret yok; workflow contract ihlali reddedilir                                       | 03                |
| Emergency fallback     | Tailscale kesintisinde public admin endpoint açılmaya çalışılır                           | Endpoint açılmaz; provider console/lokal CLI audit/offline journal kullanır                           | 06/60             |

## 7. Risk değerlendirme yöntemi

Olasılık ve etki 1–5 aralığındadır; skor = olasılık × etki. Bantlar: **1–4 Low, 5–9 Medium, 10–15 High, 16–25 Critical**. Skor bir güvenlik finding severity'si değil, tasarım önceliğidir. Gerçek Critical finding her zaman launch blocker'dır; High finding yalnız süreli/telafi kontrollü/owner onaylı istisnadır.

| Risk                                   |    Inherent | Residual | Durum ve kabul edilen sınır                                                                                                                            |
| -------------------------------------- | ----------: | -------: | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| RISK-01 Public RCE → private admin     | 20 Critical | 5 Medium | Runtime/secret/DB izolasyonu; Faz 09/10/60 kanıtı gerekir                                                                                              |
| RISK-02 Admin public exposure          | 20 Critical | 5 Medium | Explicit private bind + negatif test; Faz 06/13                                                                                                        |
| RISK-03 Runtime content code execution | 16 Critical |    4 Low | Runtime MDX yok; sanitizer/directive allowlist; Faz 39/62                                                                                              |
| RISK-04 GitHub direct detection window |     15 High | 5 Medium | Varsayılan 15 dk reconciliation arasındaki değişiklik penceresi kabul edilir; digest/identity değişiminde disable + yank; Stage 2 cache byte garantisi |
| RISK-05 Secret/recovery exfiltration   | 20 Critical | 5 Medium | Runtime split, offline decrypt, no VDS GitHub write credential                                                                                         |
| RISK-06 Tailscale outage               |     12 High | 8 Medium | Public fallback yok; provider console/lokal emergency CLI                                                                                              |
| RISK-07 Single VDS/power/network loss  |     15 High | 5 Medium | Encrypted off-device backup, external dead-man, restore/DR provası                                                                                     |
| RISK-08 Malicious artifact/media       | 20 Critical | 5 Medium | Quarantine/validation/re-encode/publish gate                                                                                                           |
| RISK-09 CI/CD compromise               |     15 High | 5 Medium | SHA pin, read-only token, lockfile/cache/dependency/SAST controls                                                                                      |
| RISK-10 Log/telemetry privacy leakage  |     12 High |    4 Low | Redaction, minimization, bounded aggregate telemetry                                                                                                   |

Residual skorlar kontrollerin **tasarlandığı** durumu gösterir. İlgili runtime testi geçmeden kontrol “implemented” sayılmaz ve launch acceptance tamamlanmış olmaz.

## 8. Değişmez güvenlik invariants

1. `api-public` admin module/secret/network yüklemez; `api-admin` public listener/network taşımaz.
2. Worker public HTTP surface açmaz; her job schema + allowlist + güncel module/permission state kontrolünden geçer.
3. Public/admin Caddy wildcard bind etmez; private admin Tailscale IP yoksa başlamaz.
4. Public emergency admin HTTP fallback yoktur.
5. Runtime MDX, raw HTML, JS expression, import/export ve executable content directive yoktur.
6. Runtime DB rolleri audit UPDATE/DELETE yapamaz.
7. Public ve admin session/cookie/realm ayrıdır; admin MFA zorunludur.
8. Provider fetch host/redirect/IP/DNS rebinding kontrollerinden geçer; private/metadata/Tailscale/Docker hedefleri reddedilir.
9. Artifact immutable identity ve exact digest doğrulanmadan publish/rebind yapılmaz; digest değişimi yank üretir.
10. `yanked` release recovery rebind ile publish'e dönmez; archived release yeniden publish edilmez.
11. Heartbeat `creation_time + 26h` kullanır; replay/eski/geç doğrulama freshness/dead-man/retention ilerletmez.
12. VDS'de artifact private key veya GitHub write credential bulunmaz; recovery offline owner decrypt + out-of-band upload kullanır.
13. Production test ortamı production secret/data kullanmaz; production'da destructive/load/exploit test çalışmaz.
14. Modül disable route/API/search/sitemap/RSS/redirect/worker/cache yüzeylerinde sızıntı bırakmaz.
15. Gerçek Critical finding owner risk acceptance ile lansmana geçirilemez.

## 9. Fazlara göre doğrulama haritası

| Alan                 | Zorunlu kanıt                                                                                                | Faz         |
| -------------------- | ------------------------------------------------------------------------------------------------------------ | ----------- |
| CI/supply chain      | Negatif lint/type/test PR block, exact cache/offline, secret/dependency/SAST                                 | 03          |
| Host/admin network   | SSH/firewall, explicit bind, direct-origin/Host header, iki Caddy boot/reboot, DNS-01                        | 05–06       |
| Runtime/secret/DB    | Composition, env/filesystem/network, DB grant/deny, audit immutability                                       | 09–10       |
| Admin access         | Private shell, MFA/session, RBAC/IDOR, re-auth                                                               | 13/17/18    |
| Audit/observability  | Append-only audit, redaction, alert, external dead-man                                                       | 19/22       |
| Backup/recovery      | age ciphertext, replay/stale heartbeat, creation-time deadline, isolated restore, escrow exact-byte recovery | 24/61       |
| Content/media/search | Markdown/XSS, upload/archive, published/module/locale filters, cache invalidation                            | 20/27/37–42 |
| Release supply chain | Webhook signature/replay, quarantine, immutable identity, locator rebind, yank/archive                       | 48–54       |
| Deployment           | Ephemeral E2E, protected production approval, image digest, smoke/rollback                                   | 57          |
| Launch security      | SAST/DAST/dependency/container/secret, runtime isolation, abuse-case regression, incident tabletop           | 60–63       |

## 10. Review sonucu, sınırlar ve rollback

Altı zorunlu karar alanı ADR-002, ADR-004, ADR-009, ADR-013, ADR-015 ve ADR-016 ile review edildi. 11 trust boundary, 15 threat ve 10 risk kaydı kontrol/faz eşlemesine sahip. Tasarımda açık Critical/High residual risk veya owner acceptance gerektiren yeni bir finding bırakılmadı.

Bilinen ve açıkça sınırlı kalan konular:

- GitHub direct için reconciliation'lar arasında detection window vardır; mutlak byte değişmezliği iddiası yoktur.
- CurseForge/Modrinth byte-level proxy/rehost garantisi kapsam dışıdır.
- Tailscale/private DNS ve provider console bağımlılığı kabul edilir; public fallback üretilmez.
- Tek VDS availability riski off-device backup/external alarm/DR ile azaltılır, çoklu-host HA vaadi verilmez.

Güvenlik kararını gevşetmek rollback değildir. Uygulama hatasında ilgili yüzey/runtime/source izole edilir, secret'lar temiz ortamdan rotate edilir ve forward-fix aynı negatif testlerle doğrulanır. Production rollback ancak Faz 57'deki kontrollü deployment ve Faz 61'deki restore/DR yordamlarıyla yapılır.
