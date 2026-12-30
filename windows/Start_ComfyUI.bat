@echo off
title ComfyUI (4GB VRAM) - keep this window open
cd /d "%~dp0ComfyUI_windows_portable"
if not exist "python_embeded\python.exe" (
  echo [ERROR] python_embeded\python.exe was not found.
  echo Keep this file next to the ComfyUI_windows_portable folder.
  pause
  exit /b 1
)
echo Starting ComfyUI... the browser opens by itself at http://127.0.0.1:8188
echo Keep this window open. Close it to stop ComfyUI.
echo.
rem Exit code 75 = restart asked from the phone page (comfy_mobile\restart.py)
set "COMFY_MOBILE_RESTART=1"
set "AGAIN="
:run
".\python_embeded\python.exe" -s ComfyUI\main.py --windows-standalone-build --lowvram --preview-method latent2rgb --listen 0.0.0.0 %AGAIN% %*
if %errorlevel%==75 (
  echo.
  echo Restarting...
  set "AGAIN=--disable-auto-launch"
  goto run
)
echo.
echo ComfyUI has stopped. If it failed to start, update the NVIDIA driver first.
echo For a c10.dll error, install https://aka.ms/vc14/vc_redist.x64.exe
pause
