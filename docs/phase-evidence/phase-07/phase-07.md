# Faz 07 — Kontrollü eski workload decommission hazırlığı

**Durum:** Hazırlık ve salt okunur doğrulama PASS; **decommission henüz çalıştırılmadı**  
**Execution kapısı:** Owner veri/kapsam teyidi ve açık execution onayı  
**Production etkisi:** Bu aşamada yalnız salt okunur envanter ve doğrulama yapıldı; hiçbir container, volume, network, image, firewall, SSH veya host yapılandırması değiştirilmedi/silinmedi.

## Credential geçmişi güvencesi

- Tüm Git ref'leri ve PR ref'lerindeki 238 benzersiz blob, private key, Tailscale auth key, GitHub/Cloudflare/AWS/Slack token ve hassas dosya adı pattern'leri için tarandı: **PASS, bulgu yok**.
- GitHub Actions secret tanımlı değil.
- Repoda Tailscale IP/hostname/tag gibi operasyon metadata'sı bulunur; authentication credential bulunmaz.

## Taze salt okunur envanter

- Kanıt: [pre-decommission-inventory.txt](pre-decommission-inventory.txt)
- Beş container'ın exact ID/state/health/restart/port/mount bilgileri Faz 01 baseline'ı ile eşleşiyor.
- `orvynd-staging_postgres-data` boyutu `65,839,104` byte; tek kullanıcı `orvynd-staging-postgres-1`.
- Dört network ID/internal/bağlı container bilgileri baseline ile eşleşiyor.
- Beş image ID baseline ile eşleşiyor; build cache yaklaşık 19.83 GB ve kapsam dışı.
- `orvynd-staging-web-1` container'ı image store'da bulunmayan eski `e516934e…` image'ını kullanıyor. Güncel `orvynd-staging-web:latest` image'ı `ec8a7d8c…`; silme kapsamı baseline'daki exact ID ile sınırlı, drift ayrıca runbook'a işlendi.

## Hazırlanan execution korumaları

- `infra/scripts/phase07-decommission.sh`
  - `verify`: yalnız exact allowlist ve infra health doğrulaması.
  - `execute`: owner/data/scope environment kapıları + taze exact doğrulama olmadan destructive adım çalışmaz.
  - Wildcard, `docker compose down` ve her türlü prune yasak; yalnız explicit isim/ID kullanılır.
- `scripts/tests/old-workload-decommission.test.mjs`: allowlist, prune/wildcard yasağı, owner kapısı, yeni platform izolasyonu, runbook ve secret testleri.
- `scripts/validate-phase-07.ps1`: evidence/runbook/script contract validator'ı.
- Runbook: [old-workload-decommission.md](../../runbooks/old-workload-decommission.md)

## Test sonuçları

| Test | Sonuç |
|---|---|
| VDS `phase07-decommission.sh verify` | PASS — exact 5 container + 1 volume + 4 network + 5 image |
| `old-workload-decommission.test.mjs` | 8/8 PASS |
| `validate-phase-07.ps1` | PASS |
| `pnpm test:security` | 46/46 PASS |
| `pnpm check:secrets` | PASS, 192 dosya |
| `pnpm lint` | PASS |
| `validate-plan-baseline.ps1` | PASS |
| Listener filtre sözdizimi | `127.0.0.1:25577` ve `127.0.0.1:3000` doğru yakalanıyor |

Makine-okunur hazırlık sonucu: [phase-07-preparation-validation.json](phase-07-preparation-validation.json).

## Execution öncesi owner kararı

Owner'dan yalnız şu gerçek manuel karar istenir:

1. `orvynd-staging_postgres-data` dahil **saklanacak veri yok** kararının execution anında teyidi; volume silme geri döndürülemez.
2. Exact kapsam: **5 container + 1 volume + 4 network + 5 image**; build cache ve diğer tüm kaynaklar kapsam dışı.

Onay verilirse execution sonrası ayrıca hedef resource yokluğu, listener kapanışı, disk/kalan container/varsayılan network bütünlüğü, public/private izolasyon negatif testleri ve evidence secret taraması çalıştırılır. Onay verilmezse hiçbir destructive işlem yapılmaz.

## Rollback / forward-fix sınırı

- Volume silinmeden önce hata: durdurulan container'lar explicit isimlerle yeniden başlatılabilir.
- Volume silindikten sonra veri rollback'i yoktur; owner "saklanacak veri yok" kararı execution anında yeniden teyit edilmeden bu adıma geçilmez.
- Beklenmeyen resource/mount/boyut farkı: script fail-closed durur; kapsam owner onayı olmadan genişletilmez.
- Güvenlik hatasında public admin, wildcard bind veya eski public ingress açılmaz.