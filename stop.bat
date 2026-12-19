@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist server.pid (
  echo PID file not found. Trying to stop by window title is not available in hidden mode.
  echo If needed, close node.exe running ym-remote\server.mjs from Task Manager.
  pause
  exit /b 0
)
set /p PID=<server.pid
if "%PID%"=="" (
  echo Empty PID file.
  pause
  exit /b 0
)
echo Stopping YM Remote (PID %PID%)...
taskkill /PID %PID% /T /F >nul 2>nul
del server.pid >nul 2>nul
echo Done.
timeout /t 2 >nul
