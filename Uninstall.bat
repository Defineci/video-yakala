@echo off
setlocal
title Video Yakala - remove automatic updates
where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js was not found, so the update task cannot be removed with this file.
  echo  You can delete the task "VideoYakalaGuncelle" in Windows Task Scheduler instead.
  echo.
  pause
  exit /b 1
)
node "%~dp0guncelle.js" uninstall
echo.
pause
