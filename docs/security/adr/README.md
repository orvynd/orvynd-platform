# Güvenlik ADR index'i

Bu dizin Faz 04'te review edilen güvenlik kararlarının uygulanabilir sözleşmesini taşır. Mimari kararların kaynak özeti [02-system-architecture.md](../../plan/02-system-architecture.md) içindedir. ADR-015 ve ADR-016 Faz 04'te secret lifecycle ve incident response için ayrıntılandırılan yeni numaralardır; mevcut ADR-001–014 numaraları korunur.

| ADR                                                 | Karar                                                   | Faz 04 durumu                                         |
| --------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------- |
| ADR-001                                             | Tek kod tabanlı modüler monolit                         | Plan baseline                                         |
| [ADR-002](./ADR-002-runtime-isolation.md)           | Runtime/secret/DB izolasyonu                            | Reviewed                                              |
| ADR-003                                             | Ayrı private admin ve Tailscale-only erişim             | ADR-004 ile birlikte reviewed                         |
| [ADR-004](./ADR-004-private-admin-tls.md)           | Private admin TLS, explicit bind ve WebAuthn origin     | Reviewed                                              |
| ADR-005                                             | PostgreSQL source of truth                              | Plan baseline                                         |
| ADR-006                                             | Redis queue/cache/counter                               | Plan baseline                                         |
| ADR-007                                             | GitHub canonical artifact                               | Plan baseline                                         |
| ADR-008                                             | CurseForge-first UX                                     | Plan baseline                                         |
| [ADR-009](./ADR-009-safe-runtime-content.md)        | Runtime MDX yok; güvenli Markdown/directive             | Reviewed                                              |
| ADR-010                                             | Git UI i18n + DB dynamic i18n                           | Plan baseline                                         |
| ADR-011                                             | A/B testing yok                                         | Plan baseline                                         |
| ADR-012                                             | Provider abstraction                                    | Plan baseline                                         |
| [ADR-013](./ADR-013-ephemeral-test-environments.md) | Production'dan ayrı ephemeral test/staging              | Reviewed                                              |
| ADR-014                                             | Immutable identity/digest ve detect-and-yank            | Plan baseline; ADR-015/016 ile recovery/incident bağı |
| [ADR-015](./ADR-015-secret-lifecycle.md)            | Secret lifecycle, credential ayrımı ve güvenli recovery | Reviewed                                              |
| [ADR-016](./ADR-016-incident-response.md)           | Severity-driven incident response ve emergency CLI      | Reviewed                                              |

## Review kuralları

- Accepted ADR implementation kanıtı değildir; ilgili faz acceptance testleri geçmeden kontrol “implemented” sayılmaz.
- Güvenlik invariant'ını gevşeten değişiklik yeni ADR/revision, negatif test ve owner review gerektirir.
- Public admin fallback, runtime MDX, wildcard bind, VDS GitHub write/decrypt credential ve production destructive test kararları bu baseline ile yasaktır.
- Threat/risk eşlemeleri [security-decisions.json](../security-decisions.json), saldırı senaryoları ve faz doğrulama haritası [threat-model.md](../threat-model.md) içindedir.
