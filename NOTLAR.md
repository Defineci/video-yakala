# Video Yakala: çalışma notları

Son güncelleme: 2026-12-12 · Sürüm 1.2.0 · Dil: Türkçe (kullanıcıyla Türkçe, kısa ve adım adım yaz).

## Durum

Opera/Chrome MV3 eklentisi, DownloadHelper benzeri. Çalışıyor ve kullanıcı tarafından Opera'ya kurulmuş (1.1 ile denendi).

Yapabildikleri: doğrudan dosya, HLS (AES-128 dahil), DASH (canlı değil) indirme; çözünürlük seçimi; ayrı ses ve görüntüyü
ffmpeg.wasm ile MP4'e birleştirme; canlı HLS kaydı; ilerleme ve iptal arayüzde (pencere kapansa da indirme sürer).

Yapamadıkları: YouTube, DRM (Widevine/FairPlay/SAMPLE-AES), canlı DASH, ~1,8 GB üstü dosyaların MP4'e birleştirilmesi
(ham dosya olarak kaydedilir).

## Dosyalar

| Dosya | Görevi |
|---|---|
| `manifest.json` | İzinler: webRequest, downloads, storage, unlimitedStorage, declarativeNetRequestWithHostAccess, offscreen, alarms |
| `background.js` | Servis çalışanı. webRequest ile video yakalama, rozet, indirme işleri (`chrome.storage.session`, `job:*`), motor yönetimi, kendini yenileme |
| `engine.html`, `engine.js` | Görünmez indirme motoru (offscreen belge; destek yoksa sabitlenmiş sekme). Parçaları paralel indirir, OPFS'e yazar, birleştirir, kaydeder |
| `popup.html`, `popup.js` | Kart başına çözünürlük, ilerleme, iptal, canlı kaydı durdurma |
| `content.js` | Sayfadaki `<video>` öğelerini ve DRM (`encrypted`) olayını bildirir |
| `lib/hls.js`, `lib/dash.js` | Manifest çözücüler |
| `lib/net.js` | İstek, yeniden deneme, Referer/Origin için declarativeNetRequest kuralları |
| `lib/util.js` | Yardımcılar (dosya adı, boyut, yt-dlp komutu) |
| `guncelle.js` | GitHub'dan güncelleyen betik (aşağıya bak) |
| `vendor/` | **Depoda yok.** ffmpeg.wasm sarmalayıcı + çekirdek (32 MB). Elle kurulan zip'te vardır, güncelleyici dokunmaz |
| `icons/` | **Depoda yok** (ikili PNG dosyaları, yükleme aracı yalnızca metin taşıyor). Elle kurulan zip'te vardır; güncelleyici depoda olmayan dosyaları silmez, yani yerinde kalır |

## Güncelleme sistemi

1. `guncelle.js kur <klasör> <kullanici/depo>` ayarı `%LOCALAPPDATA%\VideoYakala\config.json` dosyasına yazar,
   kendini oraya kopyalar ve saatlik zamanlanmış görev (`VideoYakalaGuncelle`, `wscript` ile gizli) kurar.
2. Çalışınca son commit'i bulur; değişmediyse çıkar. Değiştiyse dosyaları **commit sha'sına** bağlı adresten indirir
   (önbellek karışmasın), her dosyanın git blob sha1'ini doğrular, manifest'in adını kontrol eder. Biri bozuksa hiçbir şey yazmaz.
3. Önce diğer dosyaları, en son `manifest.json` ve `guncelleme.json` dosyasını yazar. `vendor/`, `.` ile başlayan yollar ve uzantısı
   js/json/html/css/png/svg olmayanlar atlanır.
4. Eklenti her dakika kendi `guncelleme.json` dosyasına bakar; değiştiyse ve aktif indirme yoksa `chrome.runtime.reload()` çağırır.

Sürüm çıkarmak: kodu değiştir, `manifest.json` içindeki `version` değerini artır, depoya yükle. Kullanıcının bilgisayarı en geç
1 saat içinde alır. Hemen uygulamak için: `node "%LOCALAPPDATA%\VideoYakala\guncelle.js" --force`.
`vendor/` değişirse tam zip ile elle yeniden kurulum gerekir.

## Testler (Chromium + Playwright, yerel sunucu)

Geçenler: doğrudan MP4, Referer isteyen sunucu, aynı videonun birden çok çözünürlüğü, HLS (master, düşük kalite, fMP4 + ayrı ses,
AES-128), DASH (parçalı ve tek dosya), canlı HLS kaydı + durdurma, DRM reddi, pencereyi kapatıp açma, iptal, offscreen yokken
yedek yol. Güncelleyici sahte bir GitHub sunucusuna karşı: yeni sürüm uygulama, "güncel" çıkışı, bozuk dosya reddi, yanlış manifest
reddi, yanlış klasörde durma, `vendor/` korunması.

**Doğrulanmadı:**
- Opera'da ve gerçek sitelerde (yalnızca yerel örnek videolarla denendi).
- `chrome.runtime.reload()`: test tarayıcısında (`--disable-extensions-except` ile) çağrı sonrası eklenti kapalı kaldı; bunun test
  düzeneğinden mi kaynaklandığı bilinmiyor. Yenileme *kararı* (aktif indirme varken yenilememe, bitince isteme) doğrulandı.
  Opera'da eklenti güncellemeden sonra kapalı kalırsa `opera://extensions` sayfasından açılır ve bu not güncellenmeli.
- Windows zamanlanmış görev kurulumu (PowerShell komutu) Linux'ta çalıştırılamadı.

## Sıradaki

- Kullanıcıdan hangi sitelerde çalışmadığını öğren (site, simgede ok çıktı mı, hata mesajı) ve düzelt.
- Gerekirse kullanıcı isteğine göre arayüz değişiklikleri.
