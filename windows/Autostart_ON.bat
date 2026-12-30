@echo off
title ComfyUI autostart
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f=[Environment]::GetFolderPath('Startup')+'\ComfyUI.lnk'; $s=(New-Object -ComObject WScript.Shell).CreateShortcut($f); $s.TargetPath='%~dp0Start_ComfyUI.bat'; $s.Arguments='--disable-auto-launch'; $s.WorkingDirectory='%~dp0'; $s.WindowStyle=7; $s.Save(); if (Test-Path $f) { Write-Host 'OK. ComfyUI will start (minimized) when you sign in to Windows.' } else { Write-Host 'FAILED. The shortcut was not created.' }"
pause
