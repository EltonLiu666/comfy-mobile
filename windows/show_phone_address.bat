@echo off
title Phone address
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\show_phone_address.ps1"
echo.
pause
