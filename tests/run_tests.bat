@echo off
title comfy-mobile tests
cd /d "%~dp0"
set "PY=python"
rem Use the Python bundled with ComfyUI when this folder sits inside custom_nodes\comfy_mobile
if exist "..\..\..\..\python_embeded\python.exe" set "PY=..\..\..\..\python_embeded\python.exe"
"%PY%" -s run.py %*
set "RESULT=%errorlevel%"
if not defined CI pause
exit /b %RESULT%
