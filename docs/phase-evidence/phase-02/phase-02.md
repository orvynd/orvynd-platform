# Faz 02 — Monorepo ve package boundaries

**Durum:** PASS  
**Kapsam:** pnpm/Turborepo workspace iskeleti, public/admin/API/worker entry'leri, ortak package'lar ve statik dependency boundary kontrolleri  
**Production etkisi:** Yok. VDS, Keenetic, Docker production workload'u, DNS, firewall ve secret'lara dokunulmadı.

## Kabul kriterleri

- Temiz kurulum: `node_modules` ve build output'ları silindikten sonra `pnpm install --frozen-lockfile` başarılı.
- Build: Public web, private admin, NestJS public/admin entry'leri ve worker production build başarılı.
- Lint ve typecheck: Bütün workspace'lerde başarılı.
- Public/admin/worker dependency sınırları: Manifest, kaynak import grafiği ve negatif fixture testleriyle doğrulandı.
- Faz kanıt kaydı ve rollback/forward-fix notu: Bu dokümanda.

## Workspace yapısı

```text
apps/
  web/                 # Public Next.js; local port 3000
  admin/               # Private admin Next.js; local port 3010
  api/                 # NestJS public-main + admin-main
  worker/              # Nest application context; HTTP listener yok
packages/
  core/                # Framework bağımsız domain primitives
  database/            # Drizzle/schema/role sınırı için ayrılmış package
  contracts/           # API contract/type sınırı
  ui/                  # Orvynd UI primitive sınırı
  config/              # Paylaşılan TypeScript config'leri
  content/             # Güvenli Markdown/directive package sınırı
  i18n/                # EN/TR locale primitives
infra/
```

Toplam 11 workspace: dört application ve yedi shared package. Her Minecraft projesi bu monoreponun dışında, kendi repository'sinde kalacaktır.

### Toolchain

- Node.js `24.18.0`, pnpm `11.15.0`, lockfile zorunlu
- TypeScript `6.0.3`, Turborepo `2.11.13`
- Next.js `16.5.0`, React `19.3.1`
- NestJS `12.6.3`
- ESLint `10.16.0`, typescript-eslint `8.74.0`
- Vitest `5.1.2`, Node test runner

Doğrudan dependency sürümleri exact pinlendi; `pnpm-lock.yaml` repository'ye dahil edildi.

## Runtime ve dependency sınırları

| Workspace | İzin verilen iç bağımlılıklar | Doğrulanan yasaklar |
|---|---|---|
| `@orvynd/web` | core, contracts, UI, config, content, i18n | database, NestJS, BullMQ, Drizzle, Redis/Postgres server client |
| `@orvynd/admin` | core, contracts, UI, config, content, i18n | database, NestJS, BullMQ, Drizzle, Redis/Postgres server client |
| `@orvynd/api` | core, contracts, database, config, content, i18n | Next.js, React, UI |
| `@orvynd/worker` | core, contracts, database, config, content, i18n | Next.js, React, UI, Express HTTP adapter |
| `core` | Yok | Next/Nest/React/Drizzle/BullMQ/Redis/Postgres |
| `database` | core, config | Next/React/BullMQ |
| `contracts` | core | Next/React/Drizzle/BullMQ/Redis/Postgres |
| `ui` | core | Next/Nest/Drizzle/BullMQ/Redis/Postgres/Express |
| `content` | core, contracts | Next/React/Drizzle/BullMQ/Redis/Postgres |
| `i18n` | core | Next/React/Drizzle/BullMQ/Redis/Postgres |
| `config` | Yok | Next/React/Nest/Drizzle/BullMQ |

Ek kurallar:

- Bir workspace başka workspace'i yalnız manifest'te bildirerek ve allowlist içindeyse kullanabilir.
- Kaynak importları TypeScript AST ile taranır; `import`, `export`, dynamic `import`, `require` ve `import equals` ele alınır.
- Paket dışına kaçan relative import ve workspace dependency cycle reddedilir.
- `@orvynd/api` public entry admin modülünü, admin entry public modülünü import edemez.
- `public-main.ts` yalnızca `PublicAppModule`, `admin-main.ts` yalnızca `AdminAppModule` composition'ını doğrular.
- Worker kaynağında `.listen(...)` bulunması reddedilir.
- Negatif fixture testi; undeclared/forbidden dependency, cross-entry import ve worker HTTP/UI ihlallerinin gerçekten yakalandığını doğrular.

Bu faz **statik package boundary** sağlar. Container, env, network, secret ve DB role izolasyonu sırasıyla Faz 08–10'da uygulanacak ve runtime testleriyle kanıtlanacaktır.

## Runtime smoke sonucu

Build edilmiş artifact'lar lokal loopback üzerinde ayrı process'lerle başlatıldı:

| Runtime | Test sonucu |
|---|---|
| Public web `127.0.0.1:43120` | HTTP 200 ve `Orvynd` içeriği |
| Admin web `127.0.0.1:43121` | HTTP 200, `Orvynd Admin`, `noindex` + `nofollow` |
| Public API `127.0.0.1:43122` | `PublicAppModule` boot ve `/api/v1` listener logu |
| Admin API `127.0.0.1:43123` | `AdminAppModule` boot ve `/api/v1` listener logu |
| Worker | `Worker runtime ready`; process ayakta kaldı; public HTTP listener yok |

API smoke route'ları bilinçli olarak 404 döndürdü; amaç route implementasyonu değil, doğru entrypoint'in HTTP dinlediğini kanıtlamaktı. Bütün smoke process'leri test sonunda durduruldu ve portlar kapatıldı.

**Güvenlik sınırı:** Admin Next.js'in lokal smoke sırasında loopback'ten açılması, production erişim kontrolü değildir. Tailscale-only erişim Faz 13'te uygulanacak ve public/direct-port negatif testleriyle doğrulanacaktır.

## Test sonuçları

| Kontrol | Sonuç |
|---|---|
| `pnpm clean` sonrası `pnpm install --frozen-lockfile` | PASS |
| `pnpm build` | PASS — 10 build task |
| `pnpm lint` | PASS |
| `pnpm typecheck` | PASS — 20 task |
| Core unit tests | PASS — 2 |
| API port validation tests | PASS — 3 |
| Boundary tests, negatif fixture dahil | PASS — 6 |
| `pnpm check:boundaries` | PASS — 11 workspace, 0 ihlal |
| Runtime smoke + process cleanup | PASS |
| `pnpm audit --audit-level high --json` | PASS — 0 info/low/moderate/high/critical |
| Build artifact varlık kontrolleri | PASS |

Toplam unit/boundary testleri: **11**. Final sonuç: [phase-02-validation.json](./phase-02-validation.json). Smoke ayrıntısı: [smoke-result.json](./smoke/smoke-result.json).

Tekrarlanabilir tam doğrulama:

```powershell
node .\scripts\validate-phase-02.mjs --clean-install
```

## Git ve rollback

- Workspace `main` dalıyla local Git repository olarak başlatıldı. Remote veya deployment yapılandırılmadı.
- Dependency ve build çıktıları `.gitignore` ile hariç tutuldu; lockfile ve kaynak dosyalar version-control kapsamında.
- Bu faz production rollback gerektirmez.
- Hatalı scaffolding için forward-fix tercih edilir. `pnpm clean` yalnız yerel dependency/build output'larını temizler; production verisine dokunmaz.

## Bilinen sınırlar ve manuel adımlar

- API'de henüz functional route, auth, DB veya webhook yok.
- Worker keepalive/scheduler/queue işi içermiyor; gerçek job consumer'ları Faz 21'de eklenecek.
- Next.js sayfaları yalnız foundation shell; tasarım, i18n ve SEO fazları henüz uygulanmadı.
- Dockerfile, Compose, ayrı secret/env/DB rolleri ve private network henüz oluşturulmadı.
- Bu faz için manuel kullanıcı adımı gerekmedi.