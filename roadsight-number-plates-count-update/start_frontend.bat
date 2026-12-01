@echo off
setlocal
cd /d "%~dp0frontend"
if not exist node_modules (
  echo Installing frontend dependencies for the first run...
  call npm install
  if errorlevel 1 (
    echo Frontend dependency installation failed.
    pause
    exit /b 1
  )
)
echo Starting RoadSight frontend...
call npm run dev -- --host 127.0.0.1
if errorlevel 1 (
  echo.
  echo Frontend stopped or failed. Check the error above.
  pause
)
