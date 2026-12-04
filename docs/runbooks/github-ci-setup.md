# GitHub repository, CI ve branch protection kurulumu

**Kapsam:** Faz 03 CI kalite kapıları  
**Durum:** `orvynd/orvynd-platform` üzerinde uygulandı ve doğrulandı  
**Production etkisi:** Yok. VDS, DNS, Docker workload ve secret'lara dokunmaz.

## Yetkilendirme ve mevcut kurulum

GitHub repository oluşturma/push ve branch protection, owner GitHub hesabında yetkilendirme gerektirir. Faz 03 kurulumu public `orvynd/orvynd-platform` repository'si, `main` varsayılan dalı ve authenticated GitHub CLI ile tamamlandı. Token veya parola sohbete yapıştırılmaz; GitHub CLI'ın kendi tarayıcı/device login akışı kullanılır.

Repository için Dependency Graph, secret scanning, push protection ve Dependabot security update ayarları etkindir. Dependency Graph kapalıyken Dependency Review compare API'si `403 Forbidden` döndürür; `gh api --method PUT repos/<owner>/<repo>/vulnerability-alerts` çağrısı alerts ile Dependency Graph'ı etkinleştirir.

## 1. Repository ve push

Önerilen repository: public `orvynd-platform`. Public repository; GitHub Actions, CodeQL ve GHCR için mevcut ücretsiz plan kapsamında en az sürtünmeli seçenektir. Private repository seçilirse CodeQL/code scanning lisans gereksinimi ayrıca kontrol edilmelidir.

```powershell
cd C:\Users\omurk\Downloads\OrvyndWEB

# GitHub CLI kurulu değilse owner tarafından kurulur ve authenticate edilir.
gh auth login

# Boş repository GitHub web arayüzünde oluşturulduysa:
git remote add origin https://github.com/<owner>/orvynd-platform.git
git push -u origin main
```

Remote URL ve branch daha önce farklı tanımlandıysa mevcut ayar korunur; üzerine yazılmaz.

## 2. İlk CI çalıştırması

1. `main` push sonrası **CI** workflow'unda:
   - `Lockfile and pnpm store`
   - `Quality gates`
2. **CodeQL** workflow'unda `CodeQL SAST`.
3. İlk cache doldurma işinde `cache-hit` false olabilir; bu beklenen durumdur. Aynı run içindeki `Quality gates` işi artık exact cache hit bulmalı ve `pnpm install --offline --frozen-lockfile` geçmelidir. Sonraki run'larda `dependencies` işi de cache hit olmalıdır.
4. Actions loglarında secret/token değeri aranmaz veya kopyalanmaz.

## 3. Branch protection

GitHub CLI authenticated olduktan sonra:

```powershell
.\scripts\apply-branch-protection.ps1 -Repository <owner>/orvynd-platform
```

Bu işlem:

- Dört required status check tanımlar.
- Branch güncel değilse merge'ü engeller (`strict`).
- Admin dahil force-push, branch deletion ve check bypass'ını kapatır.
- PR zorunlu kılar; owner tek geliştirici olduğu için required approval sayısını `0` bırakır.
- Conversation resolution ve linear history ister.

Doğrudan elle aynı ayarlar yapılacaksa kaynak: [.github/branch-protection.json](../../.github/branch-protection.json).

## 4. Bozuk PR negatif provası

Branch protection uygulandıktan sonra otomatik prova çalıştırılır:

```powershell
.\scripts\prove-github-ci-gates.ps1 -Repository <owner>/orvynd-platform
```

Script sırayla üç disposable branch/PR açar:

- Lint hatası: `Quality gates` içindeki `Lint` step'i fail.
- Type hatası: `Typecheck` step'i fail.
- Test hatası: `Unit and boundary tests` step'i fail.

Her PR için ayrıca:

- `Require an exact lockfile cache hit` adımının atlandığı, yani cache hit oluştuğu,
- `Install offline from the verified cache` adımının geçtiği,
- GitHub `mergeStateStatus` değerinin `BLOCKED` olduğu

doğrulanır. PR'lar ve branch'ler otomatik kapatılır/silinir; zararlı fixture `main` dalına girmez. Kanıt: `docs/phase-evidence/phase-03/remote-pr-negative.json`.

Script hata alırsa disposable branch'leri temizler; kalan PR varsa owner tarafından kapatılır. Kanıt `PASS` olmadan Faz 03 GitHub acceptance'ı tamamlanmış sayılmaz.

## Rollback / forward-fix

- Hatalı workflow değişikliği için `main` üzerinde direct push yerine yeni PR ve forward-fix kullanılır.
- Cache yanlış davranırsa workflow'da cache restore devre dışı bırakılmaz; `cache-dependency-path`, exact cache gate ve offline doğrulama düzeltilir. Cache anahtarını lockfile dışında gevşetmek rollback sayılmaz.
- Branch protection'ı gevşetmek owner kararı gerektirir. Acil durumda bile `main` force-push veya check bypass kullanılmaz.
- CodeQL altyapı kaynaklı hata verirse SARIF/upload hatası incelenir; SAST kontrolü sessizce `continue-on-error` yapılmaz.
