# Runtime izolasyonu — public web, API, admin ve worker

## Kapsam ve production sınırı

Faz 09 beş runtime'ın **lokal/CI ephemeral** ayrımını kanıtlar. Bu fazda VDS'ye uygulama container'ı deploy edilmez; production credential, DNS, Caddy route veya gerçek kullanıcı verisi kullanılmaz. Public registration kapalı, admin yalnız Tailscale kararı değişmez. Gerçek runtime DB rolleri/ACL'leri ve fail-fast config validation Faz 10 kapsamındadır.

## Runtime matrisi

| Runtime      | Image target/command                                         | Network         | Listener                                      | Runtime secret                                |
| ------------ | ------------------------------------------------------------ | --------------- | --------------------------------------------- | --------------------------------------------- |
| `web`        | `apps/web/Dockerfile`, `apps/web/server.js`                  | `public-app`    | Container içi `3000`; host publish yok        | Yok                                           |
| `api-public` | `apps/api/Dockerfile` target `public`, `dist/public-main.js` | `public-app`    | Container içi `3020/api/v1`; host publish yok | `github_webhook_hmac`                         |
| `admin`      | `apps/admin/Dockerfile`, `apps/admin/server.js`              | `admin-app`     | Container içi `3010`; host publish yok        | Yok                                           |
| `api-admin`  | `apps/api/Dockerfile` target `admin`, `dist/admin-main.js`   | `admin-app`     | Container içi `3021/api/v1`; host publish yok | `admin_session`, `mfa_master_key`             |
| `worker`     | `apps/worker/Dockerfile`, `dist/main.js`                     | `worker-egress` | **HTTP listener yok**                         | `github_app_private_key`, `mail_provider_key` |

`public-app` ve `admin-app` internal network'tür. Yalnız worker provider entegrasyonları için `worker-egress` dış erişime sahiptir. Hiçbir servis host portu, Docker socket, privileged mode veya kalıcı volume kullanmaz. Her container non-root, read-only rootfs, `cap_drop: ALL`, `no-new-privileges`, PID/memory limiti ve bounded JSON log ile çalışır.

API image target'ları yalnızca kendi composition'ını taşır:

- `public-runtime`: `public-main`, `public/**` ve ortak runtime helper'ları.
- `admin-runtime`: `admin-main`, `admin/**` ve ortak runtime helper'ları.
- Runtime `package.json` dosyaları build script'lerini, karşı entrypoint'i ve development dependency'lerini içermez.

## Güvenlik kabulü

1. Public API filesystem/env/mount alanında admin entrypoint/module, MFA master key veya GitHub App private key yoktur.
2. Admin API public network'e bağlı değildir; public webhook HMAC secret'ını almaz.
3. Worker process'i runtime UID'si altında veya loopback dışı bir TCP listener açmaz. Worker için healthcheck HTTP değil, `dist/main.js` process'inin varlığıdır.
4. Her runtime yalnız kendi secret'larını görebilir. Secret değerleri image config, env veya `/app` filesystem içinde bulunamaz.
5. Public, admin ve worker network'leri arasındaki doğrudan IP/TCP probe'ları başarısızdır. Aynı network içindeki web → public API ve admin UI → admin API health yolları çalışır.
6. Public API'de admin controller/route'u disabled controller olarak bile bulunmaz. Admin için public Host header veya acil HTTP fallback açılmaz.

Not: Docker Desktop bazı container'larda root sahipli, yalnız `127/8` üzerinde Docker DNS/altyapı listener'ı gösterebilir. Worker testi runtime UID `1000` ait bütün listener'ları ve loopback dışı bütün listener'ları reddeder; bu artifact bir HTTP listener kabulü değildir. Linux CI'da uygulama process'i ayrıca UID `1000` ile doğrulanır.

## Testler

Statik contract:

```powershell
pnpm test:phase09
```

Gerçek image build ve ephemeral negatif entegrasyon:

```powershell
pnpm test:phase09:integration
```

Entegrasyon yalnız `orvynd-runtime-test` adlarını kullanır. Test başlamadan aynı adlı container/network varsa durur; production `orvynd-runtime` kaynaklarına dokunmaz. Test secret root'u geçici dizinde sentetik sentinel değerlerle oluşturulur ve test sonunda kaldırılır. Image/build cache silinmez, `prune` veya toplu `compose down` kullanılmaz.

Compose sözdizimi yalnız sentetik secret root ile doğrulanabilir:

```powershell
$env:ORVYND_RUNTIME_SECRET_ROOT = '<temporary-synthetic-secret-root>'
docker compose --project-name orvynd-runtime-test `
  --file infra/runtime/compose.yaml `
  --file infra/runtime/compose.test.yaml config --quiet
```

Secret dosyaları Compose'daki beş hedef path ile aynı dizin yapısında olmalıdır. Buraya gerçek production secret'ı konmaz.

Non-Swarm Compose `file:` kaynaklı secret'ları bind-mount eder; servis referansındaki `uid`, `gid` ve `mode` alanları bu kaynak türünde uygulanmaz. Production dosyaları container UID/GID'si olan `1000:1000` sahipliğinde ve `0400` modunda provision edilmeli, üst dizinler yalnız gerekli traverse izni taşımalıdır (`install -o 1000 -g 1000 -m 0400`). CI entegrasyonundaki geçici sentetik dosyalar unprivileged runner `chown` yapamadığı için yalnız test süresince `0444` olur; bunlar gerçek secret değildir ve test sonunda silinir.

Faz 09 validator'ı:

```powershell
pwsh -NoProfile -File scripts/validate-phase-09.ps1
```

## Gelecekteki production bağlantıları

- Faz 06 Caddy ağları bu faza ait runtime network'lerini zayıflatmaz. Admin UI/API yalnız private Caddy/Tailscale üzerinden erişilebilir; public Caddy route yoktur.
- Faz 10'da PostgreSQL/Redis bağlantıları ve runtime credential'ları en az yetkiyle eklenecektir. Beş runtime'ın tamamı körlemesine `orvynd-data-data` ağına bağlanmaz; veri erişimi runtime ihtiyacına göre ayrıca modellenir.
- Production secret'ları owner tarafından `/etc/orvynd/runtime` altında ayrı dosya/izinlerle provision edilir. File-backed Compose secret'larında host owner/mode authoritative olduğundan dosyalar `1000:1000`, `0400` olmalıdır. Secret değerleri Git, image, evidence veya sohbete girmez.
- Production deployment, image registry/imzalama, migration, health/rollback ve gerçek Caddy bağlantısı sonraki deployment kapılarında ele alınır.

## Rollback ve izolasyon ihlali

Bir runtime'da izolasyon ihlali görülürse ilgili runtime durdurulur/izole edilir ve secret'ları temiz ortamdan rotate edilir. Forward-fix doğrulanmadan runtime açılmaz. **Runtime'ları birleştirmek rollback yöntemi değildir.** Public tarafta admin fallback, ortak secret mount veya geçici host portu açılmaz.
