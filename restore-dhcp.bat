@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo This will restore automatic (DHCP) IP settings.
echo Run this file as Administrator.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0restore-dhcp.ps1"
