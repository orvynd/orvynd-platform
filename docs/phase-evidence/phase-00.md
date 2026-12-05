# Faz 00 — Doküman ve review baseline'ı

**Durum:** PASS  
**Kapsam:** Plan ve external review kaynaklarının implementation workspace'ine alınması, bütünlük baseline'ı ve mekanik tutarlılık doğrulaması  
**Production etkisi:** Yok. VDS, Keenetic, DNS, firewall, Docker, Tailscale, secret veya deployment işlemi yapılmadı.

## Kabul kriteri

> Bütün kararlar, kapsam dışı maddeler ve review dispositions tutarlı.

## Oluşturulan baseline

- 11 plan dokümanı `docs/plan/` altına kaynak planla aynı SHA-256 değerleriyle kopyalandı.
- `gemini.txt` ve `opus.txt` review kaynakları Faz 00 aktarımında `docs/reviews/` altında tarihli, değiştirilmemiş kopyalarla korundu; geçici kök dosyalar baseline sonrası kaldırıldı.
- Kaynak plan ve review hash kayıtları `phase-00-plan-sha256.txt` ve `phase-00-review-sha256.txt` dosyalarına yazıldı.
- Tekrarlanabilir kontrol için `scripts/validate-plan-baseline.ps1` eklendi.
- Ana `README.md`, review açıklaması ve faz kanıt dizini oluşturuldu.

## Test ve doğrulama

| Kontrol | Beklenen | Sonuç |
|---|---|---|
| Zorunlu plan dosyaları | README + 01–10, toplam 11 dosya | PASS |
| Kaynak plan/workspace hash eşleşmesi | Fark yok | PASS |
| Review kopyaları ve özgün dosya hash eşleşmesi | Fark yok | PASS |
| Markdown dahili bağlantıları | Kırık bağlantı yok | PASS |
| Markdown code fence yapısı | Tek/bozuk fence yok | PASS |
| Roadmap faz numaraları | 00–78, 79 satır; eksik/duplicate yok | PASS |
| Faz sınıfları | 62 Launch, 2 Stage 2, 15 Optional | PASS |
| Üçüncü review disposition kayıtları | Recovery locator, escrow transport, creation-time freshness, Caddy portu, provider kapsamı, ACL/SSH ve proje arşivi mevcut | PASS |
| Kapsam dışı kararları | A/B testing roadmap README ve analytics kararlarında kapsam dışı | PASS |
| Yüksek güvenli secret pattern taraması | Private key, GitHub/AWS/Slack token pattern bulgusu yok | PASS |

Final makine-okunur sonuç: `phase-00-validation.json`.

Tekrar çalıştırma:

```powershell
.\scripts\validate-plan-baseline.ps1 `
  -JsonPath .\docs\phase-evidence\phase-00-validation.json
```

## Güvenlik ve kapsam notu

- Secret taraması yalnızca tanımlı yüksek güvenli pattern'leri kapsar; “hiç secret yok” garantisi değildir. Repository'ye gerçek credential eklenmedi.
- Review dosyaları implementation talimatı olarak değil, `10-review-decisions.md` içindeki kabul/ret/değiştirme kararlarıyla birlikte baseline kabul edildi.
- Bu faz kod, migration, network veya production attack surface üretmez. Authorization, runtime izolasyonu ve provider abuse testleri ilgili implementation fazlarında uygulanacak.
- Bilinen implementation riskleri dokümanda kaldı: explicit Caddy bind/boot yarışı, SSH forced-command sınırları, GitHub recovery rebind, escrow transport/ack ve Keenetic capability doğrulaması. Bunlar Faz 00'da production'da test edilmiş sayılmaz.

## Rollback / forward-fix

Bu faz yalnız dokümantasyon ve doğrulama dosyaları oluşturur. Hatalı baseline için forward-fix tercih edilir; gerekirse yalnız bu fazda oluşturulan workspace dosyaları kaldırılıp kaynak plan ve review hash'lerinden yeniden üretilebilir. Production rollback gerekmez.

## Manuel kullanıcı adımı

Faz 00 için manuel kullanıcı adımı yoktur.