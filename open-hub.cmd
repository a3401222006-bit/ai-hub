@echo off
rem Start GluB if it is not running, then open it in the browser.
curl -s -o nul --noproxy "*" -m 2 http://127.0.0.1:4777/api/state && goto open
start "GluB" /min node --no-warnings "%~dp0server\main.mjs"
for /l %%i in (1,1,10) do (
  curl -s -o nul --noproxy "*" -m 1 http://127.0.0.1:4777/api/state && goto open
  ping -n 2 127.0.0.1 >nul
)
echo GluB did not start. Keep this window and ask Claude.
pause
exit /b 1
:open
if "%1"=="test" (echo ready) else start "" http://127.0.0.1:4777/
