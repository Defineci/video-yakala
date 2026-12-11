# Video Yakala

Opera ve Chrome için video indirme eklentisi (Manifest V3). Açık sayfadaki videoları bulur ve indirir.

- Doğrudan dosyalar (MP4, WebM, ...), HLS (`.m3u8`, AES-128 dahil) ve DASH (`.mpd`) desteklenir.
- Çözünürlük seçilebilir; ayrı gelen görüntü ve ses MP4'te birleştirilir.
- Canlı HLS yayını kaydedilebilir.
- YouTube ve DRM korumalı yayınlar (Netflix, Disney+ vb.) desteklenmez.

Yalnızca indirme iznin olan videolarda kullan.

## Kurulum

`vendor/` (ffmpeg.wasm, yaklaşık 31 MB) ve `icons/` klasörleri bu depoda yoktur. İlk kurulum için sahibinden tam zip dosyasını al,
klasöre çıkar ve `opera://extensions` sayfasında **Geliştirici modu** → **Paketlenmemiş uzantı yükle** ile seç.

## Otomatik güncelleme

Node.js kuruluysa, bir kez (kendi yolunla):

```
node "C:\yol\video-yakala\guncelle.js" kur "C:\yol\video-yakala" kullanici/video-yakala
```

Saatlik görev yeni sürümü indirir; `vendor/` klasörüne dokunmaz. Eklenti uygun olunca kendini yeniler.
Kaldırmak için: `node "%LOCALAPPDATA%\VideoYakala\guncelle.js" sil`

Geliştirici notları için [NOTLAR.md](NOTLAR.md).
