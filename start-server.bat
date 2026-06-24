@echo off
setlocal
cd /d "%~dp0"

set "NODE_EXE=node"
where node >nul 2>nul
if not errorlevel 1 goto run_server

set "NODE_EXE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if exist "%NODE_EXE%" goto run_server

echo Node.js 22.5 or newer was not found.
echo Install Node.js or update NODE_EXE in start-server.bat.
pause
exit /b 1

:run_server
echo Starting InfoBridge at http://127.0.0.1:4173
echo Keep this window open while using the app.
echo.
"%NODE_EXE%" server.js

set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo InfoBridge stopped with exit code %EXIT_CODE%.
  pause
)
exit /b %EXIT_CODE%
