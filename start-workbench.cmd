@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo [Agent Workbench] Checking port 4310...
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:4310' -UseBasicParsing -TimeoutSec 2; exit 0 } catch { exit 1 }"
if %errorlevel%==0 (
  echo [Agent Workbench] Already running, opening window...
  goto :open_app
)

echo [Agent Workbench] Starting local server and web UI...
start "Agent Workbench Server" /min cmd /c "pnpm dev"

set /a tries=0
:wait_loop
set /a tries+=1
if %tries% gtr 40 (
  echo [Agent Workbench] Startup timeout. Please check the server window.
  pause
  exit /b 1
)
timeout /t 1 /nobreak >nul
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:4310' -UseBasicParsing -TimeoutSec 1; exit 0 } catch { exit 1 }"
if not %errorlevel%==0 goto :wait_loop

:open_app
where msedge >nul 2>&1
if %errorlevel%==0 (
  start "" msedge --app=http://127.0.0.1:4310
  exit /b 0
)
where chrome >nul 2>&1
if %errorlevel%==0 (
  start "" chrome --app=http://127.0.0.1:4310
  exit /b 0
)
start "" http://127.0.0.1:4310
exit /b 0
