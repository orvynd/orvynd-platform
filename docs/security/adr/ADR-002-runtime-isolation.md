# ADR-002 — Runtime, secret ve veri erişim izolasyonu

**Durum:** Accepted design baseline; implementation Faz 09–10 ve sonraki consumer fazlarında doğrulanır  
**Karar alanı:** Runtime split  
**İlgili tehditler:** THR-03, THR-06, THR-12, THR-13

## Bağlam

Public web/API internete açıktır. Aynı process, environment, container network'ü veya yüksek yetkili DB rolü kullanılırsa tek bir public RCE/dependency açığı private admin ve release publish yetkilerine dönüşebilir. Modüler monolit geliştirme hızını korurken bu yatay geçiş kabul edilmez.

## Karar

Tek kod tabanlı modüler monolit korunur; runtime composition ve yetkiler ayrılır:

| Runtime      | Yüklediği composition                                   | Açık secret/yetki sınırı                                                                                    |
| ------------ | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `web`        | Public rendering, locale, SEO                           | DB, admin API, GitHub App key, MFA key yok                                                                  |
| `api-public` | Public read/auth/download/webhook                       | Admin module/controller/service yüklemez; admin network route'u yok; yalnız public DB role ve sınırlı Redis |
| `api-admin`  | Admin identity/RBAC/content/release/settings            | Public internet/Caddy network'ünde değil; public webhook HMAC veya GitHub App private key yok               |
| `worker`     | GitHub sync, mail, media, validation, backup, scheduler | Public HTTP listener yok; yalnız iş için gerekli provider secret'ları                                       |
| PostgreSQL   | Migration/table owner ayrı                              | `api_public`, `api_admin`, `worker`, `backup` en az yetkili roller; runtime audit UPDATE/DELETE yok         |
| Redis        | Cache/queue/counter                                     | Runtime bazlı key/ACL sınırı; BullMQ key'lerini tahliye eden eviction yok                                   |

Public webhook HMAC secret yalnız `api-public`; GitHub App private key yalnız `worker`; MFA master key yalnız `api-admin` alanındadır. Worker public API'den gelen job'u privileged komut kabul etmez: payload schema + allowlist doğrular ve güncel modül/yetki state'ini iş başında yeniden okur.

Public API admin route'larını “disabled controller” olarak bile yüklemez. Admin API public Caddy network'üne bağlanmaz. Public ve admin session/cookie/realm alanları ayrıdır.

## Değerlendirilen alternatifler

- **Tek API process'i:** Operasyonu basit, fakat secret ve RCE blast radius'u ortak olduğu için reddedildi.
- **Mikroservisler:** İzolasyon sağlayabilir, fakat mevcut ekip/VDS ölçeğinde gereksiz operasyon ve ağ yüzeyi ürettiği için ertelendi.
- **Aynı process, farklı guard:** Guard hatası veya RCE bütün secret'ları etkilediği için yeterli bulunmadı.

## Güvenlik invariants

1. `api-public` env/filesystem/network alanında admin MFA, GitHub App private key veya admin DB credential bulunmaz.
2. `api-admin` public listener/network ve public webhook secret taşımaz.
3. Worker public HTTP surface açmaz.
4. Runtime roller audit kayıtlarını değiştiremez/silemez.
5. Job payload'ı schema ve allowlist dışına taşamaz.
6. Modül kapalıyken ilgili worker handler güncel state'i görüp durur.

## Doğrulama

- Faz 09: entrypoint composition, env/filesystem/network negatif testleri.
- Faz 10: DB role grant/deny ve runtime audit immutability testleri.
- Faz 18: object-level authorization ve IDOR testleri.
- Faz 20/37/42: modül, cache ve search consumer izolasyonu.
- Faz 60: container inspect, secret ve runtime isolation assessment.

## Sonuç ve rollback

Bir public compromise private admin'e doğrudan köprü kuramaz. Bedeli ayrı container/env/DB role ve daha fazla operasyonel doğrulamadır. İzolasyon ihlali tespit edilirse ilgili runtime durdurulur/izole edilir, secret'lar temiz ortamdan rotate edilir ve forward-fix doğrulanmadan yeniden açılmaz. Runtime'ları birleştirmek rollback yöntemi değildir.
