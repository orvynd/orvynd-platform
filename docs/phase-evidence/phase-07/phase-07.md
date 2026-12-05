# Faz 07 — Kontrollü eski workload decommission

**Durum:** PASS — owner onaylı execution ve acceptance tamamlandı  
**Execution:** 2026-12-05, exact allowlist + guarded script  
**Production etkisi:** Yalnız owner onaylı `orvynd-staging` kaynakları kaldırıldı; build cache, varsayılan Docker network'leri, yeni platform ve host güvenlik yapılandırması korundu.

## Credential geçmişi güvencesi

- Tüm Git ref'leri ve PR ref'lerindeki 238 benzersiz blob, private key, Tailscale auth key, GitHub/Cloudflare/AWS/Slack token ve hassas dosya adı pattern'leri için tarandı: **PASS, bulgu yok**.
- GitHub Actions secret tanımlı değil.
- Repoda Tailscale IP/hostname/tag gibi operasyon metadata'sı bulunur; authentication credential bulunmaz.

## Owner onayı ve veri kararı

- Execution anı owner kararı: **“Onaylıyorum, kaldır.”**
- Veri kararı: **“Saklanacak veri yok.”** `orvynd-staging_postgres-data` silme geri döndürülemez olarak kabul edildi.
- Exact kapsam: **5 container + 1 volume + 4 network + 5 image**.
- Kapsam dışı: build cache (~19.83 GB), varsayılan Docker network'leri, `orvynd-infra` ve diğer tüm kaynaklar.
- Makine-okunur kayıt: [functional-tests.json](functional-tests.json) içindeki `OwnerApproval`.

## Taze salt okunur envanter ve drift

- [pre-decommission-inventory.txt](pre-decommission-inventory.txt) ve [pre-decommission-execution.txt](pre-decommission-execution.txt) baseline ile exact eşleşti.
- Beş container ID/state/health/restart/port/mount, volume boyutu (`65,839,104` byte), dört network ID/internal/consumer ve beş image ID doğrulandı.
- `orvynd-staging-web-1` container'ı image store'da bulunmayan eski `e516934e…` image'ını kullanıyordu. Güncel `orvynd-staging-web:latest` (`ec8a7d8c…`) baseline'daki exact ID ile kaldırıldı; `e516934e…` silme listesine eklenmedi.
- Execution öncesi `phase07-decommission.sh verify`: **PASS**.

## Execution sonucu

UTC zaman damgalı tam kayıt: [decommission-execution.txt](decommission-execution.txt).

- Beş container explicit isimle durduruldu ve kaldırıldı.
- `orvynd-staging_postgres-data` kaldırıldı.
- Dört network explicit isimle kaldırıldı.
- Beş image exact ID ile kaldırıldı; kaldırma öncesi başka consumer olmadığı yeniden doğrulandı.
- Hiçbir wildcard/prune/`docker compose down` kullanılmadı.
- Script içi post-removal verification: **PASS**.

## Post-decommission acceptance

Tam kayıt: [post-decommission-check.txt](post-decommission-check.txt).

- Beş container, bir volume, dört network ve beş image için yokluk kanıtı mevcut.
- `127.0.0.1:25577` ve `127.0.0.1:3000` kapalı.
- Varsayılan `bridge`, `host`, `none` network'leri mevcut.
- `orvynd-infra-caddy-public-1`, `orvynd-infra-caddy-admin-1`, `orvynd-infra-private-dns-1` `running/healthy`.
- Kalan container sayısı 3; image sayısı 3; build cache `19.83 GB` ile korundu.
- Disk kullanımı `28,235,063,296` byte'tan `27,564,933,120` byte'a indi; yaklaşık **670 MB** alan açıldı.
- SSH/Tailscale erişimi execution boyunca ve sonrasında devam etti.

## Functional ve negatif güvenlik testleri

- Functional: [functional-tests.json](functional-tests.json) — F07-F01..F11 PASS; F07-F12/F13 gerekçeli N/A.
- Negatif güvenlik: [security-negative-tests.json](security-negative-tests.json) — S01..S10 PASS.
- Public direct-origin `31.57.187.104:22/80/443/3000/25577/8443` kapalı; direct-origin curl zaman aşımına uğradı.
- Tailscale `100.77.39.120:443` açık ve `https://admin.orvynd.com` geçerli Caddy yanıtı (`200`) veriyor.
- Statik allowlist/prune/wildcard testleri: 11/11 PASS.
- `pnpm test:security`: 49/49 PASS; `pnpm check:secrets`: PASS; `pnpm lint`: PASS; baseline validator: PASS.

## Bilinen gözlem ve kapsam dışı not

Cloudflare edge `https://orvynd.com` için `301 -> http://orvynd.com/` döndürüyor. Public Caddy yapılandırması yalnız bootstrap yanıtı verir ve eski workload'a route içermez; bu nedenle davranış decommission kaynaklı değildir. Cloudflare SSL/TLS/edge yönlendirme ayarı public web fazında ayrıca ele alınmalıdır. Faz 07 acceptance'ını engellemez.

## Rollback / forward-fix sınırı

- Volume silinmeden önce hata olsaydı durdurulan container'lar explicit isimlerle yeniden başlatılabilirdi.
- Volume silindi; owner “saklanacak veri yok” kararı verdiğinden veri rollback'i yoktur.
- Beklenmeyen resource/mount/boyut farkında script fail-closed duracak şekilde tasarlandı; execution'da böyle bir fark oluşmadı.
- Güvenlik hatasında public admin, wildcard bind veya eski public ingress açılmaz.

## Artifact bütünlüğü

[phase-07-artifacts-sha256.txt](phase-07-artifacts-sha256.txt) evidence, runbook, script, test ve validator dosyalarının SHA-256 manifestidir. Makine-okunur nihai sonuç: [phase-07-validation.json](phase-07-validation.json).