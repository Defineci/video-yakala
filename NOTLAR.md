# Video Yakala: çalışma notları

Son güncelleme: 2026-12-15 · Sürüm 1.2.0 · Dil: Türkçe (kullanıcıyla Türkçe, kısa ve adım adım yaz).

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
| `Kur.bat`, `Kaldir.bat` | Çift tıkla kurulum/kaldırma: `guncelle.js kur` ve `sil` komutlarını kendi klasörüyle çağırır. Kullanıcı komut yazmak istemiyor (CRLF satır sonu, yalnızca ASCII) |
| `vendor/` | **Depoda yok.** ffmpeg.wasm sarmalayıcı + çekirdek (32 MB). Elle kurulan zip'te vardır, güncelleyici dokunmaz |
| `icons/` | **Depoda yok** (ikili PNG; base64 olarak `tools/icons.json` içinde). Release zip'inde vardır; güncelleyici depoda olmayan dosyaları silmez, yani yerinde kalır |
| `tools/build.js`, `tools/icons.json` | Release zip'ini üretir (aşağıda "İndirme"). Paketlere girmez |
| `.github/workflows/yayinla.yml` | Release'i otomatik açan GitHub Actions iş akışı |

## Güncelleme sistemi

1. `Kur.bat` (çift tıkla) `guncelle.js kur <klasör> <kullanici/depo>` komutunu çalıştırır; o da ayarı `%LOCALAPPDATA%\VideoYakala\config.json` dosyasına yazar,
   kendini oraya kopyalar ve saatlik zamanlanmış görev (`VideoYakalaGuncelle`, `wscript` ile gizli) kurar.
2. Çalışınca son commit'i bulur; değişmediyse çıkar. Değiştiyse dosyaları **commit sha'sına** bağlı adresten indirir
   (önbellek karışmasın), her dosyanın git blob sha1'ini doğrular, manifest'in adını kontrol eder. Biri bozuksa hiçbir şey yazmaz.
3. Önce diğer dosyaları, en son `manifest.json` ve `guncelleme.json` dosyasını yazar. `vendor/`, `.` ile başlayan yollar ve uzantısı
   js/json/html/css/png/svg olmayanlar atlanır.
4. Eklenti her dakika kendi `guncelleme.json` dosyasına bakar; değiştiyse ve aktif indirme yoksa `chrome.runtime.reload()` çağırır.

Sürüm çıkarmak: kodu değiştir, `manifest.json` içindeki `version` değerini artır, depoya yükle. Kullanıcının bilgisayarı en geç
1 saat içinde alır. Hemen uygulamak için: `node "%LOCALAPPDATA%\VideoYakala\guncelle.js" --force`.
`vendor/` değişirse tam zip ile elle yeniden kurulum gerekir.

## İndirme (Releases)

README'deki indirme bağlantısı `releases/latest/download/Video-Yakala.zip` adresine gider. Release'i **GitHub Actions** açar
(`.github/workflows/yayinla.yml`): `manifest.json`, `OKUBENI.txt`, `Kur.bat`, `Kaldir.bat`, `tools/` ya da iş akışı dosyası `main`'e
itilince `tools/build.js` zip'i üretir (depodaki dosyalar + npm'den sabit sha256'lı ffmpeg + `tools/icons.json` içindeki simgeler)
ve `v<sürüm>` etiketiyle yayınlar. Yeni sürüm için yalnızca `manifest.json` içindeki `version` değerini artırıp itmek yeter.
Zip içinde `video-yakala/` klasörü, `vendor/`, `icons/`, `Kur.bat`, `Kaldir.bat` ve `OKUBENI.txt` vardır. Eklenti kodu otomatik
güncellenir; zip yalnızca yeni kurulum içindir. Kullanıcının GitHub token'ında **Workflows** izni açık olmalı (açık, 2026-12-15).

Uyarı: simgeler ikili olduğu için `tools/icons.json` içinde base64 durur. Yükleme araçları yalnızca metin taşıdığından bu uzun
metni yüklerken harf kayabilir; her yüklemeden sonra raw adresinden indirip yerelle karşılaştır (build sha256 tutmazsa durur).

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
- `Kur.bat` ve `Kaldir.bat` Windows'ta çalıştırılamadı (yalnızca elle gözden geçirildi).

## Sıradaki

- Kullanıcıdan hangi sitelerde çalışmadığını öğren (site, simgede ok çıktı mı, hata mesajı) ve düzelt.
- Gerekirse kullanıcı isteğine göre arayüz değişiklikleri.
