@echo off
setlocal
title Drop^&Go
cd /d "%~dp0" || exit /b 1
where.exe node.exe >nul 2>nul || goto node_error
node.exe -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)"
if errorlevel 1 goto node_error
node.exe -e "for(const dep of Object.keys(require('./package.json').dependencies))require('node:fs').accessSync('node_modules/'+dep+'/package.json')" 2>nul
if errorlevel 1 (
  echo Installing Drop^&Go dependencies...
  call npm.cmd ci --omit=dev --ignore-scripts --no-fund --no-audit
  if errorlevel 1 goto failed
)
if /i "%~1"=="--no-open" (
  node.exe server/index.mjs
) else (
  node.exe server/index.mjs --open
)
if errorlevel 1 goto failed
exit /b 0

:node_error
echo Install Node.js 24 or later with npm.
goto failed

:failed
echo Could not start Drop^&Go. Check the message above.
pause
exit /b 1
