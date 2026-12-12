@echo off
setlocal
title Video Yakala - otomatik guncelleme kurulumu
echo.
echo Video Yakala otomatik guncelleme kuruluyor...
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js bulunamadi. https://nodejs.org adresinden "LTS" surumunu kur,
  echo sonra bu dosyaya tekrar cift tikla.
  echo.
  pause
  exit /b 1
)
node "%~dp0guncelle.js" kur "%~dp0." Defineci/video-yakala
set SONUC=%errorlevel%
echo.
if "%SONUC%"=="0" (
  echo TAMAM. Bundan sonra guncellemeler kendiliginden gelir.
) else (
  echo Kurulum tamamlanamadi. Yukaridaki yaziyi Claude'a gonder.
)
echo.
pause
exit /b %SONUC%
