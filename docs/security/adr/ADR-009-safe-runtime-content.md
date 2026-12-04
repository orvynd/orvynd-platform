# ADR-009 — Runtime MDX yerine güvenli Markdown/GFM ve allowlist directive

**Durum:** Accepted design baseline; implementation Faz 39, gerçek içerik regresyonu Faz 62  
**Karar alanı:** DB kaynaklı docs, changelog, blog ve release notes  
**İlgili tehditler:** THR-05, THR-10, THR-13

## Bağlam

DB içeriği admin veya provider kaynaklı olabilir. Runtime MDX/JS expression derlemek stored XSS yanında server-side expression/RCE ve supply-chain riski doğurur. Raw HTML, import/export ve executable code component'leri aynı güven sınırını ihlal eder.

## Karar

- Runtime MDX derlenmez.
- İçerik Markdown/GFM olarak işlenir; çıktı strict allowlist sanitizer'dan geçer.
- Raw HTML, JavaScript expression, `import` ve `export` desteklenmez.
- Yalnızca açıkça tanımlı, tipli ve server-side allowlist directive'ler component'e dönüşür.
- Code block içeriği executable component'e dönüşmez; escaping ve syntax highlighting veri olarak uygulanır.
- Docs, blog, changelog, release notes ve provider'dan gelen release notes aynı content pipeline'ını kullanır.
- Public render yalnız published translation/content state'ini alır; draft, review veya unpublished locale sızdırmaz.
- Content security policy nonce/hash tabanlı script politikasıyla defense-in-depth sağlar; sanitization yerine geçmez.

## Değerlendirilen alternatifler

- **Runtime MDX + sandbox:** Kaçış ve sandbox bypass yüzeyi nedeniyle reddedildi.
- **Raw HTML + yalnız client sanitize:** SSR/API/RSS/search gibi diğer yüzeyler ve sanitizer farklılıkları nedeniyle reddedildi.
- **Serbest component directive:** Component injection ve yetkisiz data fetch yüzeyi nedeniyle allowlist'e daraltıldı.

## Güvenlik invariants

1. DB'den okunan `{process.env...}`, JS expression veya import/export çalıştırılmaz.
2. Raw HTML/script/iframe allowlist dışı içerik public/API/RSS/search çıktısına ulaşmaz.
3. Code block executable component üretmez.
4. Directive allowlist dışına taşan input kontrollü hata/metin olarak ele alınır.
5. Aynı payload bütün içerik türlerinde aynı şekilde sanitize edilir.

## Doğrulama

- Faz 39: raw HTML, script/iframe, MDX expression, import/export, directive escape, code block ve malformed Markdown testleri.
- Faz 40/41/42: docs, search ve sitemap/RSS/API çıktılarının aynı sanitization/publish filtresini kullanması.
- Faz 47: blog açılırsa aynı pipeline ve module-state testleri.
- Faz 62: gerçek içerik üzerinde stored/reflected/DOM XSS regresyonu.

## Sonuç ve rollback

İçerik esnekliği bilinçli olarak allowlist component'lerle sınırlanır; buna karşılık RCE/XSS yüzeyi küçülür. Bir sanitizer/directive açığı bulunursa ilgili directive veya render yüzeyi kapatılır, zararlı revizyonlar revision history üzerinden temizlenir, cache/search/sitemap invalidation çalıştırılır. Runtime MDX'i açmak rollback değildir.
