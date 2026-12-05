# Faz 06 — Docker/private-bind, private DNS ve admin TLS

**Durum:** PASS
**Production kabul zamanı:** 2026-12-05T00:03:30Z
**Kapsam:** Public direct-origin yüzeyini kapatmak, public/private listener'ları explicit IP'lere bağlamak, `admin.orvynd.com` için authoritative-only private DNS ve Let's Encrypt DNS-01 TLS sağlamak.

## Değişmez sınırlar

- Public HTTP admin veya emergency fallback yoktur.
- VDS Tailscale DNS resolver kabul etmez (`CorpDNS=false`) ve Tailscale SSH çalıştırmaz (`RunSSH=false`).
- Admin yalnız `100.77.39.120:443` üzerinden, owner Tailscale erişimiyle açılır.
- Cloudflare token yalnız bootstrap kapıları PASS olduktan sonra root-only runtime dosyasına yazılır.
- Eski workload envanter/veri kararı olmadan silinmez veya değiştirilmez.

## Mimari

| Bileşen | Host listener | İzin verilen kaynak |
| --- | --- | --- |
| `caddy-public` | `31.57.187.104:80`, `31.57.187.104:443` | Yalnız Cloudflare edge ranges |
| `caddy-admin` | `100.77.39.120:443` | Owner Tailscale cihazı, TCP 443 |
| `private-dns` | `100.77.39.120:53` | Owner Tailscale cihazı, TCP/UDP 53 |

`orvynd-docker-firewall-pre.service`, Docker başlamadan önce default-deny `DOCKER-USER` zincirini kurar. Docker unit'i bu servisi `Requires`/`After` ile zorunlu kılar. Böylece `unless-stopped` container'ların Docker ile erken başlaması public direct-origin erişimini açamaz. Post-Docker servisi container IP/portlarına göre aynı politikayı reconcile eder ve izinlerde `ACCEPT` yerine `RETURN` kullanır.

## Kabul kanıtları

### Secret-free bootstrap

- Explicit bind ve wildcard negatif testleri PASS.
- Public `22/80/443/25577` dış testleri BLOCKED.
- Tailscale `3000/25577` BLOCKED, admin `443` OPEN.
- Private DNS `admin.orvynd.com -> 100.77.39.120`; recursive `example.com` REFUSED.
- Public spoofed admin Host private admin döndürmedi; private wrong Host boş, unknown SNI reddedildi.
- İki Caddy restart sırası ve kontrollü Docker-start race testi PASS.
- Pre-chain Docker restart sonrasında korundu; public direct-origin kapalı kaldı.

### Owner kapıları

- Tailscale split DNS `admin.orvynd.com` için `100.77.39.120` hedefine ayarlandı.
- Tailscale policy owner Windows `100.103.240.127` kaynağından `tag:orvynd-vds` hedefine yalnız TCP 22, TCP 443, TCP/UDP 53 verecek şekilde daraltıldı.
- VDS `accept-dns=false` ayarını korudu.
- Zone-scoped Cloudflare token `Zone Read` + `DNS Write` ile yalnız `orvynd.com` için oluşturuldu.
- Token evidence, Git veya container loglarına yazılmadı; `/etc/orvynd/caddy-admin.env` `600 root:root` kaldı.

### Gerçek sertifika

- Subject: `CN = admin.orvynd.com`
- SAN: yalnız `admin.orvynd.com`
- Issuer: `C = US, O = Let's Encrypt, CN = YE1`
- Geçerlilik: `2026-12-04T23:01:13Z` – `2027-03-04T23:01:12Z`
- OpenSSL chain ve hostname verification: PASS (`Verify return code: 0 (ok)`)
- Windows Schannel TLS 1.2 ile `-k` kullanılmadan HTTPS 200: PASS
- Private wrong Host boş cevap; unknown SNI TLS handshake reddi: PASS

### Production reboot

- Pre-firewall: `2026-12-05T00:02:34Z`
- Docker/post-firewall: `2026-12-05T00:02:37Z`
- Public/private Caddy: `2026-12-05T00:02:39Z`
- Tailscale SSH/sudo ve split DNS reboot sonrası PASS.
- Sertifika volume'dan korundu; yeniden issuance gerekmedi.
- Üç infrastructure container'ı ve beş eski workload container'ı healthy döndü.
- Reboot sonrası public/Tailscale negatif testleri tekrar PASS.

## Kalan risk ve sonraki faz

CT loglarında `admin.orvynd.com` hostname'inin görünmesi kabul edilmiş risktir; bu public route veya public firewall izni oluşturmaz. WebAuthn RP ID `admin.orvynd.com`, origin `https://admin.orvynd.com` sözleşmesi korunur; runtime uygulaması sonraki faz kapsamındadır.

Faz 07 eski workload decommission yalnız owner envanter/veri kararı ve kontrollü onay ile başlar. Bu fazda container, volume, network veya image silinmedi ve `docker system prune` kullanılmadı.

## Kanıt dosyaları

- `bootstrap-acceptance.json`: secret-free bootstrap, boot-race ve ilk reboot kapısı
- `remote-acceptance.json`: split DNS/ACL, gerçek DNS-01 TLS, production negatif testler ve production reboot
- `phase-06-validation.json`: tam yerel kalite kapıları ve evidence doğrulaması
- `phase06-network.test.mjs`: statik ağ/firewall/TLS regresyon testleri