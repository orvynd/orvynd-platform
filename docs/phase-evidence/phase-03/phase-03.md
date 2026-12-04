# Faz 03 — CI kalite kapıları

**Durum:** Yerel implementation ve testler **PASS**. GitHub üzerinde gerçek PR merge-block provası ve branch protection uygulaması owner GitHub yetkilendirmesi bekliyor.  
**Kapsam:** GitHub Actions kalite kapıları, lockfile/pnpm store cache doğrulaması, secret/dependency/SAST taramaları, negatif kalite testleri ve branch protection contract'ı  
**Doğrulanan implementation baseline:** `8c82bba`<br>
**Production etkisi:** Yok. VDS, Keenetic, DNS, Docker production workload'u ve production secret'larına dokunulmadı.

## Kabul kriterleri

| Kriter | Yerel kanıt | Durum |
|---|---|---|
| Bozuk format PR'ı bloklar | Gerçek Prettier kontrolü geçici biçim hatasına karşı non-zero döndü | PASS (komut) |
| Bozuk lint PR'ı bloklar | Gerçek ESLint komutu geçici lint hatasına karşı non-zero döndü | PASS (komut) |
| Bozuk type PR'ı bloklar | Gerçek `@orvynd/core` typecheck'i `TS2322` ile non-zero döndü | PASS (komut) |
| Bozuk test PR'ı bloklar | Gerçek Vitest komutu geçici failing test ile non-zero döndü | PASS (komut) |
| Lockfile drift'i bloklar | Manifest değiştirilmiş geçici workspace `ERR_PNPM_OUTDATED_LOCKFILE` ile reddedildi | PASS |
| pnpm cache doğrulaması | Boş store'a kurulum → bütün `node_modules` silme → yalnız store/lockfile ile offline kurulum | PASS |
| GitHub'da required-check/merge block | Gerçek PR ve branch protection gerekiyor | **Manuel owner adımı** |

Yani kalite komutlarının hataları gerçekten yakaladığı yerel olarak kanıtlandı; GitHub'ın bu check'leri zorunlu kılması owner repository/auth kurulumundan sonra ayrıca provayla doğrulanacak.

## CI akışı

### 1. `Lockfile and pnpm store`

- `actions/checkout`, `pnpm/action-setup` ve `actions/setup-node` full commit SHA ile pinlendi.
- Runner `ubuntu-24.04`, Node `.nvmrc` (`24.18.0`), pnpm `11.15.0`.
- Cache yalnız pnpm content-addressable store için; `node_modules` cache'lenmez.
- Cache key `actions/setup-node` üzerinden root `pnpm-lock.yaml` hash'ine bağlıdır.
- Kontroller:
  1. `pnpm install --frozen-lockfile --prefer-offline`
  2. `git diff --exit-code -- pnpm-lock.yaml`
  3. `pnpm install --offline --frozen-lockfile`
- İlk çalıştırmada store soğuk olabilir; bu iş cache'i doldurur. Sonraki işlerde exact cache hit aranır.

### 2. `Quality gates`

`dependencies` işine bağımlıdır:

1. `actions/setup-node` cache-hit output'u exact değilse **fail**.
2. `pnpm install --offline --frozen-lockfile` ile yalnız cache/store kullanılır.
3. Lockfile değişmediğinin doğrulanması.
4. Workspace boundary kontrolü.
5. CI configuration ve negatif kalite testleri.
6. Secret scan.
7. Prettier format kontrolü.
8. Lint, typecheck, unit/boundary testleri.
9. Production build.
10. Public web/admin/API/worker runtime smoke.
11. `pnpm audit --audit-level high`.

Hiçbir job/step `continue-on-error` kullanmaz; bütün job'larda `timeout-minutes` vardır. Workflow `pull_request_target` kullanmaz ve varsayılan token yalnız `contents: read` olur.

### 3. Diğer PR güvenlik kapıları

- **Dependency review:** PR'da high+ dependency değişikliğini reddeder.
- **CodeQL SAST:** JavaScript/TypeScript `security-extended`; PR, `main`, haftalık schedule ve manuel tetikleme.
- **Secret scan:** Private key, GitHub token, AWS access key, age secret key, Google API key ve Slack token yüksek güvenli pattern'leri. Bulgu raporunda eşleşen değer değil yalnız dosya ve kural adı yer alır.
- **Dependabot:** GitHub Actions ve npm için haftalık güncelleme PR'ları.

## Negatif testler

[ci-quality-gates.test.mjs](../../../scripts/tests/ci-quality-gates.test.mjs):

- Geçici biçimsiz dosya → Prettier non-zero.
- Geçici `no-unused-vars` dosyası → ESLint non-zero.
- Geçici `TS2322` dosyası → core typecheck non-zero.
- Geçici failing Vitest dosyası → test runner non-zero.
- Root ve workspace manifest'leri geçici dizine kopyalanıp dependency sürümü lockfile'dan saptırıldı → frozen-lockfile install non-zero.
- Bütün fixture'lar `finally` ile temizlendi.

[ci-config.test.mjs](../../../scripts/tests/ci-config.test.mjs):

- Mutable action ref (`@main`, `@v4`) reddedilir.
- Exact cache gate kaldırılırsa tespit edilir.
- Offline cache veya lockfile drift kontrolü kaldırılırsa tespit edilir.
- Zorunlu kalite komutu çıkarılırsa tespit edilir.
- Admin bypass ve mutable CodeQL ref'i reddedilir.
- Job adı ile branch protection required-check context'i birbirinden saparsa tespit edilir.

[ci-secret-scan.test.mjs](../../../scripts/tests/ci-secret-scan.test.mjs):

- Gerçek workspace secret pattern taramasından geçti.
- Private key fixture'ı yalnız kural adıyla raporlandı; içerik loglanmadı.
- Zararsız `.env.example` geçti; binary dosya tarama dışında tutuldu.

## Cache round-trip provası

[verify-pnpm-cache.mjs](../../../scripts/verify-pnpm-cache.mjs), ana workspace'ten bağımsız geçici bir workspace/store oluşturdu:

1. Yalnız manifest ve lockfile ile boş store'a frozen-lockfile kurulumu: **PASS**.
2. Geçici workspace'teki bütün `node_modules` dizinleri silindi.
3. Ağ yerine `pnpm install --offline --frozen-lockfile`: **PASS**.
4. Lockfile SHA-256 öncesi/sonrası aynı; digest çifti [phase-03-validation.json](./phase-03-validation.json) içinde.

Bu, cache'in `node_modules` kopyasına değil, lockfile'daki bütün paketleri içeren pnpm store'a dayandığını doğrular.

## Workflow ve doküman doğrulaması

- `actionlint` (digest pinli container): **PASS**, çıktı yok.
- CI config contract: **PASS**, 10 zorunlu kalite komutu, 4 required status check, 11 pinli action referansı.
- Secret scan: **PASS**, 0 bulgu; taranan dosya sayısı validation JSON'da.
- Dependency audit: **PASS**, 0 info/low/moderate/high/critical.
- Faz 00 plan/doküman regresyonu: **PASS**, 11 plan dosyası, 21 Markdown, 79 faz, broken link/fence yok.
- Runtime smoke: public/admin HTTP 200, API entrypoint'leri hazır, worker ayakta, bütün smoke process'leri temizlendi.

## Test ve build sonucu

| Kontrol | Sonuç |
|---|---|
| Temiz workspace + `pnpm install --frozen-lockfile` | PASS |
| `pnpm format:check` | PASS |
| `pnpm lint` | PASS |
| `pnpm typecheck` | PASS |
| `pnpm test` | PASS |
| `pnpm test:ci` | PASS — 15 test |
| `pnpm build` | PASS |
| Runtime smoke + cleanup | PASS |
| `pnpm audit --audit-level high` | PASS — 0 zafiyet |
| Actionlint | PASS |
| Cache round-trip | PASS |
| Lockfile değişmezliği | PASS |

Toplam CI negatif/config/secret testleri: **15**. Ayrıntılı sonuç: [phase-03-validation.json](./phase-03-validation.json). Artifact SHA-256 kayıtları: [phase-03-artifacts-sha256.txt](./phase-03-artifacts-sha256.txt); manifest kendisi hariç tracked dosyaların Git blob SHA-256 değerlerini taşır.

Tam doğrulama:

```powershell
node .\scripts\validate-phase-03.mjs --clean-install
```

## Branch protection

Hazır contract: [.github/branch-protection.json](../../../.github/branch-protection.json).

Zorunlu check'ler:

- `Lockfile and pnpm store`
- `Quality gates`
- `Dependency review`
- `CodeQL SAST`

Ayrıca strict/up-to-date branch, admin bypass kapalı, force-push ve branch deletion kapalı, conversation resolution ve linear history açık.

Uygulama script'i: [apply-branch-protection.ps1](../../../scripts/apply-branch-protection.ps1). Owner runbook'u: [github-ci-setup.md](../../runbooks/github-ci-setup.md).

## Güvenlik notları

- Workflow'lar `pull_request_target` kullanmaz; fork PR'larına write token veya secret verilmez.
- Third-party action'lar full SHA pinlidir; Dependabot güncelleme PR'ı açabilir.
- Secret scan bulgu değeri yazdırmaz. Yüksek güvenli baseline'dır; Faz 60'taki kapsamlı secret/SAST assessment yerine geçmez.
- CodeQL workflow'u PR/main/weekly çalışır. Repository private seçilirse code scanning lisans gereksinimi owner tarafından kontrol edilmelidir.
- Dependency review yalnız PR'da çalışır ve high+ severity'de bloklar.

## Kalan manuel adım

Bu ortamda GitHub remote ve authenticated `gh` yok. Owner şunları bir kez yapmalı:

1. GitHub'da repository oluşturup `main` dalını push etmek.
2. `gh auth login` ile CLI'ı yetkilendirmek.
3. `scripts/apply-branch-protection.ps1 -Repository <owner>/<repo>` çalıştırmak.
4. `scripts/prove-github-ci-gates.ps1 -Repository <owner>/<repo>` ile üç disposable PR'ın da merge'ünün engellendiğini ve exact cache hit/offline install davranışını otomatik doğrulamak.

Token/parola asistana veya sohbete verilmez. Ayrıntılar: [github-ci-setup.md](../../runbooks/github-ci-setup.md).

## Rollback / forward-fix

- Production rollback gerekmez.
- Hatalı CI değişikliği direct `main` push yerine forward-fix PR ile düzeltilir.
- Cache key lockfile dışına genişletilmez, offline gate kaldırılmaz ve check'ler `continue-on-error` yapılmaz.
- Branch protection gevşetme owner kararıdır; force-push kullanılmaz.