@echo off
setlocal
cd /d "%~dp0" || exit /b 1
title InfoBridge
set "HOST=127.0.0.1"
if not defined PORT set "PORT=4173"
if /i "%~1"=="--no-browser" set "INFOBRIDGE_NO_BROWSER=1"

set "NODE_EXE=node.exe"
call :check_node
if not errorlevel 1 goto run_server

rem Explorer may not have the Node runtime on its PATH.
set "NODE_EXE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
call :check_node
if not errorlevel 1 goto run_server

echo InfoBridge needs Node.js 22.5 or newer with SQLite support.
echo Install Node.js LTS from https://nodejs.org/ and try again.
pause
exit /b 1

:check_node
set "NODE_FLAG="
"%NODE_EXE%" -e "require('node:sqlite')" >nul 2>nul
if not errorlevel 1 exit /b 0
set "NODE_FLAG=--experimental-sqlite"
"%NODE_EXE%" %NODE_FLAG% -e "require('node:sqlite')" >nul 2>nul
exit /b %ERRORLEVEL%

:run_server
echo Checking InfoBridge...
powershell.exe -NoProfile -NonInteractive -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "$url = 'http://127.0.0.1:' + [int]$env:PORT;" ^
  "function Test-Ready { try { $r = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 2; return $r.Content -match '<title>InfoBridge' } catch { return $false } };" ^
  "function Open-App { Write-Host $url; if ($env:INFOBRIDGE_NO_BROWSER -ne '1') { try { Start-Process $url } catch { Write-Warning 'Open the URL above in your browser.' } } };" ^
  "if (Test-Ready) { Write-Host 'InfoBridge is already running.'; Open-App; exit 0 };" ^
  "Write-Host 'Keep this window open. Close it to stop InfoBridge.';" ^
  "$server = Start-Process -FilePath $env:NODE_EXE -ArgumentList ($env:NODE_FLAG + ' server.js') -NoNewWindow -PassThru;" ^
  "for ($i = 0; $i -lt 40 -and !$server.HasExited; $i++) { Start-Sleep -Milliseconds 200; if (Test-Ready) { Open-App; break } };" ^
  "$server.WaitForExit(); exit $server.ExitCode"

set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo InfoBridge stopped with exit code %EXIT_CODE%.
  pause
)
exit /b %EXIT_CODE%
