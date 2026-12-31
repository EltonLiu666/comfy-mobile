@echo off
title comfy-mobile setup
cd /d "%~dp0"
if exist "scripts\install.ps1" powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\install.ps1"
if not exist "scripts\install.ps1" echo Please extract the whole ZIP first, then run install.bat again.
echo.
pause
