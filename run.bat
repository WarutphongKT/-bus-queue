@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist node_modules (
  echo Installing server dependencies...
  call npm install
)
if not exist web\node_modules (
  echo Installing web dependencies...
  call npm --prefix web install
)
if not exist web\dist\index.html (
  echo Building web app...
  call npm --prefix web run build
)

start "" http://localhost:3000/host
echo.
echo Starting SMTE's Music Queue... (close this window to stop)
echo.
node server/index.js
pause
