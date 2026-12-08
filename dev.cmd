@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [dev] Node.js was not found in PATH. Install Node.js 20+ and reopen this window.
  pause
  exit /b 1
)

node "%~dp0scripts\dev.mjs" %*
set "CODE=%ERRORLEVEL%"

if not "%CODE%"=="0" (
  echo.
  echo [dev] exited with code %CODE%
  pause
)

exit /b %CODE%
