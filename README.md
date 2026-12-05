# Orvynd Platform

Orvynd.com; Minecraft plugin/mod projeleri, sürümleri, dokümantasyonu, changelog'u ve indirme kaynakları için geliştirilecek platformdur.

**Implementation durumu:** Faz 05 **PASS**; Tailscale tagged server, non-root SSH/sudo, baseline host firewall ve reboot doğrulaması tamamlandı  
**Production etkisi:** Faz 00–04 yalnız tasarım/CI; Faz 05'te kontrollü Tailscale/SSH/UFW hardening yapıldı, eski workload korundu ve DNS/uygulama secret'ı eklenmedi.

## Kaynak dokümanlar

- [Ana plan ve ürün kararları](./docs/plan/README.md)
- [Faz yol haritası](./docs/plan/08-roadmap.md)
- [Test ve güvenlik stratejisi](./docs/plan/07-test-strategy.md)
- [Threat model ve güvenlik ADR'leri](./docs/security/threat-model.md)
- [Review karar kaydı](./docs/plan/10-review-decisions.md)
- [Review kaynakları](./docs/reviews/README.md)
- [Faz kanıt kayıtları](./docs/phase-evidence/)

## Geliştirme

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm lint
pnpm typecheck
pnpm test
pnpm test:ci
pnpm format:check
pnpm check:secrets
pnpm smoke:foundation
```

Node.js `24.x` ve pnpm `11.15.0` kullanılır. Dependency boundary kontrolü için `pnpm check:boundaries` çalıştırılır.

## CI kalite kapıları

Pull request'ler lockfile/pnpm store doğrulaması, workspace boundary, secret/dependency/SAST taraması, lint, typecheck, unit/boundary testleri, production build ve runtime smoke kapılarından geçer. Workflow action'ları full commit SHA ile pinlidir. `main` üzerindeki branch protection dört required check'i ve admin bypass yasağını uygular; gerçek lint/type/test PR'larının üçü de `BLOCKED` ile doğrulanmıştır.

GitHub CI kurulumu ve negatif prova yordamı: [GitHub CI kurulum runbook'u](./docs/runbooks/github-ci-setup.md).

## Değişmez implementation ilkeleri

- Public web, private admin, `api-public`, `api-admin` ve worker runtime/secret/DB rol sınırları ayrıdır.
- Admin yalnızca Tailscale üzerinden erişilebilir; public acil admin HTTP fallback'i yoktur.
- Her faz bağımsız acceptance testleri ve kısa kanıt kaydıyla tamamlanır.
- Gerçek Critical güvenlik bulgusu owner acceptance ile lansmana geçirilemez.
- Secret, private key, token veya recovery code repository'ye yazılmaz.
- Production VDS'deki eski workload yalnızca envanter, gerekli veri yedeği ve owner onayıyla kaldırılır.

## Faz kanıtları

- [Faz 00 — Doküman ve review baseline'ı](./docs/phase-evidence/phase-00.md): PASS
- [Faz 01 — VDS/eski workload envanteri ve decommission planı](./docs/phase-evidence/phase-01/phase-01.md): PASS
- [Faz 02 — Monorepo ve package boundaries](./docs/phase-evidence/phase-02/phase-02.md): PASS
- [Faz 03 — CI kalite kapıları](./docs/phase-evidence/phase-03/phase-03.md): PASS — GitHub negatif PR/branch-protection ve merged `main` CI/CodeQL kanıtları dahil
- [Faz 04 — Threat model ve güvenlik ADR'leri](./docs/phase-evidence/phase-04/phase-04.md): PASS — 11 güven sınırı, 15 tehdit, 6 ADR ve 20 negatif test
- [Faz 05 — Tailscale ve baseline SSH/host firewall](./docs/phase-evidence/phase-05/phase-05.md): PASS — root/password SSH kapalı, Tailscale-only SSH, provider console ve reboot provası
- [Faz 05 hardening runbook'u](./docs/runbooks/phase05-host-hardening.md): uygulanmış SSH/firewall cutover ve recovery adımları
- [Eski workload decommission runbook'u](./docs/runbooks/old-workload-decommission.md): planlandı, Faz 07'ye kadar çalıştırılmaz
- [Faz 08 — İzole PostgreSQL ve Redis](./docs/phase-evidence/phase-08/phase-08.md): PASS — izole production data stack, dış port negatifleri ve temiz controlled reboot kabulü
