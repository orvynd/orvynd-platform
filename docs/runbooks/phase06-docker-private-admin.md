# Faz 06 — Docker forwarded-port hardening, private DNS ve admin TLS

**Amaç:** UFW'nin Docker publish kurallarını atlayabildiği yüzeyi `DOCKER-USER` ile kapatmak; public ve admin listener'larını ayrı explicit host IP'lerine bağlamak; `admin.orvynd.com` için private DNS ve DNS-01 TLS sağlamak.
**Değişmez sınır:** Public HTTP admin/emergency fallback yoktur. Cloudflare token bootstrap gate'leri geçmeden VDS'ye yazılmaz. Eski workload envanter/veri kararı olmadan silinmez.

## Mimari

| Bileşen        | Host listener                           | Container listener      | İzin verilen kaynak                   |
| -------------- | --------------------------------------- | ----------------------- | ------------------------------------- |
| `caddy-public` | `31.57.187.104:80`, `31.57.187.104:443` | `172.22.0.10:8080/8443` | Cloudflare edge ranges, `DOCKER-USER` |
| `caddy-admin`  | `100.77.39.120:443`                     | `172.23.0.10:8443`      | Tailscale, `DOCKER-USER`              |
| `private-dns`  | `100.77.39.120:53`                      | `172.23.0.20:5353`      | Tailscale, `DOCKER-USER`              |

Container'lar non-root, read-only rootfs, `cap_drop: ALL`, `no-new-privileges`, bounded log ve ayrı network ile çalışır. Docker socket mount edilmez. Caddy public config'inde admin hostname/route yoktur.

Eski workload publish adresleri yalnız `127.0.0.1` üzerindedir:

- `127.0.0.1:25577` Velocity
- `127.0.0.1:3000` web
- host publish olmayan minestom/backend/postgres container network portları

`DOCKER-USER` kuralları container IP/portuna uygulanır ve izinlerde `ACCEPT` yerine `RETURN` kullanılır; böylece Docker'ın network isolation zincirleri atlanmaz.

Boot-anı yarışını kapatmak için `orvynd-docker-firewall-pre.service`, `docker.service` başlamadan önce aynı default-deny politikasını kurar. Docker unit'i bu servisi `Requires`/`After` ile zorunlu kılar; pre-firewall başarısızsa Docker ve workload başlamaz. `PartOf=docker.service` aynı korumanın Docker restart'ında da yenilenmesini sağlar. Container'ların `unless-stopped` ile erken başlaması public direct-origin erişimi açamaz.

## Ön kapılar

1. Faz 05 production acceptance ve kontrollü reboot PASS olmalı.
2. Owner Tailscale SSH/sudo, root SSH deny, password auth deny ve provider console doğrulanmış olmalı.
3. VDS Tailscale DNS acceptor olmamalı:

   ```bash
   sudo tailscale set --accept-dns=false
   tailscale dns status
   getent ahosts registry-1.docker.io
   ```

   Aksi halde tailnet'in default resolver'ı VDS dış DNS'ini bozabilir. Owner cihazındaki split DNS bundan etkilenmez.

4. Aşağıdaki bootstrap kontrolleri Cloudflare token'ı yazılmadan tamamlanır:

   - `DOCKER-USER` default-deny testi
   - explicit public/Tailscale bind ve wildcard negatif testi
   - iki Caddy'nin eşzamanlı ve reboot sonrası başlaması
   - direct-origin ve admin Host header negatif testi
   - eski workload loopback izolasyonu

## Kurulum

Review edilmiş dosyalar VDS'de geçici kaynak dizine alınır. CRLF shell script'leri uzak Linux'ta çalıştırılmaz; Git index'inden LF blob export edilir.

```powershell
git add infra scripts docs package.json
git checkout-index --all --prefix=C:\Users\omurk\AppData\Local\Temp\opencode\phase06-index\
tar -C C:\Users\omurk\AppData\Local\Temp\opencode\phase06-index -cf C:\Users\omurk\AppData\Local\Temp\opencode\phase06-infra.tar infra
scp -i C:\Users\omurk\.ssh\orvynd_prod_admin C:\Users\omurk\AppData\Local\Temp\opencode\phase06-infra.tar orvynd@100.77.39.120:/tmp/
ssh -i C:\Users\omurk\.ssh\orvynd_prod_admin orvynd@100.77.39.120
```

VDS'de:

```bash
sudo install -d -m 0755 /root/phase06-src
sudo tar -C /root/phase06-src -xf /tmp/phase06-infra.tar
sudo bash /root/phase06-src/infra/scripts/phase06-network.sh install
sudo bash /root/phase06-src/infra/scripts/phase06-network.sh build
sudo bash /root/phase06-src/infra/scripts/phase06-network.sh start-bootstrap
```

`install` mevcut aktif Caddyfile veya `/etc/orvynd/caddy-admin.env` üzerine yazmaz; pre-Docker firewall unit'ini ve Docker drop-in'ini kurar. `build` image'ları digest pin'li base, `caddy-dns/cloudflare@v0.2.4` ve capability'siz CoreDNS binary'si ile oluşturur. `start-bootstrap` yalnız secret'sız `tls internal` config kullanır.

## Bootstrap kabul testleri

### Listener ve bind

```bash
sudo docker compose --project-name orvynd-infra \
  --file /opt/orvynd-infra/compose/compose.yaml ps
sudo ss -lntup
sudo iptables -S DOCKER-USER
sudo iptables -S ORVYND-INGRESS-A
sudo ip6tables -S DOCKER-USER
```

Beklenen:

- `31.57.187.104:80/443`, `100.77.39.120:443`, `100.77.39.120:53`
- wildcard host publish veya Caddy bind yok
- container'larda Docker socket/privileged/host mount yok
- `DOCKER-USER` public interface'den gelen Cloudflare dışı yeni bağlantıları DROP ediyor
- Tailscale'de yalnız `53` ve admin `443` açık

### Negatif dış testler

Owner internet bağlantısından:

```powershell
Test-NetConnection 31.57.187.104 -Port 22
Test-NetConnection 31.57.187.104 -Port 80
Test-NetConnection 31.57.187.104 -Port 443
Test-NetConnection 31.57.187.104 -Port 25577
Test-NetConnection 100.77.39.120 -Port 3000
Test-NetConnection 100.77.39.120 -Port 25577
```

Tümü `False` olmalıdır. Public Cloudflare allow kuralı owner IP'si için açılmaz; direct-origin negatif testi budur.

VDS host üzerinden explicit bind doğrulanır:

```bash
curl -fsS http://31.57.187.104/
printf 'GET / HTTP/1.1\r\nHost: 31.57.187.104\r\nConnection: close\r\n\r\n' \
  | openssl s_client -connect 31.57.187.104:443 \
    -servername 31.57.187.104 -quiet 2>/dev/null
curl -fkfsS --resolve admin.orvynd.com:443:100.77.39.120 https://admin.orvynd.com/
```

IP tabanlı bootstrap TLS testinde `-servername` açıkça verilir; bazı `curl` build'leri IP URL'lerinde SNI göndermez. Bootstrap admin yanıtı yalnız Tailscale IP üzerinden alınır. Public IP'ye `Host: admin.orvynd.com` gönderilmesi private admin yanıtını döndürmez:

```bash
curl -fsS -H 'Host: admin.orvynd.com' http://31.57.187.104/
# Yanıt: orvynd-public-bootstrap; private admin içeriği değildir.
```

### Private DNS

Split DNS tanımlanınca owner cihazından:

```powershell
nslookup admin.orvynd.com 100.77.39.120
nslookup admin.orvynd.com
nslookup example.com 100.77.39.120
```

İlk iki sonuç da `100.77.39.120` olmalıdır. Son sorgu `Query refused` olmalıdır; CoreDNS recursive forwarder içermez. Yalnız `admin.orvynd.com` authoritative zone'unu sunar.

## Owner manuel kapısı: Tailscale split DNS

Private DNS container'ı çalıştıktan sonra owner Tailscale **DNS** sayfasında:

1. **Nameservers → Add nameserver** seçilir.
2. Nameserver: `100.77.39.120`
3. **Restrict to domain / Split DNS** alanı: `admin.orvynd.com`
4. Kaydedilir; tailnet genel DNS'i veya VDS'nin kendi DNS ayarı değiştirilmez.

Tailscale ACL mevcut policy incelenerek owner member cihazlarından yalnız `tag:orvynd-vds` TCP/UDP 53, TCP 443 ve TCP 22 kabul edecek şekilde daraltılır. Diğer mevcut cihaz/kullanıcı kuralları korunur. Tailscale SSH etkinleştirilmez.

## Secret gate: Cloudflare DNS-01

**Bu adım yalnız bootstrap acceptance PASS olduktan sonra yapılır.** Token tailnet/VDS'ye CLI argümanı veya sohbet mesajı olarak yazılmaz.

Cloudflare dashboard'da custom token:

- Permissions: `Zone Read`, `DNS Write` (eski arayüzde `Zone.Zone: Read`, `Zone.DNS: Edit`)
- Zone Resources: yalnız `orvynd.com`
- İsteğe bağlı Client IP filtering: `31.57.187.104`
- Başka zone/hesap permission'ı verilmez.

Token owner tarafından SSH oturumunda okunur ve doğrudan root-only env dosyasına yazılır:

```bash
read -r -p 'ACME email: ' ACME_EMAIL
read -r -s -p 'Cloudflare token: ' CF_TOKEN; echo
sudo install -m 600 -o root -g root /dev/null /etc/orvynd/caddy-admin.env
{
  printf 'ORVYND_ACME_EMAIL=%s\n' "$ACME_EMAIL"
  printf 'CLOUDFLARE_API_TOKEN=%s\n' "$CF_TOKEN"
} | sudo tee /etc/orvynd/caddy-admin.env >/dev/null
unset ACME_EMAIL CF_TOKEN
```

Ardından production config aktive edilir:

```bash
sudo ORVYND_PHASE06_BOOTSTRAP_VERIFIED=yes \
  /opt/orvynd-infra/scripts/phase06-network.sh activate-production
```

Doğrulama:

```powershell
curl.exe --fail --silent --show-error --tlsv1.2 --tls-max 1.2 https://admin.orvynd.com/
```

```bash
echo | openssl s_client -connect 100.77.39.120:443 \
  -servername admin.orvynd.com 2>/dev/null \
  | openssl x509 -noout -subject -issuer -dates -ext subjectAltName
```

Beklenen:

- SAN yalnız `admin.orvynd.com`
- issuer public CA (Let's Encrypt)
- hostname verification PASS; `-k`/insecure kullanılmaz
- HTTP/public IP/admin Host header fallback yok
- token evidence/git/log/docker compose config çıktısına yazılmaz

CT loglarında hostname görünmesi kabul edilmiş risktir; servise public erişim sağlamaz.

## Reboot ve boot-order testi

1. Public/admin/DNS container'ları ve firewall aktifken kontrollü reboot yapılır.
2. Reboot sonrası owner Tailscale SSH/sudo doğrulanır.
3. `orvynd-docker-firewall-pre`, `orvynd-docker-firewall`, `orvynd-caddy-public`, `orvynd-private-infra` active olmalıdır. `orvynd-docker-firewall-pre` timestamp'i Docker'dan önce olmalıdır.
4. İki Caddy aynı anda ve farklı start order ile yeniden başlatılır:

   ```bash
   sudo systemctl restart orvynd-private-infra orvynd-caddy-public
   sudo systemctl restart orvynd-caddy-public orvynd-private-infra
   ```

5. Public/private HTTPS, DNS, UFW, explicit bind ve public negatif testler tekrarlanır.
6. Tailscale IP yoksa `orvynd-private-infra-start.sh` listener başlatmaz ve hata ile çıkar; wildcard fallback yoktur.
7. Eski beş workload container'ı `unless-stopped` ile sağlıklı döner; volume/network/image silinmez.
8. Boot-anı yarışı ayrıca Docker kontrollü restart ile sınanır: post-firewall/Caddy unit'leri kapalıyken pre-firewall'dan sonra Docker başlatılır. Container'lar otomatik başlasa bile `DOCKER-USER` pre-chain yerinde kalır ve public `80/443` dış testleri `False` döner.

## Rollback / recovery

- Public direct-origin kuralı hatalıysa `systemctl stop orvynd-caddy-public`; public listener kapalı kalır.
- Private bind/TLS hatalıysa `systemctl stop orvynd-private-infra`; public HTTP admin fallback açılmaz.
- Docker forwarded-ingress politikası arızasında önce `orvynd-caddy-public`/`orvynd-private-infra` durdurulur. `DOCKER-USER` flush edilerek açık ACCEPT'e dönülmez.
- Yanlış private DNS/TLS config'i forward-fix edilir; eski config public expose olacak şekilde değiştirilmez.
- Tailscale erişim arızasında Keyubu VNC console kullanılır.
- Caddy sertifika/data volume'ları rollback sırasında silinmez; rate-limit ve audit sürekliliği korunur.

## Kanıt

- `docs/phase-evidence/phase-06/remote-acceptance.json`
- `docs/phase-evidence/phase-06/phase-06.md`
- `docs/phase-evidence/phase-06/phase-06-validation.json`
- `scripts/validate-phase-06.mjs`
- GitHub PR CI/CodeQL ve merge sonrası `main` CI/CodeQL
