# ADR-004 — Tailscale-only private admin ve DNS-01 TLS

**Durum:** Accepted design baseline; implementation Faz 05–06, admin auth Faz 17  
**Karar alanı:** Private admin erişimi, TLS ve WebAuthn origin  
**İlgili tehditler:** THR-02, THR-04, THR-12, THR-14

## Bağlam

Public admin yüzeyi credential stuffing, auth bypass ve zero-day saldırılarını doğrudan davet eder. Buna karşılık HTTPS ve WebAuthn güvenli origin gerektirir. Public HTTP challenge veya public admin vhost'u açmadan güvenilir sertifika ve private erişim aynı anda sağlanmalıdır.

## Karar

- Private URL: `https://admin.orvynd.com`.
- WebAuthn RP ID: `admin.orvynd.com`; origin yalnız `https://admin.orvynd.com`.
- DNS private Tailscale split DNS veya AdGuard rewrite ile çözülür.
- Private Caddy, pinlenmiş `caddy-dns/cloudflare` modüllü image ile DNS-01 public CA sertifikası alır.
- `caddy-admin` yalnız `<tailscale-ip>:443` explicit binding kullanır.
- `caddy-public` yalnız explicit `<public-ipv4>:80/443` ve etkinse `<public-ipv6>` binding kullanır.
- İki Caddy de `0.0.0.0` veya `::` wildcard binding kullanmaz; aynı anda ve reboot sonrası farklı başlama sıralarında test edilir.
- Tailscale IP yoksa private listener başlamaz; wildcard veya public HTTP fallback yoktur.
- Public Caddy config'inde admin hostname/route bulunmaz.
- Klasik OpenSSH ve `authorized_keys` forced-command kullanılır; Tailscale SSH kullanılmaz.
- Cloudflare DNS token yalnız gerekli zone'da DNS edit yetkisi taşır ve yalnız private Caddy tarafından kullanılır. Faz 05 SSH/host firewall, Faz 06 Docker/private bind ve eski workload izolasyon kapıları geçilmeden VDS'ye konmaz.
- Bütün admin hesaplarında MFA zorunludur; owner için passkey tercih edilir.
- Tailscale kesintisinde public admin fallback açılmaz. Acil işlemler provider console üzerinden lokal, audit üreten emergency CLI ile yapılır.

Hostname'in Certificate Transparency kayıtlarında görünmesi kabul edilir; bu durum servise public erişim sağlamaz.

## Değerlendirilen alternatifler

- **Public admin + IP allowlist:** IP değişimi ve proxy/direct-origin hata riski nedeniyle reddedildi.
- **Self-signed/private CA:** WebAuthn ve cihaz trust yönetimi sürtünmesi nedeniyle seçilmedi.
- **HTTP-01/TLS-ALPN-01 public challenge:** Private listener hedefiyle çeliştiği için reddedildi.
- **Tailscale serve/SSH:** Mevcut klasik OpenSSH/forced-command ve ayrı Caddy kontrol modeli yerine geçirilmedi.

## Güvenlik invariants

1. Public interface'te admin listener, route veya certificate vhost yoktur.
2. Tailscale IP yoksa private Caddy fail-closed olur.
3. Public ve private `:443` farklı explicit host IP'lerinde çakışmadan çalışır.
4. WebAuthn yalnız sabit RP ID/origin kabul eder.
5. Public acil admin HTTP fallback'i yoktur.
6. Cloudflare token hardening gate'lerinden önce production hosta girmez.

## Doğrulama

- Faz 05: Tailscale, non-root SSH, provider console ve baseline firewall.
- Faz 06: explicit bind, wildcard reddi, direct-origin/Host header negatif testleri, iki Caddy eşzamanlı/reboot testi, DNS-01 ve WebAuthn origin.
- Faz 13: Tailscale dışı route/API yok.
- Faz 17: MFA, session ve origin testleri.
- Faz 60: TLS/header/network assessment.

## Sonuç ve rollback

Private admin saldırı yüzeyi tailnet ve owner cihazlarıyla sınırlanır. Tailscale veya private DNS bağımlılığı operasyonel risktir; public fallback yerine console/emergency CLI kullanılır. Hatalı bind veya TLS config'i eski public-expose davranışına döndürülmez; private listener durdurulur, config forward-fix edilir ve negatif testler tekrarlanır.
