# ADR-013 — Production'dan ayrı ephemeral test/staging ortamları

**Durum:** Accepted design baseline; deployment karşılığı Faz 57, DR provası Faz 61  
**Karar alanı:** Staging, destructive test ve environment izolasyonu  
**İlgili tehditler:** THR-06, THR-14, THR-15

## Bağlam

DAST, fuzz, yük, migration ve exploit testleri production VDS veya gerçek kullanıcı verisi üzerinde çalıştırılırsa availability ve veri güvenliği ihlali yaratır. Kalıcı ikinci staging stack'i de 4 vCPU/8 GB VDS'de resource ve kernel/attack-surface paylaşımı üretir.

## Karar

- Günlük geliştirme: local izole Compose ve fake/sandbox provider.
- PR/main: ephemeral CI environment; production secret/data yok.
- DAST, fuzz, yük, yıkıcı archive/upload ve exploit testleri yalnız local izole veya ephemeral CI ortamında çalışır.
- Production VDS'de kalıcı staging stack'i çalıştırılmaz.
- Lansman öncesinde VDS geçici staging olarak kullanılabilir; eski workload decommission ve geçiş kapıları korunur, production secret kullanılmaz, lansmanda temiz production geçişi yapılır.
- Production'da yalnız zararsız smoke, health/readiness, TLS/header/public-private erişim ve örnek public sayfa/download redirect kontrolleri yapılır.
- Production'da exploit, brute force, destructive fuzz veya yük testi çalıştırılmaz.
- Test fixture'ları gerçek kullanıcı e-postası/IP'si, production secret veya gerçek provider write credential'ı taşımaz.
- Her fazın staging acceptance'ı, o faza uygun local/CI/ephemeral kanıtla tamamlanabilir; production deployment pipeline'ı beklenmez.

## Değerlendirilen alternatifler

- **Production ile aynı VDS'de kalıcı staging:** Kernel/resource/secret paylaşımı ve public yüzey riski nedeniyle reddedildi.
- **Production kopyası veriyle test:** Veri minimizasyonu ve secret izolasyonu ihlali nedeniyle reddedildi.
- **Production üzerinde yük/DAST:** Availability ve gerçek kullanıcı etkisi nedeniyle reddedildi.

## Güvenlik invariants

1. Ephemeral job production env/secret/data mount edemez.
2. Test provider credential'ı fake/sandbox veya minimum read-only kapsamda olur.
3. Production smoke destructive payload göndermez.
4. Test kaynakları iş sonunda yok edilir; uzun ömürlü public test endpoint'i bırakılmaz.
5. Production VDS'de ikinci kalıcı staging stack'i bulunmaz.

## Doğrulama

- Faz 03: `pull_request_target` yasağı, read-only CI token, cache/offline ve secret scan.
- Faz 04: environment contamination tabletop ve karar review'u.
- Faz 57: ephemeral integration/E2E, protected production environment ve digest deploy.
- Faz 58: yük testinin ephemeral ortamda yapılması ve production resource etkisinin ölçülmesi.
- Faz 61: temiz environment restore/DR provası.

## Sonuç ve rollback

Test izolasyonu production availability ve verisini korur; bazı gerçek provider/deployment davranışları ancak sandbox/contract testleriyle temsil edilir. Test ortamı production'a sızarsa pipeline durdurulur, erişilen secret'lar rotate edilir, test kaynakları yok edilir ve izolasyon negatif testleri geçmeden devam edilmez. Kalıcı production staging açmak rollback değildir.
