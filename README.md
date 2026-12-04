# Orvynd Platform

Orvynd.com; Minecraft plugin/mod projeleri, sürümleri, dokümantasyonu, changelog'u ve indirme kaynakları için geliştirilecek platformdur.

**Implementation durumu:** Faz 03 yerel implementation ve testleri tamamlandı; gerçek GitHub PR/branch-protection provası için owner kurulumu bekleniyor  
**Production etkisi:** Faz 00–03 boyunca production VDS, DNS, firewall, container, volume veya secret değişikliği yapılmadı.

## Kaynak dokümanlar

- [Ana plan ve ürün kararları](./docs/plan/README.md)
- [Faz yol haritası](./docs/plan/08-roadmap.md)
- [Test ve güvenlik stratejisi](./docs/plan/07-test-strategy.md)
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

Pull request'ler lockfile/pnpm store doğrulaması, workspace boundary, secret/dependency/SAST taraması, lint, typecheck, unit/boundary testleri, production build ve runtime smoke kapılarından geçer. Workflow action'ları full commit SHA ile pinlidir; `main` için required check ve branch protection contract'ı `.github/branch-protection.json` içindedir.

GitHub repository/auth owner kurulumu ve gerçek PR merge-block provası için: [GitHub CI kurulum runbook'u](./docs/runbooks/github-ci-setup.md).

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
- [Faz 03 — CI kalite kapıları](./docs/phase-evidence/phase-03/phase-03.md): yerel PASS; GitHub PR/branch-protection provası owner kurulumu bekliyor
- [Eski workload decommission runbook'u](./docs/runbooks/old-workload-decommission.md): planlandı, Faz 07'ye kadar çalıştırılmaz
