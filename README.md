# Video Yakala

Opera ve Chrome için video indirme eklentisi (Manifest V3). Açık sayfadaki videoları bulur ve indirir.

- Doğrudan dosyalar (MP4, WebM, ...), HLS (`.m3u8`, AES-128 dahil) ve DASH (`.mpd`) desteklenir.
- Çözünürlük seçilebilir; ayrı gelen görüntü ve ses MP4'te birleştirilir.
- Canlı HLS yayını kaydedilebilir.
- YouTube ve DRM korumalı yayınlar (Netflix, Disney+ vb.) desteklenmez.

Yalnızca indirme iznin olan videolarda kullan.

## İndir

**[Video-Yakala.zip](https://github.com/Defineci/video-yakala/releases/latest/download/Video-Yakala.zip)** (son sürüm, ffmpeg dahil, yaklaşık 10 MB)

Sağ taraftaki **Releases** bölümünden de inebilir. **Code → Download ZIP** düğmesini kullanma: o paket eksiktir (ffmpeg ve simgeler depoda yok).

## Kurulum (Windows, komut yazmadan)

1. Zip'i kalıcı bir klasöre çıkar (örneğin Belgeler). Klasörü sonradan silme veya taşıma.
2. Klasördeki **`Kur.bat`** dosyasına çift tıkla. Otomatik güncellemeyi kurar (Node.js gerekir). "TAMAM" yazınca bir tuşa bas.
3. Opera'da `opera://extensions` aç (Chrome'da `chrome://extensions`), **Geliştirici modu**nu aç,
   **Paketlenmemiş uzantı yükle** ile o klasörü seç.

Bundan sonrası kendiliğinden olur: bilgisayar saatte bir bu depoya bakar, yeni sürüm varsa indirir, eklenti uygun olunca
(indirme yokken) kendini yeniler.

Güncellemeyi kaldırmak için klasördeki **`Kaldir.bat`** dosyasına çift tıkla; eklentiye dokunmaz.

Geliştirici notları için [NOTLAR.md](NOTLAR.md).
