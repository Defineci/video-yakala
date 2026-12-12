@echo off
setlocal
title Video Yakala - otomatik guncellemeyi kaldir
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js bulunamadi.
  pause
  exit /b 1
)
node "%~dp0guncelle.js" sil
echo.
pause
