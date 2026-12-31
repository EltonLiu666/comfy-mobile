@echo off
title ComfyUI autostart
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f=[Environment]::GetFolderPath('Startup')+'\ComfyUI.lnk'; if (Test-Path $f) { Remove-Item $f; Write-Host 'OK. Autostart is off.' } else { Write-Host 'Autostart was not on.' }"
pause
