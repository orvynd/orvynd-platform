# Faz 04 — Threat model ve güvenlik ADR'leri

**Durum:** PASS  
**Kapsam:** Runtime split, private admin/TLS, güvenli runtime içerik, ephemeral staging, secret lifecycle/recovery ve incident response kararları  
**Production etkisi:** Yok. VDS, Keenetic, DNS, firewall, Docker workload ve production secret'larına dokunulmadı.

## Sonuç

Orvynd'in 11 güven sınırı, 15 STRIDE tehdidi ve 10 risk kaydı [threat model](../../security/threat-model.md) içinde kontrol ve implementation fazlarına bağlandı. Altı zorunlu karar alanı ayrı ADR'lerle review edildi:

- [ADR-002 — Runtime/secret/DB izolasyonu](../../security/adr/ADR-002-runtime-isolation.md)
- [ADR-004 — Tailscale-only private admin ve DNS-01 TLS](../../security/adr/ADR-004-private-admin-tls.md)
- [ADR-009 — Runtime MDX yerine güvenli Markdown/GFM](../../security/adr/ADR-009-safe-runtime-content.md)
- [ADR-013 — Ephemeral test/staging izolasyonu](../../security/adr/ADR-013-ephemeral-test-environments.md)
- [ADR-015 — Secret lifecycle ve recovery credential sınırları](../../security/adr/ADR-015-secret-lifecycle.md)
- [ADR-016 — Incident response ve emergency CLI](../../security/adr/ADR-016-incident-response.md)

ADR index'i: [docs/security/adr/README.md](../../security/adr/README.md). Makine tarafından doğrulanan karar/threat/risk sözleşmesi: [security-decisions.json](../../security/security-decisions.json).

## Kabul kriterleri

| Kriter | Kanıt | Durum |
|---|---|---|
| Runtime split review edildi | `api-public`/`api-admin`/worker/web composition, env/secret/network/DB role ve worker job allowlist sınırları | PASS |
| TLS/private admin review edildi | Tailscale-only explicit bind, wildcard/fallback yasağı, private DNS-01, fixed WebAuthn RP ID/origin, iki Caddy boot testi | PASS |
| Markdown/runtime content review edildi | Runtime MDX/raw HTML/JS expression yasağı, strict sanitize, allowlist directive, inert code block | PASS |
| Staging review edildi | Local/ephemeral CI, production secret/data yasağı, production destructive test yasağı, kalıcı staging yasağı | PASS |
| Secret/recovery review edildi | Runtime secret ayrımı, separated backup/heartbeat/escrow credentials, `creation_time + 26h`, offline decrypt, no VDS GitHub write credential | PASS |
| Incident review edildi | Severity/launch policy, evidence/redaction, local audited emergency CLI, offline journal, artifact/admin/VDS/Tailscale akışları | PASS |
| Threat/risk coverage | 11/11 boundary, 15 threat, 10 risk, 6/6 STRIDE kategorisi; orphan/unknown reference yok | PASS |
| Attack-security negative tests | 20 güvenlik mimarisi testi; yasak kararlar mutate edilince validator fail oluyor | PASS |

## Tehdit modeli doğrulaması

[verify-security-architecture.mjs](../../../scripts/verify-security-architecture.mjs) şunları doğrular:

- Altı zorunlu karar alanının tamamında ADR ve zorunlu ADR bölümleri bulunur.
- Public runtime admin module/network/secret alamaz.
- Admin public listener/network veya public webhook/GitHub App secret alamaz.
- Worker public HTTP açamaz; job schema + allowlist zorunludur.
- Runtime DB rolleri audit UPDATE/DELETE yapamaz.
- Public/admin Caddy wildcard bind veya missing-address fallback kullanamaz.
- Private admin `admin.orvynd.com` + WebAuthn RP ID ve DNS-01 sözleşmesinden sapamaz.
- Tailscale SSH, public emergency admin HTTP fallback ve Critical risk acceptance reddedilir.
- Runtime MDX, raw HTML, executable code block ve strict olmayan sanitizer reddedilir.
- Production secret/data ile test, persistent production staging ve destructive production test reddedilir.
- VDS GitHub write credential ve heartbeat receipt-time freshness reddedilir.
- Backup/heartbeat/escrow credential ayrımı ve offline owner recovery zorunludur.
- Her trust boundary bilinen threat'lere bağlanır; orphan threat, eksik STRIDE kategorisi, High/Critical residual risk ve bozuk security-doc linki reddedilir.

Negatif testler: [security-architecture.test.mjs](../../../scripts/tests/security-architecture.test.mjs). Bu testler modeldeki güvenlik kararlarını tek tek bozar ve validator'ın gerçekten reddettiğini kanıtlar.

## Tabletop saldırı senaryoları

Ayrıntılı 14 abuse case [threat model](../../security/threat-model.md) içinde. Faz 04 design walkthrough'unda özellikle şu üç incident kararı gözden geçirildi:

1. **GitHub direct digest değişimi:** Source disable + release `yanked` + security review + cache purge; recovery rebind yapılmaz. Locator-only aynı digest durumunda source kapalı kalır ve owner + yakın MFA + audit + exact-digest rebind gerekir.
2. **Tailscale outage:** Public admin/emergency HTTP fallback açılmaz. Provider console üzerinden lokal emergency CLI kullanılır; audit yoksa root-only append-only journal yazılır ve sonradan reconcile edilir.
3. **Public runtime compromise:** Admin env/secret/network/DB role bulunmaz. Etkilenen runtime izole edilir, public secret'lar temiz ortamdan rotate edilir ve audit/log/evidence korunur. Critical finding launch blocker olarak kalır.

Bunlar tasarım tatbikatıdır; runtime exploit veya production incident iddiası değildir. Gerçek negatif testler ilgili implementation fazlarında çalışacaktır.

## Test ve build sonucu

| Kontrol | Sonuç |
|---|---|
| Security architecture validator | PASS — 6 ADR, 11 boundary, 15 threat, 10 risk, 6 STRIDE |
| Security negative tests | PASS — 20 test |
| Workspace boundary regression | PASS |
| CI configuration/security regression | PASS |
| Prettier format check | PASS |
| ESLint | PASS |
| TypeScript typecheck | PASS |
| Unit/boundary/security tests | PASS |
| Production build | PASS |
| Secret scan | PASS |
| Plan/doküman regresyonu | PASS |
| Security documentation internal links | PASS |

Ayrıntılı machine-readable sonuç: [phase-04-validation.json](./phase-04-validation.json).

Tekrar çalıştırma:

```powershell
node .\scripts\validate-phase-04.mjs
```

## Güvenlik notları ve residual riskler

- Tasarımda açık Critical/High residual risk bırakılmadı; residual risklerin tamamı en fazla Medium seviyede ve doğrulama fazlarına bağlı.
- GitHub direct için iki reconciliation arasındaki detection window açıkça kabul edilir; mutlak byte değişmezliği iddia edilmez.
- CurseForge/Modrinth byte-level proxy/rehost garantisi kapsam dışıdır.
- Tailscale/private DNS ve provider console bağımlılığı public fallback yerine kontrollü operasyonla ele alınır.
- Tek VDS availability riski off-device encrypted backup, external dead-man ve DR provasıyla azaltılır; HA vaadi verilmez.
- ADR'lerdeki kontroller implementation kanıtı sayılmaz. İlgili runtime testleri geçmeden kontrol implemented veya launch-ready kabul edilmez.

## Rollback / forward-fix

- Bu faz yalnız dokümantasyon ve validation ekler; production rollback gerekmez.
- Güvenlik kararını gevşetmek rollback değildir. Yeni ADR/revision, negatif test ve owner review gerekir.
- Runtime ihlali bulunursa ilgili yüzey/runtime/source izole edilir, secret'lar temiz ortamdan rotate edilir ve forward-fix aynı negatif testlerle doğrulanır.
- Production değişiklikleri Faz 05/06 hardening gate'lerinden önce başlatılmaz.