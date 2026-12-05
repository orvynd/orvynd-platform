# Faz 21 - Job, scheduler, outbox ve retention purge

**Durum:** **PASS**

**Tamamlanma:** 2026-12-06

**Branch:** `faz-21-jobs-outbox-scheduler-retention`

**Baz:** `0d962c4` (`origin/main`, Faz 20 squash merge)

**Kapsam:** PostgreSQL-authoritative durable job kayıtları, transactional outbox,
BullMQ worker-only dispatch, revision/fencing tabanlı lease ve retry, scheduler
leadership, bounded retention, admin dead-letter replay ve worker runtime
entegrasyonu. Testler gerçek WebAuthn/TOTP/oturum, gerçek ikinci kullanıcı RBAC'si,
ephemeral PostgreSQL/Redis ve gerçek runtime rollerini kullanır; auth, MFA, RBAC
veya güvenlik testi bypass'ı yoktur.

## Kabul sonucu

- `0006_jobs_scheduler_retention.sql` yalnız additive `jobs`, `job_outbox`,
  `job_attempts`, `job_dead_letters` ve `worker_leases` yapısını ekler. Faz 19
  `0004` ve Faz 20 `0005` migration/snapshot dosyaları değiştirilmedi.
- `api_admin` yalnız job okuma, dar job/outbox insert ve replay kolon
  güncellemesi yapabilir. Job state, worker lease ve audit satırlarını
  güncelleyemez/silemez. `api_public` job tablolarına erişemez; `worker`
  modül state'ini değiştiremez veya audit silemez.
- Job kataloğu kodla sınırlıdır; generic admin enqueue yüzeyi yoktur.
  Idempotency aynı payload hash'inde mevcut işi döndürür, farklı payload'ı
  reddeder. Job ve ilk outbox satırı aynı transaction'da yazılır.
- BullMQ yalnız dispatch hızlandırmasıdır. Lease, retry, revision, dead-letter,
  scheduler ve authoritative state PostgreSQL'dedir. Stable BullMQ ID
  `(jobId, revision)` neslidir; eski generation ve fencing token finalize
  edemez.
- Redis kaybı/dispatch sonrası çökme, süresi geçmiş PostgreSQL lease'sini
  sahipsiz bırakmaz. Outbox reconcile eski generation'ı iptal eder ve yalnız
  güncel due/expired işi yeniden dispatchable yapar.
- Scheduler yalnız `worker_leases` üzerindeki yenilenen DB lease sahibidir.
  Günlük retention idempotency key'i tek job üretir; modül schedule
  aktivasyonları revision ve schedule instant içeren key kullanır.
- Admin replay yalnız `admin:jobs:replay`, Origin/CSRF korumalı mutation guard ve
  aktif oturumdaki adminin fresh, single-use TOTP counter tüketimi ile çalışır.
  Dead-letter tüketimi, yeni job/outbox, TOTP counter ve audit aynı transaction'da
  commit/rollback olur. Generic replay endpoint'i veya tekrar kullanılabilir
  TOTP yolu yoktur.
- Retention allowlist'i yalnız Faz 21 job-control tablolarıdır. Job run ayrıntısı
  30 gün, dead-letter 90 gün hedefler; batch 500, continuation sınırlı ve
  idempotenttir. `audit_logs` hiçbir delete/truncate/drop ifadesine dahil
  değildir; 100 günlük audit sentinel kaydı korunur.
- Worker'ın Redis key izni yalnız cache invalidation için gerekli exact
  `orvynd:public:modules:state:v1` anahtarına genişletildi. Diğer public/module
  wildcard yazımları Faz 10 regresyonunda reddedilir. BullMQ'nun zorunlu `INFO`
  capability kontrolü dışında dangerous Redis komutu açılmaz.
- Worker HTTP listener açmaz; public runtime admin modülü yüklemez. Admin jobs
  UI Tailscale-only/private admin yüzeyi olarak kalır; public admin exposure,
  emergency HTTP fallback, production deployment veya VDS değişikliği yoktur.

## Doğrulama

- Core: 44/44 PASS. Database: 6/6 PASS. Faz 21 static contracts: 9/9 PASS.
- Faz 21 gerçek entegrasyon: 1/1 PASS; additive 0005→head upgrade ve fresh head,
  WebAuthn/TOTP owner enrollment, gerçek Editor RBAC, BullMQ dispatch, Redis
  cache invalidation, scheduler leadership, retry revision/outbox generation,
  Redis-loss recovery, fencing, CSRF/replay RBAC, audit-failure rollback,
  fresh single-use TOTP, replay execution, bounded retention/continuation ve
  least-privilege assertions doğrulandı.
- Faz 08, 09, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19 ve 20 integration
  regresyonları PASS.
- `pnpm test`, typecheck, production build, lint, format, workspace boundaries,
  secret scan ve security architecture/static gates PASS.
- `pnpm audit --audit-level high`: high/critical 0; Faz 20 ile aynı 1 low ve
  1 moderate bulgu raporlanır.

İnsan screen-reader testi bu fazın yerine geçmez; Faz 59 WCAG launch gate'i
olarak kalır. Repository privacy değerlendirmesi de bütün fazlar ve
CI/security-feature etkileri tamamlanana kadar ertelenir.

## Foundation smoke

`pnpm smoke:foundation` PASS. Web, admin, public API ve private admin API
endpointleri doğrulanır. Smoke ortamı bilinçli olarak erişilemeyen synthetic
PostgreSQL/Redis adresleri kullandığı için worker `data-services-unavailable`
modunda kaydedilir: process isolation kontrolleri için ayakta kalır, readiness
ilan etmez ve bootstrap hata kaydı synthetic credential içermez. Gerçek worker
readiness ve job execution yalnız gerçek ephemeral altyapılı Faz 21
entegrasyonunda doğrulanır.