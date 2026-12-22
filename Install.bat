@echo off
setlocal
title Video Yakala - automatic update setup
echo.
echo  Video Yakala - automatic update setup
echo  --------------------------------------
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js was not found. This setup needs it once.
  echo  Download the LTS version from https://nodejs.org , install it, then run this file again.
  echo  Tip: Video-Yakala-Setup.exe from the same download page does not need Node.js.
  echo.
  pause
  exit /b 1
)
node "%~dp0guncelle.js" install "%~dp0." Defineci/video-yakala
set RESULT=%errorlevel%
echo.
if "%RESULT%"=="0" (
  echo  Done. Open opera://extensions and press the reload button on Video Yakala once.
) else (
  echo  Setup could not be completed. Copy the message above and report it on the project page.
)
echo.
pause
exit /b %RESULT%
