@echo off
title Setup HTTPS
cd /d "%~dp0"
if not exist "ComfyUI_windows_portable\python_embeded\python.exe" (
  echo [ERROR] ComfyUI_windows_portable\python_embeded\python.exe was not found.
  echo Keep this file next to the ComfyUI_windows_portable folder.
  pause
  exit /b 1
)
"ComfyUI_windows_portable\python_embeded\python.exe" -s scripts\setup_https.py
echo.
pause
