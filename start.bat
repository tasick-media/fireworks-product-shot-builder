@echo off
REM Launches the 3D Product Builder and opens it in your browser.
cd /d "%~dp0"

if not exist "node_modules\" (
  echo Installing dependencies, this only happens once...
  call npm install
  if errorlevel 1 (
    echo.
    echo Install failed. Is Node.js installed?  https://nodejs.org
    pause
    exit /b 1
  )
)

echo Starting 3D Product Builder...
start "" http://localhost:5173
call npm run dev
pause
