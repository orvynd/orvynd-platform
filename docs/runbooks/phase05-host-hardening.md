# Faz 05 — Tailscale ve baseline SSH/host firewall hardening

**Kapsam:** VDS üzerinde Tailscale, non-root sudo/deploy erişimi, klasik OpenSSH hardening'i ve default-deny host firewall  
**Ön koşul:** Faz 04 merged `main` CI/CodeQL PASS; VDS/Keenetic/eski workload envanteri hazır  
**Kalıcı production secret'ı:** Yok. Yalnız bir kez kullanılan, kısa ömürlü Tailscale bootstrap credential'ı kullanılır; Cloudflare DNS token veya uygulama secret'ı eklenmez.

## Korunan sınırlar

- Tailscale SSH kullanılmaz; klasik OpenSSH ve `authorized_keys` modeli korunur.
- Root SSH ve password/keyboard-interactive authentication kapatılır; public SSH bırakılmaz.
- `admin.orvynd.com` bu fazda yayınlanmaz; private Caddy/DNS-01 işi Faz 06'dır.
- `DOCKER-USER`/nftables ve explicit public/Tailscale Caddy bind işi Faz 06'dır. UFW PASS sonucu Docker port izolasyonu kanıtı sayılmaz.
- Eski workload container/volume/image/network kaynakları silinmez veya `prune` ile temizlenmez; decommission Faz 07'dedir.
- Cloudflare DNS token Faz 05/06 hardening gate'lerinden önce VDS'ye konmaz.

## Girdiler

| Girdi                          | Kural                                                                                                                |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| VDS bootstrap SSH              | `root@31.57.187.104`, yalnız cutover tamamlanana kadar                                                               |
| Yeni admin private key         | Owner Windows `C:\Users\omurk\.ssh\orvynd_prod_admin`; private içerik okunmaz/kopyalanmaz                            |
| Yeni admin public key          | VDS `~orvynd/.ssh/authorized_keys`, mode `0600`                                                                      |
| Tailscale bootstrap credential | Tailnet policy'de `tag:orvynd-vds`; kısa ömürlü, tek kullanımlık, reusable değil, ephemeral değil                    |
| Tailscale auth key aktarımı    | `C:\Users\omurk\.ssh\tailscale_bootstrap_key` owner-only geçici dosya; stdin üzerinden VDS'ye; işlem sonrası silinir |
| Provider console               | UFW/SSH cutover'dan önce owner tarafından gerçek giriş testi                                                         |

Tailnet policy'de tag owner tanımlı olmalıdır:

```jsonc
{
  "tagOwners": {
    "tag:orvynd-vds": ["autogroup:admin"],
  },
}
```

Auth key Tailscale admin console'da **Keys → Generate auth key** yolundan üretilir. `tag:orvynd-vds` seçilir, reusable kapatılır, expiry en fazla bir saat seçilir. Auth key sohbete yapıştırılmaz. Owner Windows'a Tailscale kurulup aynı tailnet'e normal kullanıcı login'i yapılır; server auth key'i owner cihazında kullanılmaz.

## 1. Salt okunur preflight

```powershell
Get-Content .\infra\scripts\vds-phase05-preflight.sh -Raw |
  ssh -i C:\Users\omurk\.ssh\orvynd_staging root@31.57.187.104 'bash -s'
```

Kaydedilecek asgari durum:

- OS/kernel, SSH effective config, SSH socket/service, UFW/nftables, Tailscale, listener ve container durumu.
- `PermitRootLogin yes`, `PasswordAuthentication yes`, inactive UFW ve Tailscale kurulu olmadığı Faz 01/05 başlangıcında doğrulanır.
- Eski workload public port/ayrıcalık durumu ve kaynak state capture alınır; exploit/load/brute-force testi yapılmaz.

## 2. Tailscale paket deposu doğrulaması

`infra/scripts/phase05-hardening.sh install-tailscale`:

1. Ubuntu 24.04/noble dışındaki host'ta durur.
2. Tailscale key ve APT source listesini yalnız HTTPS/TLS 1.2+ ile indirir.
3. Key fingerprint'ini `2596A99EAAB33821893C0A79458CA832957F5868` ile karşılaştırmadan kurmaz.
4. `tailscaled` enable/start sonrası sürüm ve servis durumunu kaydeder.

## 3. Non-root sudo/deploy kimliği

Owner public key'i tek satır `ssh-ed25519` olarak verilir:

```powershell
$publicKey = Get-Content C:\Users\omurk\.ssh\orvynd_prod_admin.pub -Raw
# Script repository'den LF olarak çalıştırılır; public key haricinde private key okunmaz.
```

Script:

- `orvynd` kullanıcısını oluşturur, `sudo` grubuna ekler ve parola login'ini kilitler.
- `authorized_keys` dosyasını `0700/0600` owner'lı yazar.
- Ayrı sudoers dosyasını `visudo -cf` doğrulamasından sonra `0440` kurar.
- `sshd -t` ve `sudo -n true` geçmeden devam etmez.

Bu aşamada mevcut root session açık kalır; public SSH henüz kesilmez.

## 4. Tailscale bootstrap

```powershell
Get-Content C:\Users\omurk\.ssh\tailscale_bootstrap_key -Raw |
  ssh -i C:\Users\omurk\.ssh\orvynd_staging root@31.57.187.104 `n    'bash /root/phase05-hardening.sh authenticate-tailscale'
Remove-Item C:\Users\omurk\.ssh\tailscale_bootstrap_key -Force
```

Zorunlu ayarlar:

- `--hostname=orvynd-vds`
- `--advertise-tags=tag:orvynd-vds` (auth key ile birlikte)
- `--ssh=false`
- `--accept-routes=false`
- `--reset`

Başarı sonrasında `tailscale ip -4`, `tailscale status --json` ve `tailscale debug prefs` kanıtı alınır; `RunSSH=false` olmalıdır. Tailnet auth key tekrar kullanılamaz; local geçici dosya silinir.

### Uygulanan Faz 05 interactive fallback

Tailscale auth-key arayüzü iki denemede de `invalid key: unable to validate API key` döndürdü ve CLI `--advertise-tags` isteği `requested tags are invalid or not permitted` hatası verdi. Bunun üzerine aynı hostname/`--ssh=false`/`--accept-routes=false`/`--reset` ayarlarıyla **kısa ömürlü interaktif browser login** kullanıldı. Owner daha sonra `tag:orvynd-vds` tag'ini Tailscale **Machines → Edit tags** üzerinden uyguladı ve `tailscale status` içinde `Tags=["tag:orvynd-vds"]` doğrulandı.

Bu fallback kalıcı credential bırakmaz. Auth URL yalnız owner tarayıcısında açılır; auth key/private key/root password evidence'a yazılmaz. Başarısız auth-key dosyası silinir ve Tailscale durumu ayrıca `RunSSH=false` ile doğrulanır.

## 5. Owner cihazı ve provider console manuel kapıları

Firewall cutover'dan önce owner:

1. Kendi Windows/Tailscale cihazından VDS'nin Tailscale IP'sine klasik OpenSSH ile `orvynd` kullanıcısında bağlanır.
2. `sudo -n true` çalıştırır.
3. Provider console'a girip root console erişimini test eder. Şifre/console credential sohbete yazılmaz.
4. İkinci SSH session açıkken mevcut root session'ı kapatmaz.

Bu iki kanıt olmadan `harden-ssh-firewall` betiği başlamaz:

```text
ORVYND_OWNER_TAILSCALE_VERIFIED=yes
ORVYND_PROVIDER_CONSOLE_VERIFIED=yes
```

## 6. SSH ve UFW cutover

```powershell
ssh -i C:\Users\omurk\.ssh\orvynd_staging root@31.57.187.104 `
  'ORVYND_OWNER_TAILSCALE_VERIFIED=yes ORVYND_PROVIDER_CONSOLE_VERIFIED=yes bash /root/phase05-hardening.sh harden-ssh-firewall <tailscale-ip>'
```

`00-orvynd-hardening.conf`, cloud-init'in `50-cloud-init.conf` dosyasından önce uygulanır. Aksi halde `PasswordAuthentication yes` ilk-değer-kazanır kuralıyla hardening'i ezebilir. Cutover:

- Root/password/keyboard-interactive login, forwarding ve tunnel kapatır.
- Yalnız `orvynd` kullanıcısına public-key authentication verir.
- `sshd -t` ve `sshd -T` etkili değerlerini doğrulamadan firewall açmaz.
- UFW incoming default deny, outgoing allow uygular.
- TCP 22'yi yalnız `tailscale0` üzerinde açar; Tailscale direct path için UDP 41641 açar.
- Public 80/443/admin route açmaz.

## 7. Zorunlu negatif ve pozitif testler

| Test                                             | Beklenen                                                                 |
| ------------------------------------------------ | ------------------------------------------------------------------------ |
| `ssh -i orvynd_prod_admin orvynd@<tailscale-ip>` | PASS; `sudo -n true` PASS                                                |
| Tailscale IP üzerinden root SSH                  | `PermitRootLogin no` ile RED                                             |
| Public IP:22                                     | Timeout/RED; public SSH yüzeyi yok                                       |
| Password-only authentication                     | RED; yalnız `publickey`                                                  |
| Tailscale SSH                                    | Kullanılamaz/`RunSSH=false`; klasik sshd logları                         |
| UFW status                                       | Default incoming deny; 22 yalnız `tailscale0`; 41641/udp                 |
| `ss -ltnup`, Docker portları                     | Yeni public 80/443/admin veya beklenmeyen public port yok                |
| Tailscale service/socket                         | `tailscaled` active/enabled, `ssh.socket` enabled                        |
| Reboot sonrası                                   | Tailscale ve klasik OpenSSH başlar; owner Tailscale SSH/sudo tekrar PASS |
| Eski workload                                    | Adları/volume/network state'i korunur; health/port davranışı izlenir     |

Public negatif test owner dış ağdan yapılabiliyorsa ayrıca tekrarlanır. Tek bir local `Test-NetConnection` sonucu bütün dış ağlar için kanıt sayılmaz.

## Rollback / recovery

Güvenlik ayarını gevşetmek normal rollback değildir. Yalnız erişim/operasyon arızasında geçici geri dönüş:

1. Provider console açılır; public HTTP admin fallback açılmaz.
2. Tailscale/UFW kaynaklı kilitlenmede önce `ufw disable` ile mevcut SSH erişimi geri getirilir.
3. SSH config kaynaklıysa `/etc/ssh/sshd_config.d/00-orvynd-hardening.conf` kaldırılır, `sshd -t` sonrası `systemctl reload ssh` çalıştırılır.
4. Tailscale'de `tailscale up --ssh=false` ve tagged identity korunur; Tailscale SSH fallback olarak açılmaz.
5. Eski workload etkilenirse değişiklik izole edilir; container/volume/network silinmez. Gerekirse yalnız UFW/SSH değişikliği geri alınır.
6. Kalıcı çözüm aynı negatif testlerle forward-fix edilir. Provider console/root parolası ve private key içerikleri evidence'a yazılmaz.

## Kanıt

- `docs/phase-evidence/phase-05/phase-05.md`
- `docs/phase-evidence/phase-05/phase-05-validation.json`
- Preflight/postflight, Tailscale state, SSH effective config, UFW, listener ve negatif test kayıtları.
- Gerçek secret, private key, auth key, root password veya tam environment dump'ı evidence'a girmez.
