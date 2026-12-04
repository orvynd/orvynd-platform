# Infrastructure

Compose, Caddy, operasyon script'leri ve backup konfigürasyonu ilgili altyapı fazlarında eklenecek.

- `compose/`: base ve environment overlays
- `caddy-public/`: explicit public IP binding ve public routes
- `caddy-admin/`: Tailscale-only private TLS
- `scripts/`: review edilmiş operasyon script'leri
- `backup/`: backup/restore script'leri ve runbook'lar

Bu dizinler Faz 02'de yalnızca monorepo sınırlarını oluşturur; deployment yapmaz.
