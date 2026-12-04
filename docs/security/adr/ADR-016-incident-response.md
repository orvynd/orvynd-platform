# ADR-016 — Severity-driven incident response ve emergency operations

**Durum:** Accepted design baseline; alarm altyapısı Faz 22, runbook provası Faz 60–61  
**Karar alanı:** Incident response, evidence ve emergency CLI  
**İlgili tehditler:** THR-02, THR-06, THR-09, THR-11, THR-14

## Bağlam

Güvenlik kontrolleri ihlali tamamen ortadan kaldırmaz. Tailscale/VDS/GitHub/provider kaybı veya compromise anında public HTTP fallback, kontrolsüz secret rotation ve delil kaybı ikinci bir ihlal üretebilir. Kritik finding'in owner tarafından kabul edilerek lansmana geçirilmesi yasaktır.

## Karar

### Severity ve launch etkisi

| Seviye             | Örnek                                                                                  | İlk cevap                                                  | Launch etkisi                                                                     |
| ------------------ | -------------------------------------------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Critical / SEV-1   | Public admin, auth bypass, RCE, aktif veri sızıntısı, digest/identity compromise       | Hemen containment, owner, evidence koruma, secret rotation | Kanıtlı false-positive/unreachable değilse blocker; risk acceptance ile geçilemez |
| High / SEV-2       | Şüpheli admin hesabı, exploit preconditions olan ciddi açık, artifact source anomalisi | Aynı gün triage ve kontrollü containment                   | Yalnız süreli, telafi kontrollü ve owner onaylı istisna                           |
| Medium/Low / SEV-3 | Sınırlı abuse, defense-in-depth eksikliği                                              | Roadmap/planlı düzeltme                                    | Dokümante edilir                                                                  |

### Ortak akış

1. **Detect/triage:** UTC zaman, correlation/request ID, actor, asset ve etkilenen runtime kaydedilir.
2. **Contain:** İlgili source/module/session/network/runtime kapatılır; public HTTP admin fallback açılmaz.
3. **Preserve:** Audit, structured log, job/webhook kaydı ve mümkünse snapshot korunur; secret/cookie/token rapora kopyalanmaz.
4. **Eradicate/recover:** Temiz secret/image/host kullanılır; doğrulanmış backup veya exact-byte recovery uygulanır.
5. **Review:** Root cause, detection gap, regression test ve rollback/forward-fix kaydedilir.

### Emergency CLI

Provider console üzerinden lokal CLI yalnız `release yank`, `module maintenance`, `session revoke` ve `source disable` komutlarını destekler. Normal admin API yerine geçmez, public endpoint açmaz ve audit üretir. DB erişilemiyorsa root-only append-only lokal journal kullanılır; DB dönüşünde audit ile reconcile edilir.

### Özel akışlar

- **Şüpheli artifact:** source/release disable + cache purge → provider state/audit/job inceleme → etkilenen sürümleri belirleme → exact-byte offline recovery/rebind veya temiz artifact ile yeni sürüm/security duyurusu.
- **Admin hesabı şüphesi:** session revoke → Tailscale cihaz/ACL inceleme → temiz cihazdan secret rotation → audit/login inceleme → kontrollü deploy/rollback.
- **VDS compromise:** kontrollü trafik kesme/maintenance → snapshot imkânı → temiz sistemden secret rotation → temiz image/host kurulumu → doğrulanmış backup'tan dönüş → kalan veri/workload incelemesi.
- **Tailscale outage:** public admin fallback yok; provider console/lokal CLI kullanılır, external uptime/dead-man alarmı korunur.

## Değerlendirilen alternatifler

- **Public emergency admin endpoint:** Yeni auth-bypass yüzeyi nedeniyle reddedildi.
- **Otomatik rebuild/re-upload:** Digest identity ve supply-chain kanıtını bozduğu için reddedildi.
- **Önce logları/secret'ları toplamak:** Delil ve secret sızıntısı riskini artırdığı için kontrollü koruma seçildi.
- **Critical risk acceptance:** Açık ürün güvenlik politikasıyla çeliştiği için reddedildi.

## Güvenlik invariants

1. Incident sırasında da public admin/emergency HTTP fallback açılmaz.
2. Secret, cookie, authorization header ve private key incident kanıtına yazılmaz.
3. Emergency komutları audit veya offline journal üretmeden tamamlanmış sayılmaz.
4. Digest/identity değişiminde rebind yapılmaz; source disable + yank + review uygulanır.
5. Recovery exact digest, temiz image/host ve doğrulanmış backup olmadan tamamlanmış sayılmaz.
6. Gerçek Critical finding launch blocker'dır.

## Doğrulama

- Faz 04: artifact digest, Tailscale outage ve public runtime compromise tabletop senaryoları.
- Faz 19: DB-level append-only audit.
- Faz 22: alarm, redaction ve external uptime/dead-man.
- Faz 24/61: backup/restore ve offline recovery provası.
- Faz 54: locator-only rebind ve digest-change yank davranışı.
- Faz 60: incident/emergency CLI/rollback runbook tatbikatı.

## Sonuç ve rollback

Bu karar incident anında hız kadar kontrollü containment ve kanıt bütünlüğünü de zorunlu kılar. Yanlış containment public availability'yi etkileyebilir; bu nedenle her adım audit ve doğrulama taşır. Rollback, güvenlik kontrolünü gevşetmek değil, izole/temiz durumu korumak ve forward-fix uygulamaktır.
