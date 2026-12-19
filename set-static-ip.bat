@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo This will lock your current IP address so it stays the same after router reboot.
echo Run this file as Administrator.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0set-static-ip.ps1"
