# Eski `orvynd-staging` workload decommission runbook'u

**Durum:** Çalıştırıldı (2026-12-05) — **PASS**  
**Hedef faz:** Faz 07  
**Kaynak envanter:** [Faz 01 kanıtı](../phase-evidence/phase-01/phase-01.md) ve [ham VDS envanteri](../phase-evidence/phase-01/vds-inventory.txt)  
**Execution kanıtı:** [phase-07.md](../phase-evidence/phase-07/phase-07.md), [execution log](../phase-evidence/phase-07/decommission-execution.txt), [post-check](../phase-evidence/phase-07/post-decommission-check.txt)

Faz 01 salt okunur envanterdir. Bu runbook kaldırma kapsamını ve güvenlik kapılarını tanımlar. Execution 2026-12-05'te owner onayı ve exact allowlist doğrulamasıyla tamamlandı; yalnız listedeki kaynaklar kaldırıldı, build cache ve kapsam dışı kaynaklara dokunulmadı.

## Owner veri kararı

- Envanterdeki tek persistent volume `orvynd-staging_postgres-data`; yaklaşık **65.84 MB / 62.8 MiB**.
- Owner kararı: **“Saklanacak veri yok.”** Faz 07 öncesinde ayrı PostgreSQL yedeği zorunlu değildir.
- Diğer dört container'ın persistent mount'u yoktur. Container writable layer toplamı envanter anında yaklaşık 880.6 kB idi.
- Bu karar volume silmeyi geri döndürülemez yapar. Faz 07 başlangıcında volume kimliği ve bu karar yeniden doğrulanır; envanterde beklenmeyen yeni mount/veri görülürse işlem durur.

## Kaldırma kapsamı

### Container'lar

| İsim                        | Kısa ID        | Servis     | Host publish                   | Persistent mount               |
| --------------------------- | -------------- | ---------- | ------------------------------ | ------------------------------ |
| `orvynd-staging-velocity-1` | `fb7c8129c1be` | `velocity` | `127.0.0.1:25577 -> 25577/tcp` | Yok                            |
| `orvynd-staging-minestom-1` | `8c33a24e75d7` | `minestom` | Yok                            | Yok                            |
| `orvynd-staging-web-1`      | `2f77ca1ecc36` | `web`      | `127.0.0.1:3000 -> 3000/tcp`   | Yok                            |
| `orvynd-staging-backend-1`  | `b1b8220a0d83` | `backend`  | Yok                            | Yok                            |
| `orvynd-staging-postgres-1` | `29ac682372fd` | `postgres` | Yok                            | `orvynd-staging_postgres-data` |

Beşi de `orvynd-staging` Compose project label'ına sahip, `running/healthy` ve `unless-stopped` restart policy ile envanterlendi.

### Volume

- `orvynd-staging_postgres-data`
- Driver: `local`
- Mountpoint: `/var/lib/docker/volumes/orvynd-staging_postgres-data/_data`
- Tek kullanıcı: `orvynd-staging-postgres-1`

### Network'ler

| İsim                     | Kısa ID        | Internal | Beklenen bağlı container'lar |
| ------------------------ | -------------- | -------- | ---------------------------- |
| `orvynd-staging_backend` | `e9e62135dc19` | Evet     | `web`, `backend`             |
| `orvynd-staging_data`    | `4f0d32993c32` | Evet     | `postgres`, `backend`        |
| `orvynd-staging_edge`    | `c795634f2c04` | Hayır    | `web`, `velocity`            |
| `orvynd-staging_runtime` | `d92c89f9d486` | Evet     | `minestom`, `velocity`       |

Docker'ın varsayılan `bridge`, `host` ve `none` network'leri kapsam dışıdır.

### Image'lar

| Repository/tag                                                | Image ID                                                                  |
| ------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `orvynd-staging-backend:latest`                               | `sha256:dd364e6fd7d55c5486e8a3564783bdbe37130efc4912625ce6698698effe1d64` |
| `orvynd-staging-minestom:latest`                              | `sha256:b7b74cfd611aacbe2146afb0b688b1d59fc947eb73872d99b87321be07ca0d6f` |
| `orvynd-staging-velocity:latest`                              | `sha256:c8593c46588efc315b7a449b3bb5a3064d8f8eeed6bd13c9e79001e0dcbf9e2d` |
| `orvynd-staging-web:latest`                                   | `sha256:ec8a7d8c8d3a81c10cee6dbd8dabb7a43426d57c821409ca898442e37a813707` |
| `postgres` (tagless; eski container digest'i `0115267ab5a5…`) | `sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71` |

Image'lar yalnız eski container'lar kaldırıldıktan ve başka hiçbir container tarafından kullanılmadığı doğrulandıktan sonra exact ID ile kaldırılabilir. Yeni platform bu image'ları veya PostgreSQL/Redis kaynaklarını yeniden kullanmaz.

### Taze envanter image notu (2026-12-05)

Faz 07 öncesi salt okunur taze envanterde `orvynd-staging-web-1` container'ının `sha256:e516934e77e415f41f3ddceb5066b16d020709241cf7682ca44f034b9bcdae79` image ID'sini kullandığı görüldü. Bu image Docker image store'da ayrıca mevcut değildir; container, image store'dan silinmiş eski bir image'ın writable layer'ı üzerinde çalışmaya devam etmektedir. Kaldırılacak güncel image `orvynd-staging-web:latest` (`sha256:ec8a7d8c8d3a81c10cee6dbd8dabb7a43426d57c821409ca898442e37a813707`) olarak baseline ile aynıdır. Kapsam genişletilmez; `e516934e…` ID'si silme listesine eklenmez. Taze envanter: [pre-decommission-inventory.txt](../phase-evidence/phase-07/pre-decommission-inventory.txt).

Taze envanterde build cache yaklaşık **19.83 GB** olmuştur; baseline'daki **16.95 GB** değerinden farklıdır ancak build cache kapsam dışıdır ve dokunulmaz.

## Açıkça kapsam dışı olanlar

- `docker system prune`, `docker system prune -a`, `docker volume prune`, `docker image prune -a` veya `docker builder prune` kullanılmaz.
- Envanterdeki yaklaşık **16.95 GB build cache** bu runbook'un kapsamında değildir; ayrı envanter/owner kararı olmadan silinmez.
- Varsayılan Docker network'leri, Docker daemon, host dosyaları, SSH config ve firewall kaynakları bu runbook ile silinmez.
- Yeni platform resource'ları, volume'leri veya image'ları bu isim listesine dayanarak kaldırılmaz.

## Compose kaynağı uyarısı

Container label'ları şu config path'i gösteriyor:

```text
C:\Users\omurk\Downloads\M-O-D\deploy\staging\compose.yaml
```

Bu Windows path'i VDS üzerinde doğrulanabilir bir dosya değildir. Bu nedenle Faz 07 `docker compose down` veya eksik config/env dosyasına bağımlı bir temizliğe dayanmaz. Explicit resource isimleri, güncel inspect çıktısı ve ID karşılaştırması kullanılır.

## Faz 07 ön koşulları

1. Faz 05 baseline SSH/firewall ve kurtarma erişimi tamamlanmış olmalı.
2. Faz 06 Docker/private-bind hardening ve eski workload izolasyon kapısı tamamlanmış olmalı.
3. Hemen önce yeni salt okunur envanter alınmalı; container ID, volume, mount, network ve image referansları bu baseline ile karşılaştırılmalı.
4. Herhangi bir yeni persistent mount, beklenmeyen container veya resource isim/ID farkı varsa işlem durmalı ve owner'a dönülmeli.
5. `orvynd-staging_postgres-data` dışında veri saklanmayacağına dair owner kararı execution anında yeniden teyit edilmeli.
6. Eski image/network/volume'leri kullanan kapsam dışı container kalmadığı doğrulanmalı.
7. Provider console erişimi ve rollback/forward-fix yolu hazır olmalı.

## Planlanan işlem sırası

Bu sıra 2026-12-05 execution'ında owner onayıyla uygulandı:

1. Öncesi kanıtı kaydedildi: [pre-decommission-execution.txt](../phase-evidence/phase-07/pre-decommission-execution.txt).
2. Beş eski container explicit isimlerle durduruldu ve kaldırıldı.
3. `orvynd-staging_postgres-data` volume'ü exact isimle kaldırıldı.
4. Dört eski network explicit isimlerle kaldırıldı.
5. Image referansları yeniden kontrol edildi; yalnız exact beş image ID kaldırıldı.
6. Hiçbir wildcard/prune komutu çalıştırılmadı; build cache korundu.
7. [post-decommission-check.txt](../phase-evidence/phase-07/post-decommission-check.txt) ile yokluk, listener, disk, kalan container, varsayılan network ve infra bütünlüğü doğrulandı.

## Guarded execution script'i

`infra/scripts/phase07-decommission.sh` exact allowlist ve owner kapılarıyla bu sırayı uygular:

- `verify`: yalnız salt okunur exact kimlik/mount/port/network/image/infra doğrulaması yapar.
- `execute`: yalnız `ORVYND_PHASE07_OWNER_CONFIRMED=yes`, `ORVYND_PHASE07_DATA_DECISION=no-data-to-retain` ve `ORVYND_PHASE07_SCOPE=5c-1v-4n-5i` birlikte verildiğinde çalışır; önce aynı doğrulamayı tekrarlar.
- Script wildcard, `docker compose down` veya herhangi bir prune işlemi içermez; statik negatif testler `scripts/tests/old-workload-decommission.test.mjs` altındadır.

## Doğrulama ve rollback

Başarı koşulları:

- Kapsamdaki beş container, bir volume, dört network ve beş image artık mevcut değil.
- Varsayılan Docker network'leri ve kapsam dışı workload etkilenmemiş.
- `127.0.0.1:25577` ve `127.0.0.1:3000` eski workload listener'ları kapanmış.
- SSH/provider erişimi sürüyor; disk ve kalan container durumu kaydedilmiş.

Rollback sınırları:

- Volume silinmeden önce hata olursa durdurulan eski container'lar explicit isimlerle yeniden başlatılabilir.
- Veri saklanmayacağı owner tarafından onaylandığı için PostgreSQL volume'ü silindikten sonra veri rollback'i yoktur.
- Image veya network removal hatası veri kaybı oluşturmaz; doğrulanmış explicit kaynak listesiyle forward-fix yapılır.
- Beklenmeyen kaynak keşfedilirse genişletilmiş silme yapılmaz; işlem durdurulur.
