# Infrastructure

Faz 06 ile Docker forwarded-ingress politikası, iki Caddy listener'ı ve private DNS altyapısı eklendi.

- `compose/`: `orvynd-infra` base Compose modeli ve non-secret network environment
- `caddy/`: digest-pin'li Caddy builder ve `caddy-dns/cloudflare` modüllü runtime
- `coredns/`: digest-pin'li CoreDNS image'ından gereksiz file capability'yi kaldıran build
- `caddy-public/`: explicit public bind ve version-controlled Cloudflare edge ranges
- `caddy-admin/`: Tailscale-only private admin Caddy/DNS-01 config
- `private-dns/`: yalnız `admin.orvynd.com` authoritative CoreDNS zone
- `scripts/`: review edilmiş hardening/kurulum/firewall script'leri
- `systemd/`: Docker/Tailscale bağımlı boot units
- `backup/`: backup/restore script'leri ve runbook'lar (ilgili fazda)

Production kurulumu için [Faz 06 runbook'u](../docs/runbooks/phase06-docker-private-admin.md) izlenir. Secret içeren env dosyaları bu dizine yazılmaz; `/etc/orvynd/caddy-admin.env` owner tarafından root-only oluşturulur.
