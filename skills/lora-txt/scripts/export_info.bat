@echo off
chcp 65001 >nul
title LoRA info
if "%~1"=="" (
  echo Drag one or more .safetensors files onto this file.
  echo.
  pause
  exit /b 1
)
:next
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0export_info.ps1" "%~1"
shift
if not "%~1"=="" goto next
echo.
pause
