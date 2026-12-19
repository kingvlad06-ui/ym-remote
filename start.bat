@echo off
chcp 65001 >nul
title YM Remote - Yandex Music
cd /d "%~dp0"
echo.
echo Starting YM Remote...
echo.
node server.mjs
echo.
echo Server stopped.
pause
